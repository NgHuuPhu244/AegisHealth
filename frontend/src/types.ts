export interface UserSummary {
  id: number;
  email: string;
  full_name: string;
  role: "PATIENT" | "NURSE" | "DOCTOR" | "ADMIN" | string;
  department_id: number | null;
  department_name: string | null;
  patient_id: number | null;
  shift_start_hour: number;
  shift_end_hour: number;
}

export interface MedicalRecord {
  id: number;
  patient_id: number;
  patient_code: string;
  patient_name: string;
  department_id: number;
  department_name: string;
  assigned_doctor_id: number | null;
  icd10_code: string;
  diagnosis: string;
  clinical_notes: string;
  vitals_summary: string;
  sensitivity_level: "NORMAL" | "RESTRICTED" | string;
  status: string;
  updated_at: string;
  mass_assigned_fields?: string[];
}

export interface GatewayHealth {
  status: string;
  service: string;
  database_backend?: string;
  timestamp: string;
  ehr_core_url: string;
  ehr_reachable: boolean;
  security_mode: "MONITOR" | "ENFORCE";
  model_engine: string;
  ws_clients: number;
  ehr_info?: {
    database_backend?: string;
    counts?: {
      users: number;
      patients: number;
      medical_records: number;
    };
  };
}

export interface GatewayPolicy {
  mode: "MONITOR" | "ENFORCE";
  alert_threshold: number;
  block_threshold: number;
  auto_revoke_threshold: number;
}

export interface LabSecurityConfig {
  vuln_bola_records: boolean;
  vuln_bfla_endpoints: boolean;
  vuln_bopla_mass_assignment: boolean;
}

export interface SecurityEvent {
  id: number;
  timestamp: string;
  client_ip: string;
  method: string;
  path: string;
  status_code: number;
  user_id: number | null;
  user_email: string | null;
  user_role: string;
  jti: string | null;
  risk_score: number;
  predicted_class: string;
  decision: string;
  security_mode: string;
  model_engine: string;
  latency_ms: number;
  reasons: string[];
  features: Record<string, number>;
}

export interface SocStats {
  total_requests: number;
  total_alerts: number;
  total_blocked: number;
  revoked_tokens: number;
  avg_latency_ms: number;
  by_class: Record<string, number>;
}

export interface RevokedTokenItem {
  id: number;
  jti: string;
  user_email: string | null;
  user_role: string | null;
  reason: string;
  revoked_by: string;
  revoked_at: string | null;
}

export interface ProbeResponse {
  status: number;
  decision: string;
  riskScore: string;
  predictedClass: string;
  data: unknown;
}
