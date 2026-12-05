package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// captureLogs routes slog to a buffer (all levels) for the length of the test.
func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return &buf
}

func TestCanceledRequestIsNotLoggedAsAnError(t *testing.T) {
	logs := captureLogs(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // the browser went away (navigated, or a newer search replaced this one)
	r := httptest.NewRequest(http.MethodGet, "/api/products", nil).WithContext(ctx)
	w := httptest.NewRecorder()

	internalError(w, r, fmt.Errorf("query products: %w", context.Canceled))

	out := logs.String()
	if strings.Contains(out, "level=ERROR") {
		t.Fatalf("a client cancellation was logged as an error:\n%s", out)
	}
	if !strings.Contains(out, "level=DEBUG") || !strings.Contains(out, "request canceled by client") {
		t.Fatalf("expected a debug line about the cancellation, got:\n%s", out)
	}
}

func TestRealFailuresAreStillErrors(t *testing.T) {
	for name, err := range map[string]error{
		"database down":          errors.New("connection refused"),
		"server deadline passed": fmt.Errorf("query: %w", context.DeadlineExceeded),
	} {
		t.Run(name, func(t *testing.T) {
			logs := captureLogs(t)
			r := httptest.NewRequest(http.MethodGet, "/api/products", nil)
			w := httptest.NewRecorder()

			internalError(w, r, err)

			if !strings.Contains(logs.String(), "level=ERROR") {
				t.Fatalf("expected an error log, got:\n%s", logs.String())
			}
			if w.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want 500", w.Code)
			}
		})
	}
}

// A context.Canceled that the client did not cause (the request is still live) is a bug in the
// server, so it stays an error.
func TestCanceledErrorOnLiveRequestIsStillAnError(t *testing.T) {
	logs := captureLogs(t)
	r := httptest.NewRequest(http.MethodGet, "/api/products", nil)
	internalError(httptest.NewRecorder(), r, context.Canceled)
	if !strings.Contains(logs.String(), "level=ERROR") {
		t.Fatalf("expected an error log, got:\n%s", logs.String())
	}
}
