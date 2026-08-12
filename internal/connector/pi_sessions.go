package connector

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	hostStateVersion = 2
	maxProjects      = 100
	maxSessions      = 500
)

type piSessionManager struct {
	executable   string
	registry     *agentRegistry
	model        string
	statePath    string
	instructions string

	mu       sync.Mutex
	projects map[string]projectInfo
	sessions map[string]*managedPiSession
	closed   bool
}

type projectInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Directory string `json:"directory"`
	CreatedAt string `json:"createdAt"`
}

type projectSummary struct {
	projectInfo
	SessionCount int `json:"sessionCount"`
	RunningCount int `json:"runningCount"`
}

type managedPiSession struct {
	manager       *piSessionManager
	id            string
	projectID     string
	directory     string
	createdAt     time.Time
	model         string
	thinkingLevel string
	archivedAt    time.Time

	mu       sync.Mutex
	attached *clientSocket
	running  bool
	exitCode int

	agentID               string
	backendSessionID      string
	acpRuntime            *acpProcess
	externalInitResult    json.RawMessage
	externalConfigOptions json.RawMessage
	runtimeGeneration     uint64
	messageCount          int
	lastExternalRole      string
}

type piSessionInfo struct {
	ID               string `json:"id"`
	ProjectID        string `json:"projectId"`
	Directory        string `json:"directory"`
	CreatedAt        string `json:"createdAt"`
	Model            string `json:"model,omitempty"`
	ThinkingLevel    string `json:"thinkingLevel,omitempty"`
	ArchivedAt       string `json:"archivedAt,omitempty"`
	Running          bool   `json:"running"`
	Attached         bool   `json:"attached"`
	ExitCode         int    `json:"exitCode,omitempty"`
	AgentID          string `json:"agentId,omitempty"`
	BackendSessionID string `json:"backendSessionId,omitempty"`
	MessageCount     int    `json:"messageCount"`
	Title            string `json:"title,omitempty"`
}

type persistedHostState struct {
	Version  int                      `json:"version"`
	Projects []projectInfo            `json:"projects"`
	Sessions []persistedSessionRecord `json:"sessions"`
}

type persistedSessionRecord struct {
	ID               string `json:"id"`
	ProjectID        string `json:"projectId"`
	CreatedAt        string `json:"createdAt"`
	Model            string `json:"model,omitempty"`
	ThinkingLevel    string `json:"thinkingLevel,omitempty"`
	ArchivedAt       string `json:"archivedAt,omitempty"`
	ExitCode         int    `json:"exitCode,omitempty"`
	AgentID          string `json:"agentId,omitempty"`
	BackendSessionID string `json:"backendSessionId,omitempty"`
	MessageCount     int    `json:"messageCount,omitempty"`
}

func newPiSessionManager(executable, model, statePath, instructions string, registries ...*agentRegistry) (*piSessionManager, error) {
	manager := &piSessionManager{
		executable:   executable,
		model:        model,
		statePath:    statePath,
		instructions: instructions,
		registry:     builtinAgentRegistry(),
		projects:     make(map[string]projectInfo),
		sessions:     make(map[string]*managedPiSession),
	}
	if len(registries) > 0 {
		manager.registry = registries[0]
	}
	if err := manager.load(); err != nil {
		return nil, err
	}
	return manager, nil
}

func (m *piSessionManager) load() error {
	data, err := os.ReadFile(m.statePath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read Host state: %w", err)
	}
	var state persistedHostState
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&state); err != nil || (state.Version != 1 && state.Version != hostStateVersion) {
		return errors.New("invalid Host state file")
	}
	for _, project := range state.Projects {
		if project.ID == "" || project.Name == "" || !filepath.IsAbs(project.Directory) || project.CreatedAt == "" {
			return errors.New("invalid project in Host state file")
		}
		m.projects[project.ID] = project
	}
	for _, record := range state.Sessions {
		project, ok := m.projects[record.ProjectID]
		createdAt, parseErr := time.Parse(time.RFC3339, record.CreatedAt)
		if !ok || parseErr != nil || record.ID == "" || (record.ThinkingLevel != "" && !validThinkingLevel(record.ThinkingLevel)) {
			return errors.New("invalid session in Host state file")
		}
		var archivedAt time.Time
		if record.ArchivedAt != "" {
			archivedAt, parseErr = time.Parse(time.RFC3339, record.ArchivedAt)
			if parseErr != nil {
				return errors.New("invalid session in Host state file")
			}
		}
		agentID := record.AgentID
		if agentID == "" {
			agentID = "pi"
		} else {
			agentID = canonicalAgentID(agentID)
		}
		m.sessions[record.ID] = &managedPiSession{
			manager: m, id: record.ID, projectID: record.ProjectID, directory: project.Directory,
			createdAt: createdAt, model: record.Model, thinkingLevel: record.ThinkingLevel, archivedAt: archivedAt, exitCode: record.ExitCode,
			agentID: agentID, backendSessionID: record.BackendSessionID, messageCount: record.MessageCount,
		}
	}
	return nil
}

