package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/didi/lay/internal/auth"
	_ "modernc.org/sqlite"
)

var (
	ErrNotFound          = errors.New("not found")
	ErrConflict          = errors.New("conflict")
	ErrExpired           = errors.New("expired")
	ErrInvalidState      = errors.New("invalid state")
	ErrInvalidCredential = errors.New("invalid credentials")
)

const schema = `
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    disabled_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS account_sessions_user_id_idx ON account_sessions(user_id);
CREATE TABLE IF NOT EXISTS hosts (
    id TEXT PRIMARY KEY,
    owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    os TEXT NOT NULL DEFAULT '',
    arch TEXT NOT NULL DEFAULT '',
    hostname TEXT NOT NULL DEFAULT '',
    connector_version TEXT NOT NULL DEFAULT '',
    pi_version TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS hosts_owner_user_id_idx ON hosts(owner_user_id);
CREATE TABLE IF NOT EXISTS host_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    credential_hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS host_credentials_host_id_idx ON host_credentials(host_id);
CREATE TABLE IF NOT EXISTS device_authorizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_code_hash BLOB NOT NULL UNIQUE,
    user_code_hash BLOB NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'issued', 'acknowledged', 'expired')),
    requested_name TEXT NOT NULL DEFAULT '',
    os TEXT NOT NULL DEFAULT '',
    arch TEXT NOT NULL DEFAULT '',
    hostname TEXT NOT NULL DEFAULT '',
    connector_version TEXT NOT NULL DEFAULT '',
    pi_version TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    approved_at INTEGER,
    approved_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    issued_at INTEGER,
    issued_host_id TEXT REFERENCES hosts(id) ON DELETE SET NULL,
    credential_envelope BLOB,
    acknowledged_at INTEGER
);
CREATE INDEX IF NOT EXISTS device_authorizations_expires_at_idx ON device_authorizations(expires_at);
`

type Store struct {
	db *sql.DB
}

type User struct {
	ID       int64
	Username string
	Role     string
}

type AccountSession struct {
	ID         int64
	User       User
	CreatedAt  int64
	ExpiresAt  int64
	LastSeenAt int64
	RevokedAt  *int64
}

type Host struct {
	ID               string
	OwnerUserID      int64
	DisplayName      string
	OS               string
	Arch             string
	Hostname         string
	ConnectorVersion string
	PiVersion        string
	CreatedAt        int64
	UpdatedAt        int64
	LastSeenAt       *int64
	RevokedAt        *int64
}

type HostCredential struct {
	ID         int64
	Host       Host
	CreatedAt  int64
	LastUsedAt *int64
}

type DeviceAuthorizationStatus string

const (
	DevicePending      DeviceAuthorizationStatus = "pending"
	DeviceApproved     DeviceAuthorizationStatus = "approved"
	DeviceIssued       DeviceAuthorizationStatus = "issued"
	DeviceAcknowledged DeviceAuthorizationStatus = "acknowledged"
	DeviceExpired      DeviceAuthorizationStatus = "expired"
)

type DeviceAuthorization struct {
	ID                 int64
	Status             DeviceAuthorizationStatus
	RequestedName      string
	OS                 string
	Arch               string
	Hostname           string
	ConnectorVersion   string
	PiVersion          string
	CreatedAt          int64
	ExpiresAt          int64
	ApprovedAt         *int64
	ApprovedUserID     *int64
	IssuedAt           *int64
	IssuedHostID       *string
	CredentialEnvelope []byte
	AcknowledgedAt     *int64
}

type CreateDeviceAuthorizationParams struct {
	DeviceCodeHash   []byte
	UserCodeHash     []byte
	RequestedName    string
	OS               string
	Arch             string
	Hostname         string
	ConnectorVersion string
	PiVersion        string
	CreatedAt        int64
	ExpiresAt        int64
}

type DeviceIssuance struct {
	HostID             string
	CredentialHash     []byte
	CredentialEnvelope []byte
	IssuedAt           int64
}

