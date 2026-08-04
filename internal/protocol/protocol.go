package protocol

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
)

const (
	Version             = 1
	MaxPayload          = 1024 * 1024
	FirstMessageTimeout = 5_000
	DataOpenTimeout     = 10_000
)

const (
	BadMessage     = "BAD_MESSAGE"
	Unauthorized   = "UNAUTHORIZED"
	MachineOffline = "MACHINE_OFFLINE"
	TunnelLimit    = "TUNNEL_LIMIT"
	TunnelNotFound = "TUNNEL_NOT_FOUND"
	Timeout        = "TIMEOUT"
)

type ControlRegister struct {
	Type      string `json:"type"`
	Version   int    `json:"version"`
	MachineID string `json:"machineId"`
}
type TunnelOpen struct {
	Type      string `json:"type"`
	Version   int    `json:"version"`
	MachineID string `json:"machineId"`
	Token     string `json:"token"`
}
type DataOpen struct {
	Type       string `json:"type"`
	Version    int    `json:"version"`
	MachineID  string `json:"machineId"`
	TunnelID   string `json:"tunnelId"`
	Epoch      string `json:"epoch"`
	Capability string `json:"capability"`
}
type TunnelRequest struct {
	Type       string `json:"type"`
	Version    int    `json:"version"`
	TunnelID   string `json:"tunnelId"`
	Epoch      string `json:"epoch"`
	Capability string `json:"capability"`
}
type Ready struct {
	Type     string `json:"type"`
	Version  int    `json:"version"`
	TunnelID string `json:"tunnelId,omitempty"`
	Epoch    string `json:"epoch,omitempty"`
}
type ErrorMessage struct {
	Type    string `json:"type"`
	Version int    `json:"version"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func Error(code, message string) ErrorMessage {
	return ErrorMessage{Type: "error", Version: Version, Code: code, Message: message}
}
func ControlReady(epoch string) Ready {
	return Ready{Type: "control.ready", Version: Version, Epoch: epoch}
}
func TunnelReady(id string) Ready {
	return Ready{Type: "tunnel.ready", Version: Version, TunnelID: id}
}
func DataReady(id string) Ready { return Ready{Type: "data.ready", Version: Version, TunnelID: id} }

func decode(data []byte, dst any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON value")
	}
	return nil
}
func validText(values ...string) bool {
	for _, value := range values {
		if len(value) == 0 || len(value) > 256 {
			return false
		}
	}
	return true
}
func ParseControlRegister(data []byte) (ControlRegister, error) {
	var m ControlRegister
	if err := decode(data, &m); err != nil || m.Type != "control.register" || m.Version != Version || !validText(m.MachineID) {
		return m, errors.New("invalid control.register")
	}
	return m, nil
}
func ParseTunnelOpen(data []byte) (TunnelOpen, error) {
	var m TunnelOpen
	if err := decode(data, &m); err != nil || m.Type != "tunnel.open" || m.Version != Version || !validText(m.MachineID, m.Token) {
		return m, errors.New("invalid tunnel.open")
	}
	return m, nil
}
func ParseDataOpen(data []byte) (DataOpen, error) {
	var m DataOpen
	if err := decode(data, &m); err != nil || m.Type != "data.open" || m.Version != Version || !validText(m.MachineID, m.TunnelID, m.Epoch, m.Capability) {
		return m, errors.New("invalid data.open")
	}
	return m, nil
}
func ParseTunnelRequest(data []byte) (TunnelRequest, error) {
	var m TunnelRequest
	if err := decode(data, &m); err != nil || m.Type != "tunnel.request" || m.Version != Version || !validText(m.TunnelID, m.Epoch, m.Capability) {
		return m, errors.New("invalid tunnel.request")
	}
	return m, nil
}
func ParseControlReady(data []byte) (string, error) {
	var m Ready
	if err := decode(data, &m); err != nil || m.Type != "control.ready" || m.Version != Version || m.TunnelID != "" || !validText(m.Epoch) {
		return "", errors.New("invalid control.ready")
	}
	return m.Epoch, nil
}

func ParseReady(data []byte, expected, tunnelID string) error {
	if expected == "control.ready" {
		_, err := ParseControlReady(data)
		return err
	}
	var m Ready
	if err := decode(data, &m); err != nil || m.Type != expected || m.Version != Version {
		return fmt.Errorf("invalid %s", expected)
	}
	if m.Epoch != "" || !validText(m.TunnelID) || (tunnelID != "" && m.TunnelID != tunnelID) {
		return errors.New("invalid tunnel ready")
	}
	return nil
}
