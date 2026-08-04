package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"strings"

	"golang.org/x/crypto/hkdf"
)

const crockfordAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

func Bearer(header string) (string, bool) {
	if !strings.HasPrefix(header, "Bearer ") || len(header) == 7 {
		return "", false
	}
	return header[7:], true
}

type HostCredentialEnvelope struct {
	HostID       string `json:"hostId"`
	MachineToken string `json:"machineToken"`
}

func NewSessionToken() (string, error) { return newToken("lay_s1_") }
func NewHostToken() (string, error)    { return newToken("lay_h1_") }
func NewDeviceToken() (string, error)  { return newToken("lay_d1_") }

func newToken(prefix string) (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	return prefix + base64.RawURLEncoding.EncodeToString(secret), nil
}

func TokenHash(token string) []byte {
	hash := sha256.Sum256([]byte(token))
	return hash[:]
}

func NewUserCode() (string, error) {
	value := make([]byte, 8)
	if _, err := rand.Read(value); err != nil {
		return "", err
	}
	for i := range value {
		value[i] = crockfordAlphabet[int(value[i])%len(crockfordAlphabet)]
	}
	return string(value[:4]) + "-" + string(value[4:]), nil
}

func NormalizeUserCode(value string) (string, error) {
	value = strings.ToUpper(strings.TrimSpace(value))
	value = strings.NewReplacer("-", "", " ", "").Replace(value)
	if len(value) != 8 {
		return "", errors.New("invalid user code")
	}
	for _, character := range value {
		if !strings.ContainsRune(crockfordAlphabet, character) {
			return "", errors.New("invalid user code")
		}
	}
	return value[:4] + "-" + value[4:], nil
}

func UserCodeHash(code string) ([]byte, error) {
	normalized, err := NormalizeUserCode(code)
	if err != nil {
		return nil, err
	}
	return TokenHash(normalized), nil
}

func SealHostCredential(deviceToken string, credential HostCredentialEnvelope) ([]byte, error) {
	if !strings.HasPrefix(deviceToken, "lay_d1_") || credential.HostID == "" || credential.MachineToken == "" {
		return nil, errors.New("invalid credential envelope input")
	}
	plaintext, err := json.Marshal(credential)
	if err != nil {
		return nil, err
	}
	key, err := envelopeKey(deviceToken)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return nil, err
	}
	return append(nonce, gcm.Seal(nil, nonce, plaintext, []byte("lay-host-credential-v1"))...), nil
}

func OpenHostCredential(deviceToken string, envelope []byte) (HostCredentialEnvelope, error) {
	key, err := envelopeKey(deviceToken)
	if err != nil {
		return HostCredentialEnvelope{}, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return HostCredentialEnvelope{}, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil || len(envelope) < gcm.NonceSize() {
		return HostCredentialEnvelope{}, errors.New("invalid credential envelope")
	}
	plaintext, err := gcm.Open(nil, envelope[:gcm.NonceSize()], envelope[gcm.NonceSize():], []byte("lay-host-credential-v1"))
	if err != nil {
		return HostCredentialEnvelope{}, errors.New("invalid credential envelope")
	}
	var credential HostCredentialEnvelope
	decoder := json.NewDecoder(strings.NewReader(string(plaintext)))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&credential); err != nil || credential.HostID == "" || credential.MachineToken == "" {
		return HostCredentialEnvelope{}, errors.New("invalid credential envelope")
	}
	return credential, nil
}

func envelopeKey(deviceToken string) ([]byte, error) {
	if !strings.HasPrefix(deviceToken, "lay_d1_") || len(deviceToken) < 32 {
		return nil, errors.New("invalid device token")
	}
	reader := hkdf.New(sha256.New, []byte(deviceToken), nil, []byte("lay/device-authorization/credential-envelope/v1"))
	key := make([]byte, 32)
	if _, err := io.ReadFull(reader, key); err != nil {
		return nil, err
	}
	return key, nil
}
