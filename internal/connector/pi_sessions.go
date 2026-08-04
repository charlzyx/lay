package connector

import (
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
	hostStateVersion = 1
	maxProjects      = 100
	maxSessions      = 500
)

type piProcessStarter func(context.Context, string, string, string, string) (*piProcess, error)

type piSessionManager struct {
	executable string
	model      string
	statePath  string
	start      piProcessStarter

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
	manager   *piSessionManager
	id        string
	projectID string
	directory string
	createdAt time.Time

	mu       sync.Mutex
	process  *piProcess
	attached *clientSocket
	running  bool
	exitCode int
	finish   chan struct{}
}

type piSessionInfo struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	Directory string `json:"directory"`
	CreatedAt string `json:"createdAt"`
	Running   bool   `json:"running"`
	Attached  bool   `json:"attached"`
	ExitCode  int    `json:"exitCode,omitempty"`
}

type persistedHostState struct {
	Version  int                      `json:"version"`
	Projects []projectInfo            `json:"projects"`
	Sessions []persistedSessionRecord `json:"sessions"`
}

type persistedSessionRecord struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	CreatedAt string `json:"createdAt"`
	ExitCode  int    `json:"exitCode,omitempty"`
}

func newPiSessionManager(executable, model, statePath string) (*piSessionManager, error) {
	manager := &piSessionManager{
		executable: executable,
		model:      model,
		statePath:  statePath,
		start:      startPiProcess,
		projects:   make(map[string]projectInfo),
		sessions:   make(map[string]*managedPiSession),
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
	if err = decoder.Decode(&state); err != nil || state.Version != hostStateVersion {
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
		if !ok || parseErr != nil || record.ID == "" {
			return errors.New("invalid session in Host state file")
		}
		m.sessions[record.ID] = &managedPiSession{
			manager: m, id: record.ID, projectID: record.ProjectID, directory: project.Directory,
			createdAt: createdAt, exitCode: record.ExitCode,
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
		state.Sessions = append(state.Sessions, persistedSessionRecord{ID: info.ID, ProjectID: info.ProjectID, CreatedAt: info.CreatedAt, ExitCode: info.ExitCode})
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

func (m *piSessionManager) createSession(projectID string) (*managedPiSession, error) {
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
	id := randomID()
	process, err := m.start(context.Background(), m.executable, project.Directory, m.model, id)
	if err != nil {
		m.mu.Unlock()
		return nil, fmt.Errorf("start Pi: %w", err)
	}
	session := &managedPiSession{manager: m, id: id, projectID: projectID, directory: project.Directory, createdAt: time.Now(), process: process, running: true, finish: make(chan struct{})}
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
	if session.running {
		session.mu.Unlock()
		m.mu.Unlock()
		return session, nil
	}
	process, err := m.start(context.Background(), m.executable, session.directory, m.model, session.id)
	if err != nil {
		session.mu.Unlock()
		m.mu.Unlock()
		return nil, fmt.Errorf("start Pi: %w", err)
	}
	session.process = process
	session.running = true
	session.exitCode = 0
	session.finish = make(chan struct{})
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
	return piSessionInfo{ID: s.id, ProjectID: s.projectID, Directory: s.directory, CreatedAt: s.createdAt.UTC().Format(time.RFC3339), Running: s.running, Attached: s.attached != nil, ExitCode: s.exitCode}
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
	socket := s.attached
	s.mu.Unlock()
	if socket != nil && socket.write(1, line) != nil {
		s.detach(socket)
	}
}

func (s *managedPiSession) attach(socket *clientSocket) error {
	s.mu.Lock()
	defer s.mu.Unlock()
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

func (s *managedPiSession) write(command []byte) error {
	s.mu.Lock()
	process := s.process
	running := s.running
	s.mu.Unlock()
	if !running || process == nil {
		return errors.New("session is not running")
	}
	return process.writeJSON(command)
}

func (s *managedPiSession) stop() {
	s.mu.Lock()
	process := s.process
	running := s.running
	finish := s.finish
	s.mu.Unlock()
	if running && process != nil {
		process.close()
		if finish != nil {
			<-finish
		}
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