func Open(path string) (*Store, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("database path is required")
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open identity database: %w", err)
	}
	db.SetMaxOpenConns(1)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err = db.ExecContext(ctx, "PRAGMA foreign_keys = ON"); err != nil {
		db.Close()
		return nil, fmt.Errorf("configure identity database: %w", err)
	}
	if _, err = db.ExecContext(ctx, schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("initialize identity database: %w", err)
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }
func (s *Store) BootstrapAdmin(ctx context.Context, username, passwordHash string) error {
	username = strings.TrimSpace(username)
	if username == "" || passwordHash == "" {
		return errors.New("bootstrap admin username and password hash are required")
	}
	if _, err := auth.VerifyPassword([]byte("bootstrap-validation-only"), passwordHash); err != nil {
		return errors.New("invalid bootstrap admin password hash")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin bootstrap: %w", err)
	}
	defer tx.Rollback()
	var id int64
	var currentHash, role string
	var disabledAt sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT id, password_hash, role, disabled_at FROM users WHERE username = ?`, username).Scan(&id, &currentHash, &role, &disabledAt)
	now := time.Now().UTC().Format(time.RFC3339Nano)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		var count int
		if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
			return fmt.Errorf("count users: %w", err)
		}
		if count != 0 {
			return errors.New("bootstrap admin does not exist in non-empty identity database")
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO users(username, password_hash, role, created_at, updated_at) VALUES(?, ?, 'admin', ?, ?)`, username, passwordHash, now, now); err != nil {
			return fmt.Errorf("create bootstrap admin: %w", err)
		}
	case err != nil:
		return fmt.Errorf("read bootstrap admin: %w", err)
	case role != "admin":
		return errors.New("bootstrap user role is not admin")
	case disabledAt.Valid:
		return errors.New("bootstrap admin is disabled")
	case currentHash != passwordHash:
		if _, err = tx.ExecContext(ctx, `UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, passwordHash, now, id); err != nil {
			return fmt.Errorf("update bootstrap admin: %w", err)
		}
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit bootstrap: %w", err)
	}
	return nil
}

// AuthenticateUser deliberately performs the Argon2 calculation after the SQL
// query has finished, so password verification never holds a database transaction.
func (s *Store) AuthenticateUser(ctx context.Context, username string, password []byte) (User, error) {
	var user User
	var passwordHash string
	var disabledAt sql.NullString
	err := s.db.QueryRowContext(ctx, `SELECT id, username, role, password_hash, disabled_at FROM users WHERE username = ?`, strings.TrimSpace(username)).Scan(&user.ID, &user.Username, &user.Role, &passwordHash, &disabledAt)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrInvalidCredential
	}
	if err != nil {
		return User{}, fmt.Errorf("find user: %w", err)
	}
	if disabledAt.Valid {
		return User{}, ErrInvalidCredential
	}
	valid, err := auth.VerifyPassword(password, passwordHash)
	if err != nil || !valid {
		return User{}, ErrInvalidCredential
	}
	return user, nil
}

func (s *Store) CreateAccountSession(ctx context.Context, userID int64, tokenHash []byte, createdAt, expiresAt int64) (AccountSession, error) {
	if userID <= 0 || len(tokenHash) == 0 || createdAt <= 0 || expiresAt <= createdAt {
		return AccountSession{}, errors.New("invalid account session")
	}
	result, err := s.db.ExecContext(ctx, `INSERT INTO account_sessions(user_id, token_hash, created_at, expires_at, last_seen_at)
		SELECT id, ?, ?, ?, ? FROM users WHERE id = ? AND disabled_at IS NULL`, tokenHash, createdAt, expiresAt, createdAt, userID)
	if err != nil {
		return AccountSession{}, mapConstraint(err, "create account session")
	}
	id, _ := result.LastInsertId()
	if affected, _ := result.RowsAffected(); affected != 1 {
		return AccountSession{}, ErrNotFound
	}
	return s.findAccountSessionByID(ctx, id, createdAt)
}

func (s *Store) FindAccountSession(ctx context.Context, tokenHash []byte, now int64) (AccountSession, error) {
	if len(tokenHash) == 0 || now <= 0 {
		return AccountSession{}, ErrNotFound
	}
	var session AccountSession
	var revoked sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT s.id, u.id, u.username, u.role, s.created_at, s.expires_at, s.last_seen_at, s.revoked_at
		FROM account_sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.disabled_at IS NULL`, tokenHash, now).
		Scan(&session.ID, &session.User.ID, &session.User.Username, &session.User.Role, &session.CreatedAt, &session.ExpiresAt, &session.LastSeenAt, &revoked)
	if errors.Is(err, sql.ErrNoRows) {
		return AccountSession{}, ErrNotFound
	}
	if err != nil {
		return AccountSession{}, fmt.Errorf("find account session: %w", err)
	}
	session.RevokedAt = int64Ptr(revoked)
	return session, nil
}

