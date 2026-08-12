package connector

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// ACP (Agent Client Protocol) 对话侧实现。
// lay-connector 通过现有 /v1/data 隧道承载 ACP，作为 ACP agent：
// 接收 ACP 请求（JSON-RPC 2.0），并把附着会话的 pi (--mode rpc) 输出
// 翻译为 ACP session/update 通知。
//
// 工作区管理（项目/会话列表/选择）仍走现有 lay 协议；对话（prompt/流式/
// 取消/历史回放）以 ACP 为标准。

// ---- ACP JSON-RPC 信封 ----

// parseACPMessage 判断一行客户端消息是否为 ACP JSON-RPC 请求/通知。
func parseACPMessage(data []byte) (acpMessage, bool) {
	var msg acpMessage
	if json.Unmarshal(data, &msg) != nil || msg.Method == "" {
		return msg, false
	}
	return msg, true
}

type acpError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type acpMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *acpError       `json:"error,omitempty"`
}

func acpResponse(id any, result any) []byte {
	rb, err := json.Marshal(result)
	if err != nil {
		return nil
	}
	raw, err := json.Marshal(id)
	if err != nil {
		return nil
	}
	b, _ := json.Marshal(acpMessage{JSONRPC: "2.0", ID: raw, Result: rb})
	return b
}
func acpNotification(method string, params any) []byte {
	pb, err := json.Marshal(params)
	if err != nil {
		return nil
	}
	b, _ := json.Marshal(acpMessage{JSONRPC: "2.0", Method: method, Params: pb})
	return b
}
func acpErrorMessage(id json.RawMessage, code int, message string) []byte {
	b, _ := json.Marshal(acpMessage{JSONRPC: "2.0", ID: id, Error: &acpError{Code: code, Message: message}})
	return b
}

// ---- ACP 内容块 ----

type acpContentBlock struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

// blocksToPiPrompt 把 ACP 的 ContentBlock 数组转成 pi 的 prompt 文本与图片。
func blocksToPiPrompt(blocks []acpContentBlock) (string, []piImage, error) {
	var text strings.Builder
	var images []piImage
	for _, b := range blocks {
		switch b.Type {
		case "text":
			text.WriteString(b.Text)
		case "image":
			if b.Data == "" {
				return "", nil, errors.New("image block missing data")
			}
			mime := b.MimeType
			if mime == "" {
				mime = "image/jpeg"
			}
			images = append(images, piImage{Type: "image", Data: b.Data, MIMEType: mime})
		default:
			return "", nil, fmt.Errorf("unsupported content block: %s", b.Type)
		}
	}
	if strings.TrimSpace(text.String()) == "" && len(images) == 0 {
		return "", nil, errors.New("prompt is empty")
	}
	return text.String(), images, nil
}

// ---- pi 事件 → ACP 通知 ----

// piLineToACP 把一行 pi RPC 输出翻译为 ACP session/update 通知参数列表。
// 返回 (notifications, promptDone, stopReason)。
func piLineToACP(sessionID string, line []byte, messageID string) ([]map[string]any, bool, string) {
	var event struct {
		Type    string `json:"type"`
		Command string `json:"command"`
		Success bool   `json:"success"`
	}
	if err := json.Unmarshal(line, &event); err != nil {
		return nil, false, ""
	}
	switch event.Type {
	case "agent_settled":
		return nil, true, "end_turn"
	case "message_update":
		var mu struct {
			AssistantMessageEvent *struct {
				Type        string `json:"type"`
				Delta       any    `json:"delta"`
				ToolCallID  string `json:"toolCallId"`
				ToolName    string `json:"toolName"`
			} `json:"assistantMessageEvent"`
		}
		if json.Unmarshal(line, &mu) != nil || mu.AssistantMessageEvent == nil {
			return nil, false, ""
		}
		ev := mu.AssistantMessageEvent
		switch ev.Type {
		case "text_delta":
			return []map[string]any{acpUpdate(sessionID, "agent_message_chunk", messageID, map[string]any{"type": "text", "text": strOr(ev.Delta)})}, false, ""
		case "thinking_delta":
			return []map[string]any{acpUpdate(sessionID, "agent_thought_chunk", messageID, map[string]any{"type": "text", "text": strOr(ev.Delta)})}, false, ""
		case "toolcall_start", "toolcall_end":
			if ev.ToolCallID != "" {
				tc := map[string]any{"toolCallId": ev.ToolCallID, "title": ev.ToolName, "kind": "other", "status": "in_progress"}
				if ev.Type == "toolcall_end" {
					tc["status"] = "completed"
				}
				return []map[string]any{acpUpdate(sessionID, "tool_call", messageID, tc)}, false, ""
			}
		}
	}
	return nil, false, ""
}

