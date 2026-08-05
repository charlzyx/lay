package relay

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/didi/lay/internal/connector"
	"github.com/gorilla/websocket"
)

func TestPiSessionSurvivesTunnelReconnect(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell helper is only used on macOS and Linux")
	}
	r, base := startAPI(t, true)
	accountSession := loginAPI(t, base, "admin")
	credential := pairDynamicHost(t, r, base, accountSession)
	helper := filepath.Join(t.TempDir(), "fake-pi")
	script := `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    *\"type\":\"prompt\"*)
      printf '%s\n' '{"type":"agent_start"}'
      printf '%s\n' '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"persistent-ok"}}'
      printf '%s\n' '{"type":"agent_settled"}'
      ;;
    *\"type\":\"get_messages\"*)
      printf '%s\n' '{"id":"history","type":"response","command":"get_messages","success":true,"data":{"messages":[]}}'
      ;;
    *\"type\":\"abort\"*)
      printf '%s\n' '{"type":"response","command":"abort","success":true}'
      ;;
  esac
done
`
	if err := os.WriteFile(helper, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	projectDirectory := t.TempDir()
	client, err := connector.New(connector.Options{
		RelayURL: strings.Replace(base, "http://", "ws://", 1), MachineID: credential.HostID, MachineToken: credential.MachineToken,
		Adapter: "pi", PiExecutable: helper, StatePath: filepath.Join(t.TempDir(), "state.json"),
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

	first := openDynamicTunnel(t, base, credential.HostID, accountSession)
	defer first.Close()
	assertBridgeReady(t, first)
	writeJSON(t, first, map[string]any{"id": "project", "type": "project.add", "name": "lay", "directory": projectDirectory})
	added := readJSONType(t, first, "project.added")
	projectID := added["project"].(map[string]any)["id"].(string)
	writeJSON(t, first, map[string]any{"id": "create", "type": "session.create", "projectId": projectID})
	created := readJSONType(t, first, "session.created")
	sessionID := created["session"].(map[string]any)["id"].(string)
	writeJSON(t, first, map[string]any{"id": "attach", "type": "session.attach", "sessionId": sessionID})
	readJSONType(t, first, "session.attached")
	writeJSON(t, first, map[string]any{"id": "prompt", "type": "prompt", "message": "hello"})
	accepted := readJSONType(t, first, "prompt.accepted")
	if accepted["id"] != "prompt" {
		t.Fatalf("unexpected prompt acknowledgement: %+v", accepted)
	}
	readJSONType(t, first, "agent_start")
	readJSONType(t, first, "message_update")
	readJSONType(t, first, "agent_settled")
	_ = first.Close()

	second := openDynamicTunnel(t, base, credential.HostID, accountSession)
	defer second.Close()
	assertBridgeReady(t, second)
	writeJSON(t, second, map[string]any{"id": "list", "type": "sessions.list", "projectId": projectID})
	listed := readJSONType(t, second, "sessions.list.result")
	sessions := listed["sessions"].([]any)
	if len(sessions) != 1 || sessions[0].(map[string]any)["running"] != true || sessions[0].(map[string]any)["attached"] != false {
		t.Fatalf("unexpected sessions: %+v", sessions)
	}
	writeJSON(t, second, map[string]any{"id": "attach-again", "type": "session.attach", "sessionId": sessionID})
	readJSONType(t, second, "session.attached")
	writeJSON(t, second, map[string]any{"id": "history", "type": "get_messages"})
	history := readJSONType(t, second, "response")
	if history["command"] != "get_messages" || history["success"] != true {
		t.Fatalf("unexpected history response: %+v", history)
	}
	writeJSON(t, second, map[string]any{"id": "stop", "type": "session.stop", "sessionId": sessionID})
	readUntilJSONType(t, second, "session.stopped")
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
