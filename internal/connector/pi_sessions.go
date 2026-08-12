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
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	hostStateVersion            = 2
	maxProjects                 = 100
	maxSessions                 = 500
	managedPiSessionIdleTimeout = 30 * time.Minute
	maxRelayHistoryResponse     = 192 * 1024
)

type piProcessStarter func(context.Context, string, string, string, string, string, string) (*piProcess, error)

type piSessionManager struct {
	executable   string
	model        string
	statePath    string
	instructions string
	start        piProcessStarter

	mu          sync.Mutex
	projects    map[string]projectInfo
	sessions    map[string]*managedPiSession
	idleTimeout time.Duration
	closed      bool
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

	mu                  sync.Mutex
	process             *piProcess
	attached            *clientSocket
	running             bool
	exitCode            int
	finish              chan struct{}
	lastActivity        time.Time
	idleTimer           *time.Timer
	acceptedPromptIDs   map[string]struct{}
	acceptedPromptOrder []string

	acpMode         bool
	currentPromptID json.RawMessage
	currentLoadID   json.RawMessage
}

type piSessionInfo struct {
	ID            string `json:"id"`
	ProjectID     string `json:"projectId"`
	Directory     string `json:"directory"`
	CreatedAt     string `json:"createdAt"`
	Model         string `json:"model,omitempty"`
	ThinkingLevel string `json:"thinkingLevel,omitempty"`
	ArchivedAt    string `json:"archivedAt,omitempty"`
	Running       bool   `json:"running"`
	Attached      bool   `json:"attached"`
	ExitCode      int    `json:"exitCode,omitempty"`
	MessageCount  int    `json:"messageCount"`
	Title         string `json:"title,omitempty"`
}

func (s *managedPiSession) claimPrompt(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.acceptedPromptIDs == nil {
		s.acceptedPromptIDs = make(map[string]struct{})
	}
	if _, exists := s.acceptedPromptIDs[id]; exists {
		return false
	}
	if len(s.acceptedPromptOrder) >= 256 {
		delete(s.acceptedPromptIDs, s.acceptedPromptOrder[0])
		s.acceptedPromptOrder = s.acceptedPromptOrder[1:]
	}
	s.acceptedPromptIDs[id] = struct{}{}
	s.acceptedPromptOrder = append(s.acceptedPromptOrder, id)
	return true
}

func (s *managedPiSession) releasePrompt(id string) {
	s.mu.Lock()
	delete(s.acceptedPromptIDs, id)
	for index, acceptedID := range s.acceptedPromptOrder {
		if acceptedID == id {
			s.acceptedPromptOrder = append(s.acceptedPromptOrder[:index], s.acceptedPromptOrder[index+1:]...)
			break
		}
	}
	s.mu.Unlock()
}

type persistedHostState struct {
	Version  int                      `json:"version"`
	Projects []projectInfo            `json:"projects"`
	Sessions []persistedSessionRecord `json:"sessions"`
}

type persistedSessionRecord struct {
	ID            string `json:"id"`
	ProjectID     string `json:"projectId"`
	CreatedAt     string `json:"createdAt"`
	Model         string `json:"model,omitempty"`
	ThinkingLevel string `json:"thinkingLevel,omitempty"`
	ArchivedAt    string `json:"archivedAt,omitempty"`
	ExitCode      int    `json:"exitCode,omitempty"`
}

