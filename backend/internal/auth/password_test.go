package auth

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Seam: HashPassword and VerifyPassword, with the argon2 function replaced by a stand-in that
// records how many hashes run at once (the real one would need 19 MiB each and real CPU time).
// Proves no more than four password hashes run at the same time however many sign-ins arrive
// together, which bounds hashing memory at about 76 MiB, while four still run in parallel.
func TestPasswordHashingRunsAtMostFourAtOnce(t *testing.T) {
	stored, err := HashPassword("a password to verify") // real hash, made before the swap
	if err != nil {
		t.Fatal(err)
	}

	var running, peak atomic.Int32
	real := argon2IDKey
	argon2IDKey = func(_, _ []byte, _, _ uint32, _ uint8, keyLen uint32) []byte {
		n := running.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
		running.Add(-1)
		return make([]byte, keyLen)
	}
	t.Cleanup(func() { argon2IDKey = real })

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(2)
		go func() { defer wg.Done(); _, _ = HashPassword("concurrent sign-up") }()
		go func() { defer wg.Done(); _, _ = VerifyPassword("concurrent sign-in", stored) }()
	}
	wg.Wait()
	if got := peak.Load(); got != 4 {
		t.Fatalf("peak concurrent hashes = %d, want exactly 4", got)
	}
}

// Proves a stored hash with oversized parameters (for example a tampered row asking for 10 GiB)
// is rejected before any hashing starts.
func TestVerifyRefusesOversizedParameters(t *testing.T) {
	called := false
	real := argon2IDKey
	argon2IDKey = func(_, _ []byte, _, _ uint32, _ uint8, keyLen uint32) []byte {
		called = true
		return make([]byte, keyLen)
	}
	t.Cleanup(func() { argon2IDKey = real })

	huge := "$argon2id$v=19$m=10485760,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g"
	if ok, err := VerifyPassword("anything", huge); ok || err == nil || called {
		t.Fatalf("ok=%v err=%v hashed=%v; want rejected without hashing", ok, err, called)
	}
}
