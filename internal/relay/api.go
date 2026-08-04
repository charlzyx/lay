package relay

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/didi/lay/internal/auth"
	"github.com/didi/lay/internal/store"
)

const apiBodyLimit = 8 * 1024

type apiRateLimiter struct {
	mu      sync.Mutex
	entries map[string]rateEntry
	max     int
}
type rateEntry struct {
	Window int64
	Count  int
}

func newAPIRateLimiter(max int) *apiRateLimiter {
	return &apiRateLimiter{entries: make(map[string]rateEntry), max: max}
}
func (l *apiRateLimiter) allow(key string, limit int, now time.Time) bool {
	window := now.Unix() / 60
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.entries) >= l.max {
		for entryKey, entry := range l.entries {
			if entry.Window < window {
				delete(l.entries, entryKey)
			}
		}
		if len(l.entries) >= l.max {
			return false
		}
	}
	entry := l.entries[key]
	if entry.Window != window {
		entry = rateEntry{Window: window}
	}
	entry.Count++
	l.entries[key] = entry
	return entry.Count <= limit
}

type apiError struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

func apiJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Pragma", "no-cache")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func apiFail(w http.ResponseWriter, status int, code, message string) {
	apiJSON(w, status, apiError{Error: code, Message: message})
}

func decodeAPI(w http.ResponseWriter, req *http.Request, value any) bool {
	req.Body = http.MaxBytesReader(w, req.Body, apiBodyLimit)
	decoder := json.NewDecoder(req.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		apiFail(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid JSON body")
		return false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		apiFail(w, http.StatusBadRequest, "INVALID_REQUEST", "one JSON object is required")
		return false
	}
	return true
}

func (r *Relay) guardAPI(w http.ResponseWriter, req *http.Request, method string) bool {
	if r.store == nil {
		apiFail(w, http.StatusNotFound, "FEATURE_DISABLED", "identity API is not configured")
		return false
	}
	if req.Method != method {
		w.Header().Set("Allow", method)
		apiFail(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return false
	}
	return true
}
func requestIP(req *http.Request) string {
	host, _, err := net.SplitHostPort(req.RemoteAddr)
	if err != nil {
		return req.RemoteAddr
	}
	return host
}

func (r *Relay) account(req *http.Request) (store.AccountSession, error) {
	token, ok := auth.Bearer(req.Header.Get("Authorization"))
	if !ok || !strings.HasPrefix(token, "lay_s1_") {
		return store.AccountSession{}, store.ErrNotFound
	}
	return r.store.FindAccountSession(req.Context(), auth.TokenHash(token), time.Now().Unix())
}

func (r *Relay) authLogin(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodPost) {
		return
	}
	if !r.apiLimiter.allow("login:"+requestIP(req), 10, time.Now()) {
		apiFail(w, http.StatusTooManyRequests, "RATE_LIMITED", "try again later")
		return
	}
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decodeAPI(w, req, &input) {
		return
	}
	if strings.TrimSpace(input.Username) == "" || len(input.Password) == 0 || len(input.Password) > 1024 {
		apiFail(w, http.StatusBadRequest, "INVALID_REQUEST", "username and password are required")
		return
	}
	user, err := r.store.AuthenticateUser(req.Context(), input.Username, []byte(input.Password))
	if err != nil {
		apiFail(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid username or password")
		return
	}
	token, err := auth.NewSessionToken()
	if err != nil {
		apiFail(w, 500, "INTERNAL", "could not create session")
		return
	}
	now := time.Now()
	expires := now.Add(30 * 24 * time.Hour)
	if _, err = r.store.CreateAccountSession(req.Context(), user.ID, auth.TokenHash(token), now.Unix(), expires.Unix()); err != nil {
		apiFail(w, 500, "INTERNAL", "could not create session")
		return
	}
	apiJSON(w, http.StatusOK, map[string]any{"token": token, "expiresAt": expires.UTC().Format(time.RFC3339), "user": userJSON(user)})
}
func userJSON(user store.User) map[string]any {
	return map[string]any{"id": user.ID, "username": user.Username, "role": user.Role}
}

func (r *Relay) authMe(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodGet) {
		return
	}
	session, err := r.account(req)
	if err != nil {
		apiFail(w, 401, "UNAUTHORIZED", "valid session required")
		return
	}
	apiJSON(w, 200, map[string]any{"user": userJSON(session.User), "expiresAt": time.Unix(session.ExpiresAt, 0).UTC().Format(time.RFC3339)})
}
func (r *Relay) authLogout(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodPost) {
		return
	}
	token, ok := auth.Bearer(req.Header.Get("Authorization"))
	if !ok {
		apiFail(w, 401, "UNAUTHORIZED", "valid session required")
		return
	}
	r.authGate.Lock()
	session, err := r.store.FindAccountSession(req.Context(), auth.TokenHash(token), time.Now().Unix())
	if err == nil {
		err = r.store.RevokeAccountSession(req.Context(), auth.TokenHash(token), time.Now().Unix())
	}
	if err != nil {
		r.authGate.Unlock()
		apiFail(w, 401, "UNAUTHORIZED", "valid session required")
		return
	}
	r.authGate.Unlock()
	r.closeAccountSessionTunnels(session.ID, "account session logged out")
	apiJSON(w, 200, map[string]bool{"ok": true})
}