func (m *piSessionManager) save() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.saveLocked()
}

func (m *piSessionManager) saveLocked() error {
	state := persistedHostState{Version: hostStateVersion, Projects: make([]projectInfo, 0, len(m.projects)), Sessions: make([]persistedSessionRecord, 0, len(m.sessions))}
	for _, project := range m.projects {
		state.Projects = append(state.Projects, project)
	}
	for _, session := range m.sessions {
		info := session.info()
		state.Sessions = append(state.Sessions, persistedSessionRecord{ID: info.ID, ProjectID: info.ProjectID, CreatedAt: info.CreatedAt, Model: info.Model, ThinkingLevel: info.ThinkingLevel, ArchivedAt: info.ArchivedAt, ExitCode: info.ExitCode, AgentID: info.AgentID, BackendSessionID: info.BackendSessionID, MessageCount: info.MessageCount})
	}
	sort.Slice(state.Projects, func(i, j int) bool { return state.Projects[i].CreatedAt < state.Projects[j].CreatedAt })
	sort.Slice(state.Sessions, func(i, j int) bool { return state.Sessions[i].CreatedAt < state.Sessions[j].CreatedAt })
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(m.statePath), 0700); err != nil {
		return err
	}
	temporary := m.statePath + ".tmp"
	if err = os.WriteFile(temporary, data, 0600); err != nil {
		return err
	}
	return os.Rename(temporary, m.statePath)
}

func (m *piSessionManager) listAgents() []map[string]any {
	result := make([]map[string]any, 0, 3)
	if m.registry == nil {
		return result
	}
	for _, id := range []string{"pi", "codex", "claude"} {
		spec, ok := m.registry.lookup(id)
		if !ok {
			continue
		}
		if _, err := m.registry.resolve(id); err != nil {
			continue
		}
		result = append(result, map[string]any{"id": id, "name": spec.Name})
	}
	return result
}

func (m *piSessionManager) listProjects() []projectSummary {
	m.mu.Lock()
	defer m.mu.Unlock()
	result := make([]projectSummary, 0, len(m.projects))
	for _, project := range m.projects {
		summary := projectSummary{projectInfo: project}
		for _, session := range m.sessions {
			if session.projectID != project.ID {
				continue
			}
			summary.SessionCount++
			if session.info().Running {
				summary.RunningCount++
			}
		}
		result = append(result, summary)
	}
	sort.Slice(result, func(i, j int) bool { return result[i].CreatedAt < result[j].CreatedAt })
	return result
}

