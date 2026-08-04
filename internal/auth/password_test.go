package auth

import (
	"strings"
	"testing"
)

func TestPasswordHashAndVerify(t *testing.T) {
	hash, err := HashPassword([]byte("correct horse battery staple"))
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := VerifyPassword([]byte("correct horse battery staple"), hash); err != nil || !ok {
		t.Fatalf("correct password: ok=%v err=%v", ok, err)
	}
	if ok, err := VerifyPassword([]byte("wrong"), hash); err != nil || ok {
		t.Fatalf("wrong password: ok=%v err=%v", ok, err)
	}
}

func TestPasswordRejectsInvalidHashes(t *testing.T) {
	for _, hash := range []string{"", "not-phc", "$argon2i$v=19$m=65536,t=3,p=2$c2FsdHNhbHQ$YWJjZGVmZ2hpamtsbW5vcA", strings.Repeat("x", maxPasswordHash+1)} {
		if ok, err := VerifyPassword([]byte("password"), hash); err == nil || ok {
			t.Fatalf("hash %q: ok=%v err=%v", hash, ok, err)
		}
	}
}

func TestPasswordRejectsUnsafeParameters(t *testing.T) {
	for _, hash := range []string{
		"$argon2id$v=19$m=65535,t=3,p=2$MTIzNDU2Nzg$MTIzNDU2Nzg5MDEyMzQ1Ng",
		"$argon2id$v=19$m=131073,t=3,p=2$MTIzNDU2Nzg$MTIzNDU2Nzg5MDEyMzQ1Ng",
		"$argon2id$v=19$m=65536,t=2,p=2$MTIzNDU2Nzg$MTIzNDU2Nzg5MDEyMzQ1Ng",
		"$argon2id$v=19$m=65536,t=6,p=2$MTIzNDU2Nzg$MTIzNDU2Nzg5MDEyMzQ1Ng",
		"$argon2id$v=19$m=65536,t=3,p=1$MTIzNDU2Nzg$MTIzNDU2Nzg5MDEyMzQ1Ng",
		"$argon2id$v=19$m=65536,t=3,p=5$MTIzNDU2Nzg$MTIzNDU2Nzg5MDEyMzQ1Ng",
	} {
		if ok, err := VerifyPassword([]byte("password"), hash); err == nil || ok {
			t.Fatalf("hash %q: ok=%v err=%v", hash, ok, err)
		}
	}
}
