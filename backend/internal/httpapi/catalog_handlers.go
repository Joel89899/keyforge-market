package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"
	"unicode/utf8"

	"keyforge/internal/catalog"
	"keyforge/internal/home"
)

var (
	slugPattern      = regexp.MustCompile(`^[a-z0-9-]{1,120}$`)
	filterValPattern = regexp.MustCompile(`^[a-z0-9-]{1,30}$`)
)

const (
	defaultPageSize = 24
	maxPageSize     = 48
	maxPage         = 1000
	maxPriceCents   = 1_000_000
	maxFilterValues = 5
	suggestLimit    = 6
)

// parseListParams validates the store query string. Unknown parameters are ignored;
// invalid values produce a field error instead of being silently dropped.
func parseListParams(q url.Values) (catalog.ListParams, map[string]string) {
	errs := map[string]string{}
	p := catalog.ListParams{Page: 1, PageSize: defaultPageSize}

	raw := q.Get("q")
	if utf8.RuneCountInString(raw) > catalog.MaxQueryRunes {
		errs["q"] = fmt.Sprintf("must be at most %d characters", catalog.MaxQueryRunes)
	}
	p.Query, p.Words = catalog.Normalize(raw)

	p.Platforms = filterValues(q, "platform", errs)
	p.Regions = filterValues(q, "region", errs)
	p.PriceMin = intParam(q, "price_min", 0, maxPriceCents, errs)
	p.PriceMax = intParam(q, "price_max", 0, maxPriceCents, errs)
	if p.PriceMin != nil && p.PriceMax != nil && *p.PriceMin > *p.PriceMax {
		errs["price_min"] = "must not be greater than price_max"
	}
	if v := intParam(q, "page", 1, maxPage, errs); v != nil {
		p.Page = *v
	}
	if v := intParam(q, "page_size", 1, maxPageSize, errs); v != nil {
		p.PageSize = *v
	}
	p.InStockOnly = q.Get("in_stock") == "true"

	p.Sort = q.Get("sort")
	switch {
	case p.Sort == "" && p.Query != "":
		p.Sort = catalog.SortRelevance
	case p.Sort == "":
		p.Sort = catalog.SortPopular
	case !catalog.ValidSort(p.Sort):
		errs["sort"] = "unknown sort"
	case p.Sort == catalog.SortRelevance && p.Query == "":
		p.Sort = catalog.SortPopular // relevance means nothing without a query
	}
	return p, errs
}

func filterValues(q url.Values, key string, errs map[string]string) []string {
	vals := q[key]
	if len(vals) > maxFilterValues {
		errs[key] = fmt.Sprintf("at most %d values", maxFilterValues)
		return nil
	}
	for _, v := range vals {
		if !filterValPattern.MatchString(v) {
			errs[key] = "must be a lowercase slug"
			return nil
		}
	}
	return vals
}

func intParam(q url.Values, key string, min, max int, errs map[string]string) *int {
	s := q.Get(key)
	if s == "" {
		return nil
	}
	n, err := strconv.Atoi(s)
	if err != nil || n < min || n > max {
		errs[key] = fmt.Sprintf("must be a whole number from %d to %d", min, max)
		return nil
	}
	return &n
}

func (s *Server) listProducts(w http.ResponseWriter, r *http.Request) {
	p, errs := parseListParams(r.URL.Query())
	if len(errs) > 0 {
		writeError(w, http.StatusBadRequest, "invalid_request", "some query parameters are invalid", errs)
		return
	}
	res, err := s.catalog.List(r.Context(), p)
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

type suggestion struct {
	Slug           string      `json:"slug"`
	Title          string      `json:"title"`
	Platform       catalog.Ref `json:"platform"`
	Region         catalog.Ref `json:"region"`
	FromPriceCents *int        `json:"from_price_cents"`
}

// suggest powers the header search dropdown: up to six best matches for a query of 2+ characters.
func (s *Server) suggest(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("q")
	if utf8.RuneCountInString(raw) > catalog.MaxQueryRunes {
		writeError(w, http.StatusBadRequest, "invalid_request", "query too long",
			map[string]string{"q": fmt.Sprintf("must be at most %d characters", catalog.MaxQueryRunes)})
		return
	}
	q, words := catalog.Normalize(raw)
	out := struct {
		Query string       `json:"query"`
		Items []suggestion `json:"items"`
	}{Query: q, Items: []suggestion{}}
	if len(q) >= 2 {
		res, err := s.catalog.List(r.Context(), catalog.ListParams{
			Query: q, Words: words, Sort: catalog.SortRelevance, Page: 1, PageSize: suggestLimit,
		})
		if err != nil {
			internalError(w, r, err)
			return
		}
		for _, it := range res.Items {
			out.Items = append(out.Items, suggestion{it.Slug, it.Title, it.Platform, it.Region, it.FromPriceCents})
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) getProduct(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	if !slugPattern.MatchString(slug) {
		writeError(w, http.StatusNotFound, "not_found", "product not found", nil)
		return
	}
	p, err := s.catalog.Product(r.Context(), slug)
	if errors.Is(err, catalog.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "product not found", nil)
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) filters(w http.ResponseWriter, r *http.Request) {
	p, errs := parseListParams(r.URL.Query())
	if len(errs) > 0 {
		writeError(w, http.StatusBadRequest, "invalid_request", "some query parameters are invalid", errs)
		return
	}
	f, err := s.catalog.Filters(r.Context(), p)
	if err != nil {
		internalError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, f)
}

// ---------- homepage ----------

func (s *Server) homeLayout(w http.ResponseWriter, r *http.Request) {
	sections, err := s.home.Layout(r.Context())
	if err != nil {
		internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sections": sections})
}

// sectionTimeout bounds each section independently, so a slow provider delays only its own block.
const sectionTimeout = 3 * time.Second

func (s *Server) homeSection(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !slugPattern.MatchString(id) {
		writeError(w, http.StatusNotFound, "not_found", "section not found", nil)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), sectionTimeout)
	defer cancel()
	sec, err := s.home.Section(ctx, id)
	if errors.Is(err, home.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "section not found", nil)
		return
	}
	if err != nil && clientGone(r, err) {
		slog.Debug("request canceled by client", "method", r.Method, "path", r.URL.Path)
		return
	}
	if err != nil {
		// Only this section fails; the layout and other sections are unaffected.
		slog.Error("home section unavailable", "section", id, "err", err)
		writeError(w, http.StatusServiceUnavailable, "section_unavailable", "this section is temporarily unavailable", nil)
		return
	}
	writeJSON(w, http.StatusOK, sec)
}