func (m *piSessionManager) addProject(name, directory string) (projectInfo, error) {
	directory, err := validateDirectory(directory)
	if err != nil {
		return projectInfo{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = filepath.Base(directory)
	}
	if len(name) > 128 {
		return projectInfo{}, errors.New("project name is too long")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return projectInfo{}, errors.New("Host is stopping")
	}
	for _, project := range m.projects {
		if project.Directory == directory {
			return projectInfo{}, errors.New("project directory is already registered")
		}
	}
	if len(m.projects) >= maxProjects {
		return projectInfo{}, errors.New("project limit reached")
	}
	project := projectInfo{ID: "project_" + randomID(), Name: name, Directory: directory, CreatedAt: time.Now().UTC().Format(time.RFC3339)}
	m.projects[project.ID] = project
	if err = m.saveLocked(); err != nil {
		delete(m.projects, project.ID)
		return projectInfo{}, err
	}
	return project, nil
}

func (m *piSessionManager) removeProject(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.projects[id]; !ok {
		return errors.New("project not found")
	}
	for _, session := range m.sessions {
		if session.projectID == id && session.info().Running {
			return errors.New("project has running sessions")
		}
	}
	project := m.projects[id]
	removed := make(map[string]*managedPiSession)
	delete(m.projects, id)
	for sessionID, session := range m.sessions {
		if session.projectID == id {
			removed[sessionID] = session
			delete(m.sessions, sessionID)
		}
	}
	if err := m.saveLocked(); err != nil {
		m.projects[id] = project
		for sessionID, session := range removed {
			m.sessions[sessionID] = session
		}
		return err
	}
	return nil
}

func (m *piSessionManager) listSessions(projectID string) ([]piSessionInfo, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if projectID != "" {
		if _, ok := m.projects[projectID]; !ok {
			return nil, errors.New("project not found")
		}
	}
	result := make([]piSessionInfo, 0, len(m.sessions))
	for _, session := range m.sessions {
		if projectID == "" || session.projectID == projectID {
			result = append(result, session.info())
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].CreatedAt > result[j].CreatedAt })
	return result, nil
}

func (m *piSessionManager) createSession(projectID, model, thinkingLevel string, agentIDs ...string) (*managedPiSession, error) {
	agentID := "pi"
	if len(agentIDs) > 0 && agentIDs[0] != "" {
		agentID = canonicalAgentID(agentIDs[0])
	}
	if model != "" && !validControlValue(model) {
		return nil, errors.New("model is invalid")
	}
	if thinkingLevel != "" && !validThinkingLevel(thinkingLevel) {
		return nil, errors.New("thinkingLevel is invalid")
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, errors.New("Host is stopping")
	}
	project, ok := m.projects[projectID]
	if !ok {
		m.mu.Unlock()
		return nil, errors.New("project not found")
	}
	if len(m.sessions) >= maxSessions {
		m.mu.Unlock()
		return nil, errors.New("session limit reached")
	}
	if model == "" {
		model = m.model
	}
	id := randomID()
	m.mu.Unlock()
	now := time.Now()
	session := &managedPiSession{
		manager: m, id: id, projectID: projectID, directory: project.Directory, createdAt: now,
		model: model, thinkingLevel: thinkingLevel, agentID: agentID, running: true,
	}
	started, runtime, backendID, err := m.startExternalSessionLocked(agentID, projectID, project.Directory, id, session)
	if err != nil {
		return nil, err
	}
	session.mu.Lock()
	session.backendSessionID = backendID
	session.mu.Unlock()
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		runtime.close()
		return nil, errors.New("Host is stopping")
	}
	if _, ok := m.projects[projectID]; !ok {
		m.mu.Unlock()
		runtime.close()
		return nil, errors.New("project not found")
	}
	if len(m.sessions) >= maxSessions {
		m.mu.Unlock()
		runtime.close()
		return nil, errors.New("session limit reached")
	}
	m.sessions[id] = started
	if err = m.saveLocked(); err != nil {
		delete(m.sessions, id)
		m.mu.Unlock()
		runtime.close()
		return nil, err
	}
	m.mu.Unlock()
	return session, nil
}

func (m *piSessionManager) resumeSession(id string) (*managedPiSession, error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, errors.New("Host is stopping")
	}
	session, ok := m.sessions[id]
	if !ok {
		m.mu.Unlock()
		return nil, errors.New("session not found")
	}
	session.mu.Lock()
	if !session.archivedAt.IsZero() {
		session.mu.Unlock()
		m.mu.Unlock()
		return nil, errors.New("session is archived")
	}
	if session.running {
		session.mu.Unlock()
		m.mu.Unlock()
		return session, nil
	}
	session.mu.Unlock()
	m.mu.Unlock()
	runtime, err := m.startExternalRuntime(session)
	if err == nil {
		// startExternalProcessFor owns the runtime generation. Do not
		// resurrect a runtime that exited during resume.
		session.mu.Lock()
		if session.running {
			session.acpRuntime = runtime
		}
		session.mu.Unlock()
	}
	if err != nil {
		return nil, err
	}
	_ = m.save()
	return session, nil
}

