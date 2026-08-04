package connector

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const maxPiSessionHeaderBytes = 1024 * 1024

type discoveredPiSession struct {
	ID         string `json:"id"`
	ProjectID  string `json:"projectId"`
	Directory  string `json:"directory"`
	CreatedAt  string `json:"createdAt"`
	ModifiedAt string `json:"modifiedAt"`
}

type piSessionHeader struct {
	Type      string `json:"type"`
	ID        string `json:"id"`
	Timestamp string `json:"timestamp"`
	CWD       string `json:"cwd"`
}

func (m *piSessionManager) discoverSessions(projectID string) ([]discoveredPiSession, error) {
	m.mu.Lock()
	project, ok := m.projects[projectID]
	imported := make(map[string]struct{}, len(m.sessions))
	for id := range m.sessions {
		imported[id] = struct{}{}
	}
	m.mu.Unlock()
	if !ok {
		return nil, errors.New("project not found")
	}
	sessionDir, err := defaultPiSessionDir(project.Directory)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(sessionDir)
	if errors.Is(err, os.ErrNotExist) {
		return []discoveredPiSession{}, nil
	}
	if err != nil {
		return nil, errors.New("could not read Pi session directory")
	}
	result := make([]discoveredPiSession, 0)
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") {
			continue
		}
		path := filepath.Join(sessionDir, entry.Name())
		header, headerErr := readPiSessionHeader(path)
		if headerErr != nil || header.Type != "session" || header.ID == "" {
			continue
		}
		if _, exists := imported[header.ID]; exists {
			continue
		}
		cwd, resolveErr := validateDirectory(header.CWD)
		if resolveErr != nil || cwd != project.Directory {
			continue
		}
		created, parseErr := time.Parse(time.RFC3339, header.Timestamp)
		if parseErr != nil {
			continue
		}
		info, statErr := entry.Info()
		if statErr != nil {
			continue
		}
		result = append(result, discoveredPiSession{
			ID: header.ID, ProjectID: projectID, Directory: project.Directory,
			CreatedAt: created.UTC().Format(time.RFC3339), ModifiedAt: info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	sort.Slice(result, func(i, j int) bool { return result[i].ModifiedAt > result[j].ModifiedAt })
	return result, nil
}

func (m *piSessionManager) importSession(projectID, sessionID string) (*managedPiSession, error) {
	sessionID = strings.TrimSpace(sessionID)
	if !validPiSessionID(sessionID) {
		return nil, errors.New("invalid session ID")
	}
	discovered, err := m.discoverSessions(projectID)
	if err != nil {
		return nil, err
	}
	var selected *discoveredPiSession
	for i := range discovered {
		if discovered[i].ID == sessionID {
			selected = &discovered[i]
			break
		}
	}
	if selected == nil {
		return nil, errors.New("Pi session not found for project")
	}
	createdAt, _ := time.Parse(time.RFC3339, selected.CreatedAt)
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return nil, errors.New("Host is stopping")
	}
	if existing, ok := m.sessions[sessionID]; ok {
		return existing, nil
	}
	if len(m.sessions) >= maxSessions {
		return nil, errors.New("session limit reached")
	}
	session := &managedPiSession{manager: m, id: sessionID, projectID: projectID, directory: selected.Directory, createdAt: createdAt}
	m.sessions[sessionID] = session
	if err = m.saveLocked(); err != nil {
		delete(m.sessions, sessionID)
		return nil, err
	}
	return session, nil
}

func defaultPiSessionDir(cwd string) (string, error) {
	agentDir := strings.TrimSpace(os.Getenv("PI_CODING_AGENT_DIR"))
	if agentDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", errors.New("could not resolve Pi agent directory")
		}
		agentDir = filepath.Join(home, ".pi", "agent")
	}
	agentDir, err := filepath.Abs(agentDir)
	if err != nil {
		return "", errors.New("could not resolve Pi agent directory")
	}
	resolvedCWD, err := filepath.Abs(cwd)
	if err != nil {
		return "", errors.New("could not resolve project directory")
	}
	safe := strings.TrimLeft(resolvedCWD, `/\`)
	replacer := strings.NewReplacer("/", "-", "\\", "-", ":", "-")
	return filepath.Join(agentDir, "sessions", "--"+replacer.Replace(safe)+"--"), nil
}

func readPiSessionHeader(path string) (piSessionHeader, error) {
	file, err := os.Open(path)
	if err != nil {
		return piSessionHeader{}, err
	}
	defer file.Close()
	reader := bufio.NewReader(io.LimitReader(file, maxPiSessionHeaderBytes+1))
	line, err := reader.ReadBytes('\n')
	if len(line) > maxPiSessionHeaderBytes {
		return piSessionHeader{}, errors.New("Pi session header is too large")
	}
	if err != nil && !errors.Is(err, io.EOF) {
		return piSessionHeader{}, err
	}
	var header piSessionHeader
	if json.Unmarshal(line, &header) != nil {
		return piSessionHeader{}, errors.New("invalid Pi session header")
	}
	return header, nil
}

func validPiSessionID(value string) bool {
	if value == "" {
		return false
	}
	for i, char := range value {
		valid := char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' || char >= '0' && char <= '9' || char == '-' || char == '_' || char == '.'
		if !valid || (i == 0 || i == len(value)-1) && (char == '-' || char == '_' || char == '.') {
			return false
		}
	}
	return true
}
