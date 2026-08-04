package connector

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/didi/lay/internal/auth"
)

type Credentials struct {
	HostID       string `json:"hostId"`
	MachineToken string `json:"machineToken"`
}

type pairingResponse struct {
	DeviceCode              string `json:"deviceCode"`
	UserCode                string `json:"userCode"`
	VerificationURIComplete string `json:"verificationUriComplete"`
	Interval                int    `json:"interval"`
}

type pairingPoll struct {
	CredentialEnvelope string `json:"credentialEnvelope"`
	Error              string `json:"error"`
}

func EnsureCredentials(ctx context.Context, endpoint, path string, output io.Writer) (Credentials, error) {
	if saved, err := readCredentials(path); err == nil {
		return saved, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return Credentials{}, err
	}
	base := httpBase(endpoint)
	metadata := map[string]string{"displayName": hostname(), "hostname": hostname(), "os": runtime.GOOS, "arch": runtime.GOARCH}
	var pairing pairingResponse
	if err := requestJSON(ctx, http.MethodPost, base+"/v1/device/authorizations", metadata, &pairing); err != nil {
		return Credentials{}, err
	}
	fmt.Fprintf(output, "Pair this Host\nCode: %s\nOpen: %s\nWaiting for approval...\n", pairing.UserCode, pairing.VerificationURIComplete)
	interval := time.Duration(pairing.Interval) * time.Second
	if interval <= 0 {
		interval = 5 * time.Second
	}
	for {
		timer := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return Credentials{}, ctx.Err()
		case <-timer.C:
		}
		var poll pairingPoll
		err := requestJSON(ctx, http.MethodPost, base+"/v1/device/authorizations/token", map[string]string{"deviceCode": pairing.DeviceCode}, &poll)
		if err != nil {
			if poll.Error == "AUTHORIZATION_PENDING" {
				continue
			}
			return Credentials{}, err
		}
		envelope, err := base64.RawURLEncoding.DecodeString(poll.CredentialEnvelope)
		if err != nil {
			return Credentials{}, errors.New("invalid credential envelope")
		}
		issued, err := auth.OpenHostCredential(pairing.DeviceCode, envelope)
		if err != nil {
			return Credentials{}, err
		}
		credentials := Credentials{HostID: issued.HostID, MachineToken: issued.MachineToken}
		if err = writeCredentials(path, credentials); err != nil {
			return Credentials{}, err
		}
		_ = requestJSON(ctx, http.MethodPost, base+"/v1/device/authorizations/ack", map[string]string{"deviceCode": pairing.DeviceCode}, &map[string]any{})
		return credentials, nil
	}
}

func requestJSON(ctx context.Context, method, url string, input, output any) error {
	body, err := json.Marshal(input)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if err = json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(output); err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Relay returned %s", resp.Status)
	}
	return nil
}

func readCredentials(path string) (Credentials, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Credentials{}, err
	}
	var credentials Credentials
	if json.Unmarshal(data, &credentials) != nil || credentials.HostID == "" || credentials.MachineToken == "" {
		return Credentials{}, errors.New("invalid Host credentials file")
	}
	return credentials, nil
}

func writeCredentials(path string, credentials Credentials) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(credentials, "", "  ")
	if err != nil {
		return err
	}
	temp := path + ".tmp"
	if err = os.WriteFile(temp, data, 0600); err != nil {
		return err
	}
	return os.Rename(temp, path)
}

func DefaultStatePath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return filepath.Join(".", "lay-host-state.json")
	}
	return filepath.Join(dir, "lay", "state.json")
}

func DefaultCredentialsPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return filepath.Join(".", "lay-host.json")
	}
	return filepath.Join(dir, "lay", "host.json")
}

func httpBase(endpoint string) string {
	endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
	endpoint = strings.Replace(endpoint, "wss://", "https://", 1)
	return strings.Replace(endpoint, "ws://", "http://", 1)
}

func WebSocketBase(endpoint string) string {
	endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
	endpoint = strings.Replace(endpoint, "https://", "wss://", 1)
	return strings.Replace(endpoint, "http://", "ws://", 1)
}

func hostname() string {
	value, _ := os.Hostname()
	return value
}