func (m *piSessionManager) startExternalProcessFor(agentID, cwd, layID string, target *managedPiSession) (*managedPiSession, *acpProcess, error) {
	if m.registry == nil {
		return nil, nil, fmt.Errorf("ACP agent registry is unavailable")
	}
	argv, err := m.registry.resolve(agentID)
	if err != nil {
		return nil, nil, err
	}
	session := target
	if session == nil {
		session = &managedPiSession{manager: m, id: layID, directory: cwd, agentID: agentID, running: true}
	}
	generation := uint64(1)
	session.mu.Lock()
	if target != nil {
		target.runtimeGeneration++
		generation = target.runtimeGeneration
		session.running = true
		session.exitCode = 0
	} else {
		session.runtimeGeneration = generation
	}
	session.mu.Unlock()
	runtime, err := startACPProcess(context.Background(), argv, cwd, nil, func(message acpMessage) {
		session.publishExternal(message)
	}, func(exitErr error) {
		session.externalExit(generation, exitErr)
	})
	if err != nil {
		if target != nil {
			session.mu.Lock()
			if session.runtimeGeneration == generation {
				session.running = false
			}
			session.mu.Unlock()
		}
		return nil, nil, fmt.Errorf("start ACP agent: %w", err)
	}
	session.mu.Lock()
	if session.runtimeGeneration == generation && session.running {
		session.acpRuntime = runtime
	}
	session.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	initID := json.RawMessage(`"lay-init"`)
	response, err := runtime.request(ctx, initID, "initialize", map[string]any{
		"protocolVersion": 1,
		"clientCapabilities": map[string]any{
			"elicitation": map[string]any{"form": map[string]any{}},
		},
	})
	if err != nil {
		runtime.close()
		return nil, nil, fmt.Errorf("ACP initialize: %w", err)
	}
	session.mu.Lock()
	if session.runtimeGeneration == generation && session.running {
		session.externalInitResult = append(json.RawMessage(nil), response.Result...)
	}
	session.mu.Unlock()
	return session, runtime, nil
}

func (m *piSessionManager) startExternalSessionLocked(agentID, projectID, cwd, layID string, target *managedPiSession) (*managedPiSession, *acpProcess, string, error) {
	session, runtime, err := m.startExternalProcessFor(agentID, cwd, layID, target)
	if err != nil {
		return nil, nil, "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	response, err := runtime.request(ctx, json.RawMessage(`"lay-session-new"`), "session/new", map[string]any{
		"cwd":        cwd,
		"mcpServers": []any{},
	})
	if err != nil {
		runtime.close()
		return nil, nil, "", fmt.Errorf("ACP session/new: %w", err)
	}
	var result struct {
		SessionID     string          `json:"sessionId"`
		ConfigOptions json.RawMessage `json:"configOptions"`
	}
	if json.Unmarshal(response.Result, &result) != nil || result.SessionID == "" {
		runtime.close()
		return nil, nil, "", errors.New("ACP session/new returned no sessionId")
	}
	if len(result.ConfigOptions) > 0 && string(result.ConfigOptions) != "null" {
		session.mu.Lock()
		session.externalConfigOptions = append(json.RawMessage(nil), result.ConfigOptions...)
		session.mu.Unlock()
	}
	return session, runtime, result.SessionID, nil
}

