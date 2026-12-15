import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise,
  Check,
  Clock,
  LinkSimple,
  LockSimple,
  LockSimpleOpen,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  ShieldCheck,
  Trash,
  UserGear,
  UserPlus,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  createAdminAssignmentApi,
  createAdminUserApi,
  deleteAdminAssignmentApi,
  fetchAdminAssignmentsApi,
  fetchAdminUsersApi,
  fetchDepartmentsApi,
  patchAdminUserApi,
} from "../../lib/api";
import type {
  AdminUserItem,
  AssignmentItem,
  DepartmentItem,
  PatientItem,
  UserSummary,
} from "../../types";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { useToast } from "../ui/ToastProvider";

interface Props {
  gatewayUrl: string;
  token: string;
  currentUser: UserSummary;
  patients: PatientItem[];
  onAbacChanged?: () => void;
}

type AdminSubTab = "staff" | "assignments";

const ROLE_BADGE: Record<string, { label: string; cls: string }> = {
  ADMIN: { label: "ADMIN", cls: "badge-danger" },
  DOCTOR: { label: "BÁC SĨ", cls: "badge-brand" },
  NURSE: { label: "ĐIỀU DƯỠNG", cls: "badge-safe" },
  PATIENT: { label: "BỆNH NHÂN", cls: "badge-neutral" },
};

const SHIFT_PRESETS = [
  { label: "Ca ngày (07–19h)", start: 7, end: 19 },
  { label: "Hành chính (08–17h)", start: 8, end: 17 },
  { label: "Ca sáng (06–14h)", start: 6, end: 14 },
  { label: "Ca chiều (14–22h)", start: 14, end: 22 },
  { label: "24/7 (00–24h)", start: 0, end: 24 },
];