type deviceMetadata struct {
	DisplayName      string `json:"displayName"`
	OS               string `json:"os"`
	Arch             string `json:"arch"`
	Hostname         string `json:"hostname"`
	ConnectorVersion string `json:"connectorVersion"`
	PiVersion        string `json:"piVersion"`
}

func (r *Relay) deviceAuthorize(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodPost) {
		return
	}
	if !r.apiLimiter.allow("device:"+requestIP(req), 20, time.Now()) {
		apiFail(w, 429, "RATE_LIMITED", "try again later")
		return
	}
	var metadata deviceMetadata
	if !decodeAPI(w, req, &metadata) {
		return
	}
	if len(metadata.DisplayName) > 128 || len(metadata.Hostname) > 255 {
		apiFail(w, 400, "INVALID_REQUEST", "metadata is too long")
		return
	}
	deviceToken, err := auth.NewDeviceToken()
	if err != nil {
		apiFail(w, 500, "INTERNAL", "could not create authorization")
		return
	}
	var userCode string
	var authorization store.DeviceAuthorization
	now := time.Now()
	expires := now.Add(10 * time.Minute)
	for attempt := 0; attempt < 5; attempt++ {
		userCode, err = auth.NewUserCode()
		if err != nil {
			break
		}
		codeHash, hashErr := auth.UserCodeHash(userCode)
		if hashErr != nil {
			err = hashErr
			break
		}
		authorization, err = r.store.CreateDeviceAuthorization(req.Context(), store.CreateDeviceAuthorizationParams{DeviceCodeHash: auth.TokenHash(deviceToken), UserCodeHash: codeHash, RequestedName: strings.TrimSpace(metadata.DisplayName), OS: metadata.OS, Arch: metadata.Arch, Hostname: metadata.Hostname, ConnectorVersion: metadata.ConnectorVersion, PiVersion: metadata.PiVersion, CreatedAt: now.Unix(), ExpiresAt: expires.Unix()})
		if !errors.Is(err, store.ErrConflict) {
			break
		}
	}
	if err != nil || authorization.ID == 0 {
		apiFail(w, 500, "INTERNAL", "could not create authorization")
		return
	}
	verificationComplete := r.opts.PublicRelayEndpoint + "/pair?code=" + url.QueryEscape(userCode)
	apiJSON(w, 201, map[string]any{"deviceCode": deviceToken, "userCode": userCode, "verificationUriComplete": verificationComplete, "expiresIn": 600, "interval": 5})
}

