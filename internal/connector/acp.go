package connector

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
)

// ACP (Agent Client Protocol) agent 侧实现。
// lay-connector 通过现有 /v1/data 隧道承载 ACP：接收 ACP 请求（JSON-RPC 2.0），
// 并把内部 pi (--mode rpc) 的事件翻译为 ACP session/update 通知。
// 会话与项目管理仍走现有 lay 协议；对话（prompt/流式/取消）走 ACP。

// ---- ACP JSON-RPC 信封 ----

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

func acpRequest(id any, method string, params any) ([]byte, error) {
	return json.Marshal(acpMessage{JSONRPC: "2.0", ID: mustRawID(id), Method: method, Params: mustRaw(params)})
}
func acpResponse(id any, result any) ([]byte, error) {
	return json.Marshal(acpMessage{JSONRPC: "2.0", ID: mustRawID(id), Result: mustRaw(result)})
}
func acpNotification(method string, params any) ([]byte, error) {
	return json.Marshal(acpMessage{JSONRPC: "2.0", Method: method, Params: mustRaw(params)})
}
func acpErrorResponse(id any, code int, message string) ([]byte, error) {
	return json.Marshal(acpMessage{JSONRPC: "2.0", ID: mustRawID(id), Error: &acpError{Code: code, Message: message}})
}

func mustRawID(id any) json.RawMessage {
	if id == nil {
		return nil
	}
	b, err := json.Marshal(id)
	if err != nil {
		return nil
	}
	return b
}
func mustRaw(v any) json.RawMessage {
	if v == nil {
		return nil
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	return b
}

// ---- ACP 会话 ----

type acpAgent struct {
	connector *Connector
	mu        sync.Mutex
	sessions  map[string]*acpSession
}

type acpSession struct {
	id        string
	directory string
	model     string
	process   *piProcess

	mu            sync.Mutex
	currentPrompt json.RawMessage // 当前 prompt 请求 id（用于结束回包）
	streaming     bool
	closed        bool
}

func (a *acpAgent) get(id string) (*acpSession, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	s, ok := a.sessions[id]
	return s, ok
}

func (a *acpAgent) add(s *acpSession) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.sessions == nil {
		a.sessions = make(map[string]*acpSession)
	}
	a.sessions[s.id] = s
}

func (a *acpAgent) remove(id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.sessions, id)
}

// ---- 顶层隧道处理 ----

// parseACPMessage 判断一行客户端消息是否为 ACP JSON-RPC 请求/通知。
func parseACPMessage(data []byte) (acpMessage, bool) {
	var msg acpMessage
	if json.Unmarshal(data, &msg) != nil || msg.Method == "" {
		return msg, false
	}
	return msg, true
}

// handleACPMethod 分发一个 ACP 方法（与现有 lay 命令共存于同一隧道）。
func (c *Connector) handleACPMethod(s *clientSocket, agent *acpAgent, msg acpMessage) {
	switch msg.Method {
	case "initialize":
		c.acpInitialize(s, agent, msg)
	case "session/new":
		c.acpSessionNew(s, agent, msg)
	case "session/prompt":
		c.acpPrompt(s, agent, msg)
	case "session/cancel":
		c.acpCancel(s, agent, msg)
	case "session/close":
	c.acpClose(s, agent, msg)
	case "fs/read_text_file":
		c.acpReadFile(s, agent, msg)
	default:
		if len(msg.ID) > 0 {
			_ = s.json(acpErrorMessage(msg.ID, -32601, "method not found"))
		}
	}
}

func acpErrorMessage(id json.RawMessage, code int, message string) []byte {
	b, _ := json.Marshal(acpMessage{JSONRPC: "2.0", ID: id, Error: &acpError{Code: code, Message: message}})
	return b
}

// ---- initialize ----

func (c *Connector) acpInitialize(s *clientSocket, agent *acpAgent, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	// 能力协商：ACP 协议版本 1。
	result := map[string]any{
		"protocolVersion": 1,
		"agentCapabilities": map[string]any{
			"loadSession": true,
			"promptCapabilities": map[string]any{
				"image": true,
				"audio": false,
				"embeddedContext": false,
			},
			"sessionCapabilities": map[string]any{
				"list":   true,
				"resume": true,
				"close":  true,
			},
		},
		"agentInfo": map[string]any{
			"name":    "lay-connector (pi)",
			"version": "0.1",
		},
	}
	_ = s.json(acpResponseMessage(msg.ID, result))
}