func newPiSessionManager(executable, model, statePath, instructions string) (*piSessionManager, error) {
	manager := &piSessionManager{
		executable:  executable,
		model:       model,
		statePath:   statePath,
		instructions: instructions,
		start:       startPiProcess,
		projects:    make(map[string]projectInfo),
		idleTimeout: managedPiSessionIdleTimeout,
		sessions:    make(map[string]*managedPiSession),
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
		m.sessions[record.ID] = &managedPiSession{
			manager: m, id: record.ID, projectID: record.ProjectID, directory: project.Directory,
			createdAt: createdAt, model: record.Model, thinkingLevel: record.ThinkingLevel, archivedAt: archivedAt, exitCode: record.ExitCode,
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
		state.Sessions = append(state.Sessions, persistedSessionRecord{ID: info.ID, ProjectID: info.ProjectID, CreatedAt: info.CreatedAt, Model: info.Model, ThinkingLevel: info.ThinkingLevel, ArchivedAt: info.ArchivedAt, ExitCode: info.ExitCode})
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

func (m *piSessionManager) createSession(projectID, model, thinkingLevel string) (*managedPiSession, error) {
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
	process, err := m.start(context.Background(), m.executable, project.Directory, model, id, thinkingLevel, m.instructions)
	if err != nil {
		m.mu.Unlock()
		return nil, fmt.Errorf("start Pi: %w", err)
	}
	session := &managedPiSession{
		manager: m, id: id, projectID: projectID, directory: project.Directory, createdAt: time.Now(), model: model, thinkingLevel: thinkingLevel, process: process, running: true,
		finish: make(chan struct{}), lastActivity: time.Now(),
	}
	session.resetIdleTimerLocked(process)
	m.sessions[id] = session
	if err = m.saveLocked(); err != nil {
		delete(m.sessions, id)
		m.mu.Unlock()
		process.close()
		return nil, err
	}
	m.mu.Unlock()
	go session.readOutput(process)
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
	process, err := m.start(context.Background(), m.executable, session.directory, session.model, session.id, session.thinkingLevel, "")
	if err != nil {
		session.mu.Unlock()
		m.mu.Unlock()
		return nil, fmt.Errorf("start Pi: %w", err)
	}
	session.process = process
	session.running = true
	session.exitCode = 0
	session.finish = make(chan struct{})
	session.lastActivity = time.Now()
	session.resetIdleTimerLocked(process)
	session.mu.Unlock()
	m.mu.Unlock()
	go session.readOutput(process)
	_ = m.save()
	return session, nil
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
	stats := readSessionStats(s.id)
	return piSessionInfo{ID: s.id, ProjectID: s.projectID, Directory: s.directory, CreatedAt: s.createdAt.UTC().Format(time.RFC3339), Model: s.model, ThinkingLevel: s.thinkingLevel, ArchivedAt: archivedAt, Running: s.running, Attached: s.attached != nil, ExitCode: s.exitCode, MessageCount: stats.count, Title: stats.firstUser}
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

func (s *managedPiSession) readOutput(process *piProcess) {
	s.mu.Lock()
	finish := s.finish
	s.mu.Unlock()
	defer func() {
		if finish != nil {
			close(finish)
		}
	}()
	reader := newLFJSONReader(process.stdout, piRPCMaxLine)
	for {
		line, err := reader.next()
		if err != nil {
			break
		}
		s.publish(process, line)
	}
	<-process.waitDone
	s.mu.Lock()
	if s.process != process {
		s.mu.Unlock()
		return
	}
	s.running = false
	s.exitCode = exitCode(process.waitErr)
	if s.idleTimer != nil {
		s.idleTimer.Stop()
		s.idleTimer = nil
	}
	socket := s.attached
	s.attached = nil
	s.mu.Unlock()
	_ = s.manager.save()
	if socket != nil {
		_ = socket.json(bridgeProcessExit{Type: "bridge.process_exit", ExitCode: s.exitCode, Recoverable: true})
	}
}

func (s *managedPiSession) publish(process *piProcess, line []byte) {
	s.mu.Lock()
	if s.process != process {
		s.mu.Unlock()
		return
	}
	s.lastActivity = time.Now()
	s.resetIdleTimerLocked(process)
	socket := s.attached
	acpMode := s.acpMode
	promptID := s.currentPromptID
	loadID := s.currentLoadID
	s.mu.Unlock()
	s.updateFromPiResponse(line)
	if socket == nil {
		return
	}
	if acpMode {
		s.publishACP(socket, line, promptID, loadID)
		return
	}
	line = boundedHistoryResponse(line)
	if socket.write(1, line) != nil {
		s.detach(socket)
	}
}

// publishACP 在 ACP 模式下把 pi 输出翻译为 ACP session/update 通知，
// 并在 get_messages 响应/agent_settled 时回包 session/load 与 session/prompt。
func (s *managedPiSession) publishACP(socket *clientSocket, line []byte, promptID, loadID json.RawMessage) {
	var event struct {
		Type    string `json:"type"`
		Command string `json:"command"`
		Success bool   `json:"success"`
		Data    struct {
			Messages []json.RawMessage `json:"messages"`
		} `json:"data"`
	}
	if json.Unmarshal(line, &event) != nil {
		return
	}
	// get_messages 响应 → 以 session/update 回放历史，并回包 session/load。
	if event.Type == "response" && event.Command == "get_messages" && event.Success {
		for _, n := range piHistoryToACP(s.id, event.Data.Messages) {
			_ = socket.write(1, acpNotification("session/update", n))
		}
		if len(loadID) > 0 {
			_ = socket.write(1, acpResponse(loadID, map[string]any{"sessionId": s.id, "configOptions": s.acpConfigOptions()}))
			s.endLoad(loadID)
		}
		return
	}
	// set_model / set_thinking_level 响应 → 以 config_option_update 同步实际值
	if event.Type == "response" && event.Success && (event.Command == "set_model" || event.Command == "set_thinking_level") {
		s.mu.Lock()
		model := s.model
		thinking := s.thinkingLevel
		s.mu.Unlock()
		if event.Command == "set_model" && model != "" {
			_ = socket.write(1, acpConfigUpdate(s.id, "model", model))
		}
		if event.Command == "set_thinking_level" && thinking != "" {
			_ = socket.write(1, acpConfigUpdate(s.id, "thinkingLevel", thinking))
		}
		return
	}
	messageID := ""
	if len(promptID) > 0 {
		_ = json.Unmarshal(promptID, &messageID)
	}
	notifs, done, stopReason := piLineToACP(s.id, line, messageID)
	for _, n := range notifs {
		_ = socket.write(1, acpNotification("session/update", n))
	}
	if done {
		id := s.takePrompt()
		if len(id) > 0 {
			_ = socket.write(1, acpResponse(id, map[string]any{"stopReason": stopReason}))
		}
	}
}

// ACP 模式下的会话状态
func (s *managedPiSession) beginPrompt(id json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.acpMode = true
	s.currentPromptID = id
}
func (s *managedPiSession) endPrompt(id json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if string(s.currentPromptID) == string(id) {
		s.currentPromptID = nil
	}
}
func (s *managedPiSession) takePrompt() json.RawMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.currentPromptID
	s.currentPromptID = nil
	return id
}
func (s *managedPiSession) beginLoad(id json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.acpMode = true
	s.currentLoadID = id
}
func (s *managedPiSession) endLoad(id json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if string(s.currentLoadID) == string(id) {
		s.currentLoadID = nil
	}
}

// acpConfigOptions 返回该会话的 ACP 配置选项（模型、思考强度），用于会话选择器。
func (s *managedPiSession) acpConfigOptions() []map[string]any {
	s.mu.Lock()
	model := s.model
	thinking := s.thinkingLevel
	s.mu.Unlock()
	if model == "" {
		model = s.manager.model
	}
	var modelOptions []map[string]any
	if models, err := listPiModels(context.Background(), s.manager.executable); err == nil {
		for _, m := range models {
			modelOptions = append(modelOptions, map[string]any{"value": m.Provider + "/" + m.ID, "name": m.Provider + "/" + m.ID})
		}
	}
	var levelOptions []map[string]any
	for _, l := range []string{"off", "minimal", "low", "medium", "high", "xhigh", "max"} {
		levelOptions = append(levelOptions, map[string]any{"value": l, "name": l})
	}
	return []map[string]any{
		{"id": "model", "name": "模型", "category": "model", "type": "select", "currentValue": model, "options": modelOptions},
		{"id": "thinkingLevel", "name": "思考强度", "category": "thought_level", "type": "select", "currentValue": thinking, "options": levelOptions},
	}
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
	s.lastActivity = time.Now()
	s.resetIdleTimerLocked(s.process)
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

func (s *managedPiSession) write(command []byte) error {
	s.mu.Lock()
	process := s.process
	running := s.running
	if running && process != nil {
		s.lastActivity = time.Now()
		s.resetIdleTimerLocked(process)
	}
	s.mu.Unlock()
	if !running || process == nil {
		return errors.New("session is not running")
	}
	return process.writeJSON(command)
}

func (s *managedPiSession) updateFromPiResponse(line []byte) {
	var response struct {
		Type    string `json:"type"`
		Command string `json:"command"`
		Success bool   `json:"success"`
		Data    struct {
			Model         json.RawMessage `json:"model"`
			ThinkingLevel string          `json:"thinkingLevel"`
		} `json:"data"`
	}
	if json.Unmarshal(line, &response) != nil || response.Type != "response" || !response.Success || (response.Command != "get_state" && response.Command != "set_model" && response.Command != "set_thinking_level") {
		return
	}
	model, ok := piResponseModel(response.Data.Model)
	if !ok || response.Data.ThinkingLevel != "" && !validThinkingLevel(response.Data.ThinkingLevel) {
		return
	}
	s.mu.Lock()
	changed := false
	if model != "" && model != s.model {
		s.model = model
		changed = true
	}
	if response.Data.ThinkingLevel != "" && response.Data.ThinkingLevel != s.thinkingLevel {
		s.thinkingLevel = response.Data.ThinkingLevel
		changed = true
	}
	s.mu.Unlock()
	if changed {
		_ = s.manager.save()
	}
}

func piResponseModel(raw json.RawMessage) (string, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return "", true
	}
	var model string
	if json.Unmarshal(raw, &model) == nil {
		return model, validControlValue(model)
	}
	var option struct {
		Provider string `json:"provider"`
		ID       string `json:"id"`
		ModelID  string `json:"modelId"`
	}
	if json.Unmarshal(raw, &option) != nil || !validControlValue(option.Provider) {
		return "", false
	}
	if option.ID == "" {
		option.ID = option.ModelID
	}
	if !validControlValue(option.ID) {
		return "", false
	}
	return option.Provider + "/" + option.ID, true
}

func boundedHistoryResponse(line []byte) []byte {
	if len(line) <= maxRelayHistoryResponse {
		return line
	}
	var envelope struct {
		ID      json.RawMessage `json:"id"`
		Type    string          `json:"type"`
		Command string          `json:"command"`
		Success bool            `json:"success"`
		Data    struct {
			Messages []json.RawMessage `json:"messages"`
		} `json:"data"`
	}
	if json.Unmarshal(line, &envelope) != nil || envelope.Type != "response" || envelope.Command != "get_messages" || !envelope.Success {
		return line
	}
	for index, raw := range envelope.Data.Messages {
		envelope.Data.Messages[index] = withoutHistoryImageData(raw)
	}
	for len(envelope.Data.Messages) > 0 {
		bounded, err := json.Marshal(envelope)
		if err != nil {
			return line
		}
		if len(bounded) <= maxRelayHistoryResponse {
			return bounded
		}
		envelope.Data.Messages = envelope.Data.Messages[1:]
	}
	bounded, err := json.Marshal(envelope)
	if err != nil {
		return line
	}
	return bounded
}

func withoutHistoryImageData(raw json.RawMessage) json.RawMessage {
	var message map[string]json.RawMessage
	if json.Unmarshal(raw, &message) != nil {
		return raw
	}
	var parts []json.RawMessage
	if json.Unmarshal(message["content"], &parts) != nil {
		return raw
	}
	changed := false
	for index, part := range parts {
		var content map[string]json.RawMessage
		if json.Unmarshal(part, &content) != nil || string(content["type"]) != `"image"` {
			continue
		}
		if _, ok := content["data"]; !ok {
			continue
		}
		delete(content, "data")
		bounded, err := json.Marshal(content)
		if err != nil {
			return raw
		}
		parts[index] = bounded
		changed = true
	}
	if !changed {
		return raw
	}
	bounded, err := json.Marshal(parts)
	if err != nil {
		return raw
	}
	message["content"] = bounded
	bounded, err = json.Marshal(message)
	if err != nil {
		return raw
	}
	return bounded
}

func (s *managedPiSession) stop() {
	s.mu.Lock()
	process := s.process
	running := s.running
	finish := s.finish
	if s.idleTimer != nil {
		s.idleTimer.Stop()
		s.idleTimer = nil
	}
	s.mu.Unlock()
	if running && process != nil {
		process.close()
		if finish != nil {
			<-finish
		}
	}
}

func (s *managedPiSession) resetIdleTimerLocked(process *piProcess) {
	if s.idleTimer != nil {
		s.idleTimer.Stop()
	}
	timeout := s.manager.idleTimeout
	s.idleTimer = time.AfterFunc(timeout, func() { s.stopIfIdle(process) })
}

func (s *managedPiSession) stopIfIdle(process *piProcess) {
	s.mu.Lock()
	if !s.running || s.process != process {
		s.mu.Unlock()
		return
	}
	remaining := s.manager.idleTimeout - time.Since(s.lastActivity)
	if remaining > 0 {
		s.idleTimer = time.AfterFunc(remaining, func() { s.stopIfIdle(process) })
		s.mu.Unlock()
		return
	}
	s.mu.Unlock()
	process.close()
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
