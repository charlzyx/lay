export type User = { id: number; username: string; role: string };
export type Host = {
  id: string;
  displayName: string;
  hostname: string;
  os: string;
  arch: string;
  online: boolean;
};

export function relayBases(endpoint: string) {
  const value = endpoint.trim().replace(/\/$/, "");
  const http = value.replace(/^ws:/, "http:").replace(/^wss:/, "https:");
  const ws = value.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
  return { http, ws };
}

export async function api<T>(
  endpoint: string,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(relayBases(endpoint).http + path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || body.error || response.statusText);
  return body as T;
}
