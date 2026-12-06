package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// The browser origin the test server is configured to trust.
const testOrigin = "http://app.test"

type apiUser struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"display_name"`
}

type response struct {
	Status  int
	Body    []byte
	Cookies []*http.Cookie
	Header  http.Header
}

func (r response) errorCode() string {
	var b struct {
		Error struct{ Code string } `json:"error"`
	}
	_ = json.Unmarshal(r.Body, &b)
	return b.Error.Code
}

func (r response) user(t *testing.T) apiUser {
	t.Helper()
	var b struct {
		User apiUser `json:"user"`
	}
	if err := json.Unmarshal(r.Body, &b); err != nil {
		t.Fatalf("body %s: %v", r.Body, err)
	}
	return b.User
}

// do sends a request like the browser app would: JSON body, the app's Origin, and an optional cookie.
func do(t *testing.T, srv *httptest.Server, method, path, body string, cookie *http.Cookie, edit ...func(*http.Request)) response {
	t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req, err := http.NewRequest(method, srv.URL+path, rd)
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Origin", testOrigin)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	for _, e := range edit {
		e(req)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return response{Status: res.StatusCode, Body: b, Cookies: res.Cookies(), Header: res.Header}
}

func sessionCookie(t *testing.T, r response) *http.Cookie {
	t.Helper()
	for _, c := range r.Cookies {
		if c.Name == "kf_session" {
			return c
		}
	}
	t.Fatalf("no kf_session cookie in response (status %d, body %s)", r.Status, r.Body)
	return nil
}

// Seam: POST /api/auth/signup, GET /api/auth/me.
// Proves a visitor can create an account, is signed in straight away, and the session cookie
// cannot be read by page scripts or sent on cross-site subrequests.
func TestSignUpCreatesAccountAndSignsIn(t *testing.T) {
	srv, _ := newTestAPI(t)
	res := do(t, srv, "POST", "/api/auth/signup",
		`{"email":"  Ada@Example.com ","password":"correct horse battery","display_name":"Ada"}`, nil)
	if res.Status != http.StatusCreated {
		t.Fatalf("signup status %d: %s", res.Status, res.Body)
	}
	created := res.user(t)
	if created.Email != "ada@example.com" || created.DisplayName != "Ada" || created.ID == "" {
		t.Fatalf("created user %+v", created)
	}
	c := sessionCookie(t, res)
	if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.MaxAge <= 0 {
		t.Errorf("session cookie attributes: %+v", c)
	}

	me := do(t, srv, "GET", "/api/auth/me", "", c)
	if me.Status != http.StatusOK || me.user(t) != created {
		t.Fatalf("me: status %d body %s", me.Status, me.Body)
	}
}

// signUp creates an account through the API and returns its session cookie.
func signUp(t *testing.T, srv *httptest.Server, email, password string) *http.Cookie {
	t.Helper()
	res := do(t, srv, "POST", "/api/auth/signup",
		`{"email":"`+email+`","password":"`+password+`","display_name":"Tester"}`, nil)
	if res.Status != http.StatusCreated {
		t.Fatalf("signup %s: status %d %s", email, res.Status, res.Body)
	}
	return sessionCookie(t, res)
}

func logIn(t *testing.T, srv *httptest.Server, email, password string) response {
	t.Helper()
	return do(t, srv, "POST", "/api/auth/login", `{"email":"`+email+`","password":"`+password+`"}`, nil)
}

// Seam: POST /api/auth/login.
// Proves the right password signs in (email case does not matter), and that a wrong password and
// an unknown email get the same answer, so the response does not reveal which emails have accounts.
func TestLogInAcceptsOnlyTheRightPassword(t *testing.T) {
	srv, _ := newTestAPI(t)
	signUp(t, srv, "grace@example.com", "a long enough password")

	ok := logIn(t, srv, "GRACE@example.com", "a long enough password")
	if ok.Status != http.StatusOK || ok.user(t).Email != "grace@example.com" {
		t.Fatalf("correct login: status %d %s", ok.Status, ok.Body)
	}
	if me := do(t, srv, "GET", "/api/auth/me", "", sessionCookie(t, ok)); me.Status != http.StatusOK {
		t.Fatalf("me after login: %d", me.Status)
	}

	wrongPassword := logIn(t, srv, "grace@example.com", "a long enough passworD")
	unknownEmail := logIn(t, srv, "nobody@example.com", "a long enough password")
	for name, r := range map[string]response{"wrong password": wrongPassword, "unknown email": unknownEmail} {
		if r.Status != http.StatusUnauthorized || r.errorCode() != "invalid_credentials" || len(r.Cookies) != 0 {
			t.Errorf("%s: status %d body %s cookies %d", name, r.Status, r.Body, len(r.Cookies))
		}
	}
	if string(wrongPassword.Body) != string(unknownEmail.Body) {
		t.Errorf("responses differ: %s vs %s", wrongPassword.Body, unknownEmail.Body)
	}
}

// Seam: POST /api/auth/logout.
// Proves signing out revokes the session on the server: replaying the old cookie no longer works.
func TestSignOutRevokesTheSession(t *testing.T) {
	srv, _ := newTestAPI(t)
	c := signUp(t, srv, "linus@example.com", "a long enough password")

	out := do(t, srv, "POST", "/api/auth/logout", "", c)
	if out.Status != http.StatusNoContent {
		t.Fatalf("logout status %d %s", out.Status, out.Body)
	}
	cleared := false
	for _, k := range out.Cookies {
		if k.Name == "kf_session" && k.MaxAge < 0 {
			cleared = true
		}
	}
	if !cleared {
		t.Error("logout did not clear the cookie in the browser")
	}
	if me := do(t, srv, "GET", "/api/auth/me", "", c); me.Status != http.StatusUnauthorized {
		t.Errorf("old cookie still works after logout: %d", me.Status)
	}
	if again := do(t, srv, "POST", "/api/auth/logout", "", nil); again.Status != http.StatusNoContent {
		t.Errorf("logout without a session: %d, want 204", again.Status)
	}
}

// Seam: GET /api/auth/me (stands for every route wrapped in requireUser).
// Proves protected routes refuse requests without a live session: no cookie, a forged token,
// or a session older than seven days.
func TestProtectedRouteNeedsALiveSession(t *testing.T) {
	srv, _, api := newTestServer(t)
	c := signUp(t, srv, "margaret@example.com", "a long enough password")

	forged := &http.Cookie{Name: "kf_session", Value: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}
	for name, cookie := range map[string]*http.Cookie{"no cookie": nil, "forged token": forged} {
		if r := do(t, srv, "GET", "/api/auth/me", "", cookie); r.Status != http.StatusUnauthorized || r.errorCode() != "unauthenticated" {
			t.Errorf("%s: status %d %s", name, r.Status, r.Body)
		}
	}

	api.auth.Now = func() time.Time { return time.Now().Add(7*24*time.Hour + time.Minute) }
	if r := do(t, srv, "GET", "/api/auth/me", "", c); r.Status != http.StatusUnauthorized {
		t.Errorf("session older than 7 days: status %d", r.Status)
	}
}

// Seam: POST /api/auth/signup and /api/auth/login input handling.
// Proves invalid input is rejected with a reason before any account is created, that a client
// cannot add fields such as a role, and that oversized passwords cannot make the server hash
// megabytes of input.
func TestAuthRejectsInvalidInput(t *testing.T) {
	srv, _ := newTestAPI(t)
	signUp(t, srv, "taken@example.com", "a long enough password")

	long := strings.Repeat("x", 129)
	cases := []struct {
		name, body, wantCode, wantField string
		wantStatus                      int
	}{
		{"not an email", `{"email":"not-an-email","password":"a long enough password","display_name":"A"}`, "invalid_request", "email", 400},
		{"email with display name", `{"email":"Ada <ada@example.com>","password":"a long enough password","display_name":"A"}`, "invalid_request", "email", 400},
		{"email too long", `{"email":"` + strings.Repeat("a", 250) + `@example.com","password":"a long enough password","display_name":"A"}`, "invalid_request", "email", 400},
		{"password too short", `{"email":"a@example.com","password":"short pw1","display_name":"A"}`, "invalid_request", "password", 400},
		{"password too long", `{"email":"a@example.com","password":"` + long + `","display_name":"A"}`, "invalid_request", "password", 400},
		{"blank name", `{"email":"a@example.com","password":"a long enough password","display_name":"   "}`, "invalid_request", "display_name", 400},
		{"name too long", `{"email":"a@example.com","password":"a long enough password","display_name":"` + strings.Repeat("n", 51) + `"}`, "invalid_request", "display_name", 400},
		{"control character in name", `{"email":"a@example.com","password":"a long enough password","display_name":"A\u0007"}`, "invalid_request", "display_name", 400},
		{"extra role field", `{"email":"a@example.com","password":"a long enough password","display_name":"A","role":"admin"}`, "invalid_json", "", 400},
		{"not JSON", `email=a@example.com`, "invalid_json", "", 400},
		{"email already used, other case", `{"email":"TAKEN@example.com","password":"a long enough password","display_name":"A"}`, "email_taken", "", 409},
	}
	for _, c := range cases {
		res := do(t, srv, "POST", "/api/auth/signup", c.body, nil)
		var b struct {
			Error struct {
				Code   string            `json:"code"`
				Fields map[string]string `json:"fields"`
			} `json:"error"`
		}
		_ = json.Unmarshal(res.Body, &b)
		if res.Status != c.wantStatus || b.Error.Code != c.wantCode || (c.wantField != "" && b.Error.Fields[c.wantField] == "") {
			t.Errorf("%s: status %d body %s", c.name, res.Status, res.Body)
		}
		if len(res.Cookies) != 0 {
			t.Errorf("%s: a session cookie was set", c.name)
		}
	}

	if r := logIn(t, srv, "taken@example.com", long); r.Status != http.StatusBadRequest {
		t.Errorf("login with a 129-character password: status %d, want 400", r.Status)
	}
}

// Seam: every state-changing request (POST/PUT/PATCH/DELETE), shown with login and logout.
// Proves cross-site request forgery is blocked twice over: requests must come from the app's own
// origin, and must be JSON, which an HTML form on another site cannot send.
func TestStateChangingRequestsMustComeFromTheApp(t *testing.T) {
	srv, _ := newTestAPI(t)
	c := signUp(t, srv, "barbara@example.com", "a long enough password")
	login := `{"email":"barbara@example.com","password":"a long enough password"}`

	noOrigin := func(r *http.Request) { r.Header.Del("Origin") }
	evilOrigin := func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") }
	formBody := func(r *http.Request) { r.Header.Set("Content-Type", "application/x-www-form-urlencoded") }

	cases := []struct {
		name       string
		method     string
		path, body string
		cookie     *http.Cookie
		edit       func(*http.Request)
		wantStatus int
		wantCode   string
	}{
		{"login without Origin", "POST", "/api/auth/login", login, nil, noOrigin, 403, "forbidden_origin"},
		{"login from another site", "POST", "/api/auth/login", login, nil, evilOrigin, 403, "forbidden_origin"},
		{"logout from another site", "POST", "/api/auth/logout", "", c, evilOrigin, 403, "forbidden_origin"},
		{"login as a form post", "POST", "/api/auth/login", login, nil, formBody, 415, "unsupported_media_type"},
	}
	for _, tc := range cases {
		r := do(t, srv, tc.method, tc.path, tc.body, tc.cookie, tc.edit)
		if r.Status != tc.wantStatus || r.errorCode() != tc.wantCode {
			t.Errorf("%s: status %d %s", tc.name, r.Status, r.Body)
		}
	}
	// The forged logout must not have ended the session.
	if me := do(t, srv, "GET", "/api/auth/me", "", c); me.Status != http.StatusOK {
		t.Errorf("session gone after a cross-site logout attempt: %d", me.Status)
	}
	// Reads stay open to any origin (no Origin header at all here).
	if r := do(t, srv, "GET", "/api/products", "", nil, noOrigin); r.Status != http.StatusOK {
		t.Errorf("GET without Origin: %d", r.Status)
	}
}

// Seam: POST /api/auth/login and /api/auth/signup under repeated attempts.
// Proves password guessing is throttled per account and per client address, the limit applies
// even to the right password once reached, and it lifts when the window passes.
func TestAuthAttemptsAreRateLimited(t *testing.T) {
	srv, _, api := newTestServer(t)
	signUp(t, srv, "hedy@example.com", "the right password")

	for i := 1; i <= 10; i++ {
		if r := logIn(t, srv, "hedy@example.com", "a wrong password"); r.Status != http.StatusUnauthorized {
			t.Fatalf("attempt %d: status %d, want 401", i, r.Status)
		}
	}
	blocked := logIn(t, srv, "hedy@example.com", "the right password")
	if blocked.Status != http.StatusTooManyRequests || blocked.errorCode() != "rate_limited" || blocked.Header.Get("Retry-After") == "" {
		t.Fatalf("11th attempt: status %d %s, Retry-After %q", blocked.Status, blocked.Body, blocked.Header.Get("Retry-After"))
	}

	later := time.Now().Add(16 * time.Minute)
	api.clock = func() time.Time { return later }
	if r := logIn(t, srv, "hedy@example.com", "the right password"); r.Status != http.StatusOK {
		t.Fatalf("after the window: status %d %s", r.Status, r.Body)
	}

	// Many accounts from one address: the per-address limit (20 per 15 minutes) applies.
	// 1 attempt was already made in this window above.
	for i := 1; i <= 19; i++ {
		logIn(t, srv, "user"+strconv.Itoa(i)+"@example.com", "a wrong password")
	}
	if r := logIn(t, srv, "user99@example.com", "a wrong password"); r.Status != http.StatusTooManyRequests {
		t.Errorf("21st attempt from one address: status %d, want 429", r.Status)
	}

	// Sign-ups: 10 per address per hour (1 was used at the start, in the first window).
	api.clock = func() time.Time { return later.Add(2 * time.Hour) }
	for i := 1; i <= 10; i++ {
		r := do(t, srv, "POST", "/api/auth/signup",
			`{"email":"new`+strconv.Itoa(i)+`@example.com","password":"a long enough password","display_name":"N"}`, nil)
		if r.Status != http.StatusCreated {
			t.Fatalf("signup %d: status %d %s", i, r.Status, r.Body)
		}
	}
	r := do(t, srv, "POST", "/api/auth/signup", `{"email":"new11@example.com","password":"a long enough password","display_name":"N"}`, nil)
	if r.Status != http.StatusTooManyRequests {
		t.Errorf("11th signup in an hour: status %d, want 429", r.Status)
	}
}

// Seam: the database (deliberately). This property is about what is stored, so it is checked there.
// Proves neither the password nor the session token is stored in a usable form: a leaked users or
// sessions table gives an attacker no password and no live session.
func TestPasswordsAndSessionTokensAreStoredHashed(t *testing.T) {
	srv, pool := newTestAPI(t)
	const password = "a very memorable password"
	c := signUp(t, srv, "ada.lovelace@example.com", password)

	var hash string
	var tokenHashes int
	if err := pool.QueryRow(context.Background(), `SELECT password_hash,
			(SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.token_hash = $2)
		FROM users u WHERE email = $1`, "ada.lovelace@example.com", []byte(c.Value)).Scan(&hash, &tokenHashes); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(hash, password) || !strings.HasPrefix(hash, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Errorf("password stored as %q", hash)
	}
	if tokenHashes != 0 {
		t.Error("the raw session token is stored in the sessions table")
	}
}

// Seam: POST /api/auth/login with the seeded demo account documented in the README.
// Proves reviewers can sign in with the published credentials, and get an ordinary user:
// the response has exactly the fields any other user gets.
func TestSeededDemoAccountSignsIn(t *testing.T) {
	srv, _ := newTestAPI(t)
	r := logIn(t, srv, "demo@example.com", "keyforge-demo-2027")
	if r.Status != http.StatusOK {
		t.Fatalf("demo login: status %d %s", r.Status, r.Body)
	}
	var b map[string]map[string]any
	if err := json.Unmarshal(r.Body, &b); err != nil {
		t.Fatal(err)
	}
	if len(b["user"]) != 3 || b["user"]["email"] != "demo@example.com" || b["user"]["display_name"] != "Demo Buyer" {
		t.Errorf("demo user response %v", b["user"])
	}
}

// Seam: POST /api/auth/signup behind Render, where Cloudflare puts the visitor's address in
// CF-Connecting-IP. This is the README's live check run locally: one visitor who sends a new
// made-up X-Forwarded-For on every attempt, over changing proxy connections, still has one budget;
// another visitor is not blocked by it; requests without the header share the strict budget of the
// connection address.
func TestSignupLimitBehindCloudflareIgnoresForwardedForAndProxyConnections(t *testing.T) {
	srv, _, api := newTestServer(t)
	api.opts.ClientAddress = ClientAddressSource{Header: "CF-Connecting-IP"}
	const visitor, other = "198.51.100.23", "198.51.100.99"
	attempt := func(i int, client string) response {
		return do(t, srv, "POST", "/api/auth/signup", `{"email":"x","password":"x","display_name":"x"}`, nil,
			func(r *http.Request) {
				r.RemoteAddr = "10.21.157." + strconv.Itoa(i%4) + ":4100" + strconv.Itoa(i%10)
				r.Header.Set("X-Forwarded-For", "10.0.0."+strconv.Itoa(i)+", "+client+", 203.0.113."+strconv.Itoa(i%3))
				if client != "" {
					r.Header.Set("CF-Connecting-IP", client)
				}
			})
	}
	for i := 1; i <= 10; i++ {
		if r := attempt(i, visitor); r.Status != http.StatusBadRequest {
			t.Fatalf("attempt %d: status %d %s, want 400 (invalid fields, limit not reached)", i, r.Status, r.Body)
		}
	}
	if r := attempt(11, visitor); r.Status != http.StatusTooManyRequests {
		t.Fatalf("11th attempt with a new made-up X-Forwarded-For: status %d, want 429", r.Status)
	}
	if r := attempt(12, other); r.Status != http.StatusBadRequest {
		t.Fatalf("another visitor: status %d, want 400 (own budget)", r.Status)
	}
	// Without the header the connection address is the key: one proxy address, one shared budget.
	for i := 1; i <= 10; i++ {
		if r := attempt(4*i, ""); r.Status != http.StatusBadRequest {
			t.Fatalf("headerless attempt %d: status %d, want 400", i, r.Status)
		}
	}
	if r := attempt(44, ""); r.Status != http.StatusTooManyRequests {
		t.Fatalf("11th headerless attempt from one connection address: status %d, want 429", r.Status)
	}
}
