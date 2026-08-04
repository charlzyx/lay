package auth

import (
	"bytes"
	"strings"
	"testing"
)

func TestTokensCodesAndHashes(t *testing.T) {
	for prefix, create := range map[string]func() (string, error){"lay_s1_": NewSessionToken, "lay_h1_": NewHostToken, "lay_d1_": NewDeviceToken} {
		first, err := create()
		if err != nil || !strings.HasPrefix(first, prefix) || len(first) < len(prefix)+40 {
			t.Fatalf("token prefix=%q token=%q err=%v", prefix, first, err)
		}
		second, _ := create()
		if first == second || bytes.Equal(TokenHash(first), TokenHash(second)) {
			t.Fatal("tokens must be unique")
		}
	}
	code, err := NewUserCode()
	if err != nil || len(code) != 9 || code[4] != '-' {
		t.Fatalf("code=%q err=%v", code, err)
	}
	normalized, err := NormalizeUserCode(strings.ToLower(strings.ReplaceAll(code, "-", " ")))
	if err != nil || normalized != code {
		t.Fatalf("normalized=%q err=%v", normalized, err)
	}
	first, _ := UserCodeHash(code)
	second, _ := UserCodeHash(strings.ReplaceAll(strings.ToLower(code), "-", ""))
	if !bytes.Equal(first, second) {
		t.Fatal("normalized code hashes differ")
	}
	if _, err = NormalizeUserCode("OOOO-1111"); err == nil {
		t.Fatal("ambiguous code accepted")
	}
}

func TestHostCredentialEnvelope(t *testing.T) {
	deviceToken, _ := NewDeviceToken()
	hostToken, _ := NewHostToken()
	want := HostCredentialEnvelope{HostID: "host-1", MachineToken: hostToken}
	envelope, err := SealHostCredential(deviceToken, want)
	if err != nil {
		t.Fatal(err)
	}
	got, err := OpenHostCredential(deviceToken, envelope)
	if err != nil || got != want {
		t.Fatalf("got=%+v err=%v", got, err)
	}
	other, _ := NewDeviceToken()
	if _, err = OpenHostCredential(other, envelope); err == nil {
		t.Fatal("wrong device token decrypted envelope")
	}
	envelope[len(envelope)-1] ^= 1
	if _, err = OpenHostCredential(deviceToken, envelope); err == nil {
		t.Fatal("tampered envelope accepted")
	}
}
