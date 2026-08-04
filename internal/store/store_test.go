package store

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/didi/lay/internal/auth"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "identity.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func TestBootstrapAdminCreateIdempotentAndRotate(t *testing.T) {
	s := testStore(t)
	hashOne, err := auth.HashPassword([]byte("first test password"))
	if err != nil {
		t.Fatal(err)
	}
	hashTwo, err := auth.HashPassword([]byte("second test password"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	for _, hash := range []string{hashOne, hashOne, hashTwo} {
		if err = s.BootstrapAdmin(ctx, "Admin", hash); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	var username, storedHash, role string
	if err = s.db.QueryRow(`SELECT COUNT(*), username, password_hash, role FROM users`).Scan(&count, &username, &storedHash, &role); err != nil {
		t.Fatal(err)
	}
	if count != 1 || username != "Admin" || storedHash != hashTwo || role != "admin" {
		t.Fatalf("count=%d username=%q role=%q hash updated=%v", count, username, role, storedHash == hashTwo)
	}
	if err = s.BootstrapAdmin(ctx, "admin", hashTwo); err != nil {
		t.Fatalf("case-insensitive lookup failed: %v", err)
	}
}

func TestBootstrapAdminRejectsInvalidState(t *testing.T) {
	for _, tc := range []struct {
		name       string
		role       string
		disabledAt sql.NullString
	}{
		{name: "non-admin", role: "user"},
		{name: "disabled", role: "admin", disabledAt: sql.NullString{String: "2025-01-01T00:00:00Z", Valid: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := testStore(t)
			hash, err := auth.HashPassword([]byte("test password"))
			if err != nil {
				t.Fatal(err)
			}
			_, err = s.db.Exec(`INSERT INTO users(username, password_hash, role, disabled_at, created_at, updated_at) VALUES('admin', ?, ?, ?, 'now', 'now')`, hash, tc.role, tc.disabledAt)
			if err != nil {
				t.Fatal(err)
			}
			if err = s.BootstrapAdmin(context.Background(), "admin", hash); err == nil {
				t.Fatal("expected bootstrap failure")
			}
		})
	}
}

func TestFindOwnedHostEnforcesOwnerAndRevocation(t *testing.T) {
	s := testStore(t)
	hash, err := auth.HashPassword([]byte("test password"))
	if err != nil {
		t.Fatal(err)
	}
	if err = s.BootstrapAdmin(context.Background(), "admin", hash); err != nil {
		t.Fatal(err)
	}
	var ownerID int64
	if err = s.db.QueryRow(`SELECT id FROM users WHERE username = 'admin'`).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	result, err := s.db.Exec(`INSERT INTO users(username, password_hash, role, created_at, updated_at) VALUES('other-owner', ?, 'user', 'now', 'now')`, hash)
	if err != nil {
		t.Fatal(err)
	}
	otherID, _ := result.LastInsertId()
	now := time.Now().Unix()
	if _, err = s.db.Exec(`INSERT INTO hosts(id, owner_user_id, display_name, created_at, updated_at) VALUES('host-owned', ?, 'Owned', ?, ?)`, ownerID, now, now); err != nil {
		t.Fatal(err)
	}
	if host, findErr := s.FindOwnedHost(context.Background(), ownerID, "host-owned"); findErr != nil || host.ID != "host-owned" {
		t.Fatalf("owned host=%+v err=%v", host, findErr)
	}
	if _, findErr := s.FindOwnedHost(context.Background(), otherID, "host-owned"); !errors.Is(findErr, ErrNotFound) {
		t.Fatalf("owner isolation err=%v", findErr)
	}
	if _, err = s.db.Exec(`UPDATE hosts SET revoked_at = ? WHERE id = 'host-owned'`, now); err != nil {
		t.Fatal(err)
	}
	if _, findErr := s.FindOwnedHost(context.Background(), ownerID, "host-owned"); !errors.Is(findErr, ErrNotFound) {
		t.Fatalf("revoked host err=%v", findErr)
	}
}

func TestBootstrapAdminRejectsMissingInNonEmptyDatabase(t *testing.T) {
	s := testStore(t)
	hash, err := auth.HashPassword([]byte("test password"))
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.db.Exec(`INSERT INTO users(username, password_hash, role, created_at, updated_at) VALUES('other', ?, 'admin', 'now', 'now')`, hash)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.BootstrapAdmin(context.Background(), "admin", hash); err == nil {
		t.Fatal("expected bootstrap failure")
	}
}