func (r *Relay) deviceToken(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodPost) {
		return
	}
	var input struct {
		DeviceCode string `json:"deviceCode"`
	}
	if !decodeAPI(w, req, &input) {
		return
	}
	if !strings.HasPrefix(input.DeviceCode, "lay_d1_") {
		apiFail(w, 400, "INVALID_REQUEST", "valid deviceCode is required")
		return
	}
	now := time.Now()
	authorization, err := r.store.PollDeviceAuthorization(req.Context(), auth.TokenHash(input.DeviceCode), now.Unix(), nil)
	if errors.Is(err, store.ErrNotFound) {
		apiFail(w, 400, "INVALID_DEVICE_CODE", "invalid device code")
		return
	}
	if errors.Is(err, store.ErrExpired) {
		apiFail(w, 400, "EXPIRED_TOKEN", "device code expired")
		return
	}
	if err != nil {
		apiFail(w, 500, "INTERNAL", "could not poll authorization")
		return
	}
	if authorization.Status == store.DevicePending {
		apiFail(w, 428, "AUTHORIZATION_PENDING", "authorization is pending")
		return
	}
	if authorization.Status == store.DeviceAcknowledged {
		apiFail(w, 409, "ALREADY_ACKNOWLEDGED", "credentials were already acknowledged")
		return
	}
	if authorization.Status == store.DeviceApproved {
		hostID := "host_" + newID()
		hostToken, createErr := auth.NewHostToken()
		if createErr != nil {
			apiFail(w, 500, "INTERNAL", "could not issue credential")
			return
		}
		envelope, sealErr := auth.SealHostCredential(input.DeviceCode, auth.HostCredentialEnvelope{HostID: hostID, MachineToken: hostToken})
		if sealErr != nil {
			apiFail(w, 500, "INTERNAL", "could not issue credential")
			return
		}
		authorization, err = r.store.PollDeviceAuthorization(req.Context(), auth.TokenHash(input.DeviceCode), now.Unix(), &store.DeviceIssuance{HostID: hostID, CredentialHash: auth.TokenHash(hostToken), CredentialEnvelope: envelope, IssuedAt: now.Unix()})
		if errors.Is(err, store.ErrInvalidState) || errors.Is(err, store.ErrConflict) {
			authorization, err = r.store.PollDeviceAuthorization(req.Context(), auth.TokenHash(input.DeviceCode), now.Unix(), nil)
		}
		if err != nil {
			apiFail(w, 500, "INTERNAL", "could not issue credential")
			return
		}
	}
	if authorization.Status != store.DeviceIssued || authorization.IssuedHostID == nil {
		apiFail(w, 409, "INVALID_STATE", "authorization cannot be issued")
		return
	}
	apiJSON(w, 200, map[string]any{"status": "approved", "hostId": *authorization.IssuedHostID, "credentialEnvelope": base64.RawURLEncoding.EncodeToString(authorization.CredentialEnvelope), "relayEndpoint": r.opts.PublicRelayEndpoint})
}

func (r *Relay) deviceAck(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodPost) {
		return
	}
	var input struct {
		DeviceCode string `json:"deviceCode"`
	}
	if !decodeAPI(w, req, &input) {
		return
	}
	if !strings.HasPrefix(input.DeviceCode, "lay_d1_") {
		apiFail(w, 400, "INVALID_REQUEST", "valid deviceCode is required")
		return
	}
	if err := r.store.AckDeviceAuthorization(req.Context(), auth.TokenHash(input.DeviceCode), time.Now().Unix()); err != nil {
		apiFail(w, 409, "INVALID_STATE", "authorization cannot be acknowledged")
		return
	}
	apiJSON(w, 200, map[string]bool{"ok": true})
}

func (r *Relay) pairingConfirm(w http.ResponseWriter, req *http.Request) {
	if r.store == nil {
		apiFail(w, http.StatusNotFound, "FEATURE_DISABLED", "identity API is not configured")
		return
	}
	if req.Method != http.MethodGet && req.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST")
		apiFail(w, 405, "METHOD_NOT_ALLOWED", "GET or POST required")
		return
	}
	session, err := r.account(req)
	if err != nil {
		apiFail(w, 401, "UNAUTHORIZED", "valid session required")
		return
	}
	if !r.apiLimiter.allow(fmt.Sprintf("pairing:%d", session.User.ID), 30, time.Now()) {
		apiFail(w, 429, "RATE_LIMITED", "try again later")
		return
	}
	code := req.URL.Query().Get("code")
	var confirm bool
	if req.Method == http.MethodPost {
		var input struct {
			UserCode string `json:"userCode"`
			Confirm  bool   `json:"confirm"`
		}
		if !decodeAPI(w, req, &input) {
			return
		}
		code, confirm = input.UserCode, input.Confirm
		if !confirm {
			apiFail(w, 400, "CONFIRMATION_REQUIRED", "confirm must be true")
			return
		}
	}
	codeHash, err := auth.UserCodeHash(code)
	if err != nil {
		apiFail(w, 404, "NOT_FOUND", "pairing code not found")
		return
	}
	if req.Method == http.MethodGet {
		authorization, findErr := r.store.FindDeviceAuthorization(req.Context(), codeHash, time.Now().Unix())
		if findErr != nil || authorization.Status != store.DevicePending {
			apiFail(w, 404, "NOT_FOUND", "pairing code not found")
			return
		}
		apiJSON(w, 200, map[string]any{"userCode": code, "pending": true, "host": metadataJSON(authorization)})
		return
	}
	authorization, err := r.store.ApproveDeviceAuthorization(req.Context(), session.User.ID, codeHash, time.Now().Unix())
	if err != nil {
		apiFail(w, 409, "INVALID_STATE", "pairing code is expired or already used")
		return
	}
	apiJSON(w, 200, map[string]any{"approved": true, "host": metadataJSON(authorization)})
}
func metadataJSON(a store.DeviceAuthorization) map[string]string {
	return map[string]string{"displayName": a.RequestedName, "os": a.OS, "arch": a.Arch, "hostname": a.Hostname, "connectorVersion": a.ConnectorVersion, "piVersion": a.PiVersion}
}

