import type {
  AblationStudyResponse,
  ActiveSessionsResponse,
  AdminUserItem,
  AppointmentItem,
  AssignmentItem,
  AuditVerifyResult,
  BenchmarkResponse,
  BlockedIpItem,
  CdssAssessmentResponse,
  DepartmentItem,
  DoctorOptionItem,
  EventFilterParams,
  ExportRecordsResponse,
  FeedbackSummary,
  GatewayHealth,
  GatewayPolicy,
  IncidentReportResponse,
  LabResultItem,
  MedicalRecord,
  MlMetricsResponse,
  PatientChartResponse,
  PatientItem,
  PrescriptionItem,
  RevokedTokenItem,
  SecurityEvent,
  SocAnalytics,
  SocAuthHeaders,
  SocStats,
  UserSummary,
} from "../types";

const STORAGE_KEY_GW = "aegishealth_gateway_url";
const STORAGE_KEY_SOC_ADMIN = "aegishealth_soc_admin_key";
const STORAGE_KEY_AUTH_SESSION = "aegishealth_auth_session";

export class ApiRequestError extends Error {
  status: number;
  retryAfterSeconds?: number;
  decision?: string;
  predictedClass?: string;

  constructor(
    message: string,
    opts: { status: number; retryAfterSeconds?: number; decision?: string; predictedClass?: string }
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = opts.status;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.decision = opts.decision;
    this.predictedClass = opts.predictedClass;
  }
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

export function getRecommendedGatewayUrl(): string {
  const envUrl = import.meta.env.VITE_GATEWAY_URL as string | undefined;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, "");
  }
  const host = typeof window !== "undefined" ? window.location.hostname : "127.0.0.1";
  return `http://${host}:8000`;
}

export function getDefaultGatewayUrl(): string {
  const recommended = getRecommendedGatewayUrl();
  const saved = localStorage.getItem(STORAGE_KEY_GW)?.trim().replace(/\/+$/, "");
  if (!saved) return recommended;

  // Tránh dính URL 127.0.0.1 cũ trong localStorage khi đã chuyển sang mở trang qua IP LAN (vd 192.168.1.55)
  try {
    const savedHost = new URL(saved).hostname;
    const currentHost = typeof window !== "undefined" ? window.location.hostname : "";
    if (currentHost && !isLoopbackHost(currentHost) && isLoopbackHost(savedHost)) {
      localStorage.removeItem(STORAGE_KEY_GW);
      return recommended;
    }
  } catch {
    localStorage.removeItem(STORAGE_KEY_GW);
    return recommended;
  }
  return saved;
}

export function saveGatewayUrl(url: string): string {
  const cleaned = url.trim().replace(/\/+$/, "");
  localStorage.setItem(STORAGE_KEY_GW, cleaned);
  return cleaned;
}

export function resetGatewayUrl(): string {
  localStorage.removeItem(STORAGE_KEY_GW);
  return getRecommendedGatewayUrl();
}

export function loadSocAdminKey(): string {
  return sessionStorage.getItem(STORAGE_KEY_SOC_ADMIN) || "";
}

export function saveSocAdminKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed) {
    sessionStorage.setItem(STORAGE_KEY_SOC_ADMIN, trimmed);
  } else {
    sessionStorage.removeItem(STORAGE_KEY_SOC_ADMIN);
  }
  return trimmed;
}

export function loadAuthSession(): { token: string; user: UserSummary } | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY_AUTH_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; user?: unknown };
    if (typeof parsed.token !== "string" || !parsed.token || !parsed.user || typeof parsed.user !== "object") {
      return null;
    }
    return { token: parsed.token, user: parsed.user as UserSummary };
  } catch {
    sessionStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
    return null;
  }
}

export function saveAuthSession(token: string, user: UserSummary): void {
  sessionStorage.setItem(STORAGE_KEY_AUTH_SESSION, JSON.stringify({ token, user }));
}

export function clearAuthSession(): void {
  sessionStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
}