// ---- session/new ----

type acpNewSessionParams struct {
	Cwd            string `json:"cwd"`
	AdditionalDirs []string `json:"additionalDirectories,omitempty"`
}

func (c *Connector) acpSessionNew(s *clientSocket, agent *acpAgent, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	var params acpNewSessionParams
	if err := json.Unmarshal(msg.Params, &params); err != nil || params.Cwd == "" {
		_ = s.json(acpErrorMessage(msg.ID, -32602, "cwd is required"))
		return
	}
	resolved, err := validateDirectory(params.Cwd)
	if err != nil {
		_ = s.json(acpErrorMessage(msg.ID, -32000, err.Error()))
		return
	}
	id := randomID()
	process, err := startPiProcess(context.Background(), c.opts.PiExecutable, resolved, c.opts.PiModel, id, "", layRenderInstructions)
	if err != nil {
		_ = s.json(acpErrorMessage(msg.ID, -32000, fmt.Sprintf("start pi: %v", err)))
		return
	}
	sess := &acpSession{id: id, directory: resolved, model: c.opts.PiModel, process: process}
	agent.add(sess)
	_ = s.json(acpResponseMessage(msg.ID, map[string]any{"sessionId": id}))
	// 后台读取 pi 输出并翻译为 ACP 通知
	go c.acpReadOutput(s, agent, sess)
}

// ---- session/prompt ----

type acpPromptParams struct {
	SessionID string            `json:"sessionId"`
	Prompt    []acpContentBlock `json:"prompt"`
}

// ACP ContentBlock：文本与图片（data/mimeType 在顶层，与 MCP 结构兼容）。
type acpContentBlock struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

func (c *Connector) acpPrompt(s *clientSocket, agent *acpAgent, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	var params acpPromptParams
	if err := json.Unmarshal(msg.Params, &params); err != nil || params.SessionID == "" {
		_ = s.json(acpErrorMessage(msg.ID, -32602, "sessionId is required"))
		return
	}
	sess, ok := agent.get(params.SessionID)
	if !ok {
		_ = s.json(acpErrorMessage(msg.ID, -32001, "session not found"))
		return
	}
	// 把 ACP ContentBlock 转成 pi prompt。
	text, images, err := blocksToPiPrompt(params.Prompt)
	if err != nil {
		_ = s.json(acpErrorMessage(msg.ID, -32602, err.Error()))
		return
	}
	sess.mu.Lock()
	if sess.streaming {
		sess.mu.Unlock()
		_ = s.json(acpErrorMessage(msg.ID, -32002, "session is busy streaming"))
		return
	}
	sess.streaming = true
	sess.currentPrompt = msg.ID
	sess.mu.Unlock()

	command := piCommand{ID: msg.ID, Type: "prompt", Message: &text, Images: images}
	parsed, err := json.Marshal(command)
	if err != nil {
		sess.endStreaming()
		_ = s.json(acpErrorMessage(msg.ID, -32603, "internal error"))
		return
	}
	if err := sess.process.writeJSON(parsed); err != nil {
		sess.endStreaming()
		_ = s.json(acpErrorMessage(msg.ID, -32000, fmt.Sprintf("write pi: %v", err)))
		return
	}
}

// ---- session/cancel ----

func (c *Connector) acpCancel(s *clientSocket, agent *acpAgent, msg acpMessage) {
	var params struct {
		SessionID string `json:"sessionId"`
	}
	if json.Unmarshal(msg.Params, &params) != nil || params.SessionID == "" {
		if len(msg.ID) > 0 {
			_ = s.json(acpErrorMessage(msg.ID, -32602, "sessionId is required"))
		}
		return
	}
	sess, ok := agent.get(params.SessionID)
	if !ok {
		if len(msg.ID) > 0 {
			_ = s.json(acpErrorMessage(msg.ID, -32001, "session not found"))
		}
		return
	}
	abort, _ := json.Marshal(piCommand{Type: "abort"})
	_ = sess.process.writeJSON(abort)
	if len(msg.ID) > 0 {
		_ = s.json(acpResponseMessage(msg.ID, map[string]any{"stopReason": "cancelled"}))
	}
}

