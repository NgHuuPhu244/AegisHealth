import type {
  GatewayHealth,
  GatewayPolicy,
  LabSecurityConfig,
  MedicalRecord,
  ProbeResponse,
  RevokedTokenItem,
  SecurityEvent,
  SocStats,
  UserSummary,
} from "../types";

const STORAGE_KEY_GW = "aegishealth_gateway_url";

export function getDefaultGatewayUrl(): string {
  const saved = localStorage.getItem(STORAGE_KEY_GW);
  if (saved && saved.trim()) {
    return saved.trim().replace(/\/+$/, "");
  }
  const envUrl = import.meta.env.VITE_GATEWAY_URL as string | undefined;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, "");
  }
  const host = typeof window !== "undefined" ? window.location.hostname : "127.0.0.1";
  return `http://${host}:8000`;
}

export function saveGatewayUrl(url: string): string {
  const cleaned = url.trim().replace(/\/+$/, "");
  localStorage.setItem(STORAGE_KEY_GW, cleaned);
  return cleaned;
}

export function toWebSocketUrl(gatewayUrl: string): string {
  const base = gatewayUrl.replace(/\/+$/, "");
  if (base.startsWith("https://")) {
    return base.replace(/^https:\/\//, "wss://") + "/ws/telemetry";
  }
  return base.replace(/^http:\/\//, "ws://") + "/ws/telemetry";
}

async function parseJsonSafe(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

export async function loginApi(
  gatewayUrl: string,
  email: string,
  password: string
): Promise<{ access_token: string; user: UserSummary }> {
  const res = await fetch(`${gatewayUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = (await parseJsonSafe(res)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw new Error(String(data?.detail || `Đăng nhập thất bại (HTTP ${res.status})`));
  }
  return data as { access_token: string; user: UserSummary };
}

export async function fetchRecordsApi(gatewayUrl: string, token: string): Promise<MedicalRecord[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/records`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const msg = (data as Record<string, unknown> | null)?.detail || `HTTP ${res.status}`;
    throw new Error(String(msg));
  }
  return (data as MedicalRecord[]) || [];
}

export async function probeEndpointApi(
  gatewayUrl: string,
  token: string,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): Promise<ProbeResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(extraHeaders || {}),
  };
  if (body) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${gatewayUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await parseJsonSafe(res);
  return {
    status: res.status,
    decision: res.headers.get("X-Aegis-Decision") || "-",
    riskScore: res.headers.get("X-Aegis-Risk-Score") || "-",
    predictedClass: res.headers.get("X-Aegis-Class") || "-",
    data,
  };
}

export async function fetchGatewayHealth(gatewayUrl: string): Promise<GatewayHealth> {
  const res = await fetch(`${gatewayUrl}/gateway/health`);
  if (!res.ok) throw new Error(`Gateway health HTTP ${res.status}`);
  return (await res.json()) as GatewayHealth;
}

export async function fetchGatewayPolicy(gatewayUrl: string): Promise<GatewayPolicy> {
  const res = await fetch(`${gatewayUrl}/gateway/policy`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as GatewayPolicy;
}

export async function updateGatewayPolicy(
  gatewayUrl: string,
  patch: Partial<GatewayPolicy>
): Promise<GatewayPolicy> {
  const res = await fetch(`${gatewayUrl}/gateway/policy`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as GatewayPolicy;
}

export async function fetchGatewayEvents(gatewayUrl: string, limit = 80): Promise<SecurityEvent[]> {
  const res = await fetch(`${gatewayUrl}/gateway/events?limit=${limit}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SecurityEvent[];
}

export async function clearGatewayEvents(gatewayUrl: string): Promise<void> {
  await fetch(`${gatewayUrl}/gateway/events`, { method: "DELETE" });
}

export async function fetchGatewayStats(gatewayUrl: string): Promise<SocStats> {
  const res = await fetch(`${gatewayUrl}/gateway/stats`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SocStats;
}

export async function fetchLabConfig(gatewayUrl: string): Promise<LabSecurityConfig> {
  const res = await fetch(`${gatewayUrl}/gateway/lab-config`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as LabSecurityConfig;
}

export async function updateLabConfig(
  gatewayUrl: string,
  patch: Partial<LabSecurityConfig>
): Promise<LabSecurityConfig> {
  const res = await fetch(`${gatewayUrl}/gateway/lab-config`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as LabSecurityConfig;
}

export async function fetchRevokedTokens(gatewayUrl: string): Promise<RevokedTokenItem[]> {
  const res = await fetch(`${gatewayUrl}/gateway/revoked-tokens`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as RevokedTokenItem[];
}

export async function revokeTokenApi(
  gatewayUrl: string,
  payload: { jti: string; user_email?: string | null; user_role?: string | null; reason: string }
): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/revoked-tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export async function restoreTokenApi(gatewayUrl: string, jti: string): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/revoked-tokens/${encodeURIComponent(jti)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
