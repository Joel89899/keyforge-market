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

type Limiter struct {
	max    int
	period time.Duration
	now    func() time.Time

	mu   sync.Mutex
	hits map[string]*window
}

// New allows max attempts per key in each period. now supplies the current time.
func New(max int, period time.Duration, now func() time.Time) *Limiter {
	return &Limiter{max: max, period: period, now: now, hits: map[string]*window{}}
}

// Allow records an attempt for key. When the limit is already reached it returns false and how
// long until the window resets; the refused attempt is not counted.
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if len(l.hits) > 10_000 {
		l.prune(now)
	}
	w, ok := l.hits[key]
	if !ok || now.Sub(w.start) >= l.period || now.Before(w.start) {
		l.hits[key] = &window{start: now, count: 1}
		return true, 0
	}
	if w.count >= l.max {
		return false, w.start.Add(l.period).Sub(now)
	}
	w.count++
	return true, 0
}

// prune drops finished windows so the map cannot grow without bound.
func (l *Limiter) prune(now time.Time) {
	for k, w := range l.hits {
		if now.Sub(w.start) >= l.period {
			delete(l.hits, k)
		}
	}
}
