import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Palette,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Mail,
  Phone,
  Landmark,
  Lock,
  X
} from "lucide-react";
import { Alert, Field, Shell } from "../components/Shell.jsx";
import { api, download, session } from "../lib/api.js";
import { thai, FACULTY_TITLES, formatPhoneInput, formatPhone, formatTime } from "../lib/format.js";
function usePasswordConfirm() {
  const [state, setState] = useState({ open: false, resolve: null });
  const inputRef = useRef(null);

  const askPassword = useCallback(() => new Promise((resolve, reject) => {
    setState({ open: true, resolve, reject });
  }), []);

  function onSubmit(e) {
    e.preventDefault();
    const pw = inputRef.current?.value?.trim();
    if (!pw) return;
    setState({ open: false, resolve: null });
    state.resolve?.(pw);
  }

  function onCancel() {
    setState({ open: false, resolve: null });
    state.reject?.(new Error("cancelled"));
  }

  const dialog = state.open ? (
    <div className="modal-overlay" onClick={onCancel}>
      <form className="modal-box" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()} onSubmit={onSubmit}>
        <h3><Lock size={18} /> ยืนยันรหัสผ่าน</h3>
        <p className="panel-note">กรุณาใส่รหัสผ่านของคุณเพื่อดำเนินการ</p>
        <input ref={inputRef} type="password" autoFocus placeholder="รหัสผ่าน" style={{ width: "100%", padding: "10px 12px", fontSize: "1rem", border: "1px solid var(--line)", borderRadius: 6 }} />
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={onCancel}>ยกเลิก</button>
          <button type="submit" className="next compact-btn">ยืนยัน</button>
        </div>
      </form>
    </div>
  ) : null;

  return { askPassword, dialog };
}

const ROLE_LABELS = { owner: "เจ้าของระบบ", admin: "ผู้ดูแลระบบ", staff: "ตัวแทนรุ่น", alumni: "นิสิตเก่า" };
const STATUS_LABELS = { pending: "ยังไม่ตอบ", submitted: "ยืนยันแล้ว", declined: "ไม่ประสงค์ลง" };

/** ต้องตรงกับ FOLLOW_UP_STATES ที่ server/domain/alumni.js */
const FOLLOW_UP_LABELS = {
  none: "ยังไม่ได้ติดตาม",
  contacted: "ติดต่อแล้ว รอส่งข้อมูล",
  unreachable: "ติดต่อไม่ได้",
  abroad: "อยู่ต่างประเทศ",
  declinedByPhone: "แจ้งไม่ประสงค์ลง (ทางโทรศัพท์)",
  deceased: "เสียชีวิต"
};

export function Console({ user, onSignOut, onChangePassword }) {
  const isAdmin = ["owner", "admin"].includes(user.role);
  const canManageUsers = isAdmin;
  const canImport = isAdmin;

  const tabs = useMemo(() => [
    { key: "overview", label: "ภาพรวม", icon: LayoutDashboard, show: true },
    { key: "alumni", label: "รายชื่อนิสิตเก่า", icon: Users, show: true },
    { key: "import", label: "นำเข้า / ส่งออก", icon: FileSpreadsheet, show: canImport },
    { key: "handoff", label: "ส่งมอบงานออกแบบ", icon: Palette, show: canImport },
    { key: "users", label: "ผู้ใช้งานระบบ", icon: UserPlus, show: canManageUsers },
    { key: "settings", label: "ตั้งค่า", icon: Settings, show: canManageUsers },
    { key: "audit", label: "บันทึกการใช้งาน", icon: ClipboardList, show: canManageUsers }
  ].filter((tab) => tab.show), [canManageUsers, canImport]);

  const [tab, setTab] = useState("overview");

  return (
    <Shell wide>
      <section className="console">
        <div className="console-head">
          <div>
            <p className="kicker">ระบบจัดการหนังสืออนุสรณ์</p>
            <h2>สวัสดี {user.displayName}</h2>
            <p className="console-sub">
              <span className={`role-chip role-${user.role}`}>{ROLE_LABELS[user.role] || user.role}</span>
              <span>@{user.username}</span>
              {user.batchScope?.length > 0 && <span>ดูแลรุ่น {user.batchScope.join(", ")}</span>}
            </p>
          </div>
          <div className="console-actions">
            <button onClick={onChangePassword}><KeyRound /> เปลี่ยนรหัสผ่าน</button>
            <button className="danger" onClick={onSignOut}><LogOut /> ออกจากระบบ</button>
          </div>
        </div>

        <nav className="console-tabs">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}><Icon /> {label}</button>
          ))}
        </nav>

        {tab === "overview" && <Overview user={user} />}
        {tab === "alumni" && <AlumniTable user={user} />}
        {tab === "import" && <ImportExport canReset={["owner", "admin"].includes(user.role)} />}
        {tab === "handoff" && <HandoffPanel user={user} />}
        {tab === "users" && <UserManager user={user} />}
        {tab === "settings" && <SettingsPanel />}
        {tab === "audit" && <AuditLog />}
      </section>
    </Shell>
  );
}

