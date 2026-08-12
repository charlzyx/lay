package relay

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/didi/lay/internal/connector"
	"github.com/gorilla/websocket"
)

// TestPiSessionExternalACPFlow 以外部 ACP 运行时（假 ACP stdio agent）驱动
// 端到端流程：session.create(agentId=pi) → attach → initialize/prompt/cancel/load
// 经隧道转发 → resume → stop。
func TestPiSessionExternalACPFlow(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell helper is only used on macOS and Linux")
	}
	r, base := startAPI(t, true)
	accountSession := loginAPI(t, base, "admin")
	credential := pairDynamicHost(t, r, base, accountSession)

	fakeDir := t.TempDir()
	bin, err := filepath.Abs(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	npx := filepath.Join(fakeDir, "npx")
	npxScript := "#!/bin/sh\nLAY_FAKE_ACP=1 exec " + shQuote(bin) + " -test.run=TestPiSessionE2EFakeAgent\n"
	if err := os.WriteFile(npx, []byte(npxScript), 0700); err != nil {
		t.Fatal(err)
	}
	pi := filepath.Join(fakeDir, "pi")
	piScript := "#!/bin/sh\nif [ \"$1\" = \"--list-models\" ]; then printf 'anthropic/claude-sonnet reasoning context: 200k\\n'; fi\nexit 0\n"
	if err := os.WriteFile(pi, []byte(piScript), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", fakeDir+string(os.PathListSeparator)+os.Getenv("PATH"))

	projectDirectory := t.TempDir()
	client, err := connector.New(connector.Options{
		RelayURL: strings.Replace(base, "http://", "ws://", 1), MachineID: credential.HostID, MachineToken: credential.MachineToken,
		Adapter: "pi", PiExecutable: pi, StatePath: filepath.Join(t.TempDir(), "state.json"),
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

	tunnel := openDynamicTunnel(t, base, credential.HostID, accountSession)
	defer tunnel.Close()
	assertBridgeReady(t, tunnel)

	writeJSON(t, tunnel, map[string]any{"id": "project", "type": "project.add", "name": "lay", "directory": projectDirectory})
	added := readJSONType(t, tunnel, "project.added")
	projectID := added["project"].(map[string]any)["id"].(string)

	writeJSON(t, tunnel, map[string]any{"id": "create", "type": "session.create", "projectId": projectID, "agentId": "pi"})
	created := readJSONType(t, tunnel, "session.created")
	sessionID := created["session"].(map[string]any)["id"].(string)

	writeJSON(t, tunnel, map[string]any{"id": "attach", "type": "session.attach", "sessionId": sessionID})
	attached := readJSONType(t, tunnel, "session.attached")
	if attached["session"].(map[string]any)["agentId"] != "pi" {
		t.Fatalf("unexpected session.attached: %+v", attached)
	}

	// initialize：附着外部会话时回放外部运行时的初始化结果。
	writeJSON(t, tunnel, map[string]any{"id": "init-1", "jsonrpc": "2.0", "method": "initialize", "params": map[string]any{"protocolVersion": 1, "clientCapabilities": map[string]any{}}})
	initResponse := readJSON(t, tunnel)
	if initResponse["id"] != "init-1" || initResponse["method"] != nil {
		t.Fatalf("unexpected initialize response: %+v", initResponse)
	}
	result := initResponse["result"].(map[string]any)
	if result["protocolVersion"] != float64(1) || result["agentInfo"].(map[string]any)["name"] != "fake-pi" {
		t.Fatalf("unexpected initialize result: %+v", result)
	}

	// session/prompt：外部 agent 的 session/update 通知与响应经隧道回传。
	writeJSON(t, tunnel, map[string]any{"id": "p1", "jsonrpc": "2.0", "method": "session/prompt", "params": map[string]any{"sessionId": sessionID, "prompt": []map[string]any{{"type": "text", "text": "hello"}}}})
	update := readJSON(t, tunnel)
	if update["method"] != "session/update" {
		t.Fatalf("expected session/update, got %+v", update)
	}
	updateParams := update["params"].(map[string]any)
	if updateParams["sessionId"] != sessionID || updateParams["update"].(map[string]any)["sessionUpdate"] != "agent_message_chunk" {
		t.Fatalf("unexpected session/update: %+v", update)
	}
	promptResponse := readJSON(t, tunnel)
	if promptResponse["id"] != "p1" || promptResponse["result"].(map[string]any)["stopReason"] != "end_turn" {
		t.Fatalf("unexpected prompt response: %+v", promptResponse)
	}

	// session/cancel 与 session/load 均转发外部运行时。
	writeJSON(t, tunnel, map[string]any{"id": "c1", "jsonrpc": "2.0", "method": "session/cancel", "params": map[string]any{"sessionId": sessionID}})
	cancelResponse := readJSON(t, tunnel)
	if cancelResponse["id"] != "c1" || cancelResponse["result"].(map[string]any)["stopReason"] != "cancelled" {
		t.Fatalf("unexpected cancel response: %+v", cancelResponse)
	}
	writeJSON(t, tunnel, map[string]any{"id": "l1", "jsonrpc": "2.0", "method": "session/load", "params": map[string]any{"sessionId": sessionID}})
	loadResponse := readJSON(t, tunnel)
	if loadResponse["id"] != "l1" || loadResponse["result"].(map[string]any)["sessionId"] != sessionID {
		t.Fatalf("unexpected load response: %+v", loadResponse)
	}

	// resume：停止后以持久化的 backend session id 重新拉起外部运行时。
	writeJSON(t, tunnel, map[string]any{"id": "stop", "type": "session.stop", "sessionId": sessionID})
	readUntilJSONType(t, tunnel, "session.stopped")
	writeJSON(t, tunnel, map[string]any{"id": "resume", "type": "session.resume", "sessionId": sessionID})
	resumed := readJSONType(t, tunnel, "session.resumed")
	if resumed["session"].(map[string]any)["running"] != true {
		t.Fatalf("unexpected session.resumed: %+v", resumed)
	}
	writeJSON(t, tunnel, map[string]any{"id": "attach-again", "type": "session.attach", "sessionId": sessionID})
	readJSONType(t, tunnel, "session.attached")
	writeJSON(t, tunnel, map[string]any{"id": "init-2", "jsonrpc": "2.0", "method": "initialize", "params": map[string]any{}})
	reinit := readJSON(t, tunnel)
	if reinit["id"] != "init-2" || reinit["result"].(map[string]any)["agentInfo"].(map[string]any)["name"] != "fake-pi" {
		t.Fatalf("unexpected re-initialize response: %+v", reinit)
	}
	writeJSON(t, tunnel, map[string]any{"id": "stop-again", "type": "session.stop", "sessionId": sessionID})
	readUntilJSONType(t, tunnel, "session.stopped")
}

// TestPiSessionE2EFakeAgent 是假 ACP stdio agent：newline-delimited JSON-RPC，
// 响应 initialize/session/new/session/load/session/prompt/session/cancel。
func TestPiSessionE2EFakeAgent(t *testing.T) {
	if os.Getenv("LAY_FAKE_ACP") != "1" {
		return
	}
	const backendSessionID = "backend-e2e"
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 1024*1024), 1024*1024)
	for scanner.Scan() {
		var msg struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
		}
		if json.Unmarshal(scanner.Bytes(), &msg) != nil || msg.Method == "" {
			continue
		}
		respond := func(result any) {
			out, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": msg.ID, "result": result})
			_, _ = os.Stdout.Write(append(out, '\n'))
		}
		switch msg.Method {
		case "initialize":
			respond(map[string]any{
				"protocolVersion": 1,
				"agentCapabilities": map[string]any{
					"loadSession":        true,
					"promptCapabilities": map[string]any{"image": true},
					"sessionCapabilities": map[string]any{
						"resume": true,
						"close":  true,
					},
				},
				"agentInfo": map[string]any{"name": "fake-pi", "version": "0.1"},
			})
		case "session/new":
			respond(map[string]any{"sessionId": backendSessionID})
		case "session/load":
			respond(map[string]any{"sessionId": backendSessionID})
		case "session/prompt":
			var idValue any
			_ = json.Unmarshal(msg.ID, &idValue)
			notif, _ := json.Marshal(map[string]any{
				"jsonrpc": "2.0",
				"method":  "session/update",
				"params": map[string]any{
					"sessionId": backendSessionID,
					"update": map[string]any{
						"sessionUpdate": "agent_message_chunk",
						"messageId":     fmt.Sprintf("%v", idValue),
						"content":       map[string]any{"type": "text", "text": "persistent-ok"},
					},
				},
			})
			_, _ = os.Stdout.Write(append(notif, '\n'))
			respond(map[string]any{"stopReason": "end_turn"})
		case "session/cancel":
			respond(map[string]any{"stopReason": "cancelled"})
		case "session/set_config_option":
			respond(map[string]any{"ok": true})
		default:
			respond(map[string]any{"ok": true})
		}
	}
	os.Exit(0)
}

func shQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

func assertBridgeReady(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	ready := readJSONType(t, conn, "bridge.ready")
	if ready["version"] != float64(2) || ready["mode"] != "projects" {
		t.Fatalf("unexpected bridge.ready: %+v", ready)
	}
}

func writeJSON(t *testing.T, conn *websocket.Conn, value any) {
	t.Helper()
	if err := conn.WriteJSON(value); err != nil {
		t.Fatal(err)
	}
}

func readUntilJSONType(t *testing.T, conn *websocket.Conn, expected string) map[string]any {
	t.Helper()
	for i := 0; i < 5; i++ {
		message := readJSON(t, conn)
		if message["type"] == expected {
			return message
		}
	}
	t.Fatalf("did not receive %s", expected)
	return nil
}

func readJSON(t *testing.T, conn *websocket.Conn) map[string]any {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, data, err := conn.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	var message map[string]any
	if err = json.Unmarshal(data, &message); err != nil {
		t.Fatal(err)
	}
	return message
}

func readJSONType(t *testing.T, conn *websocket.Conn, expected string) map[string]any {
	t.Helper()
	message := readJSON(t, conn)
	if message["type"] != expected {
		t.Fatalf("expected %s, got %+v", expected, message)
	}
	return message
}
