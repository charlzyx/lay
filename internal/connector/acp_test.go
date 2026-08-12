package connector

import (
	"encoding/json"
	"testing"
)

func TestTranslatePiLineTextDelta(t *testing.T) {
	line := []byte(`{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Hello "}}`)
	notifs, done, reason := translatePiLine("sess1", line, json.RawMessage(`"req-1"`))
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

func TestTranslatePiLineThinkingDelta(t *testing.T) {
	line := []byte(`{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"reasoning..."}}`)
	notifs, _, _ := translatePiLine("s1", line, json.RawMessage(`"req-1"`))
	upd, _ := notifs[0]["update"].(map[string]any)
	if upd["sessionUpdate"] != "agent_thought_chunk" {
		t.Fatalf("expected agent_thought_chunk, got %v", upd["sessionUpdate"])
	}
}

func TestTranslatePiLineSettled(t *testing.T) {
	line := []byte(`{"type":"agent_settled"}`)
	notifs, done, reason := translatePiLine("s1", line, json.RawMessage(`"req-1"`))
	if !done || reason != "end_turn" {
		t.Fatalf("expected done end_turn, got %v %v", done, reason)
	}
	if len(notifs) != 0 {
		t.Fatalf("expected no notifications on settle")
	}
}

func TestTranslatePiLineToolCallEnd(t *testing.T) {
	line := []byte(`{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","toolCallId":"call_1","toolName":"bash"}}`)
	notifs, _, _ := translatePiLine("s1", line, json.RawMessage(`"req-1"`))
	upd, _ := notifs[0]["update"].(map[string]any)
	if upd["sessionUpdate"] != "tool_call" {
		t.Fatalf("expected tool_call, got %v", upd["sessionUpdate"])
	}
	content, _ := upd["content"].(map[string]any)
	if content["status"] != "completed" || content["toolCallId"] != "call_1" {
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

func TestParseACPMessage(t *testing.T) {
	msg, ok := parseACPMessage([]byte(`{"jsonrpc":"2.0","id":1,"method":"initialize"}`))
	if !ok || msg.Method != "initialize" {
		t.Fatalf("expected initialize, got %+v ok=%v", msg, ok)
	}
	_, ok = parseACPMessage([]byte(`{"id":"1","type":"projects.list"}`))
	if ok {
		t.Fatalf("lay command should not be parsed as ACP")
	}
}

func TestACPFraming(t *testing.T) {
	resp, err := acpResponse(7, map[string]any{"sessionId": "abc"})
	if err != nil {
		t.Fatalf("error: %v", err)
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
