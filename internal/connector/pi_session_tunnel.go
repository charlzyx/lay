package connector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"

	"github.com/gorilla/websocket"
)

type sessionCommand struct {
	ID            json.RawMessage `json:"id,omitempty"`
	Type          string          `json:"type"`
	ProjectID     string          `json:"projectId,omitempty"`
	SessionID     string          `json:"sessionId,omitempty"`
	Name          string          `json:"name,omitempty"`
	Directory     string          `json:"directory,omitempty"`
	Path          string          `json:"path,omitempty"`
	Model         string          `json:"model,omitempty"`
	ThinkingLevel string          `json:"thinkingLevel,omitempty"`
}

type bridgeErrorResponse struct {
	Type    string `json:"type"`
	ID      any    `json:"id,omitempty"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (c *Connector) runManagedPiTunnel(socket *clientSocket) {
	if c.piSessions == nil {
		writeBridgeError(socket, nil, "UNAVAILABLE", "Pi session manager is unavailable")
		return
	}
	if socket.json(map[string]any{"type": "bridge.ready", "adapter": "pi", "version": 2, "mode": "projects"}) != nil {
		return
	}
	var attached *managedPiSession
	defer func() {
		if attached != nil {
			attached.detach(socket)
		}
	}()
	// ACP agent：与 lay 命令共存于同一隧道，用于对话（prompt/流式/取消）。
	acp := &acpAgent{connector: c}
	defer func() {
		acp.mu.Lock()
		for _, sess := range acp.sessions {
			sess.close()
		}
		acp.mu.Unlock()
	}()
	for {
		kind, data, err := socket.conn.ReadMessage()
		if err != nil {
			return
		}
		if kind != websocket.TextMessage {
			writeBridgeError(socket, nil, "BAD_COMMAND", "text JSON commands only")
			continue
		}
		// ACP JSON-RPC 请求/通知优先分发。
		if am, ok := parseACPMessage(data); ok {
			c.handleACPMethod(socket, acp, am)
			continue
		}
		var envelope struct {
			ID   json.RawMessage `json:"id,omitempty"`
			Type string          `json:"type"`
		}
		if json.Unmarshal(data, &envelope) != nil || envelope.Type == "" {
			writeBridgeError(socket, nil, "BAD_COMMAND", "command must be a valid JSON object")
			continue
		}
		command := sessionCommand{ID: envelope.ID, Type: envelope.Type}
		if !isPiCommand(envelope.Type) {
			command, err = parseSessionCommand(data)
			if err != nil {
				writeBridgeError(socket, nil, "BAD_COMMAND", err.Error())
				continue
			}
		}
		id := rawID(command.ID)
		switch command.Type {
		case "projects.list":
			_ = socket.json(map[string]any{"id": id, "type": "projects.list.result", "projects": c.piSessions.listProjects()})
		case "file.read":
			content, readErr := readRemoteTextFile(command.Path)
			if readErr != nil {
				writeBridgeError(socket, id, "FILE_READ_ERROR", readErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "file.content", "path": command.Path, "content": content})
		case "models.list":
			models, modelsErr := listPiModels(context.Background(), c.piSessions.executable)
			if modelsErr != nil {
				writeBridgeError(socket, id, "UNAVAILABLE", modelsErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "models.list.result", "models": models, "defaultModel": c.piSessions.model})
		case "project.add":
			project, addErr := c.piSessions.addProject(command.Name, command.Directory)
			if addErr != nil {
				writeBridgeError(socket, id, projectErrorCode(addErr), addErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "project.added", "project": project})
		case "project.remove":
			if removeErr := c.piSessions.removeProject(command.ProjectID); removeErr != nil {
				writeBridgeError(socket, id, projectErrorCode(removeErr), removeErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "project.removed", "projectId": command.ProjectID})
		case "sessions.list":
			sessions, listErr := c.piSessions.listSessions(command.ProjectID)
			if listErr != nil {
				writeBridgeError(socket, id, "PROJECT_NOT_FOUND", listErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "sessions.list.result", "projectId": command.ProjectID, "sessions": sessions})
		case "sessions.discover":
			sessions, discoverErr := c.piSessions.discoverSessions(command.ProjectID)
			if discoverErr != nil {
				writeBridgeError(socket, id, projectErrorCode(discoverErr), discoverErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "sessions.discover.result", "projectId": command.ProjectID, "sessions": sessions})
		case "session.import":
			session, importErr := c.piSessions.importSession(command.ProjectID, command.SessionID)
			if importErr != nil {
				writeBridgeError(socket, id, sessionErrorCode(importErr), importErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "session.imported", "session": session.info()})
		case "session.create":
			session, createErr := c.piSessions.createSession(command.ProjectID, command.Model, command.ThinkingLevel)
			if createErr != nil {
				writeBridgeError(socket, id, sessionErrorCode(createErr), createErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "session.created", "session": session.info()})
		case "session.resume":
			session, resumeErr := c.piSessions.resumeSession(command.SessionID)
			if resumeErr != nil {
				writeBridgeError(socket, id, sessionErrorCode(resumeErr), resumeErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "session.resumed", "session": session.info()})
		case "session.archive":
			if attached != nil && attached.id == command.SessionID {
				attached.detach(socket)
				attached = nil
			}
			if archiveErr := c.piSessions.archiveSession(command.SessionID); archiveErr != nil {
				writeBridgeError(socket, id, sessionErrorCode(archiveErr), archiveErr.Error())
				continue
			}
			session, _ := c.piSessions.get(command.SessionID)
			_ = socket.json(map[string]any{"id": id, "type": "session.archived", "session": session.info()})
		case "session.unarchive":
			if unarchiveErr := c.piSessions.unarchiveSession(command.SessionID); unarchiveErr != nil {
				writeBridgeError(socket, id, sessionErrorCode(unarchiveErr), unarchiveErr.Error())
				continue
			}
			session, _ := c.piSessions.get(command.SessionID)
			_ = socket.json(map[string]any{"id": id, "type": "session.unarchived", "session": session.info()})
		case "session.delete":
			if deleteErr := c.piSessions.deleteSession(command.SessionID); deleteErr != nil {
				writeBridgeError(socket, id, sessionErrorCode(deleteErr), deleteErr.Error())
				continue
			}
			_ = socket.json(map[string]any{"id": id, "type": "session.deleted", "sessionId": command.SessionID})
		case "session.attach":
			session, ok := c.piSessions.get(command.SessionID)
			if !ok {
				writeBridgeError(socket, id, "SESSION_NOT_FOUND", "session not found")
				continue
			}
			if attached != nil && attached != session {
				attached.detach(socket)
			}
			if attachErr := session.attach(socket); attachErr != nil {
				writeBridgeError(socket, id, "SESSION_NOT_RUNNING", attachErr.Error())
				continue
			}
			attached = session
			_ = socket.json(map[string]any{"id": id, "type": "session.attached", "session": session.info()})
		case "session.detach":
			if attached != nil {
				attached.detach(socket)
				attached = nil
			}
			_ = socket.json(map[string]any{"id": id, "type": "session.detached"})
		case "session.stop":
			session, ok := c.piSessions.get(command.SessionID)
			if !ok {
				writeBridgeError(socket, id, "SESSION_NOT_FOUND", "session not found")
				continue
			}
			if attached == session {
				attached.detach(socket)
				attached = nil
			}
			session.stop()
			_ = socket.json(map[string]any{"id": id, "type": "session.stopped", "sessionId": command.SessionID, "projectId": session.projectID})
		case "prompt", "abort", "get_state", "get_messages", "set_model", "get_available_models", "set_thinking_level", "get_available_thinking_levels", "get_session_stats", "compact":
			if attached == nil {
				writeBridgeError(socket, id, "NO_SESSION", "attach a session first")
				continue
			}
			parsed, commandErr := parsePiCommand(data)
			if commandErr != nil {
				writeBridgeError(socket, id, "BAD_COMMAND", commandErr.Error())
				continue
			}
			promptID, isPrompt := id.(string)
			if command.Type == "prompt" && isPrompt && !attached.claimPrompt(promptID) {
				_ = socket.json(map[string]any{"id": id, "type": "prompt.accepted"})
				continue
			}
			if writeErr := attached.write(parsed); writeErr != nil {
				if command.Type == "prompt" && isPrompt {
					attached.releasePrompt(promptID)
				}
				writeBridgeError(socket, id, "SESSION_NOT_RUNNING", writeErr.Error())
				continue
			}
			if command.Type == "prompt" {
				attached.releasePrompt(promptID)
				_ = socket.json(map[string]any{"id": id, "type": "prompt.accepted"})
			}
		default:
			writeBridgeError(socket, id, "BAD_COMMAND", "command is not allowed")
		}
	}
}

func parseSessionCommand(data []byte) (sessionCommand, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var command sessionCommand
	if err := decoder.Decode(&command); err != nil {
		return command, errors.New("command must be a valid JSON object")
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return command, errors.New("command must contain exactly one JSON object")
	}
	if command.Type == "" {
		return command, errors.New("command type is required")
	}
	if len(command.ID) > 0 && rawID(command.ID) == nil {
		return command, errors.New("command id must be a string or number")
	}
	switch command.Type {
	case "projects.list", "models.list":
		if command.ProjectID != "" || command.SessionID != "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("unexpected command fields")
		}
	case "project.add":
		if command.Directory == "" || command.ProjectID != "" || command.SessionID != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("directory is required")
		}
	case "file.read":
		if command.Path == "" || len(command.Path) > 1024 || command.ProjectID != "" || command.SessionID != "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("path is required")
		}
	case "project.remove":
		if command.ProjectID == "" || command.SessionID != "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("projectId is required")
		}
	case "sessions.list", "sessions.discover":
		if command.ProjectID == "" || command.SessionID != "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("projectId is required")
		}
	case "session.create":
		if command.ProjectID == "" || command.SessionID != "" || command.Name != "" || command.Directory != "" || (command.Model != "" && !validControlValue(command.Model)) || (command.ThinkingLevel != "" && !validThinkingLevel(command.ThinkingLevel)) {
			return command, errors.New("projectId, model, or thinkingLevel is invalid")
		}
	case "session.import":
		if command.ProjectID == "" || command.SessionID == "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("projectId and sessionId are required")
		}
	case "session.resume", "session.attach", "session.stop", "session.archive", "session.unarchive", "session.delete":
		if command.SessionID == "" || command.ProjectID != "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("sessionId is required")
		}
	case "session.detach":
		if command.ProjectID != "" || command.SessionID != "" || command.Name != "" || command.Directory != "" || command.Model != "" || command.ThinkingLevel != "" {
			return command, errors.New("unexpected command fields")
		}
	default:
		return command, errors.New("command is not allowed")
	}
	return command, nil
}

func isPiCommand(commandType string) bool {
	switch commandType {
	case "prompt", "abort", "get_state", "get_messages", "set_model", "get_available_models", "set_thinking_level", "get_available_thinking_levels", "get_session_stats", "compact":
		return true
	default:
		return false
	}
}

const fileReadMaxSize = 256 * 1024

func readRemoteTextFile(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("cannot open file: %w", err)
	}
	if info.IsDir() {
		return "", errors.New("path is a directory")
	}
	if info.Size() > fileReadMaxSize {
		return "", fmt.Errorf("file too large (%d bytes)", info.Size())
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("cannot read file: %w", err)
	}
	if len(data) > fileReadMaxSize {
		return "", errors.New("file too large")
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return "", errors.New("not a text file")
	}
	return string(data), nil
}

func writeBridgeError(socket *clientSocket, id any, code, message string) {
	_ = socket.json(bridgeErrorResponse{Type: "bridge.error", ID: id, Code: code, Message: message})
}

func projectErrorCode(err error) string {
	switch err.Error() {
	case "project not found":
		return "PROJECT_NOT_FOUND"
	case "project has running sessions":
		return "PROJECT_BUSY"
	case "project directory is already registered":
		return "PROJECT_EXISTS"
	default:
		return "PROJECT_INVALID"
	}
}

func sessionErrorCode(err error) string {
	switch err.Error() {
	case "project not found":
		return "PROJECT_NOT_FOUND"
	case "session not found":
		return "SESSION_NOT_FOUND"
	default:
		return "PROCESS_START"
	}
}

func rawID(value json.RawMessage) any {
	if len(value) == 0 {
		return nil
	}
	var result any
	if json.Unmarshal(value, &result) != nil {
		return nil
	}
	switch result.(type) {
	case string, float64:
		return result
	default:
		return nil
	}
}