export function toWebSocketUrl(gatewayUrl: string, auth?: SocAuthHeaders): string {
  const base = gatewayUrl.replace(/\/+$/, "");
  const wsBase = base.startsWith("https://")
    ? base.replace(/^https:\/\//, "wss://") + "/ws/telemetry"
    : base.replace(/^http:\/\//, "ws://") + "/ws/telemetry";
  const params = new URLSearchParams();
  if (auth?.adminKey?.trim()) {
    params.set("admin_key", auth.adminKey.trim());
  } else if (auth?.bearerToken) {
    params.set("token", auth.bearerToken);
  }
  const qs = params.toString();
  return qs ? `${wsBase}?${qs}` : wsBase;
}

function buildSocHeaders(auth?: SocAuthHeaders, jsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (jsonBody) headers["Content-Type"] = "application/json";
  if (auth?.adminKey?.trim()) {
    headers["X-SOC-Admin-Key"] = auth.adminKey.trim();
  } else if (auth?.bearerToken) {
    headers["Authorization"] = `Bearer ${auth.bearerToken}`;
  }
  return headers;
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

async function unwrapJson<T>(res: Response, fallbackMessage: string): Promise<T> {
  const data = (await parseJsonSafe(res)) as Record<string, unknown> | null;
  if (!res.ok) {
    const retryHeader = res.headers.get("Retry-After");
    const retryFromBody = typeof data?.retry_after_seconds === "number" ? data.retry_after_seconds : undefined;
    const retryAfterSeconds = retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader) : retryFromBody;
    throw new ApiRequestError(String(data?.detail || `${fallbackMessage} (HTTP ${res.status})`), {
      status: res.status,
      retryAfterSeconds,
      decision: res.headers.get("X-Aegis-Decision") || (typeof data?.decision === "string" ? data.decision : undefined),
      predictedClass:
        res.headers.get("X-Aegis-Class") ||
        (typeof data?.predicted_class === "string" ? data.predicted_class : undefined),
    });
  }
  return data as T;
}

// ============================================================
// EHR Clinical APIs (đi qua AI Security Gateway /api/v1/...)
// ============================================================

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
  return unwrapJson<{ access_token: string; user: UserSummary }>(res, "Đăng nhập thất bại");
}

export async function registerPatientApi(
  gatewayUrl: string,
  payload: { full_name: string; email: string; password: string; phone?: string }
): Promise<{ access_token: string; user: UserSummary }> {
  const res = await fetch(`${gatewayUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return unwrapJson<{ access_token: string; user: UserSummary }>(res, "Đăng ký tài khoản thất bại");
}

export async function fetchMeApi(gatewayUrl: string, token: string): Promise<UserSummary> {
  const res = await fetch(`${gatewayUrl}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<UserSummary>(res, "Phiên đăng nhập không còn hợp lệ");
}

export async function logoutApi(gatewayUrl: string, token: string): Promise<void> {
  const res = await fetch(`${gatewayUrl}/api/v1/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return;
}

export async function changePasswordApi(
  gatewayUrl: string,
  token: string,
  payload: { current_password: string; new_password: string }
): Promise<{ access_token: string; user: UserSummary }> {
  const res = await fetch(`${gatewayUrl}/api/v1/auth/change-password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<{ access_token: string; user: UserSummary }>(res, "Đổi mật khẩu thất bại");
}

export async function fetchPatientsApi(gatewayUrl: string, token: string): Promise<PatientItem[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/patients`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<PatientItem[]>(res, "Không tải được danh bạ bệnh nhân");
}

export async function fetchPatientChartApi(
  gatewayUrl: string,
  token: string,
  patientId: number
): Promise<PatientChartResponse> {
  const res = await fetch(`${gatewayUrl}/api/v1/patients/${patientId}/chart`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<PatientChartResponse>(res, "Không tải được trang hồ sơ bệnh nhân");
}

export interface PatientSelfUpdatePayload {
  phone?: string;
  dob?: string;
  gender?: string;
  blood_type?: string;
  insurance_code?: string;
  allergies?: string;
}

export async function updateMyPatientProfileApi(
  gatewayUrl: string,
  token: string,
  payload: PatientSelfUpdatePayload
): Promise<PatientItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/patients/me`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<PatientItem>(res, "Không cập nhật được thông tin hồ sơ cá nhân");
}

export async function fetchPatientCdssApi(
  gatewayUrl: string,
  token: string,
  patientId: number,
  options?: { useLlm?: boolean; draftMedication?: string }
): Promise<CdssAssessmentResponse> {
  const usePost = Boolean(options?.useLlm || options?.draftMedication);
  const res = await fetch(`${gatewayUrl}/api/v1/patients/${patientId}/cdss`, {
    method: usePost ? "POST" : "GET",
    headers: usePost
      ? {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        }
      : { Authorization: `Bearer ${token}` },
    body: usePost
      ? JSON.stringify({
          use_llm: Boolean(options?.useLlm),
          draft_medication: options?.draftMedication || undefined,
        })
      : undefined,
  });
  return unwrapJson<CdssAssessmentResponse>(res, "Không tải được phân tích Trợ lý Bệnh án (CDSS)");
}

export async function fetchRecordsApi(gatewayUrl: string, token: string): Promise<MedicalRecord[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/records`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<MedicalRecord[]>(res, "Không tải được danh sách bệnh án");
}

export async function createRecordApi(
  gatewayUrl: string,
  token: string,
  payload: {
    patient_id: number;
    icd10_code: string;
    diagnosis: string;
    clinical_notes: string;
    vitals_summary: string;
  }
): Promise<MedicalRecord> {
  const res = await fetch(`${gatewayUrl}/api/v1/records`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<MedicalRecord>(res, "Không tạo được hồ sơ bệnh án mới");
}

export async function patchRecordApi(
  gatewayUrl: string,
  token: string,
  recordId: number,
  payload: { vitals_summary?: string; clinical_notes?: string; diagnosis?: string }
): Promise<MedicalRecord> {
  const res = await fetch(`${gatewayUrl}/api/v1/records/${recordId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<MedicalRecord>(res, "Không cập nhật được hồ sơ bệnh án");
}

export async function fetchLabResultsApi(
  gatewayUrl: string,
  token: string,
  patientId?: number
): Promise<LabResultItem[]> {
  const qs = patientId ? `?patient_id=${patientId}` : "";
  const res = await fetch(`${gatewayUrl}/api/v1/lab-results${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<LabResultItem[]>(res, "Không tải được danh sách kết quả xét nghiệm");
}

export async function fetchLabResultApi(
  gatewayUrl: string,
  token: string,
  resultId: number
): Promise<LabResultItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/lab-results/${resultId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<LabResultItem>(res, "Không tải được kết quả xét nghiệm");
}

export async function fetchPrescriptionsApi(
  gatewayUrl: string,
  token: string,
  patientId?: number
): Promise<PrescriptionItem[]> {
  const qs = patientId ? `?patient_id=${patientId}` : "";
  const res = await fetch(`${gatewayUrl}/api/v1/prescriptions${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<PrescriptionItem[]>(res, "Không tải được danh sách đơn thuốc");
}

export async function createPrescriptionApi(
  gatewayUrl: string,
  token: string,
  payload: { patient_id: number; medication_name: string; dosage: string; instructions: string }
): Promise<PrescriptionItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/prescriptions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<PrescriptionItem>(res, "Không thể kê đơn thuốc");
}

export async function exportAdminRecordsApi(
  gatewayUrl: string,
  token: string
): Promise<ExportRecordsResponse> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/export-records`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<ExportRecordsResponse>(res, "Không thể xuất hồ sơ toàn viện");
}

export async function finalizeRecordApi(
  gatewayUrl: string,
  token: string,
  recordId: number
): Promise<MedicalRecord> {
  const res = await fetch(`${gatewayUrl}/api/v1/records/${recordId}/finalize`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<MedicalRecord>(res, "Không thể chốt hồ sơ bệnh án");
}

export async function createLabResultApi(
  gatewayUrl: string,
  token: string,
  payload: {
    patient_id: number;
    test_name: string;
    result_value: string;
    reference_range: string;
    interpretation: string;
  }
): Promise<LabResultItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/lab-results`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<LabResultItem>(res, "Không thể lưu phiếu xét nghiệm");
}

export async function fetchDepartmentsApi(gatewayUrl: string, token: string): Promise<DepartmentItem[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/departments`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<DepartmentItem[]>(res, "Không tải được danh sách chuyên khoa");
}

export async function fetchDoctorsApi(
  gatewayUrl: string,
  token: string,
  departmentId?: number
): Promise<DoctorOptionItem[]> {
  const qs = departmentId ? `?department_id=${departmentId}` : "";
  const res = await fetch(`${gatewayUrl}/api/v1/doctors${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<DoctorOptionItem[]>(res, "Không tải được danh sách bác sĩ");
}

export async function fetchAppointmentsApi(gatewayUrl: string, token: string): Promise<AppointmentItem[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/appointments`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<AppointmentItem[]>(res, "Không tải được danh sách lịch khám");
}

export async function createAppointmentApi(
  gatewayUrl: string,
  token: string,
  payload: { department_id: number; reason: string; preferred_date: string; patient_id?: number }
): Promise<AppointmentItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/appointments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<AppointmentItem>(res, "Không thể đăng ký lịch khám");
}

export async function triageAppointmentApi(
  gatewayUrl: string,
  token: string,
  appointmentId: number,
  payload: {
    triage_vitals: string;
    priority: string;
    triage_notes?: string;
    assigned_doctor_id?: number | null;
  }
): Promise<AppointmentItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/appointments/${appointmentId}/triage`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<AppointmentItem>(res, "Không thể cập nhật sàng lọc Triage");
}

export async function updateAppointmentStatusApi(
  gatewayUrl: string,
  token: string,
  appointmentId: number,
  payload: { status: "IN_EXAM" | "COMPLETED" | "CANCELLED"; medical_record_id?: number }
): Promise<AppointmentItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/appointments/${appointmentId}/status`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<AppointmentItem>(res, "Không cập nhật được trạng thái lượt khám");
}

export async function fetchAdminUsersApi(gatewayUrl: string, token: string): Promise<AdminUserItem[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/users`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<AdminUserItem[]>(res, "Không tải được danh sách nhân sự bệnh viện");
}

export async function createAdminUserApi(
  gatewayUrl: string,
  token: string,
  payload: {
    full_name: string;
    email: string;
    password: string;
    role: string;
    department_id: number | null;
    shift_start_hour: number;
    shift_end_hour: number;
  }
): Promise<AdminUserItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/users`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<AdminUserItem>(res, "Không tạo được tài khoản nhân sự");
}

export async function patchAdminUserApi(
  gatewayUrl: string,
  token: string,
  userId: number,
  payload: {
    full_name?: string;
    department_id?: number | null;
    shift_start_hour?: number;
    shift_end_hour?: number;
    is_active?: boolean;
  }
): Promise<AdminUserItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/users/${userId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<AdminUserItem>(res, "Không cập nhật được thông tin nhân sự");
}

export async function fetchAdminAssignmentsApi(
  gatewayUrl: string,
  token: string
): Promise<AssignmentItem[]> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/assignments`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return unwrapJson<AssignmentItem[]>(res, "Không tải được danh sách phân công");
}

export async function createAdminAssignmentApi(
  gatewayUrl: string,
  token: string,
  payload: { doctor_user_id: number; patient_id: number }
): Promise<AssignmentItem> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/assignments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return unwrapJson<AssignmentItem>(res, "Không thể gán phân công bác sĩ");
}

export async function deleteAdminAssignmentApi(
  gatewayUrl: string,
  token: string,
  assignmentId: number
): Promise<void> {
  const res = await fetch(`${gatewayUrl}/api/v1/admin/assignments/${assignmentId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  await unwrapJson(res, "Không thể thu hồi phân công bác sĩ");
}

// ============================================================
// SOC Control Plane & Telemetry APIs (/gateway/...)
// ============================================================

export async function fetchGatewayHealth(gatewayUrl: string): Promise<GatewayHealth> {
  const res = await fetch(`${gatewayUrl}/gateway/health`);
  return unwrapJson<GatewayHealth>(res, "Không kết nối được Gateway");
}

export async function fetchGatewayPolicy(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<GatewayPolicy> {
  const res = await fetch(`${gatewayUrl}/gateway/policy`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<GatewayPolicy>(res, "Không tải được chính sách phòng thủ");
}

export async function updateGatewayPolicy(
  gatewayUrl: string,
  patch: Partial<GatewayPolicy>,
  auth?: SocAuthHeaders
): Promise<GatewayPolicy> {
  const res = await fetch(`${gatewayUrl}/gateway/policy`, {
    method: "PATCH",
    headers: buildSocHeaders(auth, true),
    body: JSON.stringify(patch),
  });
  return unwrapJson<GatewayPolicy>(res, "Không cập nhật được chính sách phòng thủ");
}

export async function fetchGatewayEvents(
  gatewayUrl: string,
  filters: EventFilterParams = {},
  auth?: SocAuthHeaders
): Promise<SecurityEvent[]> {
  const params = new URLSearchParams();
  params.set("limit", String(filters.limit ?? 100));
  if (filters.predicted_class) params.set("predicted_class", filters.predicted_class);
  if (filters.decision) params.set("decision", filters.decision);
  if (filters.client_ip) params.set("client_ip", filters.client_ip);
  if (filters.user_role) params.set("user_role", filters.user_role);
  if (typeof filters.min_risk === "number" && filters.min_risk > 0) {
    params.set("min_risk", String(filters.min_risk));
  }
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  const res = await fetch(`${gatewayUrl}/gateway/events?${params.toString()}`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<SecurityEvent[]>(res, "Không tải được danh sách sự kiện");
}

export async function downloadEventsCsvApi(
  gatewayUrl: string,
  auth?: SocAuthHeaders,
  limit = 1000
): Promise<void> {
  const res = await fetch(`${gatewayUrl.replace(/\/+$/, "")}/gateway/events/export.csv?limit=${limit}`, {
    headers: buildSocHeaders(auth),
  });
  if (!res.ok) {
    throw new ApiRequestError("Không xuất được file CSV sự kiện (cần quyền Quản trị SOC).", {
      status: res.status,
    });
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "aegishealth_security_events.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export async function clearGatewayEvents(gatewayUrl: string, auth?: SocAuthHeaders): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/events`, {
    method: "DELETE",
    headers: buildSocHeaders(auth),
  });
  await unwrapJson(res, "Không thể dọn nhật ký sự kiện");
}

export async function fetchGatewayStats(gatewayUrl: string, auth?: SocAuthHeaders): Promise<SocStats> {
  const res = await fetch(`${gatewayUrl}/gateway/stats`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<SocStats>(res, "Không tải được thống kê SOC");
}

export async function fetchGatewayAnalytics(
  gatewayUrl: string,
  limit = 500,
  auth?: SocAuthHeaders
): Promise<SocAnalytics> {
  const res = await fetch(`${gatewayUrl}/gateway/analytics?limit=${limit}`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<SocAnalytics>(res, "Không tải được phân tích SOC");
}

export async function fetchActiveSessions(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<ActiveSessionsResponse> {
  const res = await fetch(`${gatewayUrl}/gateway/sessions/active`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<ActiveSessionsResponse>(res, "Không tải được danh sách phiên đang hoạt động");
}

export async function verifyAuditChainApi(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<AuditVerifyResult> {
  const res = await fetch(`${gatewayUrl}/gateway/audit/verify`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<AuditVerifyResult>(res, "Không kiểm tra được toàn vẹn chuỗi băm");
}

export async function fetchRevokedTokens(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<RevokedTokenItem[]> {
  const res = await fetch(`${gatewayUrl}/gateway/revoked-tokens`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<RevokedTokenItem[]>(res, "Không tải được danh sách JWT thu hồi");
}

export async function revokeTokenApi(
  gatewayUrl: string,
  payload: { jti: string; user_email?: string | null; user_role?: string | null; reason: string },
  auth?: SocAuthHeaders
): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/revoked-tokens`, {
    method: "POST",
    headers: buildSocHeaders(auth, true),
    body: JSON.stringify(payload),
  });
  await unwrapJson(res, "Không thể thu hồi phiên JWT");
}

export async function restoreTokenApi(
  gatewayUrl: string,
  jti: string,
  auth?: SocAuthHeaders
): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/revoked-tokens/${encodeURIComponent(jti)}`, {
    method: "DELETE",
    headers: buildSocHeaders(auth),
  });
  await unwrapJson(res, "Không thể khôi phục phiên JWT");
}

export async function fetchBlockedIps(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<BlockedIpItem[]> {
  const res = await fetch(`${gatewayUrl}/gateway/blocked-ips`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<BlockedIpItem[]>(res, "Không tải được danh sách IP cô lập");
}

export async function blockIpApi(
  gatewayUrl: string,
  payload: { client_ip: string; reason: string },
  auth?: SocAuthHeaders
): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/blocked-ips`, {
    method: "POST",
    headers: buildSocHeaders(auth, true),
    body: JSON.stringify(payload),
  });
  await unwrapJson(res, "Không thể cô lập địa chỉ IP");
}

export async function unblockIpApi(
  gatewayUrl: string,
  clientIp: string,
  auth?: SocAuthHeaders
): Promise<void> {
  const res = await fetch(`${gatewayUrl}/gateway/blocked-ips/${encodeURIComponent(clientIp)}`, {
    method: "DELETE",
    headers: buildSocHeaders(auth),
  });
  await unwrapJson(res, "Không thể gỡ cô lập địa chỉ IP");
}

export async function submitEventFeedbackApi(
  gatewayUrl: string,
  eventId: number,
  payload: { analyst_label: string; analyst_note?: string },
  auth?: SocAuthHeaders
): Promise<SecurityEvent> {
  const res = await fetch(`${gatewayUrl}/gateway/events/${eventId}/feedback`, {
    method: "PATCH",
    headers: buildSocHeaders(auth, true),
    body: JSON.stringify(payload),
  });
  return unwrapJson<SecurityEvent>(res, "Không lưu được nhãn xác thực SOC");
}

export async function fetchFeedbackSummary(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<FeedbackSummary> {
  const res = await fetch(`${gatewayUrl}/gateway/feedback/summary`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<FeedbackSummary>(res, "Không tải được thống kê Feedback");
}

export async function fetchMlMetrics(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<MlMetricsResponse> {
  const res = await fetch(`${gatewayUrl}/gateway/ml-metrics`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<MlMetricsResponse>(res, "Không tải được chỉ số ML");
}

export async function fetchAblationStudy(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<AblationStudyResponse> {
  const res = await fetch(`${gatewayUrl}/gateway/ablation`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<AblationStudyResponse>(res, "Không tải được kết quả Ablation Study");
}

export async function fetchBenchmark(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<BenchmarkResponse> {
  const res = await fetch(`${gatewayUrl}/gateway/benchmark`, {
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<BenchmarkResponse>(res, "Không tải được kết quả Benchmark");
}

export function getMlChartUrl(gatewayUrl: string, chartName: string, auth?: SocAuthHeaders): string {
  const base = `${gatewayUrl.replace(/\/+$/, "")}/gateway/ml-charts/${encodeURIComponent(chartName)}`;
  const params = new URLSearchParams();
  if (auth?.adminKey?.trim()) {
    params.set("admin_key", auth.adminKey.trim());
  } else if (auth?.bearerToken) {
    params.set("token", auth.bearerToken);
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export async function reloadMlModelApi(
  gatewayUrl: string,
  auth?: SocAuthHeaders
): Promise<{ reloaded: boolean; model_engine: string }> {
  const res = await fetch(`${gatewayUrl}/gateway/reload-model`, {
    method: "POST",
    headers: buildSocHeaders(auth),
  });
  return unwrapJson<{ reloaded: boolean; model_engine: string }>(res, "Không nạp lại được mô hình ML");
}

export async function generateIncidentReportApi(
  gatewayUrl: string,
  payload: { client_ip?: string; user_email?: string; limit?: number; use_llm?: boolean },
  auth?: SocAuthHeaders
): Promise<IncidentReportResponse> {
  const res = await fetch(`${gatewayUrl}/gateway/incidents/report`, {
    method: "POST",
    headers: buildSocHeaders(auth, true),
    body: JSON.stringify(payload),
  });
  return unwrapJson<IncidentReportResponse>(res, "Không sinh được báo cáo sự cố OWASP");
}