func (m *piSessionManager) startExternalRuntime(session *managedPiSession) (*acpProcess, error) {
	session.mu.Lock()
	backendID, cwd := session.backendSessionID, session.directory
	session.mu.Unlock()
	_, runtime, err := m.startExternalProcessFor(session.agentID, cwd, session.id, session)
	if err != nil {
		return nil, err
	}
	if backendID == "" {
		runtime.close()
		return nil, errors.New("ACP session/load requires a persisted backend session ID")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, err = runtime.request(ctx, json.RawMessage(`"lay-session-load"`), "session/load", map[string]any{"sessionId": backendID, "cwd": cwd, "mcpServers": []any{}})
	if err != nil {
		// 空会话/无历史（如 codex 新建会话）load 报错属正常，视为恢复成功。
		if !looksLikeEmptySessionLoad(err) {
			runtime.close()
			return nil, fmt.Errorf("ACP session/load: %w", err)
		}
	}
	if runtime.isClosed() {
		return nil, errors.New("ACP agent exited while loading session")
	}
	return runtime, nil
}

func (s *managedPiSession) externalExit(generation uint64, err error) {
	s.mu.Lock()
	if generation != s.runtimeGeneration || !s.running {
		s.mu.Unlock()
		return
	}
	s.running = false
	s.exitCode = 1
	s.acpRuntime = nil
	socket := s.attached
	s.attached = nil
	s.mu.Unlock()
	_ = s.manager.save()
	if socket != nil {
		_ = socket.json(bridgeProcessExit{Type: "bridge.process_exit", ExitCode: s.exitCode, Recoverable: true})
	}
	_ = err
}

func (s *managedPiSession) snapshotExternalRuntime() *acpProcess {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.acpRuntime
}

func (s *managedPiSession) publishExternal(message acpMessage) {
	s.mu.Lock()
	socket, runtime := s.attached, s.acpRuntime
	layID, backendID := s.id, s.backendSessionID
	s.mu.Unlock()
	if message.Method == "" && len(message.ID) > 0 {
		log.Printf("[lay] acp resp to client id=%s err=%v result=%s", string(message.ID), message.Error, string(message.Result))
	}
	if socket == nil {
		if runtime != nil && message.Method != "" && len(message.ID) > 0 {
			_ = runtime.respond(message.ID, nil, &acpError{Code: -32000, Message: "no client is attached to the external ACP session"})
		}
		return
	}
	// backend 的 config_option_update 使用 thought_level，回写给移动端时转回 thinkingLevel。
	if message.Method == "session/update" {
		message.Params = rewriteUpdateConfigOptionID(message.Params)
		s.countExternalMessage(message.Params)
	}
	message = rewriteExternalToMobile(message, layID, backendID)
	data, err := json.Marshal(message)
	if err == nil {
		if socket.write(1, data) != nil {
			s.detach(socket)
		}
	}
}

// countExternalMessage 统计 ACP 会话的消息数：
// user_message_chunk 后紧跟 agent_message_chunk 计为一条对话，
// 流式增量（同一 assistant 的多个 chunk）不重复计数。
func (s *managedPiSession) countExternalMessage(params json.RawMessage) {
	var payload struct {
		Update struct {
			SessionUpdate string `json:"sessionUpdate"`
		} `json:"update"`
	}
	if json.Unmarshal(params, &payload) != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	switch payload.Update.SessionUpdate {
	case "user_message_chunk":
		s.lastExternalRole = "user"
	case "agent_message_chunk", "agent_thought_chunk":
		if s.lastExternalRole == "user" {
			s.messageCount++
		}
		s.lastExternalRole = "assistant"
	}
}

func (m *piSessionManager) get(id string) (*managedPiSession, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	session, ok := m.sessions[id]
	return session, ok
}

func (m *piSessionManager) archiveSession(id string) error {
	m.mu.Lock()
	session, ok := m.sessions[id]
	if !ok {
		m.mu.Unlock()
		return errors.New("session not found")
	}
	session.mu.Lock()
	if session.archivedAt.IsZero() {
		session.archivedAt = time.Now().UTC()
	}
	session.mu.Unlock()
	m.mu.Unlock()
	session.stop()
	return m.save()
}

func (m *piSessionManager) unarchiveSession(id string) error {
	m.mu.Lock()
	session, ok := m.sessions[id]
	if !ok {
		m.mu.Unlock()
		return errors.New("session not found")
	}
	m.mu.Unlock()
	session.mu.Lock()
	session.archivedAt = time.Time{}
	session.mu.Unlock()
	return m.save()
}

func (m *piSessionManager) deleteSession(id string) error {
	m.mu.Lock()
	session, ok := m.sessions[id]
	if !ok {
		m.mu.Unlock()
		return errors.New("session not found")
	}
	if session.archivedAt.IsZero() {
		m.mu.Unlock()
		return errors.New("session is not archived")
	}
	delete(m.sessions, id)
	m.mu.Unlock()
	session.stop()
	return m.save()
}

func (m *piSessionManager) close() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	sessions := make([]*managedPiSession, 0, len(m.sessions))
	for _, session := range m.sessions {
		sessions = append(sessions, session)
	}
	m.mu.Unlock()
	for _, session := range sessions {
		session.stop()
	}
}