export function HospitalAdminView({
  gatewayUrl,
  token,
  currentUser,
  patients,
  onAbacChanged,
}: Props) {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<AdminSubTab>("staff");
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [assignments, setAssignments] = useState<AssignmentItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Bộ lọc bảng nhân sự
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("STAFF");

  // Modal tạo nhân sự mới
  const [createOpen, setCreateOpen] = useState(false);
  const [newFullName, setNewFullName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("AegisStaff@2026");
  const [newRole, setNewRole] = useState<"DOCTOR" | "NURSE" | "ADMIN">("DOCTOR");
  const [newDeptId, setNewDeptId] = useState<string>("1");
  const [newShiftStart, setNewShiftStart] = useState<number>(7);
  const [newShiftEnd, setNewShiftEnd] = useState<number>(19);
  const [creatingUser, setCreatingUser] = useState(false);

  // Modal sửa khoa & ca trực ABAC
  const [editTarget, setEditTarget] = useState<AdminUserItem | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editDeptId, setEditDeptId] = useState<string>("");
  const [editShiftStart, setEditShiftStart] = useState<number>(7);
  const [editShiftEnd, setEditShiftEnd] = useState<number>(19);
  const [savingEdit, setSavingEdit] = useState(false);

  // Form gán phân công Bác sĩ – Bệnh nhân
  const [assignDoctorId, setAssignDoctorId] = useState<number>(0);
  const [assignPatientId, setAssignPatientId] = useState<number>(patients[0]?.id ?? 0);
  const [savingAssign, setSavingAssign] = useState(false);

  // Xác nhận khóa tài khoản hoặc thu hồi phân công
  const [confirmToggleUser, setConfirmToggleUser] = useState<AdminUserItem | null>(null);
  const [confirmRevokeAssign, setConfirmRevokeAssign] = useState<AssignmentItem | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const [userList, assignList, deptList] = await Promise.all([
        fetchAdminUsersApi(gatewayUrl, token),
        fetchAdminAssignmentsApi(gatewayUrl, token),
        fetchDepartmentsApi(gatewayUrl, token),
      ]);
      setUsers(userList);
      setAssignments(assignList);
      setDepartments(deptList);
      if (deptList[0]) {
        setNewDeptId((prev) => (deptList.some((d) => String(d.id) === prev) ? prev : String(deptList[0].id)));
      }
      const firstDoc = userList.find((u) => u.role === "DOCTOR" && u.is_active);
      if (firstDoc) {
        setAssignDoctorId((prev) =>
          userList.some((u) => u.id === prev && u.role === "DOCTOR") ? prev : firstDoc.id
        );
      }
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không tải được dữ liệu Quản trị Bệnh viện",
        description: err instanceof Error ? err.message : "Vui lòng kiểm tra quyền ADMIN.",
      });
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl, token, pushToast]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  useEffect(() => {
    if (patients[0]) {
      setAssignPatientId((prev) => (patients.some((p) => p.id === prev) ? prev : patients[0].id));
    }
  }, [patients]);

  const activeDoctors = useMemo(
    () => users.filter((u) => u.role === "DOCTOR" && u.is_active),
    [users]
  );

  const assignedPatientIds = useMemo(
    () => new Set(assignments.map((a) => a.patient_id)),
    [assignments]
  );

  const unassignedPatients = useMemo(
    () => patients.filter((p) => !assignedPatientIds.has(p.id)),
    [patients, assignedPatientIds]
  );

  const stats = useMemo(() => {
    const staff = users.filter((u) => u.role !== "PATIENT");
    const locked = users.filter((u) => !u.is_active).length;
    const patientAccounts = users.filter((u) => u.role === "PATIENT").length;
    return {
      staffTotal: staff.length,
      doctorCount: users.filter((u) => u.role === "DOCTOR").length,
      nurseCount: users.filter((u) => u.role === "NURSE").length,
      patientAccounts,
      locked,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter === "STAFF" && u.role === "PATIENT") return false;
      if (roleFilter !== "ALL" && roleFilter !== "STAFF" && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.department_name || "").toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, roleFilter]);

  function openEditModal(u: AdminUserItem) {
    setEditTarget(u);
    setEditFullName(u.full_name);
    setEditDeptId(u.department_id ? String(u.department_id) : "");
    setEditShiftStart(u.shift_start_hour);
    setEditShiftEnd(u.shift_end_hour);
  }

  async function handleCreateStaffSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    try {
      const created = await createAdminUserApi(gatewayUrl, token, {
        full_name: newFullName.trim(),
        email: newEmail.trim(),
        password: newPassword,
        role: newRole,
        department_id: newRole === "ADMIN" ? (newDeptId ? Number(newDeptId) : null) : Number(newDeptId),
        shift_start_hour: newShiftStart,
        shift_end_hour: newShiftEnd,
      });
      setUsers((prev) => [...prev, created]);
      setCreateOpen(false);
      setNewFullName("");
      setNewEmail("");
      pushToast({
        tone: "success",
        title: `Đã cấp tài khoản ${created.role}: ${created.full_name}`,
        description: `Ngữ cảnh ABAC (khoa & ca trực ${created.shift_start_hour}h–${created.shift_end_hour}h) đã đồng bộ với AI Gateway.`,
      });
      onAbacChanged?.();
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không tạo được tài khoản nhân sự",
        description: err instanceof Error ? err.message : "Vui lòng kiểm tra dữ liệu đầu vào.",
      });
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleEditStaffSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      const updated = await patchAdminUserApi(gatewayUrl, token, editTarget.id, {
        full_name: editFullName.trim(),
        department_id: editDeptId ? Number(editDeptId) : undefined,
        shift_start_hour: editShiftStart,
        shift_end_hour: editShiftEnd,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setEditTarget(null);
      pushToast({
        tone: "success",
        title: `Đã cập nhật ABAC cho ${updated.full_name}`,
        description: `Ca trực ${String(updated.shift_start_hour).padStart(2, "0")}:00–${String(
          updated.shift_end_hour
        ).padStart(2, "0")}:00 · AI Gateway đã làm mới tức thì.`,
      });
      onAbacChanged?.();
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Cập nhật nhân sự thất bại",
        description: err instanceof Error ? err.message : "Lỗi cập nhật.",
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmToggleActive() {
    if (!confirmToggleUser) return;
    setConfirmBusy(true);
    const nextActive = !confirmToggleUser.is_active;
    try {
      const updated = await patchAdminUserApi(gatewayUrl, token, confirmToggleUser.id, {
        is_active: nextActive,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setConfirmToggleUser(null);
      pushToast({
        tone: nextActive ? "success" : "warning",
        title: nextActive
          ? `Đã mở khóa tài khoản ${updated.full_name}`
          : `Đã khóa tài khoản ${updated.full_name}`,
        description: nextActive
          ? "Tài khoản có thể đăng nhập lại bình thường."
          : "Mọi truy cập EHR bằng tài khoản này bị từ chối ngay lập tức.",
      });
      onAbacChanged?.();
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không thay đổi được trạng thái tài khoản",
        description: err instanceof Error ? err.message : "Thao tác bị từ chối.",
      });
    } finally {
      setConfirmBusy(false);
    }
  }

  async function handleAssignSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!assignDoctorId || !assignPatientId) return;
    setSavingAssign(true);
    try {
      const created = await createAdminAssignmentApi(gatewayUrl, token, {
        doctor_user_id: assignDoctorId,
        patient_id: assignPatientId,
      });
      setAssignments((prev) => {
        if (prev.some((a) => a.id === created.id)) return prev;
        return [...prev, created];
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === created.doctor_user_id
            ? { ...u, assigned_patient_count: u.assigned_patient_count + 1 }
            : u
        )
      );
      pushToast({
        tone: "success",
        title: `Đã gán ${created.doctor_name} phụ trách ${created.patient_code}`,
        description: "Bộ nhớ đệm ngữ cảnh AI Gateway đã xóa ngay (0 giây) — Bác sĩ có thể truy cập hồ sơ.",
      });
      onAbacChanged?.();
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Gán phân công thất bại",
        description: err instanceof Error ? err.message : "Không thể tạo phân công.",
      });
    } finally {
      setSavingAssign(false);
    }
  }

  async function handleConfirmRevokeAssign() {
    if (!confirmRevokeAssign) return;
    setConfirmBusy(true);
    const target = confirmRevokeAssign;
    try {
      await deleteAdminAssignmentApi(gatewayUrl, token, target.id);
      setAssignments((prev) => prev.filter((a) => a.id !== target.id));
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.doctor_user_id
            ? { ...u, assigned_patient_count: Math.max(0, u.assigned_patient_count - 1) }
            : u
        )
      );
      setConfirmRevokeAssign(null);
      pushToast({
        tone: "warning",
        title: `Đã thu hồi phân công ${target.doctor_name} ↔ ${target.patient_code}`,
        description: "Nếu bác sĩ tiếp tục truy cập hồ sơ này, AI Gateway sẽ lập tức phát hiện Insider / BOLA.",
      });
      onAbacChanged?.();
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Thu hồi phân công thất bại",
        description: err instanceof Error ? err.message : "Thao tác bị từ chối.",
      });
    } finally {
      setConfirmBusy(false);
    }
  }

  const nowHour = new Date().getHours();

  return (
    <div className="space-y-4">
      {/* Unified Telemetry Ribbon + Flush Dynamic ABAC 0s Footer */}
      <div className="paper-sheet rounded-2xl overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-default)]">
          <div className="px-5 py-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Nhân sự bệnh viện
            </div>
            <div className="text-2xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
              {stats.staffTotal}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {stats.doctorCount} Bác sĩ · {stats.nurseCount} Điều dưỡng
            </div>
          </div>

          <div className="px-5 py-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Tài khoản Bệnh nhân
            </div>
            <div className="text-2xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
              {stats.patientAccounts}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {stats.locked > 0 ? `${stats.locked} tài khoản đang khóa` : "100% tài khoản đang hoạt động"}
            </div>
          </div>

          <div className="px-5 py-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Phân công Bác sĩ / BN
            </div>
            <div className="text-2xl font-bold tracking-tight text-[var(--accent-brand-text)] tabular-nums">
              {assignments.length}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">Quyền truy cập ABAC hợp lệ</div>
          </div>

          <div className="px-5 py-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Chờ phân công
            </div>
            <div
              className="text-2xl font-bold tracking-tight tabular-nums"
              style={{ color: unassignedPatients.length > 0 ? "var(--status-warn)" : "var(--status-safe)" }}
            >
              {unassignedPatients.length}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {unassignedPatients.length > 0 ? "Cần gán bác sĩ phụ trách" : "Mọi bệnh nhân đều có bác sĩ"}
            </div>
          </div>
        </div>

        {/* Dải thông báo đồng bộ Dynamic ABAC 0 giây gắn liền chân Ribbon */}
        <div className="border-t border-[var(--border-default)] bg-[var(--accent-brand-soft)]/45 px-5 py-2 flex items-center gap-2 text-xs text-[var(--text-primary)]">
          <ShieldCheck size={15} weight="duotone" className="text-[var(--accent-brand)] shrink-0" aria-hidden="true" />
          <span>
            <strong>Dynamic ABAC 0 giây:</strong> Mọi thay đổi về <strong>khoa công tác</strong>,{" "}
            <strong>khung ca trực</strong>, <strong>khóa tài khoản</strong> hoặc <strong>phân công Bác sĩ / Bệnh nhân</strong>{" "}
            đều xóa cache ngữ cảnh của AI Security Gateway tức thì.
          </span>
        </div>
      </div>

      {/* Unified Management Paper Sheet: Underline Tabs + Nội dung trực tiếp */}
      <div className="paper-sheet rounded-2xl overflow-hidden">
        <div className="px-5 pt-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab("staff")}
              className={`relative pb-3 inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                activeTab === "staff"
                  ? "text-[var(--accent-brand-text)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <UserGear size={15} weight="duotone" aria-hidden="true" />
              Nhân sự &amp; Ca trực ({users.length})
              {activeTab === "staff" && (
                <motion.span
                  layoutId="admin-sheet-underline"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  className="absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-[var(--accent-brand)]"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("assignments")}
              className={`relative pb-3 inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                activeTab === "assignments"
                  ? "text-[var(--accent-brand-text)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <LinkSimple size={15} weight="duotone" aria-hidden="true" />
              Phân công Bác sĩ / Bệnh nhân ({assignments.length})
              {unassignedPatients.length > 0 && (
                <span className="ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold badge-warn">
                  {unassignedPatients.length} chờ gán
                </span>
              )}
              {activeTab === "assignments" && (
                <motion.span
                  layoutId="admin-sheet-underline"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  className="absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-[var(--accent-brand)]"
                />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 pb-2.5">
            <button
              type="button"
              onClick={() => void loadAdminData()}
              aria-label="Làm mới dữ liệu quản trị"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowClockwise size={14} aria-hidden="true" />
            </button>
            {activeTab === "staff" && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer whitespace-nowrap"
              >
                <UserPlus size={14} weight="bold" aria-hidden="true" />
                Cấp tài khoản Nhân sự
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: NHÂN SỰ & CA TRỰC ABAC */}
        {activeTab === "staff" ? (
          <div>
            <div className="px-5 py-3 border-b border-[var(--border-default)] rail-tint flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <MagnifyingGlass
                size={14}
                weight="bold"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Tìm theo tên, email hoặc chuyên khoa…"
                className="w-full rounded-lg aegis-input pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {[
                { id: "STAFF", label: "Nhân sự y tế" },
                { id: "DOCTOR", label: "Bác sĩ" },
                { id: "NURSE", label: "Điều dưỡng" },
                { id: "PATIENT", label: "Bệnh nhân" },
                { id: "ALL", label: "Tất cả" },
              ].map((rf) => (
                <button
                  key={rf.id}
                  type="button"
                  onClick={() => setRoleFilter(rf.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                    roleFilter === rf.id
                      ? "badge-brand"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {rf.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)]">
              Đang tải danh sách nhân sự bệnh viện…
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Họ và tên / Tài khoản</th>
                    <th className="py-2.5 px-3 font-semibold">Vai trò</th>
                    <th className="py-2.5 px-3 font-semibold">Chuyên khoa</th>
                    <th className="py-2.5 px-3 font-semibold">Ca trực ABAC</th>
                    <th className="py-2.5 px-3 font-semibold">Phụ trách</th>
                    <th className="py-2.5 px-3 font-semibold">Trạng thái</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {filteredUsers.map((u) => {
                    const rb = ROLE_BADGE[u.role] ?? { label: u.role, cls: "badge-neutral" };
                    const hasShift = u.role === "DOCTOR" || u.role === "NURSE";
                    const inShift = !hasShift || (nowHour >= u.shift_start_hour && nowHour < u.shift_end_hour);
                    const isSelf = u.id === currentUser.id;
                    return (
                      <tr key={u.id} className="hover:bg-[var(--bg-hover)] transition-colors">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                            <span>{u.full_name}</span>
                            {isSelf && (
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded badge-neutral">Bạn</span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--text-muted)]">{u.email}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded ${rb.cls}`}>
                            {rb.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                          {u.department_name || (u.role === "ADMIN" ? "Toàn viện" : "—")}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--text-primary)] tabular-nums">
                            <Clock size={12} className="text-[var(--text-muted)]" aria-hidden="true" />
                            {String(u.shift_start_hour).padStart(2, "0")}:00–
                            {String(u.shift_end_hour).padStart(2, "0")}:00
                          </div>
                          {hasShift && (
                            <div
                              className="text-[10px] font-medium mt-0.5"
                              style={{ color: inShift ? "var(--status-safe)" : "var(--status-warn)" }}
                            >
                              {inShift ? "Đang trong ca" : "Ngoài ca trực"}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--text-secondary)]">
                          {u.role === "DOCTOR" ? `${u.assigned_patient_count} BN` : "—"}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded ${
                              u.is_active ? "badge-safe" : "badge-danger"
                            }`}
                          >
                            {u.is_active ? "Hoạt động" : "Đã khóa"}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer"
                            >
                              <PencilSimple size={12} weight="bold" aria-hidden="true" />
                              Sửa ca
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => setConfirmToggleUser(u)}
                              title={isSelf ? "Không thể tự khóa tài khoản đang đăng nhập" : undefined}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                u.is_active
                                  ? "border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--status-danger)] hover:border-[var(--status-danger)]"
                                  : "badge-safe"
                              }`}
                            >
                              {u.is_active ? (
                                <>
                                  <LockSimple size={12} weight="bold" aria-hidden="true" />
                                  Khóa
                                </>
                              ) : (
                                <>
                                  <LockSimpleOpen size={12} weight="bold" aria-hidden="true" />
                                  Mở
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        ) : (
          /* TAB 2: PHÂN CÔNG BÁC SĨ – BỆNH NHÂN (DYNAMIC ABAC) */
          <div>
            {unassignedPatients.length > 0 && (
              <div className="border-b border-[var(--status-warn-border)] bg-[var(--status-warn-soft)] px-5 py-3 space-y-2 text-[var(--status-warn-text)]">
                <div className="flex items-center gap-2 text-xs font-bold">
                  <WarningCircle size={16} weight="fill" aria-hidden="true" />
                  Có {unassignedPatients.length} bệnh nhân mới chưa được phân công Bác sĩ phụ trách:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {unassignedPatients.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setAssignPatientId(p.id)}
                      className="rounded-lg border border-current/25 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] cursor-pointer"
                    >
                      {p.patient_code} · {p.full_name} (Chọn để gán)
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Biểu mẫu gán phân công mới tích hợp liền khối */}
            <form onSubmit={handleAssignSubmit} className="rail-tint border-b border-[var(--border-default)] px-5 py-4 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Gán Bác sĩ phụ trách / Hội chẩn Bệnh nhân (ABAC)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-5 space-y-1">
                  <label htmlFor="assign-doc" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Bác sĩ điều trị / hội chẩn
                  </label>
                  <select
                    id="assign-doc"
                    value={assignDoctorId}
                    onChange={(e) => setAssignDoctorId(Number(e.target.value))}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {activeDoctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name} · {d.department_name || "Đa khoa"} ({d.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-4 space-y-1">
                  <label htmlFor="assign-pt" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Bệnh nhân
                  </label>
                  <select
                    id="assign-pt"
                    value={assignPatientId}
                    onChange={(e) => setAssignPatientId(Number(e.target.value))}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.patient_code} · {p.full_name}
                        {!assignedPatientIds.has(p.id) ? " (Chưa phân công)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3">
                  <button
                    type="submit"
                    disabled={savingAssign || !assignDoctorId || !assignPatientId}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus size={14} weight="bold" aria-hidden="true" />
                    {savingAssign ? "Đang đồng bộ…" : "Gán phụ trách"}
                  </button>
                </div>
              </div>
            </form>

            {/* Bảng phân công hiện hành */}
            <div>
              <div className="px-5 py-2.5 border-b border-[var(--border-default)] flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Danh sách phân công hiện hành trên AI Security Gateway
                </h3>
                <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                  {assignments.length} cặp
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Bệnh nhân</th>
                      <th className="py-2.5 px-3 font-semibold">Khoa điều trị</th>
                      <th className="py-2.5 px-3 font-semibold">Bác sĩ phụ trách</th>
                      <th className="py-2.5 px-3 font-semibold">Khoa Bác sĩ</th>
                      <th className="py-2.5 px-3 font-semibold">Ngữ cảnh ABAC</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {assignments.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                          Chưa có phân công nào được thiết lập.
                        </td>
                      </tr>
                    ) : (
                      assignments.map((a) => (
                        <tr key={a.id} className="hover:bg-[var(--bg-hover)] transition-colors">
                          <td className="py-2.5 px-4">
                            <span className="font-mono font-semibold text-[var(--text-primary)] mr-1.5">
                              {a.patient_code}
                            </span>
                            <span className="font-medium text-[var(--text-primary)]">{a.patient_name}</span>
                          </td>
                          <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                            {a.patient_department_name || "—"}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[var(--text-primary)]">{a.doctor_name}</div>
                            <div className="text-[10px] font-mono text-[var(--text-muted)]">{a.doctor_email}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                            {a.doctor_department_name || "—"}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-mono font-semibold badge-safe">
                              ABAC ACTIVE
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeAssign(a)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--status-danger)] hover:border-[var(--status-danger)] cursor-pointer whitespace-nowrap"
                            >
                              <Trash size={12} weight="bold" aria-hidden="true" />
                              Thu hồi
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* MODAL CẤP TÀI KHOẢN NHÂN SỰ MỚI */}
      <AnimatePresence>
        {createOpen && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !creatingUser && setCreateOpen(false)}
              className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.985, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.985, y: 6 }}
              className="relative z-10 w-full max-w-lg surface-card rounded-2xl overflow-hidden"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <UserPlus size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Cấp tài khoản Nhân sự Y tế</h3>
                </div>
                <button
                  type="button"
                  onClick={() => !creatingUser && setCreateOpen(false)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleCreateStaffSubmit} className="p-5 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="new-staff-name" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Họ và tên *
                    </label>
                    <input
                      id="new-staff-name"
                      type="text"
                      required
                      placeholder="VD: BS. Nguyễn Thành Nam"
                      value={newFullName}
                      onChange={(e) => setNewFullName(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="new-staff-email" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Email nội bộ *
                    </label>
                    <input
                      id="new-staff-email"
                      type="email"
                      required
                      placeholder="bs.nam@aegishealth.vn"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="new-staff-role" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Vai trò *
                    </label>
                    <select
                      id="new-staff-role"
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as "DOCTOR" | "NURSE" | "ADMIN")}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      <option value="DOCTOR">Bác sĩ điều trị (DOCTOR)</option>
                      <option value="NURSE">Điều dưỡng khoa (NURSE)</option>
                      <option value="ADMIN">Quản trị viên (ADMIN)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="new-staff-dept" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Chuyên khoa {newRole !== "ADMIN" ? "*" : "(tùy chọn)"}
                    </label>
                    <select
                      id="new-staff-dept"
                      value={newDeptId}
                      onChange={(e) => setNewDeptId(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      {newRole === "ADMIN" && <option value="">— Toàn viện —</option>}
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="new-staff-pwd" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Mật khẩu khởi tạo (tối thiểu 8 ký tự) *
                  </label>
                  <input
                    id="new-staff-pwd"
                    type="text"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">Khung giờ ca trực ABAC</div>
                  <div className="flex flex-wrap gap-1.5">
                    {SHIFT_PRESETS.map((sp) => (
                      <button
                        key={sp.label}
                        type="button"
                        onClick={() => {
                          setNewShiftStart(sp.start);
                          setNewShiftEnd(sp.end);
                        }}
                        className={`rounded-md px-2 py-1 text-[10px] border cursor-pointer ${
                          newShiftStart === sp.start && newShiftEnd === sp.end
                            ? "badge-brand font-semibold"
                            : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="new-shift-start" className="block text-[11px] text-[var(--text-muted)]">
                        Giờ bắt đầu (0–23)
                      </label>
                      <input
                        id="new-shift-start"
                        type="number"
                        min={0}
                        max={23}
                        value={newShiftStart}
                        onChange={(e) => setNewShiftStart(Number(e.target.value))}
                        className="w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-shift-end" className="block text-[11px] text-[var(--text-muted)]">
                        Giờ kết thúc (1–24)
                      </label>
                      <input
                        id="new-shift-end"
                        type="number"
                        min={1}
                        max={24}
                        value={newShiftEnd}
                        onChange={(e) => setNewShiftEnd(Number(e.target.value))}
                        className="w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={creatingUser}
                    onClick={() => setCreateOpen(false)}
                    className="rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                  >
                    <Check size={14} weight="bold" aria-hidden="true" />
                    {creatingUser ? "Đang tạo…" : "Tạo tài khoản nhân sự"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL CẬP NHẬT KHOA & CA TRỰC ABAC */}
      <AnimatePresence>
        {editTarget && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !savingEdit && setEditTarget(null)}
              className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.985, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.985, y: 6 }}
              className="relative z-10 w-full max-w-md surface-card rounded-2xl overflow-hidden"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Chỉnh sửa Khoa &amp; Ca trực ABAC
                  </h3>
                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                    {editTarget.email} · {editTarget.role}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !savingEdit && setEditTarget(null)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleEditStaffSubmit} className="p-5 space-y-3.5">
                <div className="space-y-1">
                  <label htmlFor="edit-u-name" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Họ và tên
                  </label>
                  <input
                    id="edit-u-name"
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                {editTarget.role !== "PATIENT" && (
                  <div className="space-y-1">
                    <label htmlFor="edit-u-dept" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Chuyên khoa công tác
                    </label>
                    <select
                      id="edit-u-dept"
                      value={editDeptId}
                      onChange={(e) => setEditDeptId(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      {editTarget.role === "ADMIN" && <option value="">— Toàn viện —</option>}
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">Khung giờ ca trực ABAC</div>
                  <div className="flex flex-wrap gap-1.5">
                    {SHIFT_PRESETS.map((sp) => (
                      <button
                        key={sp.label}
                        type="button"
                        onClick={() => {
                          setEditShiftStart(sp.start);
                          setEditShiftEnd(sp.end);
                        }}
                        className={`rounded-md px-2 py-1 text-[10px] border cursor-pointer ${
                          editShiftStart === sp.start && editShiftEnd === sp.end
                            ? "badge-brand font-semibold"
                            : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="edit-shift-start" className="block text-[11px] text-[var(--text-muted)]">
                        Bắt đầu (h)
                      </label>
                      <input
                        id="edit-shift-start"
                        type="number"
                        min={0}
                        max={23}
                        value={editShiftStart}
                        onChange={(e) => setEditShiftStart(Number(e.target.value))}
                        className="w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="edit-shift-end" className="block text-[11px] text-[var(--text-muted)]">
                        Kết thúc (h)
                      </label>
                      <input
                        id="edit-shift-end"
                        type="number"
                        min={1}
                        max={24}
                        value={editShiftEnd}
                        onChange={(e) => setEditShiftEnd(Number(e.target.value))}
                        className="w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => setEditTarget(null)}
                    className="rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                  >
                    <Check size={14} weight="bold" aria-hidden="true" />
                    {savingEdit ? "Đang lưu…" : "Lưu thay đổi ABAC"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* XÁC NHẬN KHÓA / MỞ KHÓA TÀI KHOẢN */}
      <ConfirmDialog
        open={Boolean(confirmToggleUser)}
        title={
          confirmToggleUser?.is_active
            ? `Khóa tài khoản ${confirmToggleUser.full_name}?`
            : `Mở khóa tài khoản ${confirmToggleUser?.full_name}?`
        }
        description={
          confirmToggleUser?.is_active
            ? `Tài khoản ${confirmToggleUser.email} sẽ lập tức mất quyền đăng nhập và bị từ chối mọi yêu cầu EHR. Bạn có thể mở khóa lại bất cứ lúc nào.`
            : `Khôi phục trạng thái hoạt động cho tài khoản ${confirmToggleUser?.email}.`
        }
        confirmLabel={confirmToggleUser?.is_active ? "Khóa tài khoản" : "Mở khóa"}
        danger={Boolean(confirmToggleUser?.is_active)}
        busy={confirmBusy}
        onConfirm={() => void handleConfirmToggleActive()}
        onCancel={() => setConfirmToggleUser(null)}
      />

      {/* XÁC NHẬN THU HỒI PHÂN CÔNG BÁC SĨ – BỆNH NHÂN */}
      <ConfirmDialog
        open={Boolean(confirmRevokeAssign)}
        title="Thu hồi phân công Bác sĩ – Bệnh nhân?"
        description={
          confirmRevokeAssign
            ? `Thu hồi quyền phụ trách của ${confirmRevokeAssign.doctor_name} đối với bệnh nhân ${confirmRevokeAssign.patient_code} (${confirmRevokeAssign.patient_name}). AI Security Gateway sẽ lập tức cập nhật ngữ cảnh ABAC.`
            : ""
        }
        confirmLabel="Thu hồi ngay"
        danger={true}
        busy={confirmBusy}
        onConfirm={() => void handleConfirmRevokeAssign()}
        onCancel={() => setConfirmRevokeAssign(null)}
      />
    </div>
  );
}
