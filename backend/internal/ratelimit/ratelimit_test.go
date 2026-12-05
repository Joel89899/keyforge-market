package ratelimit_test

import (
	"fmt"
	"testing"
	"time"

	"keyforge/internal/ratelimit"
)

// clock is a hand-moved time source.
type clock struct{ t time.Time }

func (c *clock) now() time.Time                   { return c.t }
func (c *clock) add(d time.Duration)              { c.t = c.t.Add(d) }
func newClock() *clock                            { return &clock{t: time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)} }
func allowed(l *ratelimit.Limiter, k string) bool { ok, _ := l.Allow(k); return ok }

func TestLimitIsPerKeyAndRefusalsAreNotCounted(t *testing.T) {
	c := newClock()
	l := ratelimit.New(3, 15*time.Minute, c.now)
	for i := 0; i < 3; i++ {
		if !allowed(l, "a@example.com") {
			t.Fatalf("attempt %d refused, want allowed", i+1)
		}
	}
	c.add(5 * time.Minute)
	ok, wait := l.Allow("a@example.com")
	if ok {
		t.Fatal("4th attempt allowed, want refused")
	}
	if wait != 10*time.Minute {
		t.Fatalf("wait = %v, want 10m (until the window that began at the first attempt ends)", wait)
	}
	// Another key has its own count.
	if !allowed(l, "b@example.com") {
		t.Fatal("other key refused")
	}
	// Refused attempts do not extend the window.
	c.add(10 * time.Minute)
	if !allowed(l, "a@example.com") {
		t.Fatal("refused after the window ended, want a fresh window")
	}
}

func TestWindowResetsAfterPeriodAndOnClockStepBack(t *testing.T) {
	c := newClock()
	l := ratelimit.New(1, time.Hour, c.now)
	allowed(l, "k")
	c.add(time.Hour - time.Second)
	if allowed(l, "k") {
		t.Fatal("allowed 1s before the window ends")
	}
	c.add(time.Second)
	if !allowed(l, "k") {
		t.Fatal("refused when the window ended")
	}
	c.add(-2 * time.Hour) // the clock stepped back: start a fresh window rather than lock out
	if !allowed(l, "k") {
		t.Fatal("refused after the clock stepped back")
	}
}

// A flood of unique keys must not drop the count of a key that is still inside its window,
// or an attacker could reset their own limit by sending junk keys.
func TestFloodOfUniqueKeysDoesNotResetActiveLimits(t *testing.T) {
	c := newClock()
	l := ratelimit.New(2, 15*time.Minute, c.now)
	allowed(l, "victim")
	allowed(l, "victim")
	for i := 0; i < 30_000; i++ {
		allowed(l, fmt.Sprintf("junk-%d", i))
		if i%1000 == 0 {
			c.add(20 * time.Second) // 30k keys over 10 minutes: all still inside the window
		}
	}
	if allowed(l, "victim") {
		t.Fatal("victim's limit was reset by the flood")
	}
	if got := l.Len(); got < 30_001 {
		t.Fatalf("Len = %d, want all %d active keys kept", got, 30_001)
	}
}

func TestExpiredKeysAreDroppedWhileActiveOnesStay(t *testing.T) {
	c := newClock()
	period := 15 * time.Minute
	l := ratelimit.New(1, period, c.now)
	for i := 0; i < 20_000; i++ {
		allowed(l, fmt.Sprintf("old-%d", i))
	}
	c.add(period + time.Minute)
	allowed(l, "fresh") // over limit 1 below
	for i := 0; i < 100; i++ {
		allowed(l, fmt.Sprintf("new-%d", i))
	}
	c.add(period + time.Minute) // the old keys are now two windows old
	allowed(l, "late")
	if got := l.Len(); got > 102 {
		t.Fatalf("Len = %d after the old keys expired, want them dropped (at most 102 left)", got)
	}
	// Dropping expired keys gives a fresh window, exactly as if they had been kept.
	if !allowed(l, "old-1") {
		t.Fatal("expired key refused")
	}
}

// Past the cleanup size, each request used to scan every entry under the lock. With many
// keys still active nothing can be dropped, so the cost per request grew with the map.
// Compare the time for attempts on a small map with the same number on a large one.
func TestRequestCostDoesNotGrowWithActiveKeys(t *testing.T) {
	c := newClock()
	l := ratelimit.New(5, 15*time.Minute, c.now)
	const batch = 5_000
	timeBatch := func(prefix string) time.Duration {
		start := time.Now()
		for i := 0; i < batch; i++ {
			l.Allow(fmt.Sprintf("%s-%d", prefix, i))
		}
		return time.Since(start)
	}
	small := timeBatch("a") // 5k keys
	for i := 0; i < 15_000; i++ {
		l.Allow(fmt.Sprintf("fill-%d", i))
	}
	large := timeBatch("b") // 20k to 25k keys, all active
	if large > 20*small+20*time.Millisecond {
		t.Fatalf("%d attempts took %v with 20k active keys vs %v with few: cost grows with the map", batch, large, small)
	}
}

// Cleanup runs once per period. A window that began just before a cleanup must keep its
// count across it, and across the next one, until the window itself ends.
func TestWindowSpanningCleanupKeepsItsCount(t *testing.T) {
	c := newClock()
	period := 15 * time.Minute
	l := ratelimit.New(2, period, c.now)
	c.add(period - time.Minute)
	allowed(l, "k")
	allowed(l, "k")
	for _, step := range []time.Duration{2 * time.Minute, 5 * time.Minute, 6 * time.Minute} {
		c.add(step)
		allowed(l, "other") // let cleanup run
		if allowed(l, "k") {
			t.Fatalf("allowed %v after the window began: cleanup reset an active window", c.t.Sub(newClock().t)-(period-time.Minute))
		}
	}
	c.add(2 * time.Minute) // the window has now ended
	if !allowed(l, "k") {
		t.Fatal("refused after the window ended")
	}
}
