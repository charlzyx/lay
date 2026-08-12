package connector

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"time"
)

// ACP (Agent Client Protocol) 对话侧实现。
// lay-connector 通过现有 /v1/data 隧道承载 ACP，作为 ACP agent：
// 接收 ACP 请求（JSON-RPC 2.0），并把附着会话的 ACP 运行时输出
// 转发为 ACP session/update 通知。
//
// 工作区管理（项目/会话列表/选择）仍走现有 lay 协议；对话（prompt/流式/
// 取消/历史回放）以 ACP 为标准，由外部 ACP agent 运行时处理。

// ---- ACP JSON-RPC 信封 ----

// parseACPMessage 判断一行客户端消息是否为 ACP JSON-RPC 请求/通知。
func parseACPMessage(data []byte) (acpMessage, bool) {
	var msg acpMessage
	if json.Unmarshal(data, &msg) != nil || msg.Method == "" {
		return msg, false
	}
	return msg, true
}

func parseACPMessageOrResponse(data []byte) (acpMessage, bool) {
	var msg acpMessage
	if json.Unmarshal(data, &msg) != nil {
		return msg, false
	}
	return msg, true
}

func isACPResponse(data []byte) bool {
	msg, ok := parseACPMessageOrResponse(data)
	return ok && msg.Method == "" && len(msg.ID) > 0 && (len(msg.Result) > 0 || msg.Error != nil)
}

func isExternalSession(session *managedPiSession) bool {
	if session == nil {
		return false
	}
	session.mu.Lock()
	defer session.mu.Unlock()
	return session.agentID != ""
}

type acpError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

// acpErrorDetails 提取 ACP 错误中的 data.details（如 codex 的 "no rollout found ..."），
// 用于判断“空会话/无历史”等可恢复情况。
func acpErrorDetails(e *acpError) string {
	if e == nil || len(e.Data) == 0 {
		return ""
	}
	var data struct {
		Details string `json:"details"`
	}
	if json.Unmarshal(e.Data, &data) == nil && data.Details != "" {
		return "(" + data.Details + ")"
	}
	return "(" + string(e.Data) + ")"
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

// ---- ACP 方法分发（基于附着会话） ----

// handleACPMethod 分发一个 ACP 方法。attached 为当前附着的 lay 会话（可为 nil）。
// 除 initialize（未附着时由 connector 应答，附着时回放存储的外部初始化结果）
// 与本地 fs/read_text_file 外，所有方法都转发给外部 ACP 运行时。
func (c *Connector) handleACPMethod(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	if msg.Method == "initialize" {
		c.acpInitialize(socket, msg, attached)
		return
	}
	if msg.Method == "fs/read_text_file" {
		c.acpReadFile(socket, msg)
		return
	}
	c.handleExternalACP(socket, attached, msg)
}

// acpInitialize 应答 initialize：附着外部会话时回放存储的外部初始化结果，
// 未附着时返回 connector 自身的 ACP 能力描述。
func (c *Connector) acpInitialize(socket *clientSocket, msg acpMessage, attached *managedPiSession) {
	if len(msg.ID) == 0 {
		return
	}
	if isExternalSession(attached) {
		attached.mu.Lock()
		var backendResult map[string]any
		if len(attached.externalInitResult) > 0 {
			_ = json.Unmarshal(attached.externalInitResult, &backendResult)
		}
		attached.mu.Unlock()
		response := map[string]any{"protocolVersion": 1}
		if backendResult != nil {
			if capabilities, ok := backendResult["agentCapabilities"]; ok {
				response["agentCapabilities"] = capabilities
			}
			if info, ok := backendResult["agentInfo"]; ok {
				response["agentInfo"] = info
			}
		}
		if _, ok := response["agentCapabilities"]; !ok {
			response["agentCapabilities"] = map[string]any{}
		}
		_ = socket.write(1, acpResponse(msg.ID, response))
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
		"agentInfo": map[string]any{"name": "lay-connector", "version": "0.1"},
	}))
}

func rewriteMobileToExternal(message acpMessage, layID, backendID string) acpMessage {
	if len(message.Params) > 0 {
		message.Params = rewriteSessionID(message.Params, layID, backendID)
	}
	if len(message.Result) > 0 {
		message.Result = rewriteSessionID(message.Result, layID, backendID)
	}
	return message
}

func rewriteExternalToMobile(message acpMessage, layID, backendID string) acpMessage {
	if len(message.Params) > 0 {
		message.Params = rewriteSessionID(message.Params, backendID, layID)
	}
	if len(message.Result) > 0 {
		message.Result = rewriteSessionID(message.Result, backendID, layID)
	}
	return message
}

func rewriteExternalMessage(message acpMessage, layID, backendID string) acpMessage {
	return rewriteExternalToMobile(message, layID, backendID)
}

func rewriteSessionID(raw json.RawMessage, from, to string) json.RawMessage {
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return raw
	}
	var rewrite func(any) any
	rewrite = func(v any) any {
		if obj, ok := v.(map[string]any); ok {
			for key, child := range obj {
				if key == "sessionId" {
					if str, ok := child.(string); ok && str == from {
						obj[key] = to
					}
				} else {
					obj[key] = rewrite(child)
				}
			}
		} else if list, ok := v.([]any); ok {
			for i := range list {
				list[i] = rewrite(list[i])
			}
		}
		return v
	}
	return func() json.RawMessage {
		b, err := json.Marshal(rewrite(value))
		if err != nil {
			return raw
		}
		return b
	}()
}