func acpUpdate(sessionID, kind, messageID string, content map[string]any) map[string]any {
	return map[string]any{
		"sessionId": sessionID,
		"update": map[string]any{
			"sessionUpdate": kind,
			"messageId":     messageID,
			"content":       content,
		},
	}
}

func strOr(v any) string {
	if v == nil {
		return ""
	}
	switch t := v.(type) {
	case string:
		return t
	default:
		return fmt.Sprintf("%v", t)
	}
}

// piHistoryToACP 把 pi get_messages 返回的历史翻译为一组 ACP session/update 通知。
func piHistoryToACP(sessionID string, rawMessages []json.RawMessage) []map[string]any {
	var out []map[string]any
	for index, raw := range rawMessages {
		var msg struct {
			Role    string          `json:"role"`
			Content json.RawMessage `json:"content"`
			ToolCallID string      `json:"toolCallId"`
			ToolName  string       `json:"toolName"`
			IsError   bool         `json:"isError"`
		}
		if json.Unmarshal(raw, &msg) != nil {
			continue
		}
		messageID := fmt.Sprintf("history-%d", index)
		switch msg.Role {
		case "user":
			for _, part := range historyContentParts(msg.Content) {
				if part.Type == "text" {
					out = append(out, acpUpdate(sessionID, "user_message_chunk", messageID, map[string]any{"type": "text", "text": part.Text}))
				}
			}
		case "assistant":
			for _, part := range historyContentParts(msg.Content) {
				switch part.Type {
				case "text":
					out = append(out, acpUpdate(sessionID, "agent_message_chunk", messageID, map[string]any{"type": "text", "text": part.Text}))
				case "thinking":
					out = append(out, acpUpdate(sessionID, "agent_thought_chunk", messageID, map[string]any{"type": "text", "text": part.Text}))
				case "toolCall":
					out = append(out, acpUpdate(sessionID, "tool_call", messageID, map[string]any{"toolCallId": part.ToolCallID, "title": part.ToolName, "kind": "other", "status": "completed"}))
				}
			}
		}
	}
	return out
}

type historyPart struct {
	Type       string `json:"type"`
	Text       string `json:"text"`
	Thinking   string `json:"thinking"`
	ToolCallID string `json:"toolCallId"`
	ToolName   string `json:"toolName"`
	ID         string `json:"id"`
	Name       string `json:"name"`
}

func historyContentParts(content json.RawMessage) []historyPart {
	var parts []historyPart
	if json.Unmarshal(content, &parts) != nil {
		return nil
	}
	// toolCall 结构兼容 id/name 与 toolCallId/toolName 两种命名
	for i := range parts {
		if parts[i].Type == "toolCall" {
			if parts[i].ToolCallID == "" {
				parts[i].ToolCallID = parts[i].ID
			}
			if parts[i].ToolName == "" {
				parts[i].ToolName = parts[i].Name
			}
		}
	}
	return parts
}

// ---- ACP 方法分发（基于附着会话） ----

// handleACPMethod 分发一个 ACP 方法。attached 为当前附着的 lay 会话（可为 nil）。
func (c *Connector) handleACPMethod(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	switch msg.Method {
	case "initialize":
		c.acpInitialize(socket, msg)
	case "session/prompt":
		c.acpPrompt(socket, attached, msg)
	case "session/cancel":
		c.acpCancel(socket, attached, msg)
	case "session/load":
		c.acpLoad(socket, attached, msg)
	case "session/set_config_option":
		c.acpSetConfig(socket, attached, msg)
	case "fs/read_text_file":
		c.acpReadFile(socket, msg)
	default:
		if len(msg.ID) > 0 {
			_ = socket.write(1, acpErrorMessage(msg.ID, -32601, "method not found"))
		}
	}
}

func (c *Connector) acpInitialize(socket *clientSocket, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	_ = socket.write(1, acpResponse(msg.ID, map[string]any{
		"protocolVersion": 1,
		"agentCapabilities": map[string]any{
			"loadSession": true,
			"promptCapabilities": map[string]any{
				"image": true,
			},
			"sessionCapabilities": map[string]any{
				"resume": true,
				"close":  true,
			},
		},
		"agentInfo": map[string]any{"name": "lay-connector (pi)", "version": "0.1"},
	}))
}

