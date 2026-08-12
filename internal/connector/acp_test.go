package connector

import (
	"encoding/json"
	"testing"
)

func TestPiLineToACPTextDelta(t *testing.T) {
	line := []byte(`{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Hello "}}`)
	notifs, done, reason := piLineToACP("sess1", line, "req-1")
	if done {
		t.Fatalf("unexpected done: %v", reason)
	}
	if len(notifs) != 1 {
		t.Fatalf("expected 1 notification, got %d", len(notifs))
	}
	upd, _ := notifs[0]["update"].(map[string]any)
	if upd["sessionUpdate"] != "agent_message_chunk" {
		t.Fatalf("expected agent_message_chunk, got %v", upd["sessionUpdate"])
	}
	if upd["messageId"] != "req-1" {
		t.Fatalf("expected messageId req-1, got %v", upd["messageId"])
	}
	content, _ := upd["content"].(map[string]any)
	if content["text"] != "Hello " {
		t.Fatalf("expected text 'Hello ', got %v", content["text"])
	}
	if notifs[0]["sessionId"] != "sess1" {
		t.Fatalf("expected sessionId sess1, got %v", notifs[0]["sessionId"])
	}
}

func TestPiLineToACPThinkingDelta(t *testing.T) {
	line := []byte(`{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"reasoning..."}}`)
	notifs, _, _ := piLineToACP("s1", line, "req-1")
	upd, _ := notifs[0]["update"].(map[string]any)
	if upd["sessionUpdate"] != "agent_thought_chunk" {
		t.Fatalf("expected agent_thought_chunk, got %v", upd["sessionUpdate"])
	}
}

func TestPiLineToACPSettled(t *testing.T) {
	line := []byte(`{"type":"agent_settled"}`)
	notifs, done, reason := piLineToACP("s1", line, "req-1")
	if !done || reason != "end_turn" {
		t.Fatalf("expected done end_turn, got %v %v", done, reason)
	}
	if len(notifs) != 0 {
		t.Fatalf("expected no notifications on settle")
	}
}

func TestPiLineToACPToolCallEnd(t *testing.T) {
	line := []byte(`{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","toolCallId":"call_1","toolName":"bash"}}`)
	notifs, _, _ := piLineToACP("s1", line, "req-1")
	upd, _ := notifs[0]["update"].(map[string]any)
	if upd["sessionUpdate"] != "tool_call" {
		t.Fatalf("expected tool_call, got %v", upd["sessionUpdate"])
	}
	content, _ := upd["content"].(map[string]any)
	if content["status"] != "completed" || content["toolCallId"] != "call_1" {
		t.Fatalf("unexpected tool_call content: %v", content)
	}
}

func TestPiHistoryToACP(t *testing.T) {
	messages := []json.RawMessage{
		json.RawMessage(`{"role":"user","content":[{"type":"text","text":"hi"}]}`),
		json.RawMessage(`{"role":"assistant","content":[{"type":"thinking","thinking":"hmm"},{"type":"text","text":"hello"},{"type":"toolCall","id":"c1","name":"bash","arguments":{}}]}`),
	}
	notifs := piHistoryToACP("s1", messages)
	if len(notifs) != 4 {
		t.Fatalf("expected 4 notifications, got %d: %v", len(notifs), notifs)
	}
	// user message chunk
	upd0, _ := notifs[0]["update"].(map[string]any)
	if upd0["sessionUpdate"] != "user_message_chunk" {
		t.Fatalf("expected user_message_chunk, got %v", upd0["sessionUpdate"])
	}
	// assistant thought
	upd1, _ := notifs[1]["update"].(map[string]any)
	if upd1["sessionUpdate"] != "agent_thought_chunk" {
		t.Fatalf("expected agent_thought_chunk, got %v", upd1["sessionUpdate"])
	}
	// assistant text
	upd2, _ := notifs[2]["update"].(map[string]any)
	if upd2["sessionUpdate"] != "agent_message_chunk" {
		t.Fatalf("expected agent_message_chunk, got %v", upd2["sessionUpdate"])
	}
	// tool_call
	upd3, _ := notifs[3]["update"].(map[string]any)
	if upd3["sessionUpdate"] != "tool_call" {
		t.Fatalf("expected tool_call, got %v", upd3["sessionUpdate"])
	}
	content, _ := upd3["content"].(map[string]any)
	if content["toolCallId"] != "c1" || content["title"] != "bash" {
		t.Fatalf("unexpected tool_call content: %v", content)
	}
}

func TestBlocksToPiPrompt(t *testing.T) {
	blocks := []acpContentBlock{
		{Type: "text", Text: "Hello"},
		{Type: "image", Data: "aGVsbG8=", MimeType: "image/png"},
	}
	text, images, err := blocksToPiPrompt(blocks)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if text != "Hello" {
		t.Fatalf("expected 'Hello', got %q", text)
	}
	if len(images) != 1 || images[0].Data != "aGVsbG8=" || images[0].MIMEType != "image/png" {
		t.Fatalf("unexpected images: %+v", images)
	}
}

func TestBlocksToPiPromptEmpty(t *testing.T) {
	_, _, err := blocksToPiPrompt(nil)
	if err == nil {
		t.Fatalf("expected error for empty prompt")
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