// ---- session/close ----

func (c *Connector) acpClose(s *clientSocket, agent *acpAgent, msg acpMessage) {
	var params struct {
		SessionID string `json:"sessionId"`
	}
	_ = json.Unmarshal(msg.Params, &params)
	if params.SessionID != "" {
		if sess, ok := agent.get(params.SessionID); ok {
			sess.close()
			agent.remove(params.SessionID)
		}
	}
	if len(msg.ID) > 0 {
		_ = s.json(acpResponseMessage(msg.ID, map[string]any{}))
	}
}

// ---- fs/read_text_file ----

func (c *Connector) acpReadFile(s *clientSocket, agent *acpAgent, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	var params struct {
		URI       string `json:"uri"`
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(msg.Params, &params); err != nil || params.URI == "" {
		_ = s.json(acpErrorMessage(msg.ID, -32602, "uri is required"))
		return
	}
	path := strings.TrimPrefix(params.URI, "file://")
	content, err := readRemoteTextFile(path)
	if err != nil {
		_ = s.json(acpErrorMessage(msg.ID, -32000, err.Error()))
		return
	}
	_ = s.json(acpResponseMessage(msg.ID, map[string]any{
		"uri":  params.URI,
		"text": content,
	}))
}

// ---- 读取 pi 输出并翻译为 ACP 通知 ----

func (c *Connector) acpReadOutput(s *clientSocket, agent *acpAgent, sess *acpSession) {
	reader := newLFJSONReader(sess.process.stdout, piRPCMaxLine)
	for {
		line, err := reader.next()
		if err != nil {
			break
		}
		notifications, done, stopReason := translatePiLine(sess.id, line, sess.currentPromptID())
		for _, n := range notifications {
			_ = s.json(acpNotificationMessage("session/update", n))
		}
		if done {
			promptID := sess.takeCurrentPrompt()
			sess.endStreaming()
			if len(promptID) > 0 {
				_ = s.json(acpResponseMessage(promptID, map[string]any{"stopReason": stopReason}))
			}
		}
	}
	<-sess.process.waitDone
	sess.mu.Lock()
	sess.closed = true
	sess.mu.Unlock()
}

// ---- 工具函数 ----

func (s *acpSession) currentPromptID() json.RawMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.currentPrompt
}
func (s *acpSession) takeCurrentPrompt() json.RawMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.currentPrompt
	s.currentPrompt = nil
	return id
}
func (s *acpSession) endStreaming() {
	s.mu.Lock()
	s.streaming = false
	s.mu.Unlock()
}
func (s *acpSession) close() {
	s.mu.Lock()
	if s.process != nil && !s.closed {
		s.process.close()
	}
	s.closed = true
	s.mu.Unlock()
}

func acpResponseMessage(id json.RawMessage, result any) []byte {
	b, _ := acpResponse(id, result)
	return b
}
func acpNotificationMessage(method string, params any) []byte {
	b, _ := acpNotification(method, params)
	return b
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

// translatePiLine 把一行 pi RPC 输出翻译为一个或多个 ACP session/update 通知参数。
// 返回 (notifications, promptDone, stopReason)。promptDone 表示当前 prompt 轮次已结束。
func translatePiLine(sessionID string, line []byte, promptID json.RawMessage) ([]map[string]any, bool, string) {
	var event struct {
		Type    string `json:"type"`
		Command string `json:"command"`
		Success bool   `json:"success"`
	}
	if err := json.Unmarshal(line, &event); err != nil {
		return nil, false, ""
	}
	messageID := ""
	if len(promptID) > 0 {
		_ = json.Unmarshal(promptID, &messageID)
	}
	if messageID == "" {
		messageID = "turn"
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
				ContentIndex int   `json:"contentIndex"`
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
	case json.Number:
		return t.String()
	default:
		return fmt.Sprintf("%v", t)
	}
}