func (r *Relay) hostsAPI(w http.ResponseWriter, req *http.Request) {
	if !r.guardAPI(w, req, http.MethodGet) {
		return
	}
	session, err := r.account(req)
	if err != nil {
		apiFail(w, 401, "UNAUTHORIZED", "valid session required")
		return
	}
	hosts, err := r.store.ListHosts(req.Context(), session.User.ID)
	if err != nil {
		apiFail(w, 500, "INTERNAL", "could not list hosts")
		return
	}
	result := make([]map[string]any, 0, len(hosts))
	r.mu.Lock()
	for _, host := range hosts {
		_, online := r.controls[host.ID]
		result = append(result, hostJSON(host, online))
	}
	r.mu.Unlock()
	apiJSON(w, 200, map[string]any{"hosts": result})
}

func (r *Relay) hostAPI(w http.ResponseWriter, req *http.Request) {
	if r.store == nil {
		apiFail(w, http.StatusNotFound, "FEATURE_DISABLED", "identity API is not configured")
		return
	}
	hostID := strings.TrimPrefix(req.URL.Path, "/v1/hosts/")
	if hostID == "" || strings.Contains(hostID, "/") {
		apiFail(w, http.StatusNotFound, "NOT_FOUND", "host not found")
		return
	}
	session, err := r.account(req)
	if err != nil {
		apiFail(w, http.StatusUnauthorized, "UNAUTHORIZED", "valid session required")
		return
	}
	switch req.Method {
	case http.MethodPatch:
		var input struct {
			DisplayName string `json:"displayName"`
		}
		if !decodeAPI(w, req, &input) {
			return
		}
		if strings.TrimSpace(input.DisplayName) == "" || len(input.DisplayName) > 128 {
			apiFail(w, http.StatusBadRequest, "INVALID_REQUEST", "valid displayName is required")
			return
		}
		if err = r.store.RenameHost(req.Context(), session.User.ID, hostID, input.DisplayName, time.Now().Unix()); err != nil {
			apiFail(w, http.StatusNotFound, "NOT_FOUND", "host not found")
			return
		}
		host, findErr := r.store.FindOwnedHost(req.Context(), session.User.ID, hostID)
		if findErr != nil {
			apiFail(w, http.StatusNotFound, "NOT_FOUND", "host not found")
			return
		}
		r.mu.Lock()
		_, online := r.controls[hostID]
		r.mu.Unlock()
		apiJSON(w, http.StatusOK, map[string]any{"host": hostJSON(host, online)})
	case http.MethodDelete:
		r.authGate.Lock()
		err = r.store.RevokeHost(req.Context(), session.User.ID, hostID, time.Now().Unix())
		r.authGate.Unlock()
		if err != nil {
			apiFail(w, http.StatusNotFound, "NOT_FOUND", "host not found")
			return
		}
		r.closeDynamicHost(hostID, "host revoked")
		apiJSON(w, http.StatusOK, map[string]bool{"ok": true})
	default:
		w.Header().Set("Allow", "PATCH, DELETE")
		apiFail(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
	}
}

func hostJSON(host store.Host, online bool) map[string]any {
	return map[string]any{"id": host.ID, "displayName": host.DisplayName, "os": host.OS, "arch": host.Arch, "hostname": host.Hostname, "connectorVersion": host.ConnectorVersion, "piVersion": host.PiVersion, "lastSeenAt": host.LastSeenAt, "revokedAt": host.RevokedAt, "online": online}
}