func (s *Store) findAccountSessionByID(ctx context.Context, id, now int64) (AccountSession, error) {
	var session AccountSession
	var revoked sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT s.id, u.id, u.username, u.role, s.created_at, s.expires_at, s.last_seen_at, s.revoked_at
		FROM account_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`, id, now).
		Scan(&session.ID, &session.User.ID, &session.User.Username, &session.User.Role, &session.CreatedAt, &session.ExpiresAt, &session.LastSeenAt, &revoked)
	if errors.Is(err, sql.ErrNoRows) {
		return AccountSession{}, ErrNotFound
	}
	if err != nil {
		return AccountSession{}, fmt.Errorf("read account session: %w", err)
	}
	session.RevokedAt = int64Ptr(revoked)
	return session, nil
}

func (s *Store) RevokeAccountSession(ctx context.Context, tokenHash []byte, revokedAt int64) error {
	result, err := s.db.ExecContext(ctx, `UPDATE account_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`, revokedAt, tokenHash)
	if err != nil {
		return fmt.Errorf("revoke account session: %w", err)
	}
	return requireAffected(result)
}

func (s *Store) CreateDeviceAuthorization(ctx context.Context, params CreateDeviceAuthorizationParams) (DeviceAuthorization, error) {
	if len(params.DeviceCodeHash) == 0 || len(params.UserCodeHash) == 0 || params.CreatedAt <= 0 || params.ExpiresAt <= params.CreatedAt {
		return DeviceAuthorization{}, errors.New("invalid device authorization")
	}
	result, err := s.db.ExecContext(ctx, `INSERT INTO device_authorizations(
		device_code_hash, user_code_hash, status, requested_name, os, arch, hostname, connector_version, pi_version, created_at, expires_at)
		VALUES(?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`, params.DeviceCodeHash, params.UserCodeHash, params.RequestedName,
		params.OS, params.Arch, params.Hostname, params.ConnectorVersion, params.PiVersion, params.CreatedAt, params.ExpiresAt)
	if err != nil {
		return DeviceAuthorization{}, mapConstraint(err, "create device authorization")
	}
	id, _ := result.LastInsertId()
	return s.findDeviceAuthorizationByID(ctx, id)
}

// FindDeviceAuthorization resolves the HMAC hash of the short user code. The
// caller must separately authenticate the approving account.
func (s *Store) FindDeviceAuthorization(ctx context.Context, userCodeHash []byte, now int64) (DeviceAuthorization, error) {
	if err := s.expireDeviceAuthorization(ctx, `user_code_hash = ?`, userCodeHash, now); err != nil {
		return DeviceAuthorization{}, err
	}
	return s.findDeviceAuthorization(ctx, `user_code_hash = ?`, userCodeHash)
}

func (s *Store) ApproveDeviceAuthorization(ctx context.Context, userID int64, userCodeHash []byte, approvedAt int64) (DeviceAuthorization, error) {
	result, err := s.db.ExecContext(ctx, `UPDATE device_authorizations SET status = 'approved', approved_user_id = ?, approved_at = ?
		WHERE user_code_hash = ? AND status = 'pending' AND expires_at > ?
		AND EXISTS (SELECT 1 FROM users WHERE id = ? AND disabled_at IS NULL)`, userID, approvedAt, userCodeHash, approvedAt, userID)
	if err != nil {
		return DeviceAuthorization{}, fmt.Errorf("approve device authorization: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected != 1 {
		if authorization, findErr := s.findDeviceAuthorization(ctx, `user_code_hash = ?`, userCodeHash); findErr == nil && authorization.ExpiresAt <= approvedAt {
			_, _ = s.db.ExecContext(ctx, `UPDATE device_authorizations SET status = 'expired' WHERE id = ? AND status = 'pending'`, authorization.ID)
			return DeviceAuthorization{}, ErrExpired
		}
		return DeviceAuthorization{}, ErrInvalidState
	}
	return s.findDeviceAuthorization(ctx, `user_code_hash = ?`, userCodeHash)
}

// PollDeviceAuthorization atomically issues a Host when the authorization is
// approved. Repeated polls after issuance return the same credential envelope
// until AckDeviceAuthorization succeeds, making a lost HTTP response retryable.
func (s *Store) PollDeviceAuthorization(ctx context.Context, deviceCodeHash []byte, now int64, issuance *DeviceIssuance) (DeviceAuthorization, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return DeviceAuthorization{}, fmt.Errorf("begin device poll: %w", err)
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `UPDATE device_authorizations SET status = 'expired'
		WHERE device_code_hash = ? AND status IN ('pending', 'approved') AND expires_at <= ?`, deviceCodeHash, now); err != nil {
		return DeviceAuthorization{}, fmt.Errorf("expire device authorization: %w", err)
	}
	authorization, err := findDeviceAuthorizationQuery(ctx, tx, `device_code_hash = ?`, deviceCodeHash)
	if err != nil {
		return DeviceAuthorization{}, err
	}
	if authorization.Status == DeviceExpired {
		if err = tx.Commit(); err != nil {
			return DeviceAuthorization{}, fmt.Errorf("commit expired device poll: %w", err)
		}
		return DeviceAuthorization{}, ErrExpired
	}
	if authorization.Status == DeviceApproved && issuance != nil {
		if strings.TrimSpace(issuance.HostID) == "" || len(issuance.CredentialHash) == 0 || len(issuance.CredentialEnvelope) == 0 || issuance.IssuedAt <= 0 {
			return DeviceAuthorization{}, errors.New("invalid device issuance")
		}
		if authorization.ApprovedUserID == nil {
			return DeviceAuthorization{}, ErrInvalidState
		}
		displayName := strings.TrimSpace(authorization.RequestedName)
		if displayName == "" {
			displayName = authorization.Hostname
		}
		if displayName == "" {
			displayName = "Host"
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO hosts(id, owner_user_id, display_name, os, arch, hostname, connector_version, pi_version, created_at, updated_at)
			VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, issuance.HostID, *authorization.ApprovedUserID, displayName, authorization.OS,
			authorization.Arch, authorization.Hostname, authorization.ConnectorVersion, authorization.PiVersion, issuance.IssuedAt, issuance.IssuedAt)
		if err != nil {
			return DeviceAuthorization{}, mapConstraint(err, "issue host")
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO host_credentials(host_id, credential_hash, created_at) VALUES(?, ?, ?)`, issuance.HostID, issuance.CredentialHash, issuance.IssuedAt)
		if err != nil {
			return DeviceAuthorization{}, mapConstraint(err, "issue host credential")
		}
		result, updateErr := tx.ExecContext(ctx, `UPDATE device_authorizations SET status = 'issued', issued_at = ?, issued_host_id = ?, credential_envelope = ?
			WHERE id = ? AND status = 'approved' AND expires_at > ?`, issuance.IssuedAt, issuance.HostID, issuance.CredentialEnvelope, authorization.ID, now)
		if updateErr != nil {
			return DeviceAuthorization{}, fmt.Errorf("issue device authorization: %w", updateErr)
		}
		if affected, _ := result.RowsAffected(); affected != 1 {
			return DeviceAuthorization{}, ErrInvalidState
		}
		authorization, err = findDeviceAuthorizationQuery(ctx, tx, `id = ?`, authorization.ID)
		if err != nil {
			return DeviceAuthorization{}, err
		}
	}
	if err = tx.Commit(); err != nil {
		return DeviceAuthorization{}, fmt.Errorf("commit device poll: %w", err)
	}
	return authorization, nil
}

