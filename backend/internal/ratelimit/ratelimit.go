// Package ratelimit counts attempts per key (an email or an IP address) in fixed time windows.
//
// It lives in memory, which is correct for one server instance (the free hosting plan runs one).
// Several instances would need a shared store such as Redis, or limits enforced at a proxy.
package ratelimit

import (
	"sync"
	"time"
)

type window struct {
	start time.Time
	count int
}

// Limiter keeps windows in two maps: cur holds windows started since rotated, prev those started
// in the period before. Once a period has passed, prev is dropped and cur becomes prev. Every
// window in the dropped map started at least one full period ago, so it had already ended:
// cleanup never resets a key that is still inside its window, and it costs nothing per request.
type Limiter struct {
	max    int
	period time.Duration
	now    func() time.Time

	mu      sync.Mutex
	cur     map[string]*window
	prev    map[string]*window
	rotated time.Time
}

// New allows max attempts per key in each period. now supplies the current time.
func New(max int, period time.Duration, now func() time.Time) *Limiter {
	return &Limiter{max: max, period: period, now: now,
		cur: map[string]*window{}, prev: map[string]*window{}, rotated: now()}
}

// Allow records an attempt for key. When the limit is already reached it returns false and how
// long until the window resets; the refused attempt is not counted.
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.rotate(now)
	w, ok := l.cur[key]
	if !ok {
		w, ok = l.prev[key]
	}
	if !ok || now.Sub(w.start) >= l.period || now.Before(w.start) {
		delete(l.prev, key)
		l.cur[key] = &window{start: now, count: 1}
		return true, 0
	}
	if w.count >= l.max {
		return false, w.start.Add(l.period).Sub(now)
	}
	w.count++
	return true, 0
}

// Len reports how many keys are being tracked.
func (l *Limiter) Len() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.cur) + len(l.prev)
}

// rotate drops windows that have certainly ended, at most once per period.
func (l *Limiter) rotate(now time.Time) {
	switch elapsed := now.Sub(l.rotated); {
	case elapsed >= 2*l.period: // both maps hold only ended windows
		l.prev, l.cur, l.rotated = map[string]*window{}, map[string]*window{}, now
	case elapsed >= l.period:
		l.prev, l.cur, l.rotated = l.cur, map[string]*window{}, now
	case elapsed < 0:
		// The clock stepped back. Restart the period here: windows that seem to start in the
		// future are reset on their next attempt, so keeping them a little longer is harmless.
		l.rotated = now
	}
}
