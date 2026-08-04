package relay

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/didi/lay/internal/auth"
)

const apiPassword = "correct horse battery staple"

func startAPI(t *testing.T, insecure bool) (*Relay, string) {
	t.Helper()
	passwordHash, err := auth.HashPassword([]byte(apiPassword))
	if err != nil {
		t.Fatal(err)
	}
	r, err := Start(Options{
		DBPath: filepath.Join(t.TempDir(), "identity.db"), BootstrapAdminUsername: "admin", BootstrapAdminHash: passwordHash,
		PublicRelayEndpoint: "http://relay.example",
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = r.Close() })
	return r, fmt.Sprintf("http://127.0.0.1:%d", r.Port())
}

func requestAPI(t *testing.T, client *http.Client, method, endpoint, token string, input any) (*http.Response, map[string]any) {
	t.Helper()
	var body bytes.Buffer
	if input != nil {
		if err := json.NewEncoder(&body).Encode(input); err != nil {
			t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, endpoint, &body)
	if err != nil {
		t.Fatal(err)
	}
	if input != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var result map[string]any
	if err = json.NewDecoder(resp.Body).Decode(&result); err != nil {
		t.Fatalf("decode %s: %v", endpoint, err)
	}
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("missing no-store: %s", endpoint)
	}
	return resp, result
}

func loginAPI(t *testing.T, base, username string) string {
	t.Helper()
	resp, body := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/auth/login", "", map[string]any{"username": username, "password": apiPassword})
	if resp.StatusCode != 200 {
		t.Fatalf("login status=%d body=%v", resp.StatusCode, body)
	}
	token, _ := body["token"].(string)
	if !strings.HasPrefix(token, "lay_s1_") {
		t.Fatalf("bad token: %v", body)
	}
	return token
}

func TestAPIAllowsPlainHTTP(t *testing.T) {
	_, base := startAPI(t, false)
	resp, body := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/auth/login", "", map[string]any{"username": "admin", "password": apiPassword})
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(body["token"].(string), "lay_s1_") {
		t.Fatalf("status=%d body=%v", resp.StatusCode, body)
	}
}

type responseCapture struct {
	header http.Header
	body   bytes.Buffer
	status int
}

func (r *responseCapture) Header() http.Header { return r.header }
func (r *responseCapture) Write(data []byte) (int, error) {
	if r.status == 0 {
		r.status = 200
	}
	return r.body.Write(data)
}
func (r *responseCapture) WriteHeader(status int) { r.status = status }

func TestLoginSessionAndLogout(t *testing.T) {
	_, base := startAPI(t, true)
	resp, body := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/auth/login", "", map[string]any{"username": "admin", "password": "wrong"})
	if resp.StatusCode != 401 || body["error"] != "INVALID_CREDENTIALS" {
		t.Fatalf("bad login status=%d body=%v", resp.StatusCode, body)
	}
	token := loginAPI(t, base, "ADMIN")
	resp, body = requestAPI(t, http.DefaultClient, http.MethodGet, base+"/v1/auth/me", token, nil)
	if resp.StatusCode != 200 || body["user"].(map[string]any)["username"] != "admin" {
		t.Fatalf("me status=%d body=%v", resp.StatusCode, body)
	}
	resp, _ = requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/auth/logout", token, map[string]any{})
	if resp.StatusCode != 200 {
		t.Fatal(resp.Status)
	}
	resp, _ = requestAPI(t, http.DefaultClient, http.MethodGet, base+"/v1/auth/me", token, nil)
	if resp.StatusCode != 401 {
		t.Fatal(resp.Status)
	}
}

