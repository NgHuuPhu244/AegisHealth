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

export interface PatientItem {
  id: number;
  patient_code: string;
  full_name: string;
  dob: string;
  gender: string;
  phone: string;
  national_id_masked: string;
  blood_type?: string;
  allergies?: string;
  chronic_conditions?: string;
  insurance_code?: string;
  department_id: number | null;
  department_name: string | null;
  assigned_doctor_names?: string[];
}

export interface PatientChartResponse {
  patient: PatientItem;
  records: MedicalRecord[];
  lab_results: LabResultItem[];
  prescriptions: PrescriptionItem[];
  appointments: AppointmentItem[];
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

export interface LabResultItem {
  id: number;
  patient_id: number;
  department_id: number;
  test_name: string;
  result_value: string;
  reference_range: string;
  interpretation: string;
  collected_at: string;
}

export interface PrescriptionItem {
  id: number;
  patient_id: number;
  patient_code?: string | null;
  patient_name?: string | null;
  doctor_user_id: number;
  doctor_name?: string | null;
  medication_name: string;
  dosage: string;
  instructions: string;
  created_at: string;
}

export interface ExportRecordsResponse {
  exported_by_role: string;
  total_records: number;
  records: Array<{
    record_id: number;
    patient_code: string;
    patient_name: string;
    department: string;
    icd10_code: string;
    diagnosis: string;
    sensitivity_level: string;
  }>;
}

export interface DepartmentItem {
  id: number;
  code: string;
  name: string;
}

export interface DoctorOptionItem {
  id: number;
  full_name: string;
  email: string;
  department_id: number | null;
  department_name: string | null;
  shift_start_hour: number;
  shift_end_hour: number;
}

export interface AppointmentItem {
  id: number;
  patient_id: number;
  patient_code: string;
  patient_name: string;
  patient_gender: string;
  patient_dob: string;
  patient_phone: string;
  department_id: number;
  department_name: string;
  assigned_doctor_id: number | null;
  assigned_doctor_name: string | null;
  triage_nurse_id: number | null;
  triage_nurse_name: string | null;
  medical_record_id: number | null;
  reason: string;
  preferred_date: string;
  priority: "NORMAL" | "URGENT" | string;
  triage_vitals: string | null;
  triage_notes: string | null;
  status: "WAITING" | "TRIAGED" | "IN_EXAM" | "COMPLETED" | "CANCELLED" | string;
  created_at: string;
  updated_at: string;
}

export interface AdminUserItem {
  id: number;
  email: string;
  full_name: string;
  role: string;
  department_id: number | null;
  department_name: string | null;
  shift_start_hour: number;
  shift_end_hour: number;
  is_active: boolean;
  assigned_patient_count: number;
  created_at: string;
}

export interface AssignmentItem {
  id: number;
  doctor_user_id: number;
  doctor_name: string;
  doctor_email: string;
  doctor_department_name: string | null;
  patient_id: number;
  patient_code: string;
  patient_name: string;
  patient_department_name: string | null;
}

export interface GatewayHealth {
  status: string;
  service: string;
  database_backend?: string;
  timestamp: string;
  ehr_core_url: string | null;
  ehr_reachable: boolean;
  security_mode: "MONITOR" | "ENFORCE";
  soc_auth_required?: boolean;
  alert_webhook_enabled?: boolean;
  audit_chain_enabled?: boolean;
  security_log_enabled?: boolean;
  max_request_body_bytes?: number;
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

export interface MlDetails {
  rf_probabilities?: Record<string, number>;
  rf_attack_probability?: number;
  iforest_anomaly_score?: number;
  iforest_raw_score?: number;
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
  ml_details?: MlDetails;
  analyst_label?: string | null;
  analyst_note?: string | null;
  event_hash?: string | null;
}

export interface EventFilterParams {
  limit?: number;
  predicted_class?: string;
  decision?: string;
  client_ip?: string;
  user_role?: string;
  min_risk?: number;
  search?: string;
}

export interface SocStats {
  total_requests: number;
  total_alerts: number;
  total_blocked: number;
  revoked_tokens: number;
  blocked_ips?: number;
  analyst_feedback_count?: number;
  avg_latency_ms: number;
  by_class: Record<string, number>;
}

export interface SocAnalytics {
  analyzed_events: number;
  top_attacking_ips: Array<{ client_ip: string; alert_count: number }>;
  top_targeted_endpoints: Array<{ endpoint: string; alert_count: number }>;
  by_class: Record<string, number>;
  by_decision: Record<string, number>;
  by_role: Record<string, number>;
  risk_buckets: {
    low_0_49: number;
    medium_50_74: number;
    high_75_89: number;
    critical_90_100: number;
  };
}

export interface ActiveActorSnapshot {
  actor_key: string;
  user_email: string | null;
  user_role: string;
  client_ip: string | null;
  last_path: string | null;
  req_count_60s: number;
  unique_resource_ids_60s: number;
  sequential_id_ratio_60s: number;
  owner_mismatch_ratio_60s: number;
  cross_dept_ratio_60s: number;
  unassigned_ratio_60s: number;
  error_4xx_ratio_60s: number;
  avg_inter_request_ms_60s: number;
  seconds_since_last_seen: number;
}

export interface ActiveSessionsResponse {
  window_seconds: number;
  active_actor_count: number;
  actors: ActiveActorSnapshot[];
}

export interface AuditVerifyResult {
  valid: boolean;
  total_events: number;
  checked_events: number;
  unhashed_legacy_events: number;
  broken_event_ids: number[];
  genesis_hash: string;
  latest_hash: string | null;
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

export interface BlockedIpItem {
  id: number;
  client_ip: string;
  reason: string;
  blocked_by: string;
  blocked_at: string | null;
}

export interface FeedbackSummary {
  total_labeled: number;
  confirmed_attacks: number;
  marked_false_positives: number;
  by_label: Record<string, number>;
}

export interface MlMetricsResponse {
  available: boolean;
  model_engine: string;
  message?: string;
  available_charts?: string[];
  dataset?: {
    total_samples: number;
    total_sessions: number;
    train_samples: number;
    test_samples: number;
    feedback_samples_merged?: number;
  };
  primary_model?: {
    name: string;
    accuracy: number;
    macro_precision: number;
    macro_recall: number;
    macro_f1: number;
    roc_auc_ovr_macro: number;
  };
  cross_validation_5fold?: {
    n_splits: number;
    models: Record<
      string,
      {
        accuracy_mean: number;
        accuracy_std: number;
        macro_f1_mean: number;
        macro_f1_std: number;
      }
    >;
  };
  zero_day_evaluation?: {
    roc_auc: number;
    detection_rate: number;
    threshold: number;
  };
}

export interface AblationStudyResponse {
  available: boolean;
  message?: string;
  cv_strategy?: string;
  insider_f1_gain_over_static?: number;
  variants?: Array<{
    variant: string;
    short_label: string;
    feature_count: number;
    macro_f1_mean: number;
    macro_f1_std: number;
    normal_recall_mean: number;
    per_class_f1: Record<string, number>;
  }>;
}

export interface BenchmarkSuiteStats {
  requests: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  throughput_rps: number;
}

export interface BenchmarkResponse {
  available: boolean;
  message?: string;
  gateway_overhead_p50_ms?: number;
  direct_ehr?: BenchmarkSuiteStats;
  gateway_normal_allow?: BenchmarkSuiteStats;
  gateway_attack_block?: BenchmarkSuiteStats;
  pure_ml_inference?: BenchmarkSuiteStats;
}

export interface IncidentReportResponse {
  generated_at: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | string;
  scope: { client_ip?: string | null; user_email?: string | null };
  summary: {
    total_events: number;
    total_alerts: number;
    total_blocked: number;
    highest_risk_score: number;
  };
  llm_enhanced: boolean;
  owasp_findings: Array<{
    attack_class: string;
    owasp_id: string;
    title: string;
    severity: string;
    count: number;
    remediation: string;
  }>;
  markdown_report: string;
}

export interface SocAuthHeaders {
  adminKey?: string;
  bearerToken?: string | null;
}

export interface News2Component {
  name: string;
  value: string;
  points: number;
  note: string;
}

export interface News2Score {
  total_score: number;
  risk_level: "LOW" | "MEDIUM" | "HIGH" | string;
  risk_label: string;
  components: News2Component[];
}

export interface ClinicalHazardItem {
  id: string;
  category: "MEDICATION" | "HEMODYNAMIC" | "LAB" | "METABOLIC" | "DIFFERENTIAL" | string;
  severity: "LOW" | "MEDIUM" | "HIGH" | string;
  title: string;
  evidence: string;
  recommendation: string;
}

export interface CdssAssessmentResponse {
  patient_id: number;
  patient_code: string;
  patient_name: string;
  overall_risk: "LOW" | "MEDIUM" | "HIGH" | string;
  engine: string;
  generated_at: string;
  news2: News2Score;
  hazards: ClinicalHazardItem[];
  summary_bullets: string[];
  suggested_checklist: string[];
  llm_narrative: string | null;
  llm_status_note?: string | null;
  disclaimer: string;
}
