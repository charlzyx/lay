package connector

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestRewriteSessionIDsBothDirections(t *testing.T) {
	message := acpMessage{ID: json.RawMessage(`1`), Params: json.RawMessage(`{"sessionId":"lay-1","nested":{"sessionId":"lay-1","other":"lay-1"}}`), Result: json.RawMessage(`{"sessionId":"lay-1","items":[{"sessionId":"lay-1"}]}`)}
	external := rewriteMobileToExternal(message, "lay-1", "backend-1")
	if !strings.Contains(string(external.Params), `"sessionId":"backend-1"`) || strings.Contains(string(external.Params), `"other":"backend-1"`) || !strings.Contains(string(external.Result), `"sessionId":"backend-1"`) {
		t.Fatalf("mobile to external rewrite=%s %s", external.Params, external.Result)
	}
	mobile := rewriteExternalToMobile(external, "lay-1", "backend-1")
	if !strings.Contains(string(mobile.Params), `"sessionId":"lay-1"`) || !strings.Contains(string(mobile.Result), `"sessionId":"lay-1"`) {
		t.Fatalf("external to mobile rewrite=%s %s", mobile.Params, mobile.Result)
	}
}

func TestSplitModelRef(t *testing.T) {
	provider, modelID := splitModelRef("anthropic/claude-sonnet-4")
	if provider != "anthropic" || modelID != "claude-sonnet-4" {
		t.Fatalf("unexpected split: %q %q", provider, modelID)
	}
	provider, modelID = splitModelRef("claude-sonnet-4")
	if provider != "" || modelID != "claude-sonnet-4" {
		t.Fatalf("unexpected fallback split: %q %q", provider, modelID)
	}
}

func TestAcpConfigUpdate(t *testing.T) {
	b := acpConfigUpdate("s1", "model", "anthropic/claude-sonnet-4")
	var msg acpMessage
	if err := json.Unmarshal(b, &msg); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if msg.Method != "session/update" {
		t.Fatalf("expected session/update, got %s", msg.Method)
	}
	var params struct {
		SessionID string `json:"sessionId"`
		Update    struct {
			SessionUpdate string `json:"sessionUpdate"`
			ConfigID      string `json:"configId"`
			Value         string `json:"value"`
		} `json:"update"`
	}
	if err := json.Unmarshal(msg.Params, &params); err != nil {
		t.Fatalf("unmarshal params: %v", err)
	}
	if params.Update.SessionUpdate != "config_option_update" || params.Update.ConfigID != "model" || params.Update.Value != "anthropic/claude-sonnet-4" {
		t.Fatalf("unexpected config update: %+v", params)
	}
}

func TestParseACPMessage(t *testing.T) {
	msg, ok := parseACPMessage([]byte(`{"jsonrpc":"2.0","id":1,"method":"session/prompt"}`))
	if !ok || msg.Method != "session/prompt" {
		t.Fatalf("expected session/prompt, got %+v ok=%v", msg, ok)
	}
	_, ok = parseACPMessage([]byte(`{"id":"1","type":"projects.list"}`))
	if ok {
		t.Fatalf("lay command should not be parsed as ACP")
	}
}

func TestACPFraming(t *testing.T) {
	resp := acpResponse(7, map[string]any{"sessionId": "abc"})
	if resp == nil {
		t.Fatalf("nil response")
	}
	var msg acpMessage
	if err := json.Unmarshal(resp, &msg); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if string(msg.ID) != "7" {
		t.Fatalf("expected id 7, got %s", msg.ID)
	}
	var result struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(msg.Result, &result); err != nil || result.SessionID != "abc" {
		t.Fatalf("unexpected result: %v %v", result, err)
	}
}

func TestACPMessageErrorEnvelope(t *testing.T) {
	b := acpErrorMessage(json.RawMessage(`"e1"`), -32602, "bad params")
	var msg acpMessage
	if err := json.Unmarshal(b, &msg); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if msg.Error == nil || msg.Error.Code != -32602 || msg.Error.Message != "bad params" || string(msg.ID) != `"e1"` {
		t.Fatalf("unexpected error envelope: %+v", msg)
	}
}

func TestRewriteConfigOptionID(t *testing.T) {
	toBackend := rewriteConfigOptionID(json.RawMessage(`{"configId":"thinkingLevel","value":"high"}`), true)
	var params map[string]any
	if err := json.Unmarshal(toBackend, &params); err != nil || params["configId"] != "thought_level" {
		t.Fatalf("toBackend: %s err=%v", toBackend, err)
	}
	toMobile := rewriteConfigOptionID(json.RawMessage(`{"configId":"thought_level","value":"high"}`), false)
	if err := json.Unmarshal(toMobile, &params); err != nil || params["configId"] != "thinkingLevel" {
		t.Fatalf("toMobile: %s err=%v", toMobile, err)
	}
}

func TestRewriteUpdateConfigOptionID(t *testing.T) {
	raw := json.RawMessage(`{"sessionId":"s1","update":{"sessionUpdate":"config_option_update","configId":"thought_level","value":"high"}}`)
	out := rewriteUpdateConfigOptionID(raw)
	var params struct {
		Update struct {
			ConfigID string `json:"configId"`
		} `json:"update"`
	}
	if err := json.Unmarshal(out, &params); err != nil || params.Update.ConfigID != "thinkingLevel" {
		t.Fatalf("out=%s err=%v", out, err)
	}
}

func TestRewriteSessionIDMap(t *testing.T) {
	result := rewriteSessionIDMap(map[string]any{"sessionId": "backend-1", "keep": "x"}, "backend-1", "lay-1")
	if result["sessionId"] != "lay-1" || result["keep"] != "x" {
		t.Fatalf("result=%+v", result)
	}
}
