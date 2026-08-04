package relay

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/didi/lay/internal/auth"
	"github.com/didi/lay/internal/connector"
	"github.com/didi/lay/internal/protocol"
	"github.com/gorilla/websocket"
)

func pairDynamicHost(t *testing.T, r *Relay, base, session string) auth.HostCredentialEnvelope {
	t.Helper()
	resp, created := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/device/authorizations", "", map[string]any{"displayName": "Dynamic Host", "hostname": "dynamic.local"})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("device authorization: %d %v", resp.StatusCode, created)
	}
	deviceCode := created["deviceCode"].(string)
	userCode := created["userCode"].(string)
	resp, confirmed := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/pairings/confirm", session, map[string]any{"userCode": userCode, "confirm": true})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("pairing confirmation: %d %v", resp.StatusCode, confirmed)
	}
	resp, issued := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/device/authorizations/token", "", map[string]any{"deviceCode": deviceCode})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("device token: %d %v", resp.StatusCode, issued)
	}
	envelope, err := base64.RawURLEncoding.DecodeString(issued["credentialEnvelope"].(string))
	if err != nil {
		t.Fatal(err)
	}
	credential, err := auth.OpenHostCredential(deviceCode, envelope)
	if err != nil {
		t.Fatal(err)
	}
	return credential
}

func dynamicConnector(t *testing.T, r *Relay, base string, credential auth.HostCredentialEnvelope) *connector.Connector {
	t.Helper()
	client, err := connector.New(connector.Options{
		RelayURL: strings.Replace(base, "http://", "ws://", 1), MachineID: credential.HostID, MachineToken: credential.MachineToken,
		MinBackoff: time.Millisecond, MaxBackoff: 10 * time.Millisecond, PingInterval: time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	client.Start()
	t.Cleanup(client.Stop)
	deadline := time.Now().Add(3 * time.Second)
	for !r.ControlOnline(credential.HostID) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !r.ControlOnline(credential.HostID) {
		t.Fatal("dynamic control did not connect")
	}
	return client
}

func openDynamicTunnel(t *testing.T, base, hostID, session string) *websocket.Conn {
	t.Helper()
	endpoint := strings.Replace(base, "http://", "ws://", 1) + "/v1/tunnels"
	conn, _, err := websocket.DefaultDialer.Dial(endpoint, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = conn.WriteJSON(protocol.TunnelOpen{Type: "tunnel.open", Version: protocol.Version, MachineID: hostID, Token: session}); err != nil {
		conn.Close()
		t.Fatal(err)
	}
	_, data, err := conn.ReadMessage()
	if err != nil {
		conn.Close()
		t.Fatal(err)
	}
	var ready map[string]any
	if err = json.Unmarshal(data, &ready); err != nil || ready["type"] != "tunnel.ready" {
		conn.Close()
		t.Fatalf("unexpected tunnel response: %s err=%v", data, err)
	}
	return conn
}

func TestDynamicHostAccountTunnelEchoOwnerIsolationAndLogout(t *testing.T) {
	r, base := startAPI(t, true)
	session := loginAPI(t, base, "admin")
	credential := pairDynamicHost(t, r, base, session)
	dynamicConnector(t, r, base, credential)

	conn := openDynamicTunnel(t, base, credential.HostID, session)
	defer conn.Close()
	if err := conn.WriteMessage(websocket.TextMessage, []byte("dynamic echo")); err != nil {
		t.Fatal(err)
	}
	kind, echoed, err := conn.ReadMessage()
	if err != nil || kind != websocket.TextMessage || string(echoed) != "dynamic echo" {
		t.Fatalf("echo kind=%d data=%q err=%v", kind, echoed, err)
	}

	passwordHash, _ := auth.HashPassword([]byte(apiPassword))
	db, err := sql.Open("sqlite", r.opts.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO users(username, password_hash, role, created_at, updated_at) VALUES('other-ws', ?, 'user', 'now', 'now')`, passwordHash)
	_ = db.Close()
	if err != nil {
		t.Fatal(err)
	}
	otherSession := loginAPI(t, base, "other-ws")
	unauthorized, _, err := websocket.DefaultDialer.Dial(strings.Replace(base, "http://", "ws://", 1)+"/v1/tunnels", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer unauthorized.Close()
	if err = unauthorized.WriteJSON(protocol.TunnelOpen{Type: "tunnel.open", Version: protocol.Version, MachineID: credential.HostID, Token: otherSession}); err != nil {
		t.Fatal(err)
	}
	_, rejected, err := unauthorized.ReadMessage()
	if err != nil || !strings.Contains(string(rejected), protocol.Unauthorized) {
		t.Fatalf("owner isolation response=%q err=%v", rejected, err)
	}

	resp, body := requestAPI(t, http.DefaultClient, http.MethodPost, base+"/v1/auth/logout", session, map[string]any{})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("logout: %d %v", resp.StatusCode, body)
	}
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, err = conn.ReadMessage(); err == nil {
		t.Fatal("logout did not close account tunnel")
	}
}

func TestDynamicHostRenameRevokeClosesSocketsAndPreventsReconnect(t *testing.T) {
	r, base := startAPI(t, true)
	session := loginAPI(t, base, "admin")
	credential := pairDynamicHost(t, r, base, session)
	dynamicConnector(t, r, base, credential)
	conn := openDynamicTunnel(t, base, credential.HostID, session)
	defer conn.Close()

	resp, renamed := requestAPI(t, http.DefaultClient, http.MethodPatch, base+"/v1/hosts/"+credential.HostID, session, map[string]any{"displayName": "Renamed"})
	if resp.StatusCode != http.StatusOK || renamed["host"].(map[string]any)["displayName"] != "Renamed" || renamed["host"].(map[string]any)["online"] != true {
		t.Fatalf("rename: %d %v", resp.StatusCode, renamed)
	}
	resp, body := requestAPI(t, http.DefaultClient, http.MethodDelete, base+"/v1/hosts/"+credential.HostID, session, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("revoke: %d %v", resp.StatusCode, body)
	}
	deadline := time.Now().Add(2 * time.Second)
	for r.ControlOnline(credential.HostID) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if r.ControlOnline(credential.HostID) {
		t.Fatal("revoked Host control remained online")
	}
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, err := conn.ReadMessage(); err == nil {
		t.Fatal("revoke did not close tunnel")
	}

	header := http.Header{"Authorization": []string{"Bearer " + credential.MachineToken}}
	_, response, err := websocket.DefaultDialer.Dial(strings.Replace(base, "http://", "ws://", 1)+"/v1/control", header)
	if err == nil || response == nil || response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked credential reconnect err=%v response=%v", err, response)
	}
}