func (s *Store) AckDeviceAuthorization(ctx context.Context, deviceCodeHash []byte, acknowledgedAt int64) error {
	result, err := s.db.ExecContext(ctx, `UPDATE device_authorizations
		SET status = 'acknowledged', acknowledged_at = ?, credential_envelope = NULL
		WHERE device_code_hash = ? AND status = 'issued'`, acknowledgedAt, deviceCodeHash)
	if err != nil {
		return fmt.Errorf("acknowledge device authorization: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 1 {
		return nil
	}
	var status string
	if err = s.db.QueryRowContext(ctx, `SELECT status FROM device_authorizations WHERE device_code_hash = ?`, deviceCodeHash).Scan(&status); errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("read acknowledged device authorization: %w", err)
	}
	if DeviceAuthorizationStatus(status) == DeviceAcknowledged {
		return nil
	}
	return ErrInvalidState
}

func (s *Store) ListHosts(ctx context.Context, ownerUserID int64) ([]Host, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, owner_user_id, display_name, os, arch, hostname, connector_version, pi_version,
		created_at, updated_at, last_seen_at, revoked_at FROM hosts
		WHERE owner_user_id = ? AND revoked_at IS NULL ORDER BY created_at, id`, ownerUserID)
	if err != nil {
		return nil, fmt.Errorf("list hosts: %w", err)
	}
	defer rows.Close()
	var hosts []Host
	for rows.Next() {
		host, scanErr := scanHost(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan host: %w", scanErr)
		}
		hosts = append(hosts, host)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("list hosts: %w", err)
	}
	return hosts, nil
}

func (s *Store) FindOwnedHost(ctx context.Context, ownerUserID int64, hostID string) (Host, error) {
	row := s.db.QueryRowContext(ctx, `SELECT id, owner_user_id, display_name, os, arch, hostname, connector_version, pi_version,
		created_at, updated_at, last_seen_at, revoked_at FROM hosts
		WHERE id = ? AND owner_user_id = ? AND revoked_at IS NULL`, hostID, ownerUserID)
	host, err := scanHost(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Host{}, ErrNotFound
	}
	if err != nil {
		return Host{}, fmt.Errorf("find owned host: %w", err)
	}
	return host, nil
}

func (s *Store) RenameHost(ctx context.Context, ownerUserID int64, hostID, displayName string, updatedAt int64) error {
	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		return errors.New("host display name is required")
	}
	result, err := s.db.ExecContext(ctx, `UPDATE hosts SET display_name = ?, updated_at = ?
		WHERE id = ? AND owner_user_id = ? AND revoked_at IS NULL`, displayName, updatedAt, hostID, ownerUserID)
	if err != nil {
		return fmt.Errorf("rename host: %w", err)
	}
	return requireAffected(result)
}

func (s *Store) RevokeHost(ctx context.Context, ownerUserID int64, hostID string, revokedAt int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin host revoke: %w", err)
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `UPDATE hosts SET revoked_at = ?, updated_at = ?
		WHERE id = ? AND owner_user_id = ? AND revoked_at IS NULL`, revokedAt, revokedAt, hostID, ownerUserID)
	if err != nil {
		return fmt.Errorf("revoke host: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected != 1 {
		return ErrNotFound
	}
	if _, err = tx.ExecContext(ctx, `UPDATE host_credentials SET revoked_at = ? WHERE host_id = ? AND revoked_at IS NULL`, revokedAt, hostID); err != nil {
		return fmt.Errorf("revoke host credentials: %w", err)
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit host revoke: %w", err)
	}
	return nil
}

func (s *Store) FindHostCredential(ctx context.Context, credentialHash []byte) (HostCredential, error) {
	var credential HostCredential
	var hostLastSeen, hostRevoked, credentialLastUsed sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT c.id, h.id, h.owner_user_id, h.display_name, h.os, h.arch, h.hostname, h.connector_version, h.pi_version,
		h.created_at, h.updated_at, h.last_seen_at, h.revoked_at, c.created_at, c.last_used_at
		FROM host_credentials c JOIN hosts h ON h.id = c.host_id
		WHERE c.credential_hash = ? AND c.revoked_at IS NULL AND h.revoked_at IS NULL`, credentialHash).
		Scan(&credential.ID, &credential.Host.ID, &credential.Host.OwnerUserID, &credential.Host.DisplayName, &credential.Host.OS,
			&credential.Host.Arch, &credential.Host.Hostname, &credential.Host.ConnectorVersion, &credential.Host.PiVersion,
			&credential.Host.CreatedAt, &credential.Host.UpdatedAt, &hostLastSeen, &hostRevoked, &credential.CreatedAt, &credentialLastUsed)
	if errors.Is(err, sql.ErrNoRows) {
		return HostCredential{}, ErrNotFound
	}
	if err != nil {
		return HostCredential{}, fmt.Errorf("find host credential: %w", err)
	}
	credential.Host.LastSeenAt = int64Ptr(hostLastSeen)
	credential.Host.RevokedAt = int64Ptr(hostRevoked)
	credential.LastUsedAt = int64Ptr(credentialLastUsed)
	return credential, nil
}

