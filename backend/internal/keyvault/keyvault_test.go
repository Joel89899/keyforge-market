package keyvault

import (
	"bytes"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func mustVault(t *testing.T) *Vault {
	t.Helper()
	v, err := New(GenerateKey())
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// Proves a sealed code decrypts back to the original and the plaintext is not visible in storage.
func TestSealOpenRoundTrip(t *testing.T) {
	v := mustVault(t)
	id := uuid.New()
	code := "ABCDE-FGHIJ-KLMNO"
	sealed, err := v.Seal(id, code)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte(code)) {
		t.Fatal("ciphertext contains the plaintext code")
	}
	got, err := v.Open(id, sealed)
	if err != nil || got != code {
		t.Fatalf("Open = %q, %v; want %q", got, err, code)
	}
}

// Proves the same code encrypts differently each time (random nonce), so equal codes are not linkable.
func TestSealUsesFreshNonce(t *testing.T) {
	v := mustVault(t)
	id := uuid.New()
	a, _ := v.Seal(id, "SAME")
	b, _ := v.Seal(id, "SAME")
	if bytes.Equal(a, b) {
		t.Fatal("two seals of the same code are identical")
	}
}

// Proves a ciphertext moved to another key row, altered, or opened with another master key fails.
func TestOpenRejectsWrongRowTamperingAndWrongKey(t *testing.T) {
	v := mustVault(t)
	id := uuid.New()
	sealed, _ := v.Seal(id, "ABCDE-FGHIJ-KLMNO")

	if _, err := v.Open(uuid.New(), sealed); err == nil {
		t.Error("ciphertext opened under a different key row id")
	}
	tampered := bytes.Clone(sealed)
	tampered[len(tampered)-1] ^= 1
	if _, err := v.Open(id, tampered); err == nil {
		t.Error("tampered ciphertext opened")
	}
	if _, err := mustVault(t).Open(id, sealed); err == nil {
		t.Error("ciphertext opened with a different master key")
	}
	if _, err := v.Open(id, []byte("short")); err == nil {
		t.Error("truncated input opened")
	}
}

func TestNewRejectsBadKeys(t *testing.T) {
	for _, k := range []string{"", "not base64!", "c2hvcnQ=", strings.Repeat("A", 60)} {
		if _, err := New(k); err == nil {
			t.Errorf("New(%q) accepted an invalid key", k)
		}
	}
}