func (c *Connector) handleExternalACP(socket *clientSocket, attached *managedPiSession, msg acpMessage) {
	if attached == nil {
		if len(msg.ID) > 0 && socket != nil {
			_ = socket.write(1, acpErrorMessage(msg.ID, -32000, "external ACP runtime is unavailable"))
		}
		return
	}
	runtime := attached.snapshotExternalRuntime()
	if runtime == nil {
		if len(msg.ID) > 0 && socket != nil {
			_ = socket.write(1, acpErrorMessage(msg.ID, -32000, "external ACP runtime is unavailable"))
		}
		return
	}
	if msg.Method == "session/load" {
		c.handleExternalLoad(socket, attached, runtime, msg)
		return
	}
	if msg.Method == "session/set_config_option" {
		log.Printf("[lay] set_config_option session=%s params=%s", attached.id, string(msg.Params))
		msg = rewriteMobileToExternal(msg, attached.id, attached.backendSessionID)
		msg.Params = rewriteConfigOptionID(msg.Params, true)
		if err := runtime.send(msg); err != nil && len(msg.ID) > 0 && socket != nil {
			_ = socket.write(1, acpErrorMessage(msg.ID, -32000, err.Error()))
		}
		return
	}
	msg = rewriteMobileToExternal(msg, attached.id, attached.backendSessionID)
	if err := runtime.send(msg); err != nil && len(msg.ID) > 0 && socket != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, err.Error()))
	}
}

// handleExternalLoad 拦截移动端 session/load：补齐 backend 要求的 cwd/mcpServers，
// 并在响应中注入 session/new 时缓存的 configOptions，供移动端设置模型/思考强度。
func (c *Connector) handleExternalLoad(socket *clientSocket, attached *managedPiSession, runtime *acpProcess, msg acpMessage) {
	if len(msg.ID) == 0 {
		return
	}
	attached.mu.Lock()
	backendID := attached.backendSessionID
	cwd := attached.directory
	configOptions := append(json.RawMessage(nil), attached.externalConfigOptions...)
	attached.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	response, err := runtime.request(ctx, msg.ID, "session/load", map[string]any{
		"sessionId":  backendID,
		"cwd":        cwd,
		"mcpServers": []any{},
	})
	if err != nil {
		// 部分 agent（如 codex）对空会话/无历史的 load 返回 -32603
		// （no rollout found / not found）。对新建会话这属于正常情况：
		// 返回空历史即可，不当作失败暴露给客户端。
		if looksLikeEmptySessionLoad(err) {
			result := map[string]any{"sessionId": attached.id}
			if len(configOptions) > 0 {
				var opts any
				if json.Unmarshal(configOptions, &opts) == nil {
					result["configOptions"] = opts
				}
			}
			_ = socket.write(1, acpResponse(msg.ID, result))
			return
		}
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, err.Error()))
		return
	}
	result := map[string]any{}
	if len(response.Result) > 0 {
		_ = json.Unmarshal(response.Result, &result)
	}
	result = rewriteSessionIDMap(result, backendID, attached.id)
	if len(configOptions) > 0 {
		var opts any
		if json.Unmarshal(configOptions, &opts) == nil {
			result["configOptions"] = opts
		}
	}
	_ = socket.write(1, acpResponse(msg.ID, result))
}

// rewriteConfigOptionID 在 Lay 的 thinkingLevel 与 backend 的 thought_level 之间转换。
// toBackend=true 时 Lay→backend，否则 backend→Lay。仅处理 configId 字段。
// looksLikeEmptySessionLoad 判断 session/load 错误是否属于“空会话/无历史”的
// 正常情况（部分 agent 返回 -32603 + no rollout / not found / empty）。
func looksLikeEmptySessionLoad(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "no rollout found") ||
		strings.Contains(msg, "not found") ||
		strings.Contains(msg, "empty session") ||
		strings.Contains(msg, "no messages")
}

func rewriteConfigOptionID(raw json.RawMessage, toBackend bool) json.RawMessage {
	if len(raw) == 0 {
		return raw
	}
	var params map[string]any
	if json.Unmarshal(raw, &params) != nil {
		return raw
	}
	if toBackend {
		if id, ok := params["configId"].(string); ok && id == "thinkingLevel" {
			params["configId"] = "thought_level"
		}
	} else {
		if id, ok := params["configId"].(string); ok && id == "thought_level" {
			params["configId"] = "thinkingLevel"
		}
	}
	b, err := json.Marshal(params)
	if err != nil {
		return raw
	}
	return b
}

// rewriteUpdateConfigOptionID 把 session/update 通知里 update.configId 的
// thought_level 转回移动端使用的 thinkingLevel。
func rewriteUpdateConfigOptionID(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return raw
	}
	var params map[string]any
	if json.Unmarshal(raw, &params) != nil {
		return raw
	}
	update, ok := params["update"].(map[string]any)
	if !ok {
		return raw
	}
	if id, ok := update["configId"].(string); ok && id == "thought_level" {
		update["configId"] = "thinkingLevel"
	}
	b, err := json.Marshal(params)
	if err != nil {
		return raw
	}
	return b
}

// rewriteSessionIDMap 把结果中的 sessionId 从 backend 改写回 Lay id。
func rewriteSessionIDMap(result map[string]any, from, to string) map[string]any {
	for key, value := range result {
		if key == "sessionId" {
			if str, ok := value.(string); ok && str == from {
				result[key] = to
			}
		}
	}
	return result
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
		Path string `json:"path"`
	}
	if json.Unmarshal(msg.Params, &params) != nil || params.Path == "" {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32602, "path is required"))
		return
	}
	content, err := readRemoteTextFile(params.Path)
	if err != nil {
		_ = socket.write(1, acpErrorMessage(msg.ID, -32000, err.Error()))
		return
	}
	_ = socket.write(1, acpResponse(msg.ID, map[string]any{"path": params.Path, "text": content}))
}
