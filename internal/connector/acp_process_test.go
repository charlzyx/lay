package connector

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAgentCommandGenerationAndUnavailable(t *testing.T) {
	lookup := func(name string) (string, error) {
		if name == "npx" {
			return "/bin/npx", nil
		}
		return "/opt/" + name, nil
	}
	got, err := agentCommand(agentSpec{Name: "pi-acp", Binary: "pi-acp"}, lookup)
	if err != nil || !reflect.DeepEqual(got, []string{"/opt/pi-acp"}) {
		t.Fatalf("direct command=%v err=%v", got, err)
	}
	got, err = agentCommand(agentSpec{Name: "claude-acp", Package: "pkg/claude"}, lookup)
	if err != nil || !reflect.DeepEqual(got, []string{"/bin/npx", "-y", "pkg/claude"}) {
		t.Fatalf("npx command=%v err=%v", got, err)
	}
	_, err = agentCommand(agentSpec{Name: "missing", Binary: "missing"}, func(string) (string, error) { return "", os.ErrNotExist })
	if err == nil || !strings.Contains(err.Error(), "unavailable") {
		t.Fatalf("expected unavailable error, got %v", err)
	}
}

func TestACPProcessNDJSONRequestResponseAndCallbacks(t *testing.T) {
	if os.Getenv("LAY_ACP_HELPER") == "1" {
		scanner := bufio.NewScanner(os.Stdin)
		for scanner.Scan() {
			var msg acpMessage
			if json.Unmarshal(scanner.Bytes(), &msg) != nil || msg.Method == "notify" {
				continue
			}
			response := acpResponse(msg.ID, map[string]any{"echo": msg.Params})
			_, _ = os.Stdout.Write(append(response, '\n'))
		}
	}
	ctx := context.Background()
	var mu sync.Mutex
	var callback []acpMessage
	p, err := newACPProcess(ctx, acpProcessOptions{
		Argv: []string{os.Args[0], "-test.run=TestACPProcessNDJSONRequestResponseAndCallbacks"},
		Env:  append(os.Environ(), "LAY_ACP_HELPER=1"),
		OnMessage: func(msg acpMessage) {
			mu.Lock()
			callback = append(callback, msg)
			mu.Unlock()
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	if err := p.notify("notify", map[string]string{"x": "y"}); err != nil {
		t.Fatal(err)
	}
	id := json.RawMessage(`7`)
	response, err := p.request(ctx, id, "echo", map[string]string{"hello": "world"})
	if err != nil {
		t.Fatal(err)
	}
	if response.Error != nil || string(response.ID) != "7" {
		t.Fatalf("response=%+v", response)
	}
}

func TestACPProcessExitFailsPending(t *testing.T) {
	if os.Getenv("LAY_ACP_EXIT_HELPER") == "1" {
		return
	}
	p, err := newACPProcess(context.Background(), acpProcessOptions{
		Argv: []string{os.Args[0], "-test.run=TestACPProcessExitPendingHelper"},
		Env:  append(os.Environ(), "LAY_ACP_EXIT_HELPER=1"),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, err = p.request(ctx, json.RawMessage(`1`), "wait", nil)
	if err == nil {
		t.Fatal("expected pending request failure")
	}
}

func TestACPProcessExitPendingHelper(t *testing.T) {
	if os.Getenv("LAY_ACP_EXIT_HELPER") == "1" {
		return
	}
}
