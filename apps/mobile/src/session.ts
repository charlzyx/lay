import * as SecureStore from "expo-secure-store";
import { storage } from "./storage";

const SESSION_KEY = "lay.accountSession";
const SESSION_MARKER = "lay.hasAccountSession";
const BIOMETRIC_KEY = "lay.biometricLogin";
const ENDPOINT_KEY = "lay.relayEndpoint";

const secureOptions = {
  requireAuthentication: true,
  authenticationPrompt: "验证身份以登录 Lay",
};

// 会话 Token 属于敏感凭据，继续放在 Keychain / Keystore（SecureStore）。
// 其余轻量标志与配置改用同步的 MMKV 存储。

export function loadBiometricLogin() {
  const value = storage.getBoolean(BIOMETRIC_KEY);
  return value ?? true;
}

export function saveBiometricLogin(enabled: boolean) {
  storage.set(BIOMETRIC_KEY, enabled);
}

export async function saveSession(token: string, biometricLogin: boolean) {
  await SecureStore.deleteItemAsync(SESSION_KEY);
  await SecureStore.setItemAsync(SESSION_KEY, token, biometricLogin ? secureOptions : undefined);
  storage.set(SESSION_MARKER, true);
}

export async function loadSession(biometricLogin: boolean) {
  return SecureStore.getItemAsync(SESSION_KEY, biometricLogin ? secureOptions : undefined);
}

export function hasSavedSession() {
  return storage.getBoolean(SESSION_MARKER) === true;
}

export async function clearSession() {
  await SecureStore.deleteItemAsync(SESSION_KEY);
  storage.remove(SESSION_MARKER);
}

export function saveEndpoint(endpoint: string) {
  storage.set(ENDPOINT_KEY, endpoint);
}

export function loadEndpoint() {
  return storage.getString(ENDPOINT_KEY);
}