// acpPrompt 发送 prompt 到附着会话。
func (c *Connector) acpPrompt(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	if len(msg.ID) == 0 || attached == nil {
		return
	}
	var params struct {
		Prompt []acpContentBlock `json:"prompt"`
	}
	if json.Unmarshal(msg.Params, &params) != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32602, "invalid params"))
		return
	}
	text, images, err := blocksToPiPrompt(params.Prompt)
	if err != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32602, err.Error()))
		return
	}
	attached.beginPrompt(msg.ID)
	command := piCommand{ID: msg.ID, Type: "prompt", Message: &text, Images: images}
	parsed, _ := json.Marshal(command)
	if writeErr := attached.write(parsed); writeErr != nil {
		attached.endPrompt(msg.ID)
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, writeErr.Error()))
		return
	}
}

// acpCancel 取消附着会话当前生成。
func (c *Connector) acpCancel(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	if attached == nil {
		if len(msg.ID) > 0 {
			_ = socket.write(1, acpErrorMessage(msg.ID, -32001, "session not found"))
		}
		return
	}
	abort, _ := json.Marshal(piCommand{Type: "abort"})
	_ = attached.write(abort)
	if len(msg.ID) > 0 {
		_ = socket.write(1, acpResponse(msg.ID, map[string]any{"stopReason": "cancelled"}))
	}
}

// acpLoad 请求历史：向 pi 发送 get_messages，响应到达时以 session/update 回放。
func (c *Connector) acpLoad(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	if len(msg.ID) == 0 || attached == nil {
		return
	}
	attached.beginLoad(msg.ID)
	getMessages, _ := json.Marshal(piCommand{Type: "get_messages", ID: msg.ID})
	if writeErr := attached.write(getMessages); writeErr != nil {
		attached.endLoad(msg.ID)
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, writeErr.Error()))
		return
	}
}

// acpSetConfig 设置会话配置（模型/思考强度），映射到 pi set_model / set_thinking_level。
func (c *Connector) acpSetConfig(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	if len(msg.ID) == 0 || attached == nil {
		return
	}
	var raw map[string]any
	if err := json.Unmarshal(msg.Params, &raw); err != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32602, "invalid params"))
		return
	}
	configID, _ := raw["configId"].(string)
	value := ""
	if v, ok := raw["value"].(string); ok {
		value = v
	} else if obj, ok := raw["value"].(map[string]any); ok {
		value, _ = obj["value"].(string)
	}
	var cmd piCommand
	switch configID {
	case "model":
		provider, modelID := splitModelRef(value)
		cmd = piCommand{Type: "set_model", Provider: provider, ModelID: modelID}
	case "thinkingLevel":
		cmd = piCommand{Type: "set_thinking_level", Level: value}
	default:
		_ = socket.write(1, acpErrorMessage(msg.ID, -32602, "unknown configId"))
		return
	}
	parsed, err := json.Marshal(cmd)
	if err != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32603, "internal error"))
		return
	}
	if writeErr := attached.write(parsed); writeErr != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, writeErr.Error()))
		return
	}
	_ = socket.write(1, acpResponse(msg.ID, map[string]any{"ok": true}))
	// 乐观回显，让客户端立即更新选择器
	_ = socket.write(1, acpConfigUpdate(attached.id, configID, value))
}

func splitModelRef(ref string) (provider, modelID string) {
	if i := strings.Index(ref, "/"); i > 0 {
		return ref[:i], ref[i+1:]
	}
	return "", ref
}

func acpConfigUpdate(sessionID, configID, value string) []byte {
	return acpNotification("session/update", map[string]any{
		"sessionId": sessionID,
		"update": map[string]any{
			"sessionUpdate": "config_option_update",
			"configId":      configID,
			"value":         value,
		},
	})
}

// acpReadFile 读取远程文本文件。
func (c *Connector) acpReadFile(socket *clientSocket, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	var params struct {
		URI string `json:"uri"`
	}
	if json.Unmarshal(msg.Params, &params) != nil || params.URI == "" {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32602, "uri is required"))
		return
	}
	path := strings.TrimPrefix(params.URI, "file://")
	content, err := readRemoteTextFile(path)
	if err != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, err.Error()))
		return
	}
	_ = socket.write(1, acpResponse(msg.ID, map[string]any{"uri": params.URI, "text": content}))
}