func TestDeviceAuthorizationFullFlowReplayAndHosts(t *testing.T) {
	r, base := startAPI(t, true)
	session := loginAPI(t, base, "admin")
	resp, created := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/device/authorizations", "", map[string]any{"displayName": "Workstation", "os": "darwin", "arch": "arm64", "hostname": "host.local", "connectorVersion": "0.1"})
	if resp.StatusCode != 201 {
		t.Fatalf("create status=%d body=%v", resp.StatusCode, created)
	}
	deviceCode := created["deviceCode"].(string)
	userCode := created["userCode"].(string)
	resp, pending := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/device/authorizations/token", "", map[string]any{"deviceCode": deviceCode})
	if resp.StatusCode != 428 || pending["error"] != "AUTHORIZATION_PENDING" {
		t.Fatalf("pending status=%d body=%v", resp.StatusCode, pending)
	}
	resp, preview := requestAPI(t, http.DefaultClient, http.MethodGet, base+"/v1/pairings/confirm?code="+userCode, session, nil)
	if resp.StatusCode != 200 || preview["pending"] != true || preview["host"].(map[string]any)["hostname"] != "host.local" {
		t.Fatalf("preview=%d %v", resp.StatusCode, preview)
	}
	resp, rejected := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/pairings/confirm", session, map[string]any{"userCode": userCode, "confirm": false})
	if resp.StatusCode != 400 || rejected["error"] != "CONFIRMATION_REQUIRED" {
		t.Fatalf("reject=%d %v", resp.StatusCode, rejected)
	}
	resp, confirmed := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/pairings/confirm", session, map[string]any{"userCode": strings.ToLower(strings.ReplaceAll(userCode, "-", " ")), "confirm": true})
	if resp.StatusCode != 200 || confirmed["approved"] != true {
		t.Fatalf("confirm=%d %v", resp.StatusCode, confirmed)
	}
	resp, replay := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/pairings/confirm", session, map[string]any{"userCode": userCode, "confirm": true})
	if resp.StatusCode != 409 || replay["error"] != "INVALID_STATE" {
		t.Fatalf("replay=%d %v", resp.StatusCode, replay)
	}

	const workers = 6
	type pollResult struct {
		status   int
		envelope string
		err      error
	}
	var wg sync.WaitGroup
	results := make(chan pollResult, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			payload, marshalErr := json.Marshal(map[string]string{"deviceCode": deviceCode})
			if marshalErr != nil {
				results <- pollResult{err: marshalErr}
				return
			}
			response, requestErr := http.Post(base+"/v1/device/authorizations/token", "application/json", bytes.NewReader(payload))
			if requestErr != nil {
				results <- pollResult{err: requestErr}
				return
			}
			defer response.Body.Close()
			var body map[string]any
			decodeErr := json.NewDecoder(response.Body).Decode(&body)
			envelope, _ := body["credentialEnvelope"].(string)
			results <- pollResult{status: response.StatusCode, envelope: envelope, err: decodeErr}
		}()
	}
	wg.Wait()
	close(results)
	var envelope string
	for result := range results {
		if result.err != nil || result.status != 200 {
			t.Fatalf("concurrent poll status=%d err=%v", result.status, result.err)
		}
		if envelope == "" {
			envelope = result.envelope
		} else if result.envelope != envelope {
			t.Fatal("poll returned different envelope")
		}
	}
	decoded, err := base64.RawURLEncoding.DecodeString(envelope)
	if err != nil {
		t.Fatal(err)
	}
	credential, err := auth.OpenHostCredential(deviceCode, decoded)
	if err != nil || !strings.HasPrefix(credential.MachineToken, "lay_h1_") {
		t.Fatalf("credential=%+v err=%v", credential, err)
	}
	resp, hosts := requestAPI(t, http.DefaultClient, http.MethodGet, base+"/v1/hosts", session, nil)
	if resp.StatusCode != 200 || len(hosts["hosts"].([]any)) != 1 {
		t.Fatalf("hosts=%d %v", resp.StatusCode, hosts)
	}
	otherHash, _ := auth.HashPassword([]byte(apiPassword))
	db, err := sql.Open("sqlite", r.opts.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO users(username, password_hash, role, created_at, updated_at) VALUES('other', ?, 'user', 'now', 'now')`, otherHash)
	_ = db.Close()
	if err != nil {
		t.Fatal(err)
	}
	otherSession := loginAPI(t, base, "other")
	resp, otherHosts := requestAPI(t, http.DefaultClient, http.MethodGet, base+"/v1/hosts", otherSession, nil)
	if resp.StatusCode != 200 || len(otherHosts["hosts"].([]any)) != 0 {
		t.Fatalf("owner isolation failed: %d %v", resp.StatusCode, otherHosts)
	}
	resp, _ = requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/device/authorizations/ack", "", map[string]any{"deviceCode": deviceCode})
	if resp.StatusCode != 200 {
		t.Fatal(resp.Status)
	}
	resp, afterAck := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/device/authorizations/token", "", map[string]any{"deviceCode": deviceCode})
	if resp.StatusCode != 409 || afterAck["error"] != "ALREADY_ACKNOWLEDGED" {
		t.Fatalf("after ack=%d %v", resp.StatusCode, afterAck)
	}
}
