// Package keyvault encrypts and decrypts digital key codes at rest.
//
// Codes are sealed with AES-256-GCM. Each code is bound to its database row id through GCM's
// "additional authenticated data", so a ciphertext copied onto a different key row will not decrypt.
// The 32-byte master key comes from the KEY_ENCRYPTION_KEY environment variable (base64).
package keyvault

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
)

var ErrDecrypt = errors.New("keyvault: cannot decrypt code")

type Vault struct {
	aead cipher.AEAD
}

// New builds a Vault from a base64-encoded 32-byte key.
func New(base64Key string) (*Vault, error) {
	key, err := base64.StdEncoding.DecodeString(base64Key)
	if err != nil {
		return nil, fmt.Errorf("keyvault: key is not valid base64: %w", err)
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("keyvault: key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Vault{aead: aead}, nil
}

// Seal encrypts code for the key row identified by keyID. Output is nonce || ciphertext.
func (v *Vault) Seal(keyID [16]byte, code string) ([]byte, error) {
	nonce := make([]byte, v.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return v.aead.Seal(nonce, nonce, []byte(code), keyID[:]), nil
}

// Open decrypts a value produced by Seal for the same keyID.
func (v *Vault) Open(keyID [16]byte, sealed []byte) (string, error) {
	n := v.aead.NonceSize()
	if len(sealed) < n {
		return "", ErrDecrypt
	}
	plain, err := v.aead.Open(nil, sealed[:n], sealed[n:], keyID[:])
	if err != nil {
		return "", ErrDecrypt
	}
	return string(plain), nil
}

// GenerateKey returns a new random base64 master key, for setting up an environment.
func GenerateKey() string {
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		panic(err)
	}
	return base64.StdEncoding.EncodeToString(k)
}