func (s *Store) TouchHostCredential(ctx context.Context, credentialHash []byte, seenAt int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin host credential touch: %w", err)
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `UPDATE host_credentials SET last_used_at = ?
		WHERE credential_hash = ? AND revoked_at IS NULL
		AND EXISTS (SELECT 1 FROM hosts WHERE hosts.id = host_credentials.host_id AND hosts.revoked_at IS NULL)`, seenAt, credentialHash)
	if err != nil {
		return fmt.Errorf("touch host credential: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected != 1 {
		return ErrNotFound
	}
	result, err = tx.ExecContext(ctx, `UPDATE hosts SET last_seen_at = ?, updated_at = ? WHERE id = (
		SELECT host_id FROM host_credentials WHERE credential_hash = ?) AND revoked_at IS NULL`, seenAt, seenAt, credentialHash)
	if err != nil {
		return fmt.Errorf("touch host: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected != 1 {
		return ErrNotFound
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit host credential touch: %w", err)
	}
	return nil
}

func (s *Store) expireDeviceAuthorization(ctx context.Context, predicate string, value []byte, now int64) error {
	query := `UPDATE device_authorizations SET status = 'expired' WHERE ` + predicate + ` AND status IN ('pending', 'approved') AND expires_at <= ?`
	if _, err := s.db.ExecContext(ctx, query, value, now); err != nil {
		return fmt.Errorf("expire device authorization: %w", err)
	}
	return nil
}

func (s *Store) findDeviceAuthorizationByID(ctx context.Context, id int64) (DeviceAuthorization, error) {
	return s.findDeviceAuthorization(ctx, `id = ?`, id)
}

func (s *Store) findDeviceAuthorization(ctx context.Context, predicate string, value any) (DeviceAuthorization, error) {
	return findDeviceAuthorizationQuery(ctx, s.db, predicate, value)
}

type queryRower interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func findDeviceAuthorizationQuery(ctx context.Context, q queryRower, predicate string, value any) (DeviceAuthorization, error) {
	var authorization DeviceAuthorization
	var status string
	var approvedAt, approvedUserID, issuedAt, acknowledgedAt sql.NullInt64
	var issuedHostID sql.NullString
	err := q.QueryRowContext(ctx, `SELECT id, status, requested_name, os, arch, hostname, connector_version, pi_version, created_at, expires_at,
		approved_at, approved_user_id, issued_at, issued_host_id, credential_envelope, acknowledged_at
		FROM device_authorizations WHERE `+predicate, value).Scan(&authorization.ID, &status, &authorization.RequestedName, &authorization.OS,
		&authorization.Arch, &authorization.Hostname, &authorization.ConnectorVersion, &authorization.PiVersion,
		&authorization.CreatedAt, &authorization.ExpiresAt, &approvedAt, &approvedUserID, &issuedAt, &issuedHostID,
		&authorization.CredentialEnvelope, &acknowledgedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return DeviceAuthorization{}, ErrNotFound
	}
	if err != nil {
		return DeviceAuthorization{}, fmt.Errorf("find device authorization: %w", err)
	}
	authorization.Status = DeviceAuthorizationStatus(status)
	authorization.ApprovedAt = int64Ptr(approvedAt)
	authorization.ApprovedUserID = int64Ptr(approvedUserID)
	authorization.IssuedAt = int64Ptr(issuedAt)
	authorization.IssuedHostID = stringPtr(issuedHostID)
	authorization.AcknowledgedAt = int64Ptr(acknowledgedAt)
	return authorization, nil
}

type hostScanner interface {
	Scan(...any) error
}

func scanHost(scanner hostScanner) (Host, error) {
	var host Host
	var lastSeen, revoked sql.NullInt64
	err := scanner.Scan(&host.ID, &host.OwnerUserID, &host.DisplayName, &host.OS, &host.Arch, &host.Hostname,
		&host.ConnectorVersion, &host.PiVersion, &host.CreatedAt, &host.UpdatedAt, &lastSeen, &revoked)
	host.LastSeenAt = int64Ptr(lastSeen)
	host.RevokedAt = int64Ptr(revoked)
	return host, err
}

func requireAffected(result sql.Result) error {
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected != 1 {
		return ErrNotFound
	}
	return nil
}

func mapConstraint(err error, operation string) error {
	if strings.Contains(strings.ToLower(err.Error()), "constraint") {
		return fmt.Errorf("%s: %w", operation, ErrConflict)
	}
	return fmt.Errorf("%s: %w", operation, err)
}

func int64Ptr(value sql.NullInt64) *int64 {
	if !value.Valid {
		return nil
	}
	result := value.Int64
	return &result
}

func stringPtr(value sql.NullString) *string {
	if !value.Valid {
		return nil
	}
	result := value.String
	return &result
}