function useAsync(loader, deps = [], { retries = 2 } = {}) {
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  const run = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, error: "" }));
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * attempt));
        const data = await loader();
        setState({ loading: false, data, error: "" });
        return;
      } catch (error) {
        lastError = error;
      }
    }
    setState((current) => ({ loading: false, data: current.data, error: lastError.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
}

/* -------------------------------- overview -------------------------------- */

function Overview({ user }) {
  const { loading, data, error, reload } = useAsync(() => api("/api/admin/summary"));
  if (loading && !data) return <p className="console-loading">กำลังโหลดข้อมูล…</p>;
  if (error && !data) return <Alert>{error} <button className="ghost" onClick={reload} style={{ marginLeft: 8 }}><RefreshCw /> ลองใหม่</button></Alert>;

  const scoped = user?.batchScope?.length ? user.batchScope : null;
  const batches = scoped ? data.byBatch.filter((item) => scoped.includes(item.batch)) : data.byBatch;

  return (
    <div className="dashboard">
      <div className="panel-head dash-head">
        <div>
          <h3>ภาพรวมการจัดทำหนังสืออนุสรณ์</h3>
          <p className="panel-note">
            อัปเดตล่าสุดเมื่อ {data.lastSubmittedAt ? formatTime(data.lastSubmittedAt) : "ยังไม่มีผู้ส่งข้อมูล"}
            {" · "}7 วันที่ผ่านมามีผู้ส่งเพิ่ม {thai(data.submittedLast7Days)} คน
          </p>
        </div>
        <button className="ghost" onClick={reload}><RefreshCw /> รีเฟรช</button>
      </div>

      {/* แถวบน: ความคืบหน้าโดยรวม */}
      <div className="dash-hero">
        <Donut
          percent={data.submittedRate}
          label="ยืนยันลงหนังสือ"
          caption={`${thai(data.submitted)} จาก ${thai(data.total)} คน`}
        />
        <div className="dash-hero-stats">
          <StatusBar
            total={data.total}
            segments={[
              { key: "submitted", label: "ยืนยันลงหนังสือ", value: data.submitted, tone: "ok" },
              { key: "pending", label: "ยังไม่ตอบ", value: data.pending, tone: "wait" },
              { key: "declined", label: "ไม่ประสงค์ลง", value: data.declined, tone: "no" }
            ]}
          />
          <div className="kpi-row">
            <Kpi label="อัตราการตอบกลับ" value={`${data.responseRate}%`} note="ตอบแล้วทั้งยืนยันและปฏิเสธ" />
            <Kpi label="ส่งรูปถ่ายแล้ว" value={`${data.photoRate}%`} note={`${thai(data.withPhoto)} คน · ${(data.photoBytes / 1024 / 1024).toFixed(0)} MB`} />
            <Kpi label="รุ่นที่มีข้อมูล" value={thai(data.batchesWithData)} note={`จากทั้งหมด ${thai(data.maxBatch || 82)} รุ่น`} />
            <Kpi label="เปลี่ยนชื่อ-สกุล" value={thai(data.nameChanged)} note="เทียบกับทะเบียนเดิม" />
          </div>
        </div>
      </div>

      {/* สถานะการนำเข้ารายรุ่น */}
      <div className="dash-card">
        <h4>สถานะการนำเข้าข้อมูลรายรุ่น</h4>
        <BatchCoverage byBatch={data.byBatch} maxBatch={data.maxBatch || 82} />
      </div>

      {/* แนวโน้มรายวัน */}
      <div className="dash-card">
        <h4>ผู้ส่งข้อมูลราย 14 วันล่าสุด</h4>
        <Sparkline points={data.daily} />
      </div>

      {/* ความครบถ้วนของข้อมูล */}
      <div className="dash-grid">
        <div className="dash-card">
          <h4>ความครบถ้วนของข้อมูลที่ยืนยันแล้ว</h4>
          <Completeness
            total={data.submitted}
            items={[
              { label: "มีรูปถ่าย", value: data.withPhoto },
              { label: "เคยเป็นอาจารย์", value: data.faculty },
              { label: "มีช่องทางติดต่อ", value: data.withContacts }
            ]}
          />
          {data.withoutPhoto > 0 && (
            <p className="dash-hint">
              มี {thai(data.withoutPhoto)} คนที่ต้องใช้ภาพคณะแทน — ทีมออกแบบต้องเตรียมภาพสำรองจำนวนเท่านี้
            </p>
          )}
        </div>

        <div className="dash-card">
          <h4>รุ่นที่ตอบกลับมากที่สุด</h4>
          <RankList items={data.topBatches} tone="ok" />
          <h4 className="dash-gap">รุ่นที่ควรติดตาม</h4>
          <RankList items={data.lowBatches} tone="warn" />
        </div>
      </div>

      {/* รายรุ่น */}
      <div className="dash-card">
        <h4>ความคืบหน้ารายรุ่น</h4>
        {batches.length ? <BatchBars batches={batches} /> : <p className="empty">ยังไม่มีข้อมูล</p>}
      </div>

      <div className="dash-card">
        <h4>การนำเข้าล่าสุด</h4>
        {data.lastImports?.length ? (
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>ไฟล์</th><th>โดย</th><th>เพิ่มใหม่</th><th>อัปเดต</th><th>ข้าม</th><th>เวลา</th></tr></thead>
            <tbody>
              {data.lastImports.map((job) => (
                <tr key={job.jobId}>
                  <td>{job.filename}{job.dryRun && <em> (ทดลอง)</em>}</td>
                  <td>{job.uploadedByUsername}</td>
                  <td>{thai(job.inserted)}</td>
                  <td>{thai(job.updated)}</td>
                  <td>{thai(job.skipped)}</td>
                  <td>{formatTime(job.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        ) : <p className="empty">ยังไม่เคยนำเข้าไฟล์</p>}
      </div>
      <SubmissionReport />
    </div>
  );
}

function SubmissionReport() {
  const [batch, setBatch] = useState("");
  const [updatedBy, setUpdatedBy] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function search() {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (batch.trim()) params.set("batch", batch.trim());
      if (updatedBy) params.set("updatedBy", updatedBy);
      const result = await api(`/api/admin/report/submissions${params.toString() ? `?${params}` : ""}`);
      setData(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { search(); }, []);

  const allUserOpts = data?.allUsers?.filter((u) => u.username !== "self" && u.role !== "unknown") || [];
  const adminOpts = allUserOpts.filter((u) => u.role === "owner" || u.role === "admin");
  const staffOpts = allUserOpts.filter((u) => u.role === "staff");

  return (
    <div className="dash-card">
      <h4>รายงานการกรอกข้อมูล</h4>
      <p className="panel-note">ค้นหาว่ารุ่นไหนมีการกรอกข้อมูลแล้ว โดยเลือกดูตามผู้กรอก</p>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); search(); }}>
        <Field label="รุ่น (เว้นว่าง = ทุกรุ่น)" value={batch} setValue={setBatch} placeholder="เช่น 45 หรือ 45, 46" inputMode="numeric" />
        <label className="field"><span>ผู้กรอกข้อมูล</span>
          <select value={updatedBy} onChange={(e) => setUpdatedBy(e.target.value)}>
            <option value="">ทุกคน</option>
            <option value="self">นิสิตเก่ากรอกเอง</option>
            {adminOpts.length > 0 && <optgroup label="ผู้ดูแลระบบ">
              <option value="admin">ผู้ดูแลระบบทั้งหมด ({adminOpts.reduce((s, u) => s + u.count, 0)})</option>
              {adminOpts.map((u) => <option key={u.username} value={u.username}>{u.displayName} (@{u.username}) — {u.count}</option>)}
            </optgroup>}
            {staffOpts.length > 0 && <optgroup label="ตัวแทนรุ่น">
              <option value="staff">ตัวแทนรุ่นทั้งหมด ({staffOpts.reduce((s, u) => s + u.count, 0)})</option>
              {staffOpts.map((u) => <option key={u.username} value={u.username}>{u.displayName} (@{u.username}) — {u.count}</option>)}
            </optgroup>}
          </select>
        </label>
        <button className="next compact-btn" disabled={loading}>ค้นหา</button>
      </form>

      <Alert>{error}</Alert>

      {loading && <p className="console-loading">กำลังโหลด…</p>}

      {data && !loading && (
        <>
          <p style={{ margin: "12px 0 8px", fontWeight: 600 }}>
            พบ {thai(data.total)} รายการที่มีการกรอกข้อมูล {data.total !== data.totalAll && <span className="muted-cell">(จากทั้งหมด {thai(data.totalAll)} รายการ)</span>}
          </p>

          {data.byUser.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <h5 style={{ margin: "0 0 6px" }}>สรุปตามผู้กรอก</h5>
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>ผู้กรอก</th><th>บทบาท</th><th>จำนวน</th></tr></thead>
                <tbody>
                  {data.byUser.map((u) => (
                    <tr key={u.username}>
                      <td>{u.username === "self" ? "นิสิตเก่า (กรอกเอง)" : `${u.displayName} (@${u.username})`}</td>
                      <td>{u.role === "self" ? "นิสิตเก่า" : ROLE_LABELS[u.role] || u.role}</td>
                      <td>{thai(u.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {data.byBatch.length > 0 && (
            <div>
              <h5 style={{ margin: "0 0 6px" }}>สรุปตามรุ่น</h5>
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>รุ่น</th><th>จำนวนที่กรอกแล้ว</th><th>ไม่ประสงค์ลง</th><th>อื่นๆ</th></tr></thead>
                <tbody>
                  {data.byBatch.map((b) => (
                    <tr key={b.batch}>
                      <td>รุ่น {b.batch}</td>
                      <td>{thai(b.count)}</td>
                      <td>{thai(b.declined || 0)}</td>
                      <td>{thai(b.count - (b.declined || 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {data.byBatch.length === 0 && <p className="empty">ไม่พบข้อมูลตามเงื่อนไข</p>}
        </>
      )}
    </div>
  );
}

/** Progress ring. Drawn with stroke-dasharray so it needs no chart library. */
function Donut({ percent, label, caption }) {
  const safe = Math.max(0, Math.min(100, Number(percent) || 0));
  const radius = 66;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="donut">
      <svg viewBox="0 0 160 160" role="img" aria-label={`${label} ${safe}%`}>
        <circle cx="80" cy="80" r={radius} className="donut-track" />
        <circle
          cx="80"
          cy="80"
          r={radius}
          className="donut-value"
          strokeDasharray={`${(circumference * safe) / 100} ${circumference}`}
          transform="rotate(-90 80 80)"
        />
        <text x="80" y="74" className="donut-number">{safe}%</text>
        <text x="80" y="98" className="donut-caption">{label}</text>
      </svg>
      <small>{caption}</small>
    </div>
  );
}

function StatusBar({ total, segments }) {
  const safeTotal = total || 1;
  return (
    <div className="status-bar">
      <div className="status-track">
        {segments.map((segment) => segment.value > 0 && (
          <div
            key={segment.key}
            className={`status-seg seg-${segment.tone}`}
            style={{ width: `${(segment.value / safeTotal) * 100}%` }}
            title={`${segment.label} ${segment.value}`}
          />
        ))}
      </div>
      <ul className="status-legend">
        {segments.map((segment) => (
          <li key={segment.key}>
            <i className={`seg-${segment.tone}`} />
            {segment.label}
            <strong>{thai(segment.value)}</strong>
            <em>{Math.round((segment.value / safeTotal) * 100)}%</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Kpi({ label, value, note }) {
  return (
    <div className="kpi">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

function Sparkline({ points }) {
  const max = Math.max(1, ...points.map((item) => item.count));
  return (
    <div className="sparkline">
      {points.map((item) => (
        <div key={item.day} className="spark-col" title={`${item.day} — ${item.count} คน`}>
          <div className="spark-bar" style={{ height: `${Math.max((item.count / max) * 100, item.count ? 6 : 2)}%` }} />
          <small>{item.day.slice(8)}</small>
        </div>
      ))}
    </div>
  );
}

function Completeness({ total, items }) {
  const safeTotal = total || 1;
  return (
    <div className="completeness">
      {items.map((item) => {
        const percent = Math.round((item.value / safeTotal) * 100);
        return (
          <div key={item.label}>
            <div className="completeness-head"><span>{item.label}</span><strong>{percent}%</strong></div>
            <div className="mini-track"><div className="mini-fill" style={{ width: `${percent}%` }} /></div>
            <small>{thai(item.value)} จาก {thai(total)} คน</small>
          </div>
        );
      })}
    </div>
  );
}

function RankList({ items, tone }) {
  if (!items?.length) return <p className="empty">ยังไม่มีข้อมูลมากพอ</p>;
  return (
    <ol className={`rank-list rank-${tone}`}>
      {items.map((item) => (
        <li key={item.batch}>
          <span>รุ่น {item.batch}</span>
          <div className="mini-track"><div className="mini-fill" style={{ width: `${item.rate}%` }} /></div>
          <strong>{item.rate}%</strong>
          <small>{item.responses}/{item.roster}</small>
        </li>
      ))}
    </ol>
  );
}

function BatchCoverage({ byBatch, maxBatch }) {
  const imported = new Set(byBatch.map((item) => item.batch));
  const missing = [];
  for (let i = 1; i <= maxBatch; i++) {
    if (!imported.has(i)) missing.push(i);
  }
  return (
    <div className="batch-coverage">
      <p className="batch-coverage-summary">
        นำเข้าแล้ว <strong>{imported.size}</strong> รุ่น จากทั้งหมด {maxBatch} รุ่น
        {missing.length > 0 && <span> · ขาดอีก <strong>{missing.length}</strong> รุ่น</span>}
      </p>
      <div className="batch-coverage-grid">
        {Array.from({ length: maxBatch }, (_, i) => {
          const batch = i + 1;
          const entry = byBatch.find((item) => item.batch === batch);
          return (
            <div
              key={batch}
              className={`batch-cell${entry ? " imported" : ""}`}
              title={entry ? `รุ่น ${batch} — ${entry.roster} คน` : `รุ่น ${batch} — ยังไม่ได้นำเข้า`}
            >
              {batch}
            </div>
          );
        })}
      </div>
      {missing.length > 0 && missing.length <= 20 && (
        <p className="batch-coverage-missing">รุ่นที่ยังไม่ได้นำเข้า: {missing.join(", ")}</p>
      )}
    </div>
  );
}

function BatchBars({ batches }) {
  const max = Math.max(1, ...batches.map((item) => item.roster));
  return (
    <div className="batch-bars">
      {batches.map((item) => (
        <div key={item.batch} className="batch-bar" title={`รุ่น ${item.batch} — ยืนยัน ${item.submitted} จาก ${item.roster} คน (${item.rate}%)`}>
          <div className="batch-bar-track">
            <div className="batch-bar-roster" style={{ height: `${(item.roster / max) * 100}%` }}>
              <div className="batch-bar-done" style={{ height: `${item.rate}%` }} />
            </div>
          </div>
          <small>{item.batch}</small>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------ alumni records ---------------------------- */

function AlumniTable({ user }) {
  const scoped = user.batchScope?.length ? user.batchScope : null;
  const [batch, setBatch] = useState(scoped ? scoped.join(", ") : "");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState({ batch: scoped ? scoped.join(", ") : "", status: "", query: "" });
  const [message, setMessage] = useState("");
  const [pageSize, setPageSize] = useState(200);
  const [offset, setOffset] = useState(0);
  const [editingRecord, setEditingRecord] = useState(null);
  const [followUpOptions, setFollowUpOptions] = useState(null);

  useEffect(() => {
    api("/api/admin/follow-up/states").then((data) => {
      const map = {};
      (data.states || []).forEach((s) => { map[s.key] = s.label; });
      setFollowUpOptions(map);
    }).catch(() => {});
  }, []);

  const fuLabels = followUpOptions || FOLLOW_UP_LABELS;

  // Nothing is fetched until the administrator narrows the view. With 10,000+
  // records, loading "everything" by default is slow and rarely what is wanted.
  const criteriaReady = Boolean(applied.batch.trim()) || applied.query.trim().length >= 2;

  const { loading, data, error, reload } = useAsync(() => {
    if (!criteriaReady) return Promise.resolve(null);
    const params = new URLSearchParams();
    if (applied.batch.trim()) params.set("batch", applied.batch.trim());
    if (applied.status) params.set("status", applied.status);
    if (applied.query.trim()) params.set("q", applied.query.trim());
    params.set("limit", String(pageSize));
    params.set("offset", String(offset));
    return api(`/api/admin/alumni?${params}`);
  }, [applied, pageSize, offset, criteriaReady]);

  const total = data?.total ?? 0;
  const shown = data?.records?.length ?? 0;
  const from = total === 0 ? 0 : offset + 1;
  const to = offset + shown;
  const canEdit = ["owner", "admin", "staff"].includes(user.role);

  async function updateFollowUp(record, state) {
    setMessage("");
    const note = state === "none" ? "" : window.prompt(
      `บันทึกเพิ่มเติมสำหรับ ${record.legalFirstName} ${record.legalLastName} (ไม่บังคับ)\nเช่น วันที่โทร ผู้ให้ข้อมูล`,
      record.followUp?.note || ""
    );
    if (note === null) return;
    try {
      await api(`/api/admin/alumni/${record.id}/follow-up`, { method: "PATCH", body: { state, note } });
      setMessage(`บันทึกสถานะติดตามของ ${record.legalFirstName} ${record.legalLastName} แล้ว`);
      reload();
    } catch (updateError) {
      setMessage(updateError.message);
    }
  }

  async function updateStatus(record, nextStatus) {
    setMessage("");
    try {
      await api(`/api/admin/alumni/${record.id}`, { method: "PATCH", body: { status: nextStatus } });
      setMessage(`อัปเดตสถานะของ ${record.legalFirstName} ${record.legalLastName} แล้ว`);
      reload();
    } catch (updateError) {
      setMessage(updateError.message);
    }
  }

  async function toggleApproval(record) {
    const approved = !record.approval?.approved;
    setMessage("");
    try {
      await api(`/api/admin/alumni/${record.id}/approve`, { method: "PATCH", body: { approved } });
      reload();
    } catch (approveError) {
      setMessage(approveError.message);
    }
  }

  async function deleteRecord(record) {
    if (!window.confirm(
      `ยืนยันลบระเบียนนิสิตเก่า?\n\n` +
      `ชื่อ: ${record.legalFirstName} ${record.legalLastName}\n` +
      `รุ่น: ${record.batch}\n` +
      `รหัสนิสิต: ${record.studentId || "ไม่มี"}\n` +
      `รหัสทะเบียน: ${record.id}\n\n` +
      `การลบนี้จะลบข้อมูลทั้งหมดของคนนี้ รวมถึงรูปภาพ และย้อนกลับไม่ได้`
    )) return;
    setMessage("");
    try {
      await api(`/api/admin/alumni/${record.id}`, { method: "DELETE" });
      setMessage(`ลบระเบียน ${record.legalFirstName} ${record.legalLastName} (${record.id}) เรียบร้อยแล้ว`);
      reload();
    } catch (deleteError) {
      setMessage(deleteError.message);
    }
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>รายชื่อนิสิตเก่า</h3>
        {criteriaReady && <button className="ghost" onClick={reload}><RefreshCw /> รีเฟรช</button>}
      </div>

      <p className="panel-note">
        พิมพ์<strong>รุ่น</strong> (หลายรุ่นได้ คั่นด้วยจุลภาค เช่น <code>45, 46, 47</code>) หรือพิมพ์<strong>ชื่อ/รหัสนิสิต</strong>อย่างน้อย 2 ตัวอักษร
        แล้วกดค้นหา — ระบบจะดึงเฉพาะข้อมูลที่ตรงเงื่อนไข ไม่ดึงทั้งฐานข้อมูลขึ้นมา
      </p>

      <form
        className="filters"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setApplied({ batch, status, query });
        }}
      >
        <Field
          label="รุ่น"
          value={batch}
          setValue={setBatch}
          placeholder={scoped ? scoped.join(", ") : "เช่น 45 หรือ 45, 46, 47"}
          hint="(หลายรุ่นคั่นด้วยจุลภาค)"
          inputMode="numeric"
        />
        <label className="field"><span>สถานะ</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">ทุกสถานะ</option>
            {Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            <option value="approved">ตรวจสอบและอนุมัติแล้ว</option>
            <option value="not-approved">ยังไม่อนุมัติ</option>
          </select>
        </label>
        <Field label="ค้นหาชื่อ / รหัสนิสิต" value={query} setValue={setQuery} placeholder="เช่น สมชาย หรือ 4500012" />
        <label className="field"><span>แสดงต่อหน้า</span>
          <select value={pageSize} onChange={(event) => { setOffset(0); setPageSize(Number(event.target.value)); }}>
            {[100, 200, 500, 1000].map((size) => <option key={size} value={size}>{size} รายการ</option>)}
          </select>
        </label>
        <button className="next compact-btn" disabled={!batch.trim() && query.trim().length < 2}>ค้นหา</button>
      </form>

      <Alert>{error}</Alert>
      {message && <Alert tone="ok">{message}</Alert>}

      {!criteriaReady ? (
        <p className="empty">ยังไม่ได้ระบุเงื่อนไข — กรุณาเลือกรุ่น หรือพิมพ์ชื่อที่ต้องการค้นหา แล้วกดปุ่มค้นหา</p>
      ) : loading ? (
        <p className="console-loading">กำลังโหลด…</p>
      ) : (
        <>
          <div className="pager">
            <span>
              {total === 0 ? "ไม่พบข้อมูลตามเงื่อนไข" : <>แสดง <strong>{thai(from)}–{thai(to)}</strong> จากทั้งหมด <strong>{thai(total)}</strong> รายการ{(() => {
                const withId = (data?.records || []).filter((r) => r.studentId).length;
                return withId < total ? <> (มีเลขประจำตัวนิสิต <strong>{thai(withId)}</strong> คน)</> : null;
              })()}</>}
            </span>
            <div className="pager-buttons">
              {total > 0 && (
                <button className="ghost" onClick={() => {
                  const query = applied.batch ? `batch=${encodeURIComponent(applied.batch)}` : "";
                  download(`/api/admin/export-codes.xlsx${query ? `?${query}` : ""}`, `รหัสยืนยันตัวตน${applied.batch ? `-รุ่น${applied.batch}` : ""}.xlsx`);
                }}>
                  <Download /> ส่งออกรหัสยืนยัน
                </button>
              )}
              <button className="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(offset - pageSize, 0))}>
                <ChevronLeft /> ก่อนหน้า
              </button>
              <button className="ghost" disabled={to >= total} onClick={() => setOffset(offset + pageSize)}>
                ถัดไป <ChevronRight />
              </button>
            </div>
          </div>

          <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
              <th>รุ่น</th><th>ชื่อสมัยเรียน</th><th>รหัสยืนยัน</th><th>ชื่อในหนังสือ</th><th>สถานะส่งข้อมูล</th>
              <th>รูป</th><th>ข้อมูลติดต่อ</th><th>สถานะติดตาม</th><th>ตรวจทานและอนุมัติ</th><th>ผู้กรอกข้อมูล</th>
              {canEdit && <th></th>}
            </tr>
            </thead>
            <tbody>
              {(data?.records || []).map((record) => (
                <tr key={record.id} className={record.followUp?.state === "deceased" ? "row-memorial" : ""}>
                  <td>{record.batch}</td>
                  <td>{record.legalFirstName} {record.legalLastName}<br /><small>{record.studentId}</small></td>
                  <td><code>{record.verificationCode || "—"}</code></td>
                  <td>{record.currentFirstName} {record.currentLastName}</td>
                  <td>
                    {canEdit ? (
                      <select value={record.status} onChange={(event) => updateStatus(record, event.target.value)}>
                        {Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    ) : (
                      <span className={`status-chip status-${record.status}`}>{STATUS_LABELS[record.status]}</span>
                    )}
                  </td>
                  <td>{record.photo?.choice === "placeholder" ? "ใช้ภาพคณะ" : record.photo?.downloadUrl ? <a href={record.photo.downloadUrl} target="_blank" rel="noreferrer">ดูรูป</a> : "—"}</td>
                  <td className="contact-cell">
                    {(() => {
                      const contacts = record.contacts || [];
                      const line = contacts.find((c) => c.type === "line")?.value;
                      const phone = contacts.find((c) => c.type === "phone")?.value;
                      const email = contacts.find((c) => c.type === "email")?.value;
                      if (!line && !phone && !email) return <span className="muted-cell">—</span>;
                      return <>
                        {phone && <><a href={`tel:${phone}`}>{formatPhone(phone)}</a><br /></>}
                        {line && <><small>LINE: {line}</small><br /></>}
                        {email && <><a href={`mailto:${email}`}><small>{email}</small></a></>}
                      </>;
                    })()}
                  </td>
                  <td>
                    <select
                      className={`follow-select follow-${record.followUp?.state || "none"}`}
                      value={record.followUp?.state || "none"}
                      onChange={(event) => updateFollowUp(record, event.target.value)}
                    >
                      {Object.entries(fuLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                    {record.followUp?.updatedBy && (
                      <small className="follow-meta">โดย {record.followUp.updatedBy}{record.followUp.note ? ` · ${record.followUp.note}` : ""}</small>
                    )}
                  </td>
                  <td className="approval-cell">
                    <button
                      className={`ghost approval-btn ${record.approval?.approved ? "approved" : ""}`}
                      onClick={() => toggleApproval(record)}
                      title={record.approval?.approved ? `อนุมัติโดย ${record.approval.approvedBy} (${record.approval.approvedRole})` : "คลิกเพื่ออนุมัติ"}
                    >
                      {record.approval?.approved ? <CheckCircle size={18} /> : <Circle size={18} />}
                    </button>
                    {record.approval?.approved && (
                      <small className="approval-meta">{record.approval.approvedBy}<br />{record.approval.approvedRole}</small>
                    )}
                  </td>
                  <td className="entered-by-cell">
                    {record.dataEnteredBy ? (
                      <>
                        <small>{record.dataEnteredBy.role === "self" ? "นิสิตเก่า (กรอกเอง)" : record.dataEnteredBy.displayName}</small>
                        {record.dataEnteredBy.role !== "self" && <br />}
                        {record.dataEnteredBy.role !== "self" && <small className="muted-cell">({ROLE_LABELS[record.dataEnteredBy.role] || record.dataEnteredBy.role})</small>}
                      </>
                    ) : record.updatedBy === "self" ? (
                      <small>นิสิตเก่า (กรอกเอง)</small>
                    ) : record.updatedBy && record.status === "submitted" ? (
                      <small className="muted-cell">{record.updatedBy}</small>
                    ) : <span className="muted-cell">—</span>}
                  </td>
                  {canEdit && (
                    <td className="action-cell">
                      <button className="ghost" onClick={() => setEditingRecord(record)} title="แก้ไข"><Pencil /></button>
                      <button className="ghost danger-ghost" onClick={() => deleteRecord(record)} title="ลบระเบียน"><Trash2 /></button>
                    </td>
                  )}
                </tr>
              ))}
              {!data?.records?.length && <tr><td colSpan={canEdit ? 11 : 10} className="empty">ไม่พบข้อมูลตามเงื่อนไข</td></tr>}
            </tbody>
          </table>
          </div>
        </>
      )}

      {["owner", "admin"].includes(user.role) && <AddAlumniSection onAdded={reload} />}

      {canEdit && <DeleteByIdSection onDeleted={reload} />}

      {editingRecord && (
        <EditAlumniModal
          record={editingRecord}
          onClose={() => setEditingRecord(null)}
          onSaved={() => { setEditingRecord(null); reload(); }}
        />
      )}
    </div>
  );
}

function EditAlumniModal({ record, onClose, onSaved }) {
  const [draft, setDraft] = useState({
    legalFirstName: record.legalFirstName || "",
    legalLastName: record.legalLastName || "",
    currentFirstName: record.currentFirstName || "",
    currentLastName: record.currentLastName || "",
    reportedStudentId: record.reportedStudentId || record.studentId || "",
    entryYear: record.entryYear ? String(record.entryYear) : "",
    wasFaculty: !!record.wasFaculty,
    facultyTitle: record.facultyTitle || "",
    facultyTitleOther: !!(record.facultyTitle && !FACULTY_TITLES.includes(record.facultyTitle)),
    outstandingAlumni: !!record.outstandingAlumni,
    outstandingYear: record.outstandingYear ? String(record.outstandingYear) : "",
    selectedContact: (record.contacts || [])[0]?.type || "",
    contactValues: {
      email: (record.contacts || []).find((c) => c.type === "email")?.value || "",
      line: (record.contacts || []).find((c) => c.type === "line")?.value || "",
      phone: (record.contacts || []).find((c) => c.type === "phone")?.value || "",
    },
    photoChoice: "keep",
  });
  const [photo, setPhoto] = useState(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState(null);
  const [photoDragOver, setPhotoDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => { if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl); }, [photoPreviewUrl]);

  function choosePhoto(file) {
    setPhoto(file);
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(file ? URL.createObjectURL(file) : null);
    if (file) setDraft((prev) => ({ ...prev, photoChoice: "upload" }));
  }

  const set = (key) => (value) => setDraft((prev) => ({ ...prev, [key]: value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("legalFirstName", draft.legalFirstName);
      body.append("legalLastName", draft.legalLastName);
      body.append("currentFirstName", draft.currentFirstName);
      body.append("currentLastName", draft.currentLastName);
      body.append("reportedStudentId", draft.reportedStudentId);
      body.append("entryYear", draft.entryYear);
      body.append("wasFaculty", String(draft.wasFaculty));
      body.append("facultyTitle", draft.facultyTitle);
      body.append("outstandingAlumni", String(draft.outstandingAlumni));
      body.append("outstandingYear", draft.outstandingYear);
      const contactList = draft.selectedContact && draft.contactValues[draft.selectedContact]?.trim()
        ? [{ type: draft.selectedContact, value: draft.contactValues[draft.selectedContact].trim() }]
        : [];
      body.append("contacts", JSON.stringify(contactList));
      if (draft.photoChoice === "placeholder") body.append("photoChoice", "placeholder");
      if (photo) body.append("photo", photo);
      await api(`/api/admin/alumni/${record.id}`, { method: "PATCH", body });
      onSaved();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-box edit-alumni-modal">
        <h3>แก้ไขข้อมูล — {record.legalFirstName} {record.legalLastName} (รุ่น {record.batch})</h3>
        <Alert>{error}</Alert>
        <form onSubmit={save}>
          <div className="form-grid">
            <Field label="ชื่อสมัยเรียน" value={draft.legalFirstName} setValue={set("legalFirstName")} />
            <Field label="นามสกุลสมัยเรียน" value={draft.legalLastName} setValue={set("legalLastName")} />
            <Field label="ชื่อในหนังสือ" value={draft.currentFirstName} setValue={set("currentFirstName")} />
            <Field label="นามสกุลในหนังสือ" value={draft.currentLastName} setValue={set("currentLastName")} />
            <Field label="รหัสประจำตัวนิสิต" value={draft.reportedStudentId} setValue={set("reportedStudentId")} placeholder="10 หลัก" inputMode="numeric" />
            <Field label="ปีที่เข้าศึกษา (พ.ศ.)" value={draft.entryYear} setValue={set("entryYear")} placeholder="เช่น 2526" inputMode="numeric" />
          </div>

          <label className="switch-row">
            <input type="checkbox" checked={draft.wasFaculty} onChange={(e) => { setDraft((prev) => ({ ...prev, wasFaculty: e.target.checked, facultyTitle: e.target.checked ? prev.facultyTitle : "", facultyTitleOther: false })); }} />
            <span>เคยเป็นอาจารย์ที่คณะเภสัช จุฬา</span>
          </label>
          {draft.wasFaculty && (
            <div className="faculty-title-field">
              <label className="field-label">ตำแหน่งทางวิชาการ</label>
              <select value={draft.facultyTitleOther ? "__other" : draft.facultyTitle} onChange={(e) => { if (e.target.value === "__other") { setDraft((prev) => ({ ...prev, facultyTitleOther: true, facultyTitle: "" })); } else { setDraft((prev) => ({ ...prev, facultyTitleOther: false, facultyTitle: e.target.value })); } }}>
                <option value="">— เลือกตำแหน่ง —</option>
                <option value="ศ.">ศ. (ศาสตราจารย์)</option>
                <option value="รศ.">รศ. (รองศาสตราจารย์)</option>
                <option value="ผศ.">ผศ. (ผู้ช่วยศาสตราจารย์)</option>
                <option value="อ.">อ. (อาจารย์)</option>
                <option value="ศ.ดร.">ศ.ดร. (ศาสตราจารย์ ดร.)</option>
                <option value="รศ.ดร.">รศ.ดร. (รองศาสตราจารย์ ดร.)</option>
                <option value="ผศ.ดร.">ผศ.ดร. (ผู้ช่วยศาสตราจารย์ ดร.)</option>
                <option value="อ.ดร.">อ.ดร. (อาจารย์ ดร.)</option>
                <option value="__other">อื่นๆ (ระบุเอง)</option>
              </select>
              {draft.facultyTitleOther && (
                <Field label="ระบุตำแหน่ง" value={draft.facultyTitle} setValue={set("facultyTitle")} placeholder="เช่น ศ.เกียรติคุณ ดร." />
              )}
            </div>
          )}

          <label className="switch-row">
            <input type="checkbox" checked={draft.outstandingAlumni} onChange={(e) => { setDraft((prev) => ({ ...prev, outstandingAlumni: e.target.checked, outstandingYear: e.target.checked ? prev.outstandingYear : "" })); }} />
            <span>ศิษย์เก่าดีเด่น</span>
          </label>
          {draft.outstandingAlumni && (
            <Field label="ได้รับเมื่อ พ.ศ." value={draft.outstandingYear} setValue={set("outstandingYear")} inputMode="numeric" />
          )}

          <h4 style={{ margin: "1rem 0 0.5rem" }}>เลือกช่องทางติดต่อที่ต้องการแสดง</h4>
          <p style={{ margin: "0 0 8px", color: "var(--muted)", fontSize: ".9rem" }}>เลือกได้ 1 ช่องทาง หรือเลือกไม่แสดงข้อมูลติดต่อ</p>
          <div className="contact-options">
            {[["email", "อีเมล", Mail], ["line", "LINE ID", Landmark], ["phone", "โทรศัพท์", Phone], ["none", "ไม่แสดงข้อมูลติดต่อ", X]].map(([type, label, Icon]) => (
              <button
                key={type}
                type="button"
                className={(type === "none" ? !draft.selectedContact : draft.selectedContact === type) ? "selected" : ""}
                onClick={() => setDraft((prev) => ({ ...prev, selectedContact: type === "none" || prev.selectedContact === type ? "" : type }))}
              >
                <Icon />{label}
              </button>
            ))}
          </div>
          {draft.selectedContact && (
            <Field
              label={{ email: "อีเมล", line: "LINE ID", phone: "เบอร์โทร" }[draft.selectedContact]}
              value={draft.contactValues[draft.selectedContact] || ""}
              setValue={(v) => { const fmt = draft.selectedContact === "phone" ? formatPhoneInput(v) : v; setDraft((prev) => ({ ...prev, contactValues: { ...prev.contactValues, [prev.selectedContact]: fmt } })); }}
              placeholder={{ email: "somchai@gmail.com", line: "somchai2569", phone: "081-234-5678" }[draft.selectedContact]}
              inputMode={draft.selectedContact === "phone" ? "tel" : draft.selectedContact === "email" ? "email" : "text"}
            />
          )}

          <div className="photo-edit-section">
            <label className="field-label">รูปภาพ</label>
            {(photoPreviewUrl || record.photo?.downloadUrl) && (
              <div className="existing-photo-mini">
                <img src={photoPreviewUrl || record.photo.downloadUrl} alt="รูป" />
                <small>{photoPreviewUrl ? "รูปใหม่ที่เลือก" : "รูปปัจจุบัน"}</small>
              </div>
            )}
            <div className="toggle-group" style={{ marginBottom: 10 }}>
              <button type="button" className={draft.photoChoice !== "placeholder" ? "selected" : ""} onClick={() => setDraft((prev) => ({ ...prev, photoChoice: photo ? "upload" : "keep" }))}>{photo ? "อัปโหลดรูปใหม่" : record.photo?.downloadUrl ? "ใช้รูปเดิม" : "ส่งรูปถ่าย"}</button>
              <button type="button" className={draft.photoChoice === "placeholder" ? "selected" : ""} onClick={() => setDraft((prev) => ({ ...prev, photoChoice: "placeholder" }))}>ไม่แสดงรูป (ใช้ภาพคณะ)</button>
            </div>
            {draft.photoChoice !== "placeholder" && (
              <label
                className={`file-drop${photoDragOver ? " dragover" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setPhotoDragOver(true); }}
                onDragLeave={() => setPhotoDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setPhotoDragOver(false); choosePhoto(e.dataTransfer.files?.[0] || null); }}
              >
                <Upload />
                <strong>{photo?.name || (record.photo?.downloadUrl ? "มีรูปเดิมอยู่แล้ว — กดหรือลากไฟล์เพื่อเปลี่ยนรูป" : "กดหรือลากไฟล์รูปภาพมาวางที่นี่")}</strong>
                <small>ระบบจะย่อและปรับไฟล์ให้พร้อมพิมพ์ 300 dpi ให้อัตโนมัติ</small>
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={(e) => choosePhoto(e.target.files?.[0] || null)} />
              </label>
            )}
          </div>

          <div className="modal-actions">
            <button type="button" className="ghost" onClick={onClose} disabled={busy}>ยกเลิก</button>
            <button className="next compact-btn" disabled={busy}><Save /> {busy ? "กำลังบันทึก…" : "บันทึก"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddAlumniSection({ onAdded }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ studentId: "", title: "", firstName: "", lastName: "", batch: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  function set(field) {
    return (v) => setForm((prev) => ({ ...prev, [field]: typeof v === "string" ? v : v.target.value }));
  }

  async function submit(e) {
    e.preventDefault();
    if (!form.firstName.trim() || !form.lastName.trim() || !form.batch.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await api("/api/admin/alumni", {
        method: "POST",
        body: {
          studentId: form.studentId.trim(),
          title: form.title.trim(),
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          batch: form.batch.trim()
        }
      });
      const rec = res.record;
      setMessage(`เพิ่มสำเร็จ: ${rec.legalFirstName} ${rec.legalLastName} รุ่น ${rec.batch} — รหัสยืนยัน: ${rec.verificationCode}`);
      setForm({ studentId: "", title: "", firstName: "", lastName: "", batch: form.batch });
      onAdded?.();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 32, borderTop: "1px solid var(--line)", paddingTop: 24 }}>
      <div className="panel-head">
        <h3><UserPlus size={18} /> เพิ่มนิสิตรายคน</h3>
        <button className="ghost" onClick={() => setOpen(!open)}>{open ? "ซ่อน" : "แสดงฟอร์ม"}</button>
      </div>
      <p className="panel-note">เพิ่มนิสิตใหม่เข้ารุ่น โดยระบบจะสร้างรหัสยืนยันตัวตนต่อจากลำดับสุดท้ายของรุ่นอัตโนมัติ ไม่กระทบรหัสของคนอื่นในรุ่น</p>
      {open && (
        <form onSubmit={submit}>
          <div className="filters">
            <Field label="รุ่น *" value={form.batch} setValue={set("batch")} placeholder="เช่น 45" inputMode="numeric" />
            <Field label="เลขประจำตัวนิสิต" value={form.studentId} setValue={set("studentId")} placeholder="เช่น 2675018" />
            <Field label="คำนำหน้า" value={form.title} setValue={set("title")} placeholder="เช่น นาย" />
            <Field label="ชื่อ *" value={form.firstName} setValue={set("firstName")} placeholder="ชื่อ" />
            <Field label="สกุล *" value={form.lastName} setValue={set("lastName")} placeholder="นามสกุล" />
          </div>
          <div className="row-actions" style={{ marginTop: 8 }}>
            <button className="next compact-btn" disabled={busy || !form.firstName.trim() || !form.lastName.trim() || !form.batch.trim()}>
              <UserPlus size={16} /> เพิ่มนิสิต
            </button>
          </div>
        </form>
      )}
      {message && <Alert tone={message.includes("สำเร็จ") ? "ok" : undefined}>{message}</Alert>}
    </div>
  );
}

function DeleteByIdSection({ onDeleted }) {
  const [lookupId, setLookupId] = useState("");
  const [found, setFound] = useState(null);
  const [lookupMessage, setLookupMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookup() {
    const id = lookupId.trim();
    if (!id) return setLookupMessage("กรุณากรอกรหัสทะเบียน");
    setBusy(true);
    setLookupMessage("");
    setFound(null);
    try {
      const data = await api(`/api/admin/alumni/${encodeURIComponent(id)}`);
      setFound(data.record);
    } catch (error) {
      setLookupMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!found) return;
    if (!window.confirm(
      `ยืนยันลบระเบียนนิสิตเก่า?\n\n` +
      `ชื่อ: ${found.legalFirstName} ${found.legalLastName}\n` +
      `รุ่น: ${found.batch}\n` +
      `รหัสนิสิต: ${found.studentId || "ไม่มี"}\n` +
      `รหัสทะเบียน: ${found.id}\n\n` +
      `การลบนี้ย้อนกลับไม่ได้`
    )) return;
    setBusy(true);
    setLookupMessage("");
    try {
      await api(`/api/admin/alumni/${encodeURIComponent(found.id)}`, { method: "DELETE" });
      setLookupMessage(`ลบระเบียน ${found.legalFirstName} ${found.legalLastName} (${found.id}) เรียบร้อยแล้ว`);
      setFound(null);
      setLookupId("");
      onDeleted?.();
    } catch (error) {
      setLookupMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 32, borderTop: "1px solid var(--line)", paddingTop: 24 }}>
      <h3>ค้นหาและลบระเบียนด้วยรหัสทะเบียน</h3>
      <p className="panel-note">กรอกรหัสทะเบียน (เช่น s-6330001233 หรือ n-abc123...) เพื่อดึงข้อมูลขึ้นมาตรวจสอบก่อนลบ</p>
      <div className="filters">
        <Field label="รหัสทะเบียน" value={lookupId} setValue={setLookupId} placeholder="เช่น s-6330001233" />
        <button className="ghost compact-btn" disabled={busy || !lookupId.trim()} onClick={lookup}>ค้นหา</button>
      </div>
      <Alert>{lookupMessage}</Alert>
      {found && (
        <div className="review" style={{ marginBottom: 16 }}>
          <div><span>รหัสทะเบียน</span><strong>{found.id}</strong></div>
          <div><span>รุ่น</span><strong>{found.batch}</strong></div>
          <div><span>เลขประจำตัวนิสิต</span><strong>{found.studentId || "—"}</strong></div>
          <div><span>ชื่อสมัยเรียน</span><strong>{found.legalFirstName} {found.legalLastName}</strong></div>
          <div><span>ชื่อปัจจุบัน</span><strong>{found.currentFirstName} {found.currentLastName}</strong></div>
          <div><span>สถานะส่งข้อมูล</span><strong>{STATUS_LABELS[found.status] || found.status}</strong></div>
          <div><span>รูปถ่าย</span><strong>{found.photo?.downloadUrl ? "มี" : "ไม่มี"}</strong></div>
          <div><span>รหัสยืนยันตัวตน</span><strong>{found.verificationCode || "—"}</strong></div>
        </div>
      )}
      {found && (
        <button className="danger-btn compact-btn" disabled={busy} onClick={confirmDelete}>
          <Trash2 /> ลบระเบียนนี้
        </button>
      )}
    </div>
  );
}

/* ----------------------------- import / export ---------------------------- */

function ImportExport({ canReset }) {
  const { askPassword, dialog: passwordDialog } = usePasswordConfirm();
  const [files, setFiles] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [previews, setPreviews] = useState([]);
  const [results, setResults] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [exportBatch, setExportBatch] = useState("");
  const [exportStatus, setExportStatus] = useState("");
  const [exportFilter, setExportFilter] = useState("");
  const [includeOutreach, setIncludeOutreach] = useState(false);
  const [replaceMode, setReplaceMode] = useState(false);
  const [progress, setProgress] = useState(null);

  const CHUNK_SIZE = 400;

  function describeError(error) {
    return [error.message, error.details?.headersFound ? `พบคอลัมน์ในไฟล์: ${error.details.headersFound.join(", ")}` : ""]
      .filter(Boolean)
      .join(" — ");
  }

  async function exportExcel() {
    setMessage("");
    setProgress({ phase: "exporting", percent: 0 });
    const params = new URLSearchParams();
    if (exportBatch.trim()) params.set("batch", exportBatch.trim());
    if (exportStatus) params.set("status", exportStatus);
    if (exportFilter) params.set("filter", exportFilter);
    if (includeOutreach) params.set("includeOutreach", "true");
    const query = params.toString();
    const suffix = exportBatch.trim() ? `-รุ่น${exportBatch.trim().replace(/[\s,;]+/g, "-")}` : "-ทุกรุ่น";
    try {
      await download(`/api/admin/export.xlsx${query ? `?${query}` : ""}`, `ข้อมูลนิสิตเก่า${suffix}.xlsx`);
      setProgress(null);
    } catch (error) {
      setProgress(null);
      setMessage(error.message);
    }
  }

  function addFiles(incoming) {
    const list = Array.from(incoming).filter(Boolean);
    if (!list.length) return;
    setFiles((prev) => [...prev, ...list]);
    setPreviews([]);
    setResults([]);
    setMessage("");
    setProgress(null);
  }

  function removeFile(index) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setPreviews([]);
    setResults([]);
    setMessage("");
  }

  /** Parse and validate only — nothing is saved yet. */
  async function check() {
    if (!files.length) return setMessage("กรุณาเลือกไฟล์ก่อน");
    let pw;
    try { pw = await askPassword(); } catch { return; }
    setBusy(true);
    setMessage("");
    setResults([]);
    setPreviews([]);
    const jobs = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setProgress({ phase: "reading", percent: Math.round((i / files.length) * 100), done: i, total: files.length, label: files[i].name });
        const body = new FormData();
        body.append("file", files[i]);
        body.append("confirmPassword", pw);
        const data = await api("/api/admin/import/prepare", { method: "POST", body });
        jobs.push(data.job);
      }
      setPreviews(jobs);
      setProgress(null);
    } catch (error) {
      setProgress(null);
      setMessage(`${files[jobs.length]?.name}: ${describeError(error)}`);
    } finally {
      setBusy(false);
    }
  }

  /**
   * Save in slices so the bar reflects real work done. Each slice is written
   * and acknowledged by the server before the next one is sent.
   */
  async function runImport() {
    if (!previews.length) return setMessage("กรุณากด \"ตรวจสอบไฟล์ก่อน\" ก่อนนำเข้าจริง");

    let pw;
    try { pw = await askPassword(); } catch { return; }

    if (replaceMode) {
      const batchesInFiles = [...new Set(previews.flatMap((j) => j.batches || (j.batch ? [j.batch] : [])))];
      if (!batchesInFiles.length) return setMessage("ไม่พบข้อมูลรุ่นในไฟล์ — ไม่สามารถใช้โหมดลบและลงใหม่ได้");
      const batchList = batchesInFiles.sort((a, b) => a - b).join(", ");
      if (!window.confirm(`โหมด "ลบและลงใหม่" จะลบข้อมูลเดิมทั้งหมดของรุ่น ${batchList} (รวมรูปภาพ) แล้วนำเข้าจาก Excel ใหม่ทั้งหมด\n\nยืนยันหรือไม่?`)) return;
    } else {
      const totalUpdated = previews.reduce((sum, j) => sum + (j.updated || 0), 0);
      if (totalUpdated > 0 && !window.confirm(`พบข้อมูลซ้ำ ${totalUpdated} รายการ — ต้องการนำเข้าและอัปเดตข้อมูลที่ซ้ำหรือไม่?`)) return;
    }

    const totalEntries = previews.reduce((sum, j) => sum + (j.entries?.length || 0), 0);
    setBusy(true);
    setMessage("");
    setResults([]);

    let globalDone = 0;
    const saved = [];
    try {
      if (replaceMode) {
        const batchesInFiles = [...new Set(previews.flatMap((j) => j.batches || (j.batch ? [j.batch] : [])))];
        setProgress({ phase: "clearing", percent: 0, done: 0, total: totalEntries, label: `ลบข้อมูลเดิมรุ่น ${batchesInFiles.join(", ")}` });
        for (const batch of batchesInFiles) {
          await api("/api/admin/import/clear-batch", { method: "POST", body: { batch, confirmPassword: pw } });
        }
      }

      for (const job of previews) {
        const startedAt = new Date().toISOString();
        const entries = job.entries || [];
        let inserted = 0;
        let updated = 0;

        for (let start = 0; start < entries.length; start += CHUNK_SIZE) {
          const slice = entries.slice(start, start + CHUNK_SIZE);
          const written = await api("/api/admin/import/chunk", {
            method: "POST",
            body: { jobId: job.jobId, filename: job.filename, entries: slice }
          });
          inserted += written.inserted;
          updated += written.updated;
          globalDone += slice.length;
          setProgress({ phase: "writing", percent: Math.round((globalDone / totalEntries) * 100), done: globalDone, total: totalEntries, label: job.filename });
        }

        const { job: committed } = await api("/api/admin/import/commit", {
          method: "POST",
          body: {
            jobId: job.jobId,
            filename: job.filename,
            headers: job.headers,
            startedAt,
            status: "completed",
            totalRows: job.totalRows,
            validRows: job.validRows,
            inserted,
            updated,
            duplicateRows: job.duplicateRows,
            skipped: job.skipped,
            errors: job.errors
          }
        });
        saved.push(committed);
      }
      setResults(saved);
      setPreviews([]);
      setFiles([]);
      setReplaceMode(false);
      setProgress({ phase: "done", percent: 100, done: totalEntries, total: totalEntries });
    } catch (error) {
      setProgress((current) => (current ? { ...current, phase: "failed" } : null));
      setMessage(`${describeError(error)} — บันทึกสำเร็จไปแล้ว ${thai(globalDone)} รายการ สามารถกด "นำเข้าจริง" ซ้ำเพื่อทำต่อได้`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h3>นำเข้าฐานรายชื่อจาก Excel</h3>
      <p className="panel-note">
        คอลัมน์ที่จำเป็น: <strong>ชื่อ</strong> และ <strong>สกุล</strong> เท่านั้น — รุ่นระบุจากชื่อไฟล์ (เช่น 54-2535.xlsx = รุ่น 54)
        <br />
        ปีที่เข้าศึกษาระบบคำนวณจากรุ่น (รุ่น + 2481) และสร้าง<strong>รหัสยืนยันตัวตน</strong>ให้อัตโนมัติ (ระเบียนที่มีรหัสอยู่แล้วจะคงรหัสเดิม)
        <br />
        ลำดับคอลัมน์สลับกันได้ <strong>ข้อมูลที่นิสิตเก่ากรอกไว้แล้วจะไม่ถูกทับ</strong> และ<strong>รหัสยืนยันตัวตนจะไม่เปลี่ยนแปลง</strong>
      </p>

      <div className="button-row">
        <button className="ghost" onClick={() => download("/api/admin/import/template.xlsx", "แบบฟอร์มรายชื่อนิสิตเก่า.xlsx")}>
          <Download /> ไฟล์ต้นแบบเปล่า (ใช้กรอกข้อมูลจริง)
        </button>
      </div>

      <p className="panel-note" style={{ marginTop: "0.5rem" }}>
        <strong>ไฟล์ตัวอย่างสำหรับทดลองนำเข้า</strong> — ข้อมูลสมมติ ไม่ใช่ข้อมูลบุคคลจริง
      </p>
      <div className="button-row">
        <button className="ghost" onClick={() => download("/api/admin/import/demo/54-2535", "54-2535.xlsx")}>
          <Download /> รุ่น 54 (148 รายการ, มีรหัสนิสิต)
        </button>
        <button className="ghost" onClick={() => download("/api/admin/import/demo/15-2497", "15-2497.xlsx")}>
          <Download /> รุ่น 15 (83 รายการ, ไม่มีรหัสนิสิต)
        </button>
      </div>
      <p className="panel-note">
        ใช้ทดลองนำเข้าเพื่อดูว่าระบบทำงานอย่างไร — รุ่น 54 มีเลขประจำตัวนิสิต, รุ่น 15 ไม่มีรหัสนิสิต
        เมื่อทดสอบเสร็จให้กด "ล้างข้อมูลทั้งหมด" ด้านล่างก่อนนำเข้าข้อมูลจริง
      </p>

      <label
        className={`file-drop${dragOver ? " dragover" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <Upload />
        <strong>{files.length ? `เลือกแล้ว ${files.length} ไฟล์` : "ลากไฟล์มาวาง หรือกดเพื่อเลือกไฟล์"}</strong>
        <small>รองรับ .xls, .xlsx และ .csv หลายไฟล์พร้อมกัน — ระบบจะตรวจสอบข้อมูลให้ก่อน แล้วจึงยืนยันบันทึกจริง</small>
        <input type="file" accept=".xls,.xlsx,.csv" multiple onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
      </label>

      {files.length > 0 && (
        <div className="file-list">
          {files.map((f, i) => (
            <div key={`${f.name}-${i}`} className="file-list-item">
              <FileSpreadsheet />
              <span>{f.name}</span>
              <button className="ghost" onClick={() => removeFile(i)} disabled={busy}><Trash2 /></button>
            </div>
          ))}
        </div>
      )}

      <div className="button-row">
        <button className="ghost" disabled={busy || !files.length} onClick={check}>1. ตรวจสอบไฟล์ก่อน</button>
        <label className="checkbox-inline" title="ลบข้อมูลเดิมของรุ่นนั้นทั้งหมด (รวมรูปภาพ) แล้วนำเข้าใหม่จาก Excel">
          <input type="checkbox" checked={replaceMode} onChange={(e) => setReplaceMode(e.target.checked)} disabled={busy} />
          ลบและลงใหม่ (เฉพาะรุ่น)
        </label>
        <button className="next compact-btn" disabled={busy || !previews.length} onClick={runImport}>2. นำเข้าจริง</button>
      </div>

      <ProgressBar progress={progress} />
      <Alert>{message}</Alert>
      {previews.map((p, i) => (
        <div key={p.jobId || i}>
          <ImportReport job={p} title={`ผลการตรวจสอบ: ${p.filename} — ยังไม่บันทึก กด "นำเข้าจริง" เพื่อบันทึก`} />
          {p.updated > 0 && (
            <div className="import-warning">
              <strong>พบข้อมูลซ้ำ {thai(p.updated)} รายการ</strong>
              <span>รายชื่อเหล่านี้มีในระบบแล้ว — หากกด "นำเข้าจริง" ระบบจะอัปเดตข้อมูลพื้นฐาน (ชื่อ, รุ่น, รหัสนิสิต) แต่รหัสยืนยันตัวตนและข้อมูลที่นิสิตเก่ากรอกไว้แล้วจะไม่ถูกทับ</span>
            </div>
          )}
        </div>
      ))}
      {results.map((r, i) => <ImportReport key={r.jobId || i} job={r} title={`นำเข้าเรียบร้อย: ${r.filename}`} tone="ok" />)}

      <h3 className="section-gap">รหัสยืนยันตัวตน</h3>
      <p className="panel-note">
        สร้างรหัสยืนยันตัวตนใหม่ทั้งหมดในรูปแบบ <strong>ปี พ.ศ. + ลำดับ 3 หลัก</strong> (เช่น 2563001)
        <br />
        ใช้เมื่อต้องการรีเซ็ตรหัสทั้งหมด — <strong>รหัสเดิมทุกรายการจะถูกสร้างใหม่และใช้ไม่ได้อีก</strong>
        <br />
        หมายเหตุ: การนำเข้า Excel จะไม่เปลี่ยนรหัสของระเบียนเดิม ใช้ปุ่มนี้เฉพาะเมื่อต้องการรีเซ็ตจริงๆ เท่านั้น
      </p>
      <button className="ghost" disabled={busy} onClick={async () => {
        if (!window.confirm("สร้างรหัสยืนยันตัวตนใหม่ทั้งหมด? รหัสเดิมจะใช้ไม่ได้อีก")) return;
        let pw;
        try { pw = await askPassword(); } catch { return; }
        setBusy(true); setMessage("");
        try {
          const res = await api("/api/admin/regenerate-codes", { method: "POST", body: { confirmPassword: pw } });
          setMessage(`สร้างรหัสใหม่เรียบร้อย ${res.total} รายการ`);
        } catch (e) { setMessage(e.message); }
        setBusy(false);
      }}>
        สร้างรหัสยืนยันตัวตนใหม่ทั้งหมด
      </button>

      <h3 className="section-gap">ส่งออกข้อมูล</h3>
      <p className="panel-note">
        ส่งออกข้อมูลนิสิตเก่าเป็นไฟล์ Excel สำหรับใช้งานภายใน เลือกได้ทั้งเฉพาะรุ่นหรือทั้งหมด
        <br />
        ไฟล์ส่งออกจะมี<strong>รหัสยืนยันตัวตน</strong> ปีที่เข้าศึกษา ข้อมูลศิษย์เก่าดีเด่น และรวมทุกสถานะ
        <br />
        หากต้องการไฟล์ส่งมอบให้ทีมออกแบบ (พร้อมรูปถ่ายและไฟล์สำหรับ InDesign) ให้ใช้แท็บ <strong>ส่งมอบงานออกแบบ</strong>
      </p>
      <div className="filters">
        <Field
          label="ระบุรุ่น (เว้นว่าง = ทุกรุ่น)"
          value={exportBatch}
          setValue={setExportBatch}
          placeholder="เช่น 45 หรือ 45, 46, 47"
          hint="(หลายรุ่นคั่นด้วยจุลภาค)"
          inputMode="numeric"
        />
        <label className="field"><span>สถานะ</span>
          <select value={exportStatus} onChange={(event) => setExportStatus(event.target.value)}>
            <option value="">ทุกสถานะ</option>
            {Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="field"><span>เงื่อนไขเพิ่มเติม</span>
          <select value={exportFilter} onChange={(event) => setExportFilter(event.target.value)}>
            <option value="">ทั้งหมด</option>
            <option value="nameChanged">เปลี่ยนชื่อ-สกุล</option>
            <option value="wasFaculty">เคยเป็นอาจารย์</option>
            <option value="outstanding">ศิษย์เก่าดีเด่น</option>
            <option value="withPhoto">มีรูปถ่าย</option>
            <option value="withoutPhoto">ยืนยันแล้วแต่ไม่มีรูป</option>
            <option value="withContacts">มีช่องทางติดต่อ</option>
            <option value="withEmail">มี Email</option>
          </select>
        </label>
        <button className="next compact-btn" onClick={exportExcel} disabled={progress?.phase === "exporting"}>
          <Download /> ส่งออก Excel
        </button>
      </div>
      {progress?.phase === "exporting" && <ProgressBar progress={progress} />}
      <label className="switch-row">
        <input type="checkbox" checked={includeOutreach} onChange={(event) => setIncludeOutreach(event.target.checked)} />
        <span>รวมอีเมลและเบอร์โทรที่ผู้ดูแลใช้ติดตามงาน — เป็นข้อมูลภายใน ห้ามส่งต่อให้ทีมออกแบบ</span>
      </label>

      <RestoreZone canReset={canReset} askPassword={askPassword} />
      <ResetInputZone canReset={canReset} askPassword={askPassword} />
      <DangerZone canReset={canReset} askPassword={askPassword} />
      {passwordDialog}
    </div>
  );
}

function RestoreZone({ canReset, askPassword }) {
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState("merge");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(null);

  async function restore() {
    if (!file) return;
    const modeLabel = mode === "replace" ? "ทับทั้งหมด (ลบข้อมูลเดิมทั้งหมดก่อนนำเข้า)" : "อัปเดต (เพิ่ม/อัปเดตระเบียนที่มีอยู่)";
    if (!window.confirm(`ยืนยันนำเข้าฐานข้อมูลจากไฟล์สำรอง?\n\nโหมด: ${modeLabel}\nไฟล์: ${file.name}`)) return;
    if (mode === "replace" && !window.confirm("⚠️ โหมด \"ทับทั้งหมด\" จะลบข้อมูลเดิมทั้งหมดก่อนนำเข้า\n\nยืนยันอีกครั้ง?")) return;
    let pw;
    try { pw = await askPassword(); } catch { return; }
    setBusy(true);
    setMessage("");
    setResult(null);
    setProgress({ stage: "uploading", percent: 0 });
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("mode", mode);
      body.append("confirmPassword", pw);
      const response = await fetch("/api/admin/restore", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.token}` },
        body
      });
      if (!response.ok) {
        const text = await response.text();
        let parsed;
        try { parsed = JSON.parse(text); } catch { parsed = {}; }
        throw new Error(parsed.message || "เกิดข้อผิดพลาด");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalResult = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line);
          if (msg.stage === "deleting") setProgress({ stage: "deleting", percent: 0 });
          else if (msg.stage === "deleted") setProgress({ stage: "deleted", percent: 5 });
          else if (msg.stage === "writing") setProgress({ stage: "writing", percent: Math.round((msg.written / msg.total) * 95) + 5, written: msg.written, total: msg.total });
          else if (msg.stage === "done") finalResult = msg;
        }
      }
      if (finalResult) {
        setResult(finalResult);
        setProgress(null);
        setFile(null);
      }
    } catch (error) {
      setMessage(error.message);
      setProgress(null);
    } finally {
      setBusy(false);
    }
  }

  if (!canReset) return null;

  return (
    <div className="danger-zone" style={{ borderColor: "#2e7d32" }}>
      <h3>นำเข้าฐานข้อมูลจากไฟล์สำรอง (Restore)</h3>
      <p className="panel-note">
        ใช้ไฟล์ Excel ที่ส่งออกจากระบบ (ปุ่ม &ldquo;ส่งออก Excel&rdquo; ด้านบน) เพื่อกู้คืนหรืออัปเดตฐานข้อมูล
        <br />
        <strong>อัปเดต (merge):</strong> เพิ่มระเบียนใหม่ และอัปเดตระเบียนที่มีรหัสระเบียนซ้ำ — ข้อมูลเดิมที่ไม่มีในไฟล์จะยังคงอยู่
        <br />
        <strong>ทับทั้งหมด (replace):</strong> ลบข้อมูลเดิมทั้งหมดก่อน แล้วนำเข้าจากไฟล์ใหม่ทั้งหมด
      </p>
      <div className="filters">
        <label className="field">
          <span>ไฟล์สำรอง (.xlsx)</span>
          <input type="file" accept=".xlsx,.xls" onChange={(e) => { setFile(e.target.files[0] || null); setResult(null); setMessage(""); }} />
        </label>
        <label className="field">
          <span>โหมดนำเข้า</span>
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="merge">อัปเดต (merge)</option>
            <option value="replace">ทับทั้งหมด (replace)</option>
          </select>
        </label>
        <button className="next compact-btn" disabled={busy || !file} onClick={restore}>
          {busy ? "กำลังนำเข้า…" : "นำเข้าฐานข้อมูล"}
        </button>
      </div>
      {progress && (
        <div className="progress-section">
          <div className="progress-bar-track">
            <div className="progress-bar-fill" style={{ width: `${progress.percent}%` }} />
          </div>
          <small className="progress-label">
            {progress.stage === "uploading" && "กำลังอัปโหลดไฟล์…"}
            {progress.stage === "deleting" && "กำลังลบข้อมูลเดิม…"}
            {progress.stage === "deleted" && "ลบข้อมูลเดิมเรียบร้อย กำลังเริ่มนำเข้า…"}
            {progress.stage === "writing" && `กำลังนำเข้า ${thai(progress.written)} / ${thai(progress.total)} ระเบียน (${progress.percent}%)`}
          </small>
        </div>
      )}
      {message && <p className="error-text">{message}</p>}
      {result && (
        <div className="import-result" style={{ marginTop: "0.5rem" }}>
          <p>นำเข้าสำเร็จ — โหมด: <strong>{result.mode === "replace" ? "ทับทั้งหมด" : "อัปเดต"}</strong></p>
          <ul>
            <li>แถวทั้งหมดในไฟล์: {result.totalRows}</li>
            <li>นำเข้าสำเร็จ: {result.restored} ระเบียน</li>
            {result.deleted > 0 && <li>ลบข้อมูลเดิม: {result.deleted} ระเบียน</li>}
            {result.errors > 0 && <li>ข้ามแถวที่มีปัญหา: {result.errors} แถว</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function ResetZone({ canReset, askPassword, config }) {
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState(null);

  async function reset() {
    if (!window.confirm(config.confirmMsg)) return;
    let pw;
    try { pw = await askPassword(); } catch { return; }
    setBusy(true);
    setMessage("");
    setResult(null);
    try {
      const data = await api(config.endpoint, { method: "POST", body: { confirm, confirmPassword: pw } });
      setResult(config.resultKey ? data[config.resultKey] : data);
      setConfirm("");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="danger-zone" style={config.borderColor ? { borderColor: config.borderColor } : undefined}>
      <h3>{config.title}</h3>
      <p className="panel-note">{config.description}</p>
      {canReset ? (
        <div className="filters">
          <Field label={`พิมพ์ "${config.phrase}" เพื่อยืนยัน`} value={confirm} setValue={setConfirm} placeholder={config.phrase} />
          <button className="danger-btn compact-btn" style={config.btnStyle} disabled={busy || confirm.trim() !== config.phrase} onClick={reset}>
            {config.icon} {busy ? "กำลังล้างข้อมูล…" : config.btnLabel}
          </button>
        </div>
      ) : (
        <Alert tone="warn">บัญชีของท่านไม่มีสิทธิ์ล้างข้อมูล — ทำได้เฉพาะเจ้าของระบบและผู้ดูแลระบบเท่านั้น</Alert>
      )}
      <Alert>{message}</Alert>
      {result && <Alert tone="ok">{config.successMsg(result)}</Alert>}
    </div>
  );
}

function ResetInputZone(props) {
  return <ResetZone {...props} config={{
    title: "ล้างข้อมูลที่กรอกผ่านระบบ (เริ่มใช้งานจริง)",
    description: <>
      ใช้เมื่อทดสอบระบบ (UAT) เสร็จแล้ว ต้องการเริ่มใช้งานจริงโดยเก็บฐานข้อมูลจากไฟล์ Excel ไว้
      <br /><strong>จะถูกล้าง:</strong> รูปถ่าย, ช่องทางติดต่อ, ข้อมูลประวัติ, สถานะการส่ง, ความยินยอม PDPA, สถานะการติดตาม
      <br /><strong>จะไม่ถูกล้าง:</strong> ระเบียนนิสิตเก่า (ชื่อ, นามสกุล, รุ่น, รหัสนิสิต), บัญชีผู้ใช้ระบบ, รหัสยืนยันตัวตน
      <br />การกระทำนี้ <strong>ย้อนกลับไม่ได้</strong>
    </>,
    phrase: "ล้างข้อมูลที่กรอก",
    confirmMsg: "ยืนยันล้างข้อมูลที่นิสิตเก่ากรอกเข้ามา?\n\nข้อมูลพื้นฐานจากไฟล์ Excel (ชื่อ-นามสกุล, รุ่น, รหัสนิสิต) จะยังคงอยู่\nแต่ข้อมูลที่กรอกผ่านระบบ (รูปถ่าย, ช่องทางติดต่อ, ข้อมูลประวัติ, สถานะการส่ง) จะถูกรีเซ็ต",
    endpoint: "/api/admin/reset-input",
    resultKey: "reset",
    borderColor: "#d4a843",
    btnStyle: { background: "#b8860b", borderColor: "#b8860b" },
    icon: <RotateCcw />,
    btnLabel: "ล้างข้อมูลที่กรอก",
    successMsg: (r) => <>ล้างข้อมูลที่กรอกเรียบร้อยแล้ว — รีเซ็ตระเบียน {thai(r.alumni)} รายการ, ข้อมูลที่ส่งเข้ามา {thai(r.submissions)} รายการ, รูปภาพ {thai(r.photos)} ไฟล์ — ระบบพร้อมเริ่มใช้งานจริงจากฐานข้อมูล Excel</>
  }} />;
}

function DangerZone(props) {
  return <ResetZone {...props} config={{
    title: "ล้างข้อมูลทั้งหมด",
    description: <>
      ใช้เมื่อทดสอบระบบเสร็จแล้วและต้องการเริ่มใช้งานจริงจากฐานข้อมูลว่าง
      <br /><strong>จะถูกลบ:</strong> ระเบียนนิสิตเก่า ข้อมูลที่นิสิตเก่าส่งเข้ามา ประวัติการนำเข้า และรูปภาพทั้งหมดใน Storage
      <br /><strong>จะไม่ถูกลบ:</strong> บัญชีผู้ใช้ระบบ การตั้งค่า และบันทึกการใช้งาน
      <br />การกระทำนี้ <strong>ย้อนกลับไม่ได้</strong> และทำได้เฉพาะเจ้าของระบบเท่านั้น
    </>,
    phrase: "ล้างข้อมูลทั้งหมด",
    confirmMsg: "ยืนยันล้างข้อมูลนิสิตเก่าทั้งหมด?\n\nการกระทำนี้ย้อนกลับไม่ได้ และจะลบระเบียนนิสิตเก่า ข้อมูลที่ส่งเข้ามา ประวัติการนำเข้า และรูปภาพทั้งหมด",
    endpoint: "/api/admin/reset",
    resultKey: "deleted",
    icon: <Trash2 />,
    btnLabel: "ล้างข้อมูลทั้งหมด",
    successMsg: (r) => <>ล้างข้อมูลเรียบร้อยแล้ว — ระเบียนนิสิตเก่า {thai(r.alumni)} รายการ, ข้อมูลที่ส่งเข้ามา {thai(r.submissions)} รายการ, ประวัติการนำเข้า {thai(r.importJobs)} รายการ, รูปภาพ {thai(r.photos)} ไฟล์ — ระบบพร้อมเริ่มใช้งานจริงแล้ว</>
  }} />;
}

const PROGRESS_LABELS = {
  reading: "กำลังอ่านและตรวจสอบไฟล์…",
  writing: "กำลังบันทึกลงฐานข้อมูล",
  finishing: "กำลังบันทึกประวัติการนำเข้า…",
  done: "นำเข้าเสร็จสมบูรณ์",
  failed: "การนำเข้าหยุดกลางคัน",
  exporting: "กำลังส่งออกข้อมูล…"
};

function ProgressBar({ progress }) {
  if (!progress) return null;
  const { phase, percent, done, total } = progress;
  const indeterminate = phase === "reading" || phase === "finishing" || phase === "exporting";

  return (
    <div className={`progress-panel phase-${phase}`}>
      <div className="progress-head">
        <strong>{PROGRESS_LABELS[phase]}</strong>
        {phase === "writing" && <span>{thai(done)} / {thai(total)} รายการ ({percent}%)</span>}
        {phase === "done" && <span>{thai(total)} รายการ</span>}
        {phase === "failed" && <span>บันทึกแล้ว {thai(done)} จาก {thai(total)} รายการ</span>}
      </div>
      <div className="progress-track" role="progressbar" aria-valuenow={indeterminate ? undefined : percent} aria-valuemin="0" aria-valuemax="100">
        <div className={indeterminate ? "progress-fill indeterminate" : "progress-fill"} style={indeterminate ? undefined : { width: `${percent}%` }} />
      </div>
      {phase === "writing" && <small>กรุณาอย่าปิดหน้านี้จนกว่าจะเสร็จ — หากหลุดกลางคัน ข้อมูลที่บันทึกไปแล้วจะยังอยู่ และกดนำเข้าซ้ำได้</small>}
    </div>
  );
}

function ImportReport({ job, title, tone }) {
  return (
    <div className={`import-report ${tone === "ok" ? "ok" : ""}`}>
      <h4>{title}</h4>
      <div className="stat-cards small">
        <div><span>แถวทั้งหมด</span><strong>{job.totalRows}</strong></div>
        <div><span>ใช้งานได้</span><strong>{job.validRows}</strong></div>
        <div><span>เพิ่มใหม่</span><strong>{job.inserted}</strong></div>
        <div><span>อัปเดต</span><strong>{job.updated}</strong></div>
        <div><span>ข้าม</span><strong>{job.skipped}</strong></div>
      </div>
      <p className="panel-note">คอลัมน์ที่อ่านได้: {job.headers?.join(", ")}</p>
      {job.errors?.length > 0 && (
        <details>
          <summary>ดูแถวที่ข้าม ({job.errors.length})</summary>
          <ul className="error-list">
            {job.errors.map((item) => <li key={item.rowNumber}>แถวที่ {item.rowNumber}: {item.errors.join(", ")}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

/* --------------------- ส่งมอบงานออกแบบ (design handoff) ------------------- */

function HandoffPanel({ user }) {
  const scoped = user.batchScope?.length ? user.batchScope.join(", ") : "";
  const [batchInput, setBatchInput] = useState(scoped);
  const [applied, setApplied] = useState(scoped);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [zipProgress, setZipProgress] = useState(null);

  const { loading, data, error, reload } = useAsync(
    () => api(`/api/admin/handoff/summary${applied.trim() ? `?batch=${encodeURIComponent(applied.trim())}` : ""}`),
    [applied]
  );

  const query = applied.trim() ? `?batch=${encodeURIComponent(applied.trim())}` : "";
  const mb = (bytes) => `${(Number(bytes || 0) / 1024 / 1024).toFixed(1)} MB`;

  async function grab(path, filename) {
    setBusy(true);
    setMessage("");
    try {
      await download(path, filename);
    } catch (downloadError) {
      setMessage(downloadError.message);
    } finally {
      setBusy(false);
    }
  }

  /** Download every batch archive one after another — never one huge response. */
  async function grabAllPhotos() {
    const batches = (data?.batches || []).filter((item) => item.photos > 0);
    if (!batches.length) return setMessage("ยังไม่มีรูปถ่ายให้ดาวน์โหลด");
    setBusy(true);
    setMessage("");
    try {
      for (const [index, item] of batches.entries()) {
        setZipProgress({ done: index, total: batches.length, batch: item.batch });
        await download(`/api/admin/handoff/photos.zip?batch=${item.batch}`, `yearbook-2569-photos-batch-${item.batch}.zip`);
      }
      setZipProgress({ done: batches.length, total: batches.length });
      setMessage(`ดาวน์โหลดรูปครบทั้ง ${batches.length} รุ่นแล้ว`);
    } catch (downloadError) {
      setMessage(`หยุดกลางคัน: ${downloadError.message} — กดดาวน์โหลดรุ่นที่เหลือทีละรุ่นได้`);
    } finally {
      setBusy(false);
    }
  }

  const totals = data?.totals;

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>ส่งมอบงานให้ทีมออกแบบ</h3>
        <button className="ghost" onClick={reload}><RefreshCw /> รีเฟรช</button>
      </div>
      <p className="panel-note">
        ชุดส่งมอบมีเฉพาะผู้ที่ <strong>ผ่านการตรวจสอบและอนุมัติแล้ว</strong> เท่านั้น — คนที่ยังไม่อนุมัติจะไม่ถูกรวม
        <br />
        ชื่อไฟล์รูปตรงกับคอลัมน์ <strong>ไฟล์รูป</strong> ในไฟล์ข้อมูล ทีมออกแบบจึงวางรูปอัตโนมัติด้วย InDesign Data Merge ได้เลย ไม่ต้องจับคู่เอง
      </p>

      <form className="filters" onSubmit={(event) => { event.preventDefault(); setApplied(batchInput); }}>
        <Field
          label="เลือกรุ่น (เว้นว่าง = ทุกรุ่น)"
          value={batchInput}
          setValue={setBatchInput}
          placeholder="เช่น 45, 46, 47"
          hint="(หลายรุ่นคั่นด้วยจุลภาค)"
        />
        <button className="next compact-btn">ใช้เงื่อนไขนี้</button>
      </form>

      <Alert>{message || error}</Alert>

      {loading ? <p className="console-loading">กำลังรวบรวมข้อมูล…</p> : (
        <>
          <h4>สถานะการอนุมัติรายรุ่น</h4>
          <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>รุ่น</th><th>ทั้งหมด</th><th>กรอกข้อมูลแล้ว</th><th>อนุมัติแล้ว</th><th>ความคืบหน้า</th><th>สถานะ</th></tr>
            </thead>
            <tbody>
              {(data?.batches || []).map((item) => {
                const pct = item.totalInBatch ? Math.round((item.approvedInBatch / item.totalInBatch) * 100) : 0;
                const ready = item.approvedInBatch > 0 && item.approvedInBatch === item.totalInBatch;
                return (
                  <tr key={`approval-${item.batch}`}>
                    <td>รุ่น {item.batch}</td>
                    <td>{thai(item.totalInBatch)}</td>
                    <td>{thai(item.submittedInBatch)}</td>
                    <td>{thai(item.approvedInBatch)}</td>
                    <td>
                      <div className="progress-track" style={{ height: "8px", marginBottom: 0 }}>
                        <div className="progress-fill" style={{ width: `${pct}%`, backgroundColor: ready ? "var(--color-success)" : undefined }} />
                      </div>
                      <small>{pct}%</small>
                    </td>
                    <td>{ready ? <span className="badge badge-approved">พร้อมส่งมอบ</span> : <span className="badge badge-pending">รออนุมัติ</span>}</td>
                  </tr>
                );
              })}
              {!data?.batches?.length && <tr><td colSpan="6" className="empty">ยังไม่มีข้อมูล</td></tr>}
            </tbody>
          </table>
          </div>

          <h4>สรุปชุดส่งมอบ (เฉพาะที่อนุมัติแล้ว)</h4>
          <div className="stat-cards">
            <div><span>อนุมัติแล้ว</span><strong>{thai(totals?.people)}</strong></div>
            <div><span>ส่งรูปถ่ายแล้ว</span><strong>{thai(totals?.photos)}</strong></div>
            <div><span>ใช้ภาพคณะแทน</span><strong>{thai(totals?.placeholders)}</strong></div>
            <div><span>ขนาดรูปรวม</span><strong>{mb(totals?.bytes)}</strong></div>
          </div>

          <h4>ขั้นที่ 1 — ไฟล์ข้อมูล</h4>
          <div className="button-row">
            <button className="next compact-btn" disabled={busy || !totals?.people} onClick={() => grab(`/api/admin/handoff/data.xlsx${query}`, "ข้อมูลนิสิตเก่า.xlsx")}>
              <Download /> ไฟล์ข้อมูล (Excel)
            </button>
            <button className="ghost" disabled={busy || !totals?.people} onClick={() => grab(`/api/admin/handoff/data-merge.csv${query}`, "data-merge.csv")}>
              <Download /> data-merge.csv (สำหรับ InDesign)
            </button>
            <button className="ghost" disabled={busy} onClick={() => grab(`/api/admin/handoff/readme.txt${query}`, "อ่านก่อน-README.txt")}>
              <FileText /> คู่มือสำหรับทีมออกแบบ
            </button>
          </div>

          <h4>ขั้นที่ 2 — รูปถ่าย (แยกตามรุ่น)</h4>
          <p className="panel-note">
            แยกเป็นไฟล์ละรุ่นโดยตั้งใจ เพราะรูปทั้งหมดรวมกันมีขนาดหลายกิกะไบต์ ซึ่งใหญ่เกินกว่าจะดาวน์โหลดในครั้งเดียวได้อย่างมั่นคง
            <br />
            แตกไฟล์ ZIP ของทุกรุ่นลงในโฟลเดอร์เดียวกัน โครงสร้าง <code>photos/batch-NN/</code> จะรวมกันเองอัตโนมัติ
          </p>
          <div className="button-row">
            <button className="next compact-btn" disabled={busy || !totals?.photos} onClick={grabAllPhotos}>
              <Download /> ดาวน์โหลดรูปทุกรุ่นเรียงต่อกัน
            </button>
          </div>
          {zipProgress && (
            <div className="progress-panel">
              <div className="progress-head">
                <strong>{zipProgress.done >= zipProgress.total ? "ดาวน์โหลดรูปครบแล้ว" : `กำลังดาวน์โหลดรูปรุ่น ${zipProgress.batch}`}</strong>
                <span>{zipProgress.done} / {zipProgress.total} รุ่น</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.round((zipProgress.done / zipProgress.total) * 100)}%` }} />
              </div>
            </div>
          )}

          <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>รุ่น</th><th>ยืนยันแล้ว</th><th>มีรูป</th><th>ใช้ภาพคณะ</th><th>ขนาดรูป</th><th>ดาวน์โหลด</th></tr>
            </thead>
            <tbody>
              {(data?.batches || []).map((item) => (
                <tr key={item.batch}>
                  <td>รุ่น {item.batch}</td>
                  <td>{thai(item.people)}</td>
                  <td>{thai(item.photos)}</td>
                  <td>{item.placeholders ? <span className="warn-count">{thai(item.placeholders)}</span> : "—"}</td>
                  <td>{item.photos ? mb(item.bytes) : "—"}</td>
                  <td>
                    <button
                      className="row-download"
                      disabled={busy || !item.photos}
                      onClick={() => grab(`/api/admin/handoff/photos.zip?batch=${item.batch}`, `yearbook-2569-photos-batch-${item.batch}.zip`)}
                    >
                      <Download /> รูปรุ่น {item.batch}
                    </button>
                  </td>
                </tr>
              ))}
              {!data?.batches?.length && <tr><td colSpan="6" className="empty">ยังไม่มีผู้ยืนยันลงหนังสือ</td></tr>}
            </tbody>
          </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------ user manager ------------------------------ */

function UserManager({ user }) {
  const { loading, data, error, reload } = useAsync(() => api("/api/admin/users"));
  const [form, setForm] = useState({ username: "", displayName: "", email: "", phone: "", role: "staff", batchScope: "", alumniId: "", password: "" });
  const [message, setMessage] = useState("");
  const [credential, setCredential] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);

  const [searchUser, setSearchUser] = useState("");
  const [sortBy, setSortBy] = useState("username");
  const [sortDir, setSortDir] = useState("asc");
  const assignableRoles = Object.keys(ROLE_LABELS).filter((role) => role !== "owner" && (user.role === "owner" || role !== "admin"));

  function toggleSort(field) {
    if (sortBy === field) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortBy(field); setSortDir("asc"); }
  }
  function sortedUsers(users) {
    const list = [...users];
    const dir = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (sortBy === "batch") {
        const ab = (a.batchScope || [])[0] || 9999;
        const bb = (b.batchScope || [])[0] || 9999;
        return (ab - bb) * dir;
      }
      if (sortBy === "role") return (String(a.role).localeCompare(String(b.role))) * dir;
      return String(a.username).localeCompare(String(b.username)) * dir;
    });
    return list;
  }
  const sortArrow = (field) => sortBy === field ? (sortDir === "asc" ? " ▲" : " ▼") : "";

  function beginEdit(item) {
    setMessage("");
    setCredential(null);
    setEditing({
      uid: item.uid,
      username: item.username,
      displayName: item.displayName || "",
      email: item.email || "",
      phone: item.phone || "",
      role: item.role,
      batchScope: (item.batchScope || []).join(", "),
      alumniId: (item.alumniId || "").replace(/^s-/, "")
    });
  }

  async function saveEdit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await api(`/api/admin/users/${editing.uid}`, {
        method: "PATCH",
        body: {
          displayName: editing.displayName,
          email: editing.email,
          phone: editing.phone,
          role: editing.role,
          batchScope: editing.role === "staff" ? editing.batchScope.split(/[,\s]+/).filter(Boolean) : null,
          alumniId: ["staff", "alumni"].includes(editing.role) && editing.alumniId ? `s-${editing.alumniId.replace(/^s-/, "")}` : ""
        }
      });
      setEditing(null);
      reload();
    } catch (saveError) {
      setMessage(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setCredential(null);
    try {
      const payload = {
        username: form.username,
        displayName: form.displayName,
        email: form.email,
        phone: form.phone,
        role: form.role,
        batchScope: form.role === "staff" ? form.batchScope.split(/[,\s]+/).filter(Boolean) : null,
        alumniId: ["staff", "alumni"].includes(form.role) && form.alumniId ? `s-${form.alumniId.replace(/^s-/, "")}` : null
      };
      if (form.password) payload.password = form.password;
      const data = await api("/api/admin/users", { method: "POST", body: payload });
      setCredential({ username: data.user.username, password: data.initialPassword });
      setForm({ username: "", displayName: "", email: "", phone: "", role: "staff", batchScope: "", alumniId: "", password: "" });
      reload();
    } catch (createError) {
      setMessage(createError.message);
    } finally {
      setBusy(false);
    }
  }

  async function act(target, action) {
    setMessage("");
    setCredential(null);
    try {
      if (action === "reset") {
        const data = await api(`/api/admin/users/${target.uid}/reset-password`, { method: "POST" });
        setCredential({ username: target.username, password: data.temporaryPassword });
      } else if (action === "delete") {
        if (!window.confirm(`ยืนยันลบบัญชี ${target.username}?`)) return;
        await api(`/api/admin/users/${target.uid}`, { method: "DELETE" });
      } else {
        await api(`/api/admin/users/${target.uid}`, { method: "PATCH", body: { status: target.status === "active" ? "suspended" : "active" } });
      }
      reload();
    } catch (actionError) {
      setMessage(actionError.message);
    }
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>ผู้ใช้งานระบบ</h3>
        <button className="ghost" onClick={reload}><RefreshCw /> รีเฟรช</button>
      </div>

      <form className="user-form" onSubmit={create}>
        <h4>สร้างบัญชีใหม่</h4>
        <div className="form-grid">
          <Field label="ชื่อผู้ใช้" value={form.username} setValue={(value) => setForm({ ...form, username: value })} placeholder="เช่น somchai.admin" />
          <Field label="ชื่อที่แสดง" value={form.displayName} setValue={(value) => setForm({ ...form, displayName: value })} />
          <Field label="อีเมล (ไม่บังคับ)" value={form.email} setValue={(value) => setForm({ ...form, email: value })} type="email" />
          <label className="field"><span>บทบาท</span>
            <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
              {assignableRoles.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
            </select>
          </label>
          {form.role === "staff" && (
            <>
              <Field label="รุ่นที่ดูแล" value={form.batchScope} setValue={(value) => setForm({ ...form, batchScope: value })} placeholder="เช่น 45, 46" hint="(คั่นด้วยเครื่องหมายจุลภาค)" />
              <Field
                label="เบอร์ติดต่อ"
                value={form.phone}
                setValue={(value) => setForm({ ...form, phone: value })}
                placeholder="081-234-5678"
                hint="(แสดงให้นิสิตเก่าเห็นเมื่อปิดรับข้อมูล)"
                inputMode="tel"
              />
            </>
          )}
          {["staff", "alumni"].includes(form.role) && (
            <Field
              label="รหัสนิสิต"
              value={form.alumniId}
              setValue={(value) => setForm({ ...form, alumniId: value })}
              placeholder="เช่น 2834000001"
              hint={form.role === "staff" ? "(ไม่บังคับ — ผูกเพื่อให้แสดงชื่อจริงในทะเบียน)" : "(บังคับสำหรับบัญชีนิสิตเก่า)"}
            />
          )}
          <Field label="รหัสผ่านเริ่มต้น" value={form.password} setValue={(value) => setForm({ ...form, password: value })} placeholder="เว้นว่างเพื่อให้ระบบสุ่มให้" />
        </div>
        <button className="next compact-btn" disabled={busy || !form.username}><UserPlus /> สร้างบัญชี</button>
      </form>

      {editing && (
        <form className="user-form editing" onSubmit={saveEdit}>
          <h4>แก้ไขบัญชี {editing.username}</h4>
          <p className="form-note">
            ใช้เปลี่ยนตัวแทนรุ่นได้โดยไม่ต้องสร้างบัญชีใหม่ — ย้ายรุ่นที่ดูแลไปให้บัญชีอื่น
            หรือผูกบัญชีเดิมกับนิสิตเก่าคนใหม่พร้อมเปลี่ยนเบอร์ติดต่อ
          </p>
          <div className="form-grid">
            <Field label="ชื่อที่แสดง" value={editing.displayName} setValue={(value) => setEditing({ ...editing, displayName: value })} />
            <Field label="อีเมล (ไม่บังคับ)" value={editing.email} setValue={(value) => setEditing({ ...editing, email: value })} type="email" />
            <label className="field"><span>บทบาท</span>
              <select value={editing.role} onChange={(event) => setEditing({ ...editing, role: event.target.value })}>
                {assignableRoles.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
              </select>
            </label>
            {editing.role === "staff" && (
              <>
                <Field label="รุ่นที่ดูแล" value={editing.batchScope} setValue={(value) => setEditing({ ...editing, batchScope: value })} placeholder="เช่น 45, 46" hint="(คั่นด้วยเครื่องหมายจุลภาค)" />
                <Field
                  label="เบอร์ติดต่อ"
                  value={editing.phone}
                  setValue={(value) => setEditing({ ...editing, phone: value })}
                  placeholder="081-234-5678"
                  hint="(แสดงให้นิสิตเก่าเห็นเมื่อปิดรับข้อมูล)"
                  inputMode="tel"
                />
              </>
            )}
            {["staff", "alumni"].includes(editing.role) && (
              <Field
                label="รหัสนิสิต"
                value={editing.alumniId}
                setValue={(value) => setEditing({ ...editing, alumniId: value })}
                placeholder="เช่น 2834000001"
                hint="(เว้นว่างเพื่อยกเลิกการผูก)"
              />
            )}
          </div>
          <div className="row-actions">
            <button className="next compact-btn" disabled={busy}><Save /> บันทึกการแก้ไข</button>
            <button type="button" className="ghost" onClick={() => setEditing(null)}>ยกเลิก</button>
          </div>
          <p className="form-note">
            การเปลี่ยนบทบาทจะบังคับให้บัญชีนั้นเข้าสู่ระบบใหม่ทันที เพื่อไม่ให้สิทธิ์เดิมค้างอยู่
          </p>
        </form>
      )}

      <Alert>{message || error}</Alert>
      {credential && (
        <div className="credential-box">
          <strong>รหัสผ่านชั่วคราวของ {credential.username}</strong>
          <code>{credential.password || "(ใช้รหัสผ่านที่ท่านกำหนดเอง)"}</code>
          <small>แสดงเพียงครั้งเดียวเท่านั้น กรุณาคัดลอกและส่งให้เจ้าของบัญชีผ่านช่องทางที่ปลอดภัย ระบบจะบังคับให้เปลี่ยนรหัสผ่านเมื่อเข้าใช้งานครั้งแรก</small>
        </div>
      )}

      <div style={{ marginBottom: "0.75rem" }}>
        <input
          type="text"
          placeholder="ค้นหาชื่อผู้ใช้ หรือชื่อที่แสดง…"
          value={searchUser}
          onChange={(e) => setSearchUser(e.target.value)}
          style={{ padding: "0.5rem 0.75rem", width: "300px", borderRadius: "6px", border: "1px solid #ccc" }}
        />
      </div>

      {loading ? <p className="console-loading">กำลังโหลด…</p> : (
        <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <th className="sortable" onClick={() => toggleSort("username")}>ชื่อผู้ใช้{sortArrow("username")}</th>
            <th>ชื่อที่แสดง</th>
            <th className="sortable" onClick={() => toggleSort("role")}>บทบาท{sortArrow("role")}</th>
            <th className="sortable" onClick={() => toggleSort("batch")}>รุ่นที่ดูแล{sortArrow("batch")}</th>
            <th>ผูกกับนิสิตเก่า</th><th>เบอร์ติดต่อ</th><th>สถานะ</th><th>เข้าใช้ล่าสุด</th><th>จัดการ</th>
          </tr></thead>
          <tbody>
            {sortedUsers((data?.users || []).filter((u) => {
              if (!searchUser.trim()) return true;
              const q = searchUser.trim().toLowerCase();
              return (u.username || "").toLowerCase().includes(q) || (u.displayName || "").toLowerCase().includes(q);
            })).map((item) => (
              <tr key={item.uid}>
                <td>{item.username}{item.mustChangePassword && <small className="pending-flag"> ยังไม่ตั้งรหัสผ่าน</small>}</td>
                <td>{item.displayName}</td>
                <td><span className={`role-chip role-${item.role}`}>{item.roleLabel}</span></td>
                <td>{item.batchScope?.join(", ") || "ทั้งระบบ"}</td>
                <td>
                  {item.alumniName || (item.alumniId ? <span className="link-broken">ไม่พบระเบียน</span> : "—")}
                  {item.alumniId && <><br /><small>{item.alumniId}</small></>}
                </td>
                <td>{item.phone || "—"}</td>
                <td>{item.status === "active" ? "ใช้งาน" : "ระงับ"}</td>
                <td>{item.lastLoginAt ? formatTime(item.lastLoginAt) : "—"}</td>
                <td className="row-actions">
                  {item.uid !== user.uid && item.role !== "owner" && (
                    <>
                      <button onClick={() => beginEdit(item)}><Pencil /> แก้ไข</button>
                      <button onClick={() => act(item, "reset")}><KeyRound /> รีเซ็ตรหัส</button>
                      <button onClick={() => act(item, "toggle")}>{item.status === "active" ? "ระงับ" : "เปิดใช้"}</button>
                      <button className="danger" onClick={() => act(item, "delete")}><Trash2 /> ลบ</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- settings -------------------------------- */

function SettingsPanel() {
  const { loading, data, error, reload } = useAsync(() => api("/api/admin/settings"));
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState("");

  useEffect(() => { if (data?.settings) setDraft(data.settings); }, [data]);

  async function save(event) {
    event.preventDefault();
    setMessage("");
    try {
      await api("/api/admin/settings", { method: "PUT", body: draft });
      setMessage("บันทึกการตั้งค่าแล้ว");
      reload();
    } catch (saveError) {
      setMessage(saveError.message);
    }
  }

  if (loading || !draft) return <p className="console-loading">กำลังโหลด…</p>;

  const fuOpts = draft.followUpOptions?.length
    ? draft.followUpOptions
    : Object.entries(FOLLOW_UP_LABELS).map(([key, label]) => ({ key, label }));

  function setFollowUpOpts(opts) {
    setDraft({ ...draft, followUpOptions: opts });
  }

  return (
    <div className="panel">
      <h3>ตั้งค่าระบบ</h3>
      <p className="panel-note">
        <strong>รุ่นสูงสุด</strong> คือรุ่นล่าสุดที่สมาคมมี ใช้เป็นเพดานตรวจสอบทุกจุดที่มีการกรอกรุ่น —
        หน้าค้นหาของนิสิตเก่า ตัวกรองรายชื่อ การนำเข้า Excel และการกำหนดรุ่นที่ตัวแทนรุ่นดูแล
        <br />
        ตั้งให้ตรงกับความจริงเพื่อกันการพิมพ์ผิด เช่น พิมพ์ 85 แทน 58 จะถูกปฏิเสธทันทีแทนที่จะสร้างรุ่นที่ไม่มีอยู่จริง
      </p>
      <Alert>{error}</Alert>
      {message && <Alert tone="ok">{message}</Alert>}
      <form onSubmit={save}>
        <label className="switch-row">
          <input type="checkbox" checked={draft.submissionOpen} onChange={(event) => setDraft({ ...draft, submissionOpen: event.target.checked })} />
          <span>เปิดรับข้อมูลจากนิสิตเก่า</span>
        </label>
        <div className="form-grid">
          <Field label="ข้อความเมื่อปิดรับข้อมูล" value={draft.closedMessage} setValue={(value) => setDraft({ ...draft, closedMessage: value })} />
          <Field label="ชื่อหนังสือ" value={draft.bookTitle} setValue={(value) => setDraft({ ...draft, bookTitle: value })} />
          <Field
            label="รุ่นสูงสุด"
            value={String(draft.maxBatch)}
            setValue={(value) => setDraft({ ...draft, maxBatch: Number(value.replace(/\D/g, "")) || 88 })}
            hint="(รุ่นล่าสุดของสมาคม — ใช้ตรวจทุกจุดที่กรอกรุ่น)"
            inputMode="numeric"
          />
          <Field label="เวอร์ชันคำยินยอม PDPA" value={draft.pdpaVersion} setValue={(value) => setDraft({ ...draft, pdpaVersion: value })} hint="(เปลี่ยนเมื่อแก้ข้อความคำยินยอม)" />
        </div>

        <h4 style={{ marginTop: "1.5rem" }}>ตัวเลือกสถานะติดตาม</h4>
        <p className="panel-note">กำหนดตัวเลือกที่แสดงในคอลัมน์ "สถานะติดตาม" ของตารางรายชื่อนิสิตเก่า</p>
        <div className="follow-up-options-editor">
          {fuOpts.map((opt, i) => (
            <div key={i} className="follow-up-option-row">
              <input
                className="fu-key"
                value={opt.key}
                onChange={(e) => { const next = [...fuOpts]; next[i] = { ...next[i], key: e.target.value.replace(/\s/g, "") }; setFollowUpOpts(next); }}
                placeholder="key (ภาษาอังกฤษ)"
              />
              <input
                className="fu-label"
                value={opt.label}
                onChange={(e) => { const next = [...fuOpts]; next[i] = { ...next[i], label: e.target.value }; setFollowUpOpts(next); }}
                placeholder="ชื่อที่แสดง"
              />
              <button type="button" className="ghost danger-ghost" onClick={() => { const next = fuOpts.filter((_, j) => j !== i); setFollowUpOpts(next); }} title="ลบ"><Trash2 /></button>
            </div>
          ))}
          <button type="button" className="ghost" onClick={() => setFollowUpOpts([...fuOpts, { key: "", label: "" }])}>+ เพิ่มตัวเลือก</button>
        </div>

        <button className="next compact-btn">บันทึกการตั้งค่า</button>
      </form>

    </div>
  );
}

/* ------------------------------- audit log -------------------------------- */

const ACTION_LABELS = {
  "alumni.import": "นำเข้าข้อมูล",
  "alumni.import.prepare": "ตรวจสอบไฟล์",
  "alumni.submit": "ส่งข้อมูล",
  "alumni.update": "แก้ไขข้อมูล (admin)",
  "alumni.followUp": "อัปเดตสถานะติดตาม",
  "users.create": "สร้างบัญชีผู้ใช้",
  "users.update": "แก้ไขบัญชีผู้ใช้",
  "users.delete": "ลบบัญชีผู้ใช้",
  "users.resetPassword": "รีเซ็ตรหัสผ่าน",
  "auth.login": "เข้าสู่ระบบ",
  "auth.login.success": "เข้าสู่ระบบสำเร็จ",
  "auth.login.failed": "เข้าสู่ระบบล้มเหลว",
  "auth.changePassword": "เปลี่ยนรหัสผ่าน",
  "data.reset": "ล้างข้อมูลทั้งหมด",
  "alumni.delete": "ลบระเบียน",
  "data.resetInput": "ล้างข้อมูลที่กรอก",
  "data.restore": "นำเข้าจากไฟล์สำรอง",
  "settings.update": "อัปเดตการตั้งค่า",
  "alumni.regenerateCodes": "สร้างรหัสยืนยันใหม่",
  "alumni.export": "ส่งออก Excel",
  "public.verify.success": "นิสิตยืนยันตัวตน",
  "public.verify.failed": "ยืนยันตัวตนล้มเหลว",
  "public.draft": "นิสิตบันทึกฉบับร่าง",
  "public.submit": "นิสิตส่งข้อมูล",
  "public.decline": "นิสิตแจ้งไม่ประสงค์",
};

const FIELD_LABELS = {
  currentFirstName: "ชื่อในหนังสือ", currentLastName: "นามสกุลในหนังสือ",
  legalFirstName: "ชื่อสมัยเรียน", legalLastName: "นามสกุลสมัยเรียน",
  reportedStudentId: "รหัสนิสิต", reportedEntryYear: "ปีเข้าศึกษา",
  wasFaculty: "อาจารย์", facultyTitle: "ตำแหน่งวิชาการ",
  outstandingAlumni: "ศิษย์เก่าดีเด่น", outstandingYear: "ปีที่ได้รับ",
  contacts: "ช่องทางติดต่อ", photo: "รูปภาพ", dataEnteredBy: "ผู้กรอกข้อมูล",
};
function formatChangedFields(changed) {
  if (!changed?.length) return "";
  return changed.map((f) => FIELD_LABELS[f] || f).join(", ");
}

const USER_FIELD_LABELS = {
  displayName: "ชื่อที่แสดง", role: "บทบาท", batchScope: "รุ่นที่ดูแล",
  email: "อีเมล", phone: "เบอร์ติดต่อ", status: "สถานะ", alumniId: "ผูกกับนิสิตเก่า"
};

function describeAudit(log) {
  const m = log.meta || {};
  const nameTag = m.name ? `${m.name}${m.batch ? ` (รุ่น ${m.batch})` : ""}` : "";
  switch (log.action) {
    case "alumni.import":
      return `นำเข้าไฟล์ ${m.filename || "—"}: ${thai(m.inserted)} รายการใหม่, ${thai(m.updated)} อัปเดต${m.skipped ? `, ข้าม ${m.skipped}` : ""}`;
    case "alumni.import.prepare":
      return `ตรวจสอบไฟล์ ${m.filename || "—"}: ${thai(m.totalRows)} แถว, ผ่าน ${thai(m.validRows)}${m.skipped ? `, ข้าม ${m.skipped}` : ""}`;
    case "alumni.submit":
      return `ส่งข้อมูลหนังสืออนุสรณ์${m.status === "declined" ? " (แจ้งไม่ประสงค์)" : ""}`;
    case "alumni.followUp":
      return `อัปเดตสถานะ: ${m.state || "—"}`;
    case "users.create":
      return `สร้างบัญชี ${m.username || ""}${m.role ? ` (${m.role})` : ""}`;
    case "users.update": {
      const who = m.username ? `@${m.username}` : "";
      if (m.changes && Object.keys(m.changes).length) {
        const detail = Object.entries(m.changes).map(([k, v]) => `${USER_FIELD_LABELS[k] || k}: "${v.from || "—"}" → "${v.to || "—"}"`).join(", ");
        return `${who} — ${detail}`;
      }
      return `${who}${m.fields?.length ? ` — แก้ไข: ${m.fields.map((f) => USER_FIELD_LABELS[f] || f).join(", ")}` : ""}`;
    }
    case "users.delete":
      return `ลบบัญชี ${m.username || ""}`;
    case "users.resetPassword":
      return m.username ? `@${m.username}` : "—";
    case "alumni.delete":
      return `ลบระเบียน ${m.name || "—"} รุ่น ${m.batch || "—"}${m.studentId ? ` (${m.studentId})` : ""}`;
    case "alumni.update":
      return `${nameTag}${m.fields?.length ? ` — แก้ไข: ${m.fields.filter((f) => !["updatedAt", "updatedBy", "reviewedBy", "dataEnteredBy"].includes(f)).map((f) => FIELD_LABELS[f] || f).join(", ")}` : ""}`;
    case "data.reset":
      return `ล้างข้อมูล: ${thai(m.alumni)} ระเบียน, ${thai(m.photos)} รูป`;
    case "data.resetInput":
      return `ล้างข้อมูลที่กรอก: ${thai(m.alumni)} ระเบียน, ${thai(m.photos)} รูป`;
    case "data.restore":
      return `${m.mode === "replace" ? "ทับทั้งหมด" : "อัปเดต"}: ${thai(m.restored)} ระเบียน${m.deleted ? `, ลบเดิม ${m.deleted}` : ""}`;
    case "alumni.export":
      return `${thai(m.count)} ระเบียน`;
    case "public.verify.success":
      return nameTag || "—";
    case "public.verify.failed":
      return `รหัส: ${log.targetId || "—"}`;
    case "public.draft":
    case "public.submit": {
      const changed = formatChangedFields(m.changed);
      return `${nameTag}${changed ? ` — แก้ไข: ${changed}` : ""}`;
    }
    case "public.decline":
      return nameTag || "—";
    case "auth.login.failed":
      return m.reason || "—";
    default:
      return Object.keys(m).length ? JSON.stringify(m) : "—";
  }
}

function AuditLog() {
  const { loading, data, error, reload } = useAsync(() => api("/api/admin/audit?limit=150"));
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>บันทึกการใช้งาน</h3>
        <button className="ghost" onClick={reload}><RefreshCw /> รีเฟรช</button>
      </div>
      <p className="panel-note">บันทึกเก็บเฉพาะรหัสอ้างอิงและค่าแฮชของหมายเลข IP ไม่มีข้อมูลส่วนบุคคล</p>
      <Alert>{error}</Alert>
      {loading ? <p className="console-loading">กำลังโหลด…</p> : (
        <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>เวลา</th><th>ผู้ทำรายการ</th><th>การกระทำ</th><th>รายละเอียด</th></tr></thead>
          <tbody>
            {(data?.logs || []).map((log) => (
              <tr key={log.id}>
                <td>{formatTime(log.at)}</td>
                <td>{log.actorUsername || "—"}</td>
                <td>{ACTION_LABELS[log.action] || log.action}</td>
                <td className="meta-cell">{describeAudit(log)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}