func (s *managedPiSession) info() piSessionInfo {
	s.mu.Lock()
	defer s.mu.Unlock()
	archivedAt := ""
	if !s.archivedAt.IsZero() {
		archivedAt = s.archivedAt.UTC().Format(time.RFC3339)
	}
	// 外部 ACP 会话用 backend sessionId 对应 pi 的会话文件（Lay id 是本地随机 id，
	// 匹配不到 pi 的 <timestamp>_<pi-session-id>.jsonl）。旧版 pi-rpc 会话无 backend id，
	// 回退用本地 id。
	sessionID := s.backendSessionID
	if sessionID == "" {
		sessionID = s.id
	}
	stats := readSessionStats(sessionID)
	count := stats.count
	if s.messageCount > count {
		count = s.messageCount
	}
	return piSessionInfo{ID: s.id, ProjectID: s.projectID, Directory: s.directory, CreatedAt: s.createdAt.UTC().Format(time.RFC3339), Model: s.model, ThinkingLevel: s.thinkingLevel, ArchivedAt: archivedAt, Running: s.running, Attached: s.attached != nil, ExitCode: s.exitCode, AgentID: s.agentID, BackendSessionID: s.backendSessionID, MessageCount: count, Title: stats.firstUser}
}

type sessionFileStats struct {
	count     int
	firstUser string
}

func readSessionStats(sessionID string) sessionFileStats {
	var stats sessionFileStats
	home, err := os.UserHomeDir()
	if err != nil {
		return stats
	}
	matches, err := filepath.Glob(filepath.Join(home, ".pi", "agent", "sessions", "*", "*_"+sessionID+".jsonl"))
	if err != nil || len(matches) == 0 {
		return stats
	}
	data, err := os.ReadFile(matches[0])
	if err != nil {
		return stats
	}
	stats.count = bytes.Count(data, []byte(`"type":"message"`))
	if stats.count == 0 {
		stats.count = bytes.Count(data, []byte(`"type": "message"`))
	}
	scanner := bufio.NewScanner(bytes.NewReader(data))
	scanner.Buffer(make([]byte, 256*1024), 256*1024)
	for scanner.Scan() {
		if stats.firstUser != "" {
			break
		}
		var line struct {
			Type    string `json:"type"`
			Message *struct {
				Role    string          `json:"role"`
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal(scanner.Bytes(), &line) != nil || line.Type != "message" || line.Message == nil || line.Message.Role != "user" {
			continue
		}
		var parts []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		if json.Unmarshal(line.Message.Content, &parts) != nil {
			continue
		}
		var text string
		for _, part := range parts {
			if part.Type == "text" {
				text += part.Text
			}
		}
		text = strings.Join(strings.Fields(text), " ")
		runes := []rune(text)
		if len(runes) > 40 {
			text = string(runes[:40])
		}
		stats.firstUser = text
	}
	return stats
}

func (s *managedPiSession) attach(socket *clientSocket) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.archivedAt.IsZero() {
		return errors.New("session is archived")
	}
	if !s.running {
		return errors.New("session is not running")
	}
	previous := s.attached
	s.attached = socket
	if previous != nil && previous != socket {
		previous.close(1000, "session attached elsewhere")
	}
	return nil
}

func (s *managedPiSession) detach(socket *clientSocket) {
	s.mu.Lock()
	if s.attached == socket {
		s.attached = nil
	}
	s.mu.Unlock()
}

func (s *managedPiSession) stop() {
	s.mu.Lock()
	runtime := s.acpRuntime
	s.mu.Unlock()
	if runtime != nil {
		runtime.close()
	}
}
func validateDirectory(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" || !filepath.IsAbs(value) {
		return "", errors.New("directory must be an absolute path")
	}
	resolved, err := filepath.EvalSymlinks(filepath.Clean(value))
	if err != nil {
		return "", errors.New("directory does not exist")
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.IsDir() {
		return "", errors.New("directory does not exist")
	}
	return resolved, nil
}

func randomID() string {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(value[:])
}
