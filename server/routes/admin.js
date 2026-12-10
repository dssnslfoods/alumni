import express from "express";
import { readFile } from "node:fs/promises";
import { config } from "../lib/env.js";
import { generatePassword, generateVerificationCode } from "../lib/crypto.js";
import { badRequest, forbidden, notFound, route } from "../lib/http.js";
import { audit } from "../lib/audit.js";
import { multipartBody } from "../lib/multipart.js";
import { bulkSet, countDocs, deleteAllDocs, deleteDoc, deleteDocsByQuery, listDocs } from "../lib/db.js";
import { assertBatchAccess, loadUser, requireAuth, requireFreshPassword, requirePasswordConfirm, requirePermission } from "../middleware/auth.js";
import {
  ROLES,
  assertCanManage,
  can,
  createUser,
  deleteUser,
  normalizeRepPhone,
  findUserById,
  listUsers,
  normalizeBatchScope,
  publicUser,
  roleLevel,
  setPassword,
  updateUser,
  validateUsername
} from "../domain/users.js";
import {
  FOLLOW_UP_STATES,
  STATUSES,
  alumniSummary,
  alumniView,
  appendNameHistory,
  findAlumniById,
  listAlumni,
  listAllAlumni,
  normalizeText,
  onlyDigits,
  parseBatch,
  parseBatchList,
  alumniId,
  defaultSubmissionFields,
  invalidatePublicStats,
  referenceFields,
  saveAlumni,
  searchKey,
  syncSubmission,
  validateContacts,
  resetUserInput,
  validateFollowUp
} from "../domain/alumni.js";
import {
  buildCodesWorkbook,
  buildExportWorkbook,
  buildImportTemplate,
  clearSavedCodes,
  importAlumniWorkbook,
  parseImportWorkbook,
  parseRestoreWorkbook,
  previewImportCounts,
  recordImportJob,
  saveVerificationCodes,
  writeImportRows
} from "../domain/excel.js";
import { generateSampleRows } from "../domain/sample-data.js";
import { deleteAllPhotos, deletePhoto, deletePhotosByBatch, normalizePhoto, storePhoto } from "../domain/photos.js";
import {
  buildDataMergeCsv,
  buildHandoffRows,
  deceasedStateKeys,
  buildHandoffWorkbook,
  buildReadme,
  handoffSummary,
  streamPhotoArchive
} from "../domain/handoff.js";
import { effectiveMaxBatch, getSettings, updateSettings } from "../domain/settings.js";

const router = express.Router();

router.use(loadUser, requireAuth, requireFreshPassword);

/* ------------------------------- dashboard ------------------------------- */

router.get("/summary", requirePermission("alumni.read"), route(async (req, res) => {
  const summary = await alumniSummary();
  if (req.user.batchScope?.length) {
    summary.byBatch = summary.byBatch.filter((item) => req.user.batchScope.includes(item.batch));
  }
  const [userCount, lastImports] = await Promise.all([
    listUsers({ limit: 500 }).then((users) => users.length),
    listDocs(config.collections.importJobs, { orderBy: ["startedAt", "desc"], limit: 5 })
  ]);
  res.json({ ...summary, userCount, lastImports, maxBatch: effectiveMaxBatch() });
}));

/* ----------------------------- submission report --------------------------- */

router.get("/report/submissions", requirePermission("alumni.read"), route(async (req, res) => {
  const batches = requestedBatches(req);
  const updatedBy = String(req.query.updatedBy || "").trim();
  const all = await listAllAlumni({ batches });
  const users = await listUsers({ limit: 500 });
  const userByName = new Map(users.map((u) => [u.username, { role: u.role, displayName: u.displayName || u.username }]));
  const userById = new Map(users.map((u) => [u.id, { role: u.role, displayName: u.displayName || u.username, username: u.username }]));

  function enteredByInfo(r) {
    if (r.dataEnteredBy) return { username: r.dataEnteredBy.username, displayName: r.dataEnteredBy.displayName, role: r.dataEnteredBy.role };
    const who = r.updatedBy || "";
    if (!who) return null;
    if (who === "self") return { username: "self", displayName: "นิสิตเก่า", role: "self" };
    const byName = userByName.get(who);
    if (byName) return { username: who, displayName: byName.displayName, role: byName.role };
    const byId = userById.get(who);
    if (byId) return { username: byId.username, displayName: byId.displayName, role: byId.role };
    return { username: who, displayName: who, role: "unknown" };
  }

  function hasDataEntry(r) {
    return r.dataEnteredBy || r.status === "submitted" || r.updatedBy === "self";
  }

  const withData = all.filter((r) => hasDataEntry(r));

  const filtered = withData.filter((r) => {
    if (!updatedBy) return true;
    const info = enteredByInfo(r);
    if (!info) return false;
    if (updatedBy === "self") return info.role === "self";
    if (updatedBy === "admin") return info.role === "owner" || info.role === "admin";
    if (updatedBy === "staff") return info.role === "staff";
    return info.username === updatedBy;
  });

  const byBatch = new Map();
  const byUser = new Map();
  filtered.forEach((r) => {
    const stats = byBatch.get(r.batch) || { batch: r.batch, count: 0, declined: 0 };
    stats.count += 1;
    if (r.status === "declined") stats.declined += 1;
    byBatch.set(r.batch, stats);

    const info = enteredByInfo(r);
    if (info) {
      const userStats = byUser.get(info.username) || { ...info, count: 0 };
      userStats.count += 1;
      byUser.set(info.username, userStats);
    }
  });

  const allByUser = new Map();
  withData.forEach((r) => {
    const info = enteredByInfo(r);
    if (info) {
      const stats = allByUser.get(info.username) || { ...info, count: 0 };
      stats.count += 1;
      allByUser.set(info.username, stats);
    }
  });

  res.json({
    total: filtered.length,
    totalAll: withData.length,
    byBatch: [...byBatch.values()].sort((a, b) => a.batch - b.batch),
    byUser: [...byUser.values()].sort((a, b) => b.count - a.count),
    allUsers: [...allByUser.values()].sort((a, b) => b.count - a.count)
  });
}));

/* ------------------------------ user accounts ---------------------------- */

router.get("/users", requirePermission("users.manage"), route(async (_req, res) => {
  const users = await listUsers({ limit: 500 });

  // Resolve the linked register entry so the list shows a person, not "s-2676061".
  // Whoever is deciding to replace a batch representative needs to see the name.
  const linked = await Promise.all(users.map((item) => (item.alumniId ? findAlumniById(item.alumniId) : null)));
  const shaped = users.map((item, index) => {
    const record = linked[index];
    return {
      ...publicUser(item),
      alumniName: record ? `${record.currentFirstName || record.legalFirstName} ${record.currentLastName || record.legalLastName}`.trim() : "",
      alumniBatch: record ? record.batch : null,
      // A link pointing at a record that no longer exists is worth flagging
      // rather than silently showing a blank name.
      alumniMissing: Boolean(item.alumniId && !record)
    };
  });

  res.json({ users: shaped, roles: Object.entries(ROLES).map(([name, meta]) => ({ name, ...meta })) });
}));

router.post("/users", requirePermission("users.manage"), route(async (req, res) => {
  const role = String(req.body?.role || "").trim();
  assertCanManage(req.user, role);

  const username = validateUsername(req.body?.username);
  const password = String(req.body?.password || "").trim() || generatePassword(14);
  const alumniId = String(req.body?.alumniId || "").trim() || null;

  if (role === "alumni" && !alumniId) throw badRequest("บัญชีนิสิตเก่าต้องระบุรหัสระเบียนนิสิตเก่า");
  if (alumniId) {
    const record = await findAlumniById(alumniId);
    if (!record) throw notFound("ไม่พบระเบียนนิสิตเก่าที่ระบุ");
  }

  const user = await createUser({
    username,
    password,
    displayName: req.body?.displayName,
    email: req.body?.email,
    phone: req.body?.phone,
    role,
    batchScope: req.body?.batchScope,
    alumniId,
    mustChangePassword: req.body?.mustChangePassword !== false,
    createdBy: req.user.uid
  });

  await audit(req, "users.create", { targetType: "user", targetId: user.id, meta: { role, username } });
  // The generated password is returned exactly once and never stored in clear text.
  res.status(201).json({ user: publicUser(user), initialPassword: req.body?.password ? null : password });
}));

router.patch("/users/:uid", requirePermission("users.manage"), route(async (req, res) => {
  const target = await findUserById(req.params.uid);
  if (!target) throw notFound("ไม่พบบัญชีผู้ใช้");
  if (target.id === req.user.uid && req.body?.status === "suspended") throw badRequest("ไม่สามารถระงับบัญชีของตนเองได้");
  if (roleLevel(target.role) >= roleLevel(req.user.role) && target.id !== req.user.uid) throw forbidden("ไม่สามารถแก้ไขบัญชีที่มีสิทธิ์เท่ากันหรือสูงกว่า");

  const patch = {};
  if (req.body?.displayName !== undefined) patch.displayName = normalizeText(req.body.displayName);
  if (req.body?.email !== undefined) patch.email = String(req.body.email || "").trim().toLowerCase();
  if (req.body?.status !== undefined) {
    if (!["active", "suspended"].includes(req.body.status)) throw badRequest("สถานะบัญชีไม่ถูกต้อง");
    patch.status = req.body.status;
  }
  if (req.body?.phone !== undefined) patch.phone = normalizeRepPhone(req.body.phone);
  if (req.body?.alumniId !== undefined) {
    const alumniId = String(req.body.alumniId || "").trim();
    if (alumniId && !(await findAlumniById(alumniId))) throw notFound("ไม่พบระเบียนนิสิตเก่าที่ระบุ");
    patch.alumniId = alumniId || null;
  }
  if (req.body?.batchScope !== undefined) patch.batchScope = normalizeBatchScope(req.body.batchScope);
  if (req.body?.role !== undefined && req.body.role !== target.role) {
    assertCanManage(req.user, req.body.role);
    patch.role = req.body.role;
    patch.tokenVersion = (target.tokenVersion || 1) + 1;
  }

  const changes = {};
  for (const key of Object.keys(patch)) {
    if (key === "tokenVersion") continue;
    const oldVal = Array.isArray(target[key]) ? target[key].join(", ") : (target[key] ?? "");
    const newVal = Array.isArray(patch[key]) ? patch[key].join(", ") : (patch[key] ?? "");
    if (String(oldVal) !== String(newVal)) changes[key] = { from: oldVal, to: newVal };
  }
  const updated = await updateUser(target.id, patch, req.user.uid);
  await audit(req, "users.update", { targetType: "user", targetId: target.id, meta: { username: target.username, fields: Object.keys(patch), changes } });
  res.json({ user: publicUser(updated) });
}));

router.post("/users/:uid/reset-password", requirePermission("users.manage"), route(async (req, res) => {
  const target = await findUserById(req.params.uid);
  if (!target) throw notFound("ไม่พบบัญชีผู้ใช้");
  if (roleLevel(target.role) >= roleLevel(req.user.role)) throw forbidden("ไม่สามารถรีเซ็ตรหัสผ่านของบัญชีที่มีสิทธิ์เท่ากันหรือสูงกว่า");

  const password = String(req.body?.password || "").trim() || generatePassword(14);
  await setPassword(target.id, password, { mustChangePassword: true, actorUid: req.user.uid });
  await audit(req, "users.resetPassword", { targetType: "user", targetId: target.id, meta: { username: target.username } });
  res.json({ ok: true, temporaryPassword: req.body?.password ? null : password });
}));

router.delete("/users/:uid", requirePermission("users.manage"), route(async (req, res) => {
  const target = await findUserById(req.params.uid);
  if (!target) throw notFound("ไม่พบบัญชีผู้ใช้");
  if (target.id === req.user.uid) throw badRequest("ไม่สามารถลบบัญชีของตนเองได้");
  if (roleLevel(target.role) >= roleLevel(req.user.role)) throw forbidden("ไม่สามารถลบบัญชีที่มีสิทธิ์เท่ากันหรือสูงกว่า");
  await deleteUser(target.id);
  await audit(req, "users.delete", { targetType: "user", targetId: target.id, meta: { username: target.username } });
  res.json({ ok: true });
}));


/** Read a "45, 46" batch list from the query string and check the caller's scope. */
function requestedBatches(req) {
  const raw = req.query.batch ?? req.query.batches ?? "";
  if (!String(raw).trim()) return [];
  const batches = parseBatchList(raw);
  if (batches === null || !batches.length) throw badRequest(`ระบุรุ่นไม่ถูกต้อง — ใส่เป็นตัวเลข 1-${effectiveMaxBatch()} คั่นด้วยเครื่องหมายจุลภาค เช่น 45, 46`);
  if (batches.length > 88) throw badRequest("ระบุรุ่นได้สูงสุด 88 รุ่น");
  batches.forEach((batch) => assertBatchAccess(req.user, batch));
  return batches;
}

/* ------------------------------ alumni records --------------------------- */

router.get("/alumni", requirePermission("alumni.read"), route(async (req, res) => {
  const batches = requestedBatches(req);
  if (!batches.length && req.user.batchScope?.length) throw badRequest("กรุณาระบุรุ่นที่ต้องการดู");
  const rawStatus = String(req.query.status || "");
  const status = STATUSES.includes(rawStatus) ? rawStatus : undefined;
  const approvalFilter = rawStatus === "approved" ? true : rawStatus === "not-approved" ? false : undefined;
  const page = await listAlumni({
    batches,
    status,
    approvalFilter,
    query: req.query.q ? String(req.query.q) : undefined,
    limit: Math.min(Math.max(Number(req.query.limit) || 100, 1), 1000),
    offset: Math.max(Number(req.query.offset) || 0, 0)
  });
  res.json({
    records: page.records.map(alumniView),
    total: page.total,
    offset: page.offset,
    limit: page.limit,
    searched: page.searched
  });
}));

router.get("/alumni/:id", requirePermission("alumni.read"), route(async (req, res) => {
  const record = await findAlumniById(req.params.id);
  if (!record) throw notFound("ไม่พบระเบียนนิสิตเก่า");
  assertBatchAccess(req.user, record.batch);
  res.json({ record: alumniView(record) });
}));

router.patch("/alumni/:id", requirePermission("alumni.write"), multipartBody({ maxFiles: 1 }), route(async (req, res) => {
  const record = await findAlumniById(req.params.id);
  if (!record) throw notFound("ไม่พบระเบียนนิสิตเก่า");
  assertBatchAccess(req.user, record.batch);

  const patch = {
    updatedBy: req.user.username,
    dataEnteredBy: {
      username: req.user.username,
      displayName: req.user.displayName || req.user.username,
      role: req.user.role,
      at: new Date().toISOString()
    }
  };

  if (req.body?.legalFirstName !== undefined || req.body?.legalLastName !== undefined) {
    const first = normalizeText(req.body.legalFirstName ?? record.legalFirstName);
    const last = normalizeText(req.body.legalLastName ?? record.legalLastName);
    if (!first || !last) throw badRequest("ต้องระบุทั้งชื่อและนามสกุลสมัยเรียน");
    if (searchKey(first) !== searchKey(record.legalFirstName) || searchKey(last) !== searchKey(record.legalLastName)) {
      if (!record.importedFirstName) {
        patch.importedFirstName = record.legalFirstName;
        patch.importedLastName = record.legalLastName;
      }
      patch.legalFirstName = first;
      patch.legalLastName = last;
      patch.searchFirst = searchKey(first);
      patch.searchLast = searchKey(last);
      patch.searchFull = `${searchKey(first)}${searchKey(last)}`;
    }
  }

  if (req.body?.currentFirstName !== undefined || req.body?.currentLastName !== undefined) {
    const firstName = normalizeText(req.body.currentFirstName ?? record.currentFirstName);
    const lastName = normalizeText(req.body.currentLastName ?? record.currentLastName);
    if (!firstName || !lastName) throw badRequest("ต้องระบุทั้งชื่อและนามสกุล");
    patch.nameHistory = appendNameHistory(record, firstName, lastName, req.user.username);
    patch.currentFirstName = firstName;
    patch.currentLastName = lastName;
  }

  if (req.body?.reportedStudentId !== undefined) patch.reportedStudentId = onlyDigits(req.body.reportedStudentId);
  if (req.body?.entryYear !== undefined) patch.entryYear = parseInt(req.body.entryYear, 10) || "";
  if (req.body?.wasFaculty !== undefined) patch.wasFaculty = String(req.body.wasFaculty) === "true";
  if (req.body?.facultyTitle !== undefined) patch.facultyTitle = normalizeText(req.body.facultyTitle);
  if (req.body?.outstandingAlumni !== undefined) patch.outstandingAlumni = String(req.body.outstandingAlumni) === "true";
  if (req.body?.outstandingYear !== undefined) patch.outstandingYear = parseInt(req.body.outstandingYear, 10) || "";
  if (req.body?.contacts !== undefined) {
    let rawContacts = req.body.contacts;
    if (typeof rawContacts === "string") {
      try { rawContacts = JSON.parse(rawContacts || "[]"); } catch { throw badRequest("ข้อมูลช่องทางติดต่อไม่ถูกต้อง"); }
    }
    patch.contacts = validateContacts(rawContacts);
  }

  if (req.body?.status !== undefined) {
    if (!STATUSES.includes(req.body.status)) throw badRequest("สถานะไม่ถูกต้อง");
    patch.status = req.body.status;
  }

  const uploaded = req.files?.photo;
  const photoChoice = req.body?.photoChoice;
  if (photoChoice === "placeholder") {
    if (record.photo?.storagePath) await deletePhoto(record.photo);
    patch.photo = { choice: "placeholder", updatedAt: new Date().toISOString(), storagePath: null, downloadUrl: null, bucket: null, width: null, height: null, bytes: null, print: null };
  } else if (uploaded) {
    const previous = record.photo;
    const name = { currentFirstName: patch.currentFirstName || record.currentFirstName, currentLastName: patch.currentLastName || record.currentLastName };
    patch.photo = await storePhoto({ ...record, ...name }, await normalizePhoto(uploaded));
    if (previous?.storagePath) await deletePhoto(previous);
  }

  if (req.body?.reviewNote !== undefined) patch.reviewNote = normalizeText(req.body.reviewNote).slice(0, 500);
  patch.reviewedBy = req.user.username;

  const updated = await saveAlumni(record.id, patch);
  await syncSubmission({ ...record, ...updated });
  await audit(req, "alumni.update", { targetType: "alumni", targetId: record.id, meta: { name: `${record.legalFirstName} ${record.legalLastName}`, batch: record.batch, fields: Object.keys(patch) } });
  res.json({ record: alumniView(updated) });
}));

/**
 * Follow-up state — the batch representative's own record of the chase.
 *
 * Separate from `PATCH /alumni/:id` on purpose: a representative may record
 * that someone has passed away or cannot be reached, but must not be able to
 * mark a submission as confirmed on that person's behalf.
 */
router.patch("/alumni/:id/follow-up", requirePermission("alumni.followUp"), route(async (req, res) => {
  const record = await findAlumniById(req.params.id);
  if (!record) throw notFound("ไม่พบระเบียนนิสิตเก่า");
  assertBatchAccess(req.user, record.batch);

  const settings = await getSettings();
  const allowedKeys = settings.followUpOptions?.length
    ? settings.followUpOptions.map((opt) => opt.key)
    : undefined;
  const followUp = validateFollowUp(String(req.body?.state || ""), req.body?.note, req.user, { allowedKeys });
  const updated = await saveAlumni(record.id, { followUp });
  await syncSubmission({ ...record, ...updated });
  await audit(req, "alumni.followUp", { targetType: "alumni", targetId: record.id, meta: { state: followUp.state } });
  res.json({ record: alumniView(updated) });
}));

const ROLE_LABELS = { owner: "เจ้าของระบบ", admin: "ผู้ดูแล", staff: "ตัวแทนรุ่น" };

router.patch("/alumni/:id/approve", requirePermission("alumni.write"), route(async (req, res) => {
  const record = await findAlumniById(req.params.id);
  if (!record) throw notFound("ไม่พบระเบียนนิสิตเก่า");
  assertBatchAccess(req.user, record.batch);

  const approved = req.body?.approved !== false;
  const approval = approved
    ? { approved: true, approvedBy: req.user.username, approvedRole: ROLE_LABELS[req.user.role] || req.user.role, approvedAt: new Date().toISOString() }
    : { approved: false, approvedBy: null, approvedRole: null, approvedAt: null };
  const updated = await saveAlumni(record.id, { approval });
  await audit(req, approved ? "alumni.approve" : "alumni.unapprove", { targetType: "alumni", targetId: record.id });
  res.json({ record: alumniView(updated) });
}));

router.get("/follow-up/states", requirePermission("alumni.followUp"), route(async (_req, res) => {
  const settings = await getSettings();
  if (settings.followUpOptions?.length) {
    return res.json({ states: settings.followUpOptions });
  }
  res.json({ states: Object.entries(FOLLOW_UP_STATES).map(([key, meta]) => ({ key, ...meta })) });
}));

/* -------------------------------- delete --------------------------------- */

router.delete("/alumni/:id", requirePermission("alumni.write"), route(async (req, res) => {
  const record = await findAlumniById(req.params.id);
  if (!record) throw notFound("ไม่พบระเบียนนิสิตเก่า");
  assertBatchAccess(req.user, record.batch);

  if (record.photo) await deletePhoto(record.photo);
  await deleteDoc(config.collections.submissions, record.id);
  await deleteDoc(config.collections.alumni, record.id);
  invalidatePublicStats();
  await audit(req, "alumni.delete", {
    targetType: "alumni",
    targetId: record.id,
    meta: {
      batch: record.batch,
      name: `${record.legalFirstName} ${record.legalLastName}`,
      studentId: record.studentId || ""
    }
  });
  res.json({ ok: true });
}));

/* ----------------------------- add single alumni -------------------------- */

router.post("/alumni", requirePermission("alumni.import"), route(async (req, res) => {
  const { studentId, title, firstName, lastName, batch: rawBatch } = req.body || {};
  if (!firstName?.trim()) throw badRequest("กรุณาระบุชื่อ");
  if (!lastName?.trim()) throw badRequest("กรุณาระบุสกุล");
  const batch = parseBatch(String(rawBatch || ""));
  if (batch === null || batch < 1) throw badRequest("กรุณาระบุรุ่น");

  const id = alumniId({ studentId: studentId || "", batch, firstName, lastName });
  const existing = await findAlumniById(id);
  if (existing) throw badRequest(`มีระเบียนนิสิตคนนี้อยู่แล้ว (${existing.legalFirstName} ${existing.legalLastName})`);

  const batchRecords = await listAllAlumni({ batches: [batch] });

  const existingEntryYear = batchRecords.find((r) => r.entryYear)?.entryYear;
  const entryYear = existingEntryYear || (2481 + batch);

  const ref = referenceFields({ studentId: studentId || "", batch, entryYear, firstName, lastName, title: title || "" });
  ref.entryYear = entryYear;

  let maxSeq = 0;
  const prefix = String(entryYear);
  batchRecords.forEach((r) => {
    if (r.verificationCode?.startsWith(prefix)) {
      const seq = parseInt(r.verificationCode.slice(prefix.length), 10);
      if (seq > maxSeq) maxSeq = seq;
    }
  });
  const verificationCode = generateVerificationCode(entryYear, maxSeq + 1);

  const now = new Date().toISOString();
  const data = {
    ...defaultSubmissionFields({ firstName, lastName }),
    ...ref,
    verificationCode,
    id,
    createdAt: now,
    updatedAt: now,
    updatedBy: req.user.uid,
    source: { addedBy: req.user.username, addedAt: now }
  };

  await saveAlumni(id, data);
  invalidatePublicStats();
  await audit(req, "alumni.add", {
    targetType: "alumni",
    targetId: id,
    meta: { batch, name: `${firstName} ${lastName}`, studentId: studentId || "", verificationCode }
  });
  res.status(201).json({ ok: true, record: alumniView(data) });
}));

/* -------------------------------- import --------------------------------- */

/**
 * Blank template for entering real data, and the same template pre-filled with
 * synthetic rows so an administrator can rehearse the whole import at scale.
 */
router.get("/import/template.xlsx", requirePermission("alumni.import"), route(async (req, res) => {
  const requested = Number(req.query.rows) || 0;
  const rows = requested > 0 ? generateSampleRows(Math.min(requested, 20000), { maxBatch: effectiveMaxBatch() }) : [];
  const filename = rows.length ? `alumni-sample-${rows.length}.xlsx` : "alumni-import-template.xlsx";
  res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const workbook = buildImportTemplate({ rows });
  await workbook.xlsx.write(res);
  res.end();
}));

const DEMO_FILES = { "54-2535": "54-2535.xlsx", "15-2497": "15-2497.xlsx" };

router.get("/import/demo/:name", requirePermission("alumni.import"), route(async (req, res) => {
  const entry = DEMO_FILES[req.params.name];
  if (!entry) throw notFound("ไม่พบไฟล์ตัวอย่าง");
  const buffer = await readFile(new URL(`../../data/imports/${entry}`, import.meta.url));
  res.setHeader("Content-Disposition", `attachment; filename=${entry}`);
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(buffer);
}));

router.post("/import", requirePermission("alumni.import"), multipartBody({ maxFiles: 1 }), requirePasswordConfirm, route(async (req, res) => {
  const file = req.files?.file;
  if (!file?.buffer?.length) throw badRequest("ไม่พบไฟล์ Excel ที่อัปโหลด");
  const job = await importAlumniWorkbook({
    buffer: file.buffer,
    filename: file.filename,
    actor: req.user,
    dryRun: String(req.body?.dryRun) === "true"
  });
  if (!job.dryRun) invalidatePublicStats();
  await audit(req, job.dryRun ? "alumni.import.preview" : "alumni.import", {
    targetType: "importJob",
    targetId: job.jobId,
    meta: { totalRows: job.totalRows, inserted: job.inserted, updated: job.updated, skipped: job.skipped }
  });
  res.json({ job });
}));

/* ---- chunked import: lets the console show a real progress bar ---- */

/** Step 1 — parse and validate the file. Writes nothing. */
router.post("/import/prepare", requirePermission("alumni.import"), multipartBody({ maxFiles: 1 }), requirePasswordConfirm, route(async (req, res) => {
  const file = req.files?.file;
  if (!file?.buffer?.length) throw badRequest("ไม่พบไฟล์ Excel ที่อัปโหลด");
  const parsed = await parseImportWorkbook({ buffer: file.buffer, filename: file.filename });
  const counts = await previewImportCounts(parsed.entries);
  await audit(req, "alumni.import.prepare", {
    targetType: "importJob",
    targetId: parsed.jobId,
    meta: { filename: file.filename, totalRows: parsed.totalRows, validRows: parsed.validRows, skipped: parsed.skipped }
  });
  res.json({ job: { ...parsed, ...counts } });
}));

/** Step 1.5 — clear all records for a batch before re-importing. */
router.post("/import/clear-batch", requirePermission("alumni.import"), requirePasswordConfirm, route(async (req, res) => {
  const batch = Number(req.body?.batch);
  if (!batch || batch < 1 || batch > effectiveMaxBatch()) throw badRequest("รุ่นไม่ถูกต้อง");
  await saveVerificationCodes(batch);
  const [alumni, photos] = await Promise.all([
    deleteDocsByQuery(config.collections.alumni, [["batch", "==", batch]]),
    deletePhotosByBatch(batch)
  ]);
  invalidatePublicStats();
  await audit(req, "alumni.import.clearBatch", { meta: { batch, alumni, photos } });
  res.json({ ok: true, batch, deleted: { alumni, photos } });
}));

/** Step 2 — write one slice. Called repeatedly; each call reports its own counts. */
router.post("/import/chunk", requirePermission("alumni.import"), route(async (req, res) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  if (!entries.length) throw badRequest("ไม่พบข้อมูลที่จะบันทึก");
  if (entries.length > 1000) throw badRequest("ส่งข้อมูลได้ครั้งละไม่เกิน 1,000 แถว");
  const result = await writeImportRows({
    entries,
    actor: req.user,
    jobId: String(req.body?.jobId || "").slice(0, 64),
    filename: String(req.body?.filename || "").slice(0, 200)
  });
  res.json(result);
}));

/** Step 3 — record the finished job so it shows in the import history. */
router.post("/import/commit", requirePermission("alumni.import"), route(async (req, res) => {
  const body = req.body || {};
  const job = await recordImportJob({
    jobId: String(body.jobId || "").slice(0, 64),
    filename: String(body.filename || "").slice(0, 200),
    headers: Array.isArray(body.headers) ? body.headers.slice(0, 50) : [],
    dryRun: false,
    startedAt: String(body.startedAt || new Date().toISOString()),
    finishedAt: new Date().toISOString(),
    status: body.status === "failed" ? "failed" : "completed",
    uploadedBy: req.user.uid,
    uploadedByUsername: req.user.username,
    totalRows: Number(body.totalRows) || 0,
    validRows: Number(body.validRows) || 0,
    inserted: Number(body.inserted) || 0,
    updated: Number(body.updated) || 0,
    duplicateRows: Number(body.duplicateRows) || 0,
    skipped: Number(body.skipped) || 0,
    errors: Array.isArray(body.errors) ? body.errors.slice(0, 200) : []
  });
  invalidatePublicStats();
  clearSavedCodes();
  await audit(req, "alumni.import", {
    targetType: "importJob",
    targetId: job.jobId,
    meta: { filename: job.filename, totalRows: job.totalRows, inserted: job.inserted, updated: job.updated, skipped: job.skipped, status: job.status }
  });
  res.json({ job });
}));

router.get("/import/jobs", requirePermission("alumni.import"), route(async (_req, res) => {
  const jobs = await listDocs(config.collections.importJobs, { orderBy: ["startedAt", "desc"], limit: 25 });
  res.json({ jobs });
}));

/* -------------------------------- export --------------------------------- */

router.get("/export.xlsx", requirePermission("alumni.export"), route(async (req, res) => {
  const batches = requestedBatches(req);
  // Follow-up contact details are opt-in and limited to owner/admin, so the
  // default download stays safe to hand to the design team.
  const includeOutreach = String(req.query.includeOutreach) === "true";
  if (includeOutreach && !can(req.user, "alumni.write")) throw forbidden("ไม่มีสิทธิ์ส่งออกข้อมูลติดต่อสำหรับติดตาม");

  let records = await listAllAlumni({ batches, status: STATUSES.includes(String(req.query.status)) ? String(req.query.status) : undefined });

  const filter = String(req.query.filter || "");
  if (filter === "nameChanged") records = records.filter((r) => (r.nameHistory || []).length > 0);
  else if (filter === "wasFaculty") records = records.filter((r) => r.wasFaculty);
  else if (filter === "outstanding") records = records.filter((r) => r.outstandingAlumni);
  else if (filter === "withPhoto") records = records.filter((r) => r.photo?.choice === "upload");
  else if (filter === "withoutPhoto") records = records.filter((r) => r.status === "submitted" && r.photo?.choice !== "upload");
  else if (filter === "withContacts") records = records.filter((r) => (r.contacts || []).length > 0);
  else if (filter === "withEmail") records = records.filter((r) => (r.contacts || []).some((c) => c.type === "email"));

  await audit(req, "alumni.export", { meta: { count: records.length, batches: batches.length ? batches : "all", includeOutreach, filter: filter || "all" } });
  const suffix = batches.length === 1 ? `-batch-${batches[0]}` : batches.length ? `-${batches.length}batches` : "";
  res.setHeader("Content-Disposition", `attachment; filename=yearbook-2569${suffix}${includeOutreach ? "-followup" : ""}.xlsx`);
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const workbook = buildExportWorkbook(records, { includeOutreach });
  await workbook.xlsx.write(res);
  res.end();
}));

router.get("/export-codes.xlsx", requirePermission("alumni.read"), route(async (req, res) => {
  const batches = requestedBatches(req);
  const records = await listAllAlumni({ batches });
  if (!records.length) throw badRequest("ไม่พบข้อมูลนิสิตเก่าตามเงื่อนไขที่ระบุ");
  await audit(req, "alumni.exportCodes", { meta: { count: records.length, batches: batches.length ? batches : "all" } });
  const suffix = batches.length === 1 ? `-batch-${batches[0]}` : batches.length ? `-${batches.length}batches` : "";
  res.setHeader("Content-Disposition", `attachment; filename=verification-codes${suffix}.xlsx`);
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const workbook = buildCodesWorkbook(records);
  await workbook.xlsx.write(res);
  res.end();
}));

/* --------------------- handoff package for the design team ---------------- */

/** Records approved by admin/staff only — unapproved submissions are excluded. */
async function handoffRowsFor(req) {
  const batches = requestedBatches(req);
  const all = await listAllAlumni({ batches });
  const records = all.filter((r) => r.approval?.approved);
  const { followUpOptions } = await getSettings();
  const { rows, newCodes } = buildHandoffRows(records, {
    allRecords: all,
    deceasedStates: deceasedStateKeys(followUpOptions)
  });
  if (newCodes.length) {
    await bulkSet(config.collections.alumni, newCodes.map((c) => ({ id: c.id, data: { handoffCode: c.handoffCode } })), { merge: true });
  }
  return { batches, rows };
}

router.get("/handoff/summary", requirePermission("alumni.export"), route(async (req, res) => {
  const reqBatches = requestedBatches(req);
  const all = await listAllAlumni({ batches: reqBatches });
  const approved = all.filter((r) => r.approval?.approved);
  const { rows } = buildHandoffRows(approved, { allRecords: all });
  const summary = handoffSummary(rows);

  const batchStats = new Map();
  all.forEach((r) => {
    const b = r.batch || 0;
    const s = batchStats.get(b) || { total: 0, submitted: 0, approved: 0 };
    s.total += 1;
    if (r.status === "submitted" || r.dataEnteredBy || r.updatedBy === "self") s.submitted += 1;
    if (r.approval?.approved) s.approved += 1;
    batchStats.set(b, s);
  });
  summary.batches.forEach((item) => {
    const s = batchStats.get(item.batch);
    if (s) { item.totalInBatch = s.total; item.submittedInBatch = s.submitted; item.approvedInBatch = s.approved; }
  });

  res.json({ batches: reqBatches, ...summary });
}));

router.get("/handoff/data.xlsx", requirePermission("alumni.export"), route(async (req, res) => {
  const { batches, rows } = await handoffRowsFor(req);
  if (!rows.length) throw badRequest("ยังไม่มีข้อมูลที่ยืนยันหรืออนุมัติแล้วสำหรับส่งมอบ");
  await audit(req, "handoff.data", { meta: { count: rows.length, batches: batches.length ? batches : "all" } });
  res.setHeader("Content-Disposition", "attachment; filename=yearbook-2569-handoff.xlsx");
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const workbook = buildHandoffWorkbook(rows, { generatedBy: req.user.username, generatedAt: new Date().toISOString() });
  await workbook.xlsx.write(res);
  res.end();
}));

router.get("/handoff/data-merge.csv", requirePermission("alumni.export"), route(async (req, res) => {
  const { batches, rows } = await handoffRowsFor(req);
  if (!rows.length) throw badRequest("ยังไม่มีข้อมูลที่ยืนยันหรืออนุมัติแล้วสำหรับส่งมอบ");
  await audit(req, "handoff.csv", { meta: { count: rows.length, batches: batches.length ? batches : "all" } });
  res.setHeader("Content-Disposition", "attachment; filename=data-merge.csv");
  res.type("text/csv; charset=utf-8").send(buildDataMergeCsv(rows));
}));

router.get("/handoff/readme.txt", requirePermission("alumni.export"), route(async (req, res) => {
  const { batches, rows } = await handoffRowsFor(req);
  res.setHeader("Content-Disposition", "attachment; filename=readme.txt");
  res.type("text/plain; charset=utf-8").send(buildReadme(rows, { generatedBy: req.user.username, generatedAt: new Date().toISOString(), batches }));
}));

/**
 * Photos for one batch, streamed as a ZIP.
 *
 * One batch at a time on purpose: a full 10,000-portrait archive is several
 * gigabytes, which no single HTTP response should carry. Per batch it is tens
 * of megabytes, resumable by simply clicking again, and matches how a designer
 * works through the book anyway.
 */
router.get("/handoff/photos.zip", requirePermission("alumni.export"), route(async (req, res) => {
  const batch = parseBatch(req.query.batch);
  if (batch === null) throw badRequest("กรุณาระบุรุ่นที่ต้องการดาวน์โหลดรูป ครั้งละหนึ่งรุ่น");
  assertBatchAccess(req.user, batch);

  const all = await listAllAlumni({ batches: [batch] });
  const approved = all.filter((r) => r.approval?.approved);
  const { rows, newCodes } = buildHandoffRows(approved, { allRecords: all });
  if (newCodes.length) {
    await bulkSet(config.collections.alumni, newCodes.map((c) => ({ id: c.id, data: { handoffCode: c.handoffCode } })), { merge: true });
  }
  const withPhotos = rows.filter((row) => row.hasPhoto);
  if (!withPhotos.length) throw badRequest(`รุ่น ${batch} ยังไม่มีรูปถ่ายที่ส่งเข้ามา`);

  await audit(req, "handoff.photos", { meta: { batch, photos: withPhotos.length } });
  res.setHeader("Content-Disposition", `attachment; filename=yearbook-2569-photos-batch-${batch}.zip`);
  res.type("application/zip");
  await streamPhotoArchive(res, rows, { batch, generatedBy: req.user.username, generatedAt: new Date().toISOString() });
}));

/* ------------------------------- settings -------------------------------- */

router.get("/settings", requirePermission("settings.manage"), route(async (_req, res) => {
  res.json({ settings: await getSettings() });
}));

router.put("/settings", requirePermission("settings.manage"), route(async (req, res) => {
  const settings = await updateSettings(req.body || {}, req.user);
  await audit(req, "settings.update", { meta: { fields: Object.keys(req.body || {}) } });
  res.json({ settings });
}));

/* ---------------------- regenerate verification codes -------------------- */

router.post("/regenerate-codes", requirePermission("alumni.import"), requirePasswordConfirm, route(async (req, res) => {
  const records = await listAllAlumni({});
  const byYear = new Map();
  records.forEach((r) => {
    const year = r.entryYear || (2481 + r.batch);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(r);
  });

  const documents = [];
  byYear.forEach((list, year) => {
    list.forEach((r, i) => {
      documents.push({ id: r.id, data: { verificationCode: generateVerificationCode(year, i + 1) } });
    });
  });

  await bulkSet(config.collections.alumni, documents, { merge: true });
  await audit(req, "alumni.regenerateCodes", { meta: { total: documents.length, years: [...byYear.keys()].sort() } });
  res.json({ ok: true, total: documents.length, years: [...byYear.entries()].map(([y, l]) => ({ year: y, count: l.length })) });
}));

/* ----------------------------- restore (backup import) ------------------- */

router.post("/restore", requirePermission("data.reset"), multipartBody({ maxFileBytes: 50 * 1024 * 1024 }), requirePasswordConfirm, route(async (req, res) => {
  const mode = String(req.body?.mode || "merge");
  if (!["merge", "replace"].includes(mode)) throw badRequest("mode ต้องเป็น merge หรือ replace");

  const file = req.files?.file;
  if (!file) throw badRequest("กรุณาอัปโหลดไฟล์ Excel สำรอง");

  const { records, errors, totalRows } = await parseRestoreWorkbook({ buffer: file.buffer, filename: file.filename });
  if (!records.length) throw badRequest("ไม่พบระเบียนที่ใช้ได้ในไฟล์", { errors: errors.slice(0, 50) });

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.flushHeaders();

  const send = (obj) => res.write(JSON.stringify(obj) + "\n");

  let deletedCount = 0;
  if (mode === "replace") {
    send({ stage: "deleting" });
    deletedCount = await deleteAllDocs(config.collections.alumni);
    send({ stage: "deleted", deleted: deletedCount });
  }

  const now = new Date().toISOString();
  const documents = records.map((r) => ({
    id: r.id,
    data: { ...r.data, updatedAt: now, updatedBy: req.user.uid }
  }));

  const BATCH_SIZE = 100;
  let written = 0;
  for (let i = 0; i < documents.length; i += BATCH_SIZE) {
    const batch = documents.slice(i, i + BATCH_SIZE);
    await bulkSet(config.collections.alumni, batch, { merge: mode === "merge" });
    written += batch.length;
    send({ stage: "writing", written, total: documents.length });
  }
  invalidatePublicStats();

  await audit(req, "data.restore", {
    meta: { mode, filename: file.filename, totalRows, restored: records.length, errors: errors.length, deleted: deletedCount }
  });

  send({
    stage: "done",
    ok: true,
    mode,
    totalRows,
    restored: records.length,
    errors: errors.length,
    deleted: deletedCount,
    sampleErrors: errors.slice(0, 20)
  });
  res.end();
}));

/* ----------------------------- danger zone ------------------------------- */

const RESET_INPUT_PHRASE = "ล้างข้อมูลที่กรอก";

router.post("/reset-input", requirePermission("data.reset"), requirePasswordConfirm, route(async (req, res) => {
  if (String(req.body?.confirm || "").trim() !== RESET_INPUT_PHRASE) {
    throw badRequest(`เพื่อยืนยัน กรุณาพิมพ์ข้อความ "${RESET_INPUT_PHRASE}" ให้ตรงทุกตัวอักษร`);
  }

  const before = await countDocs(config.collections.alumni);
  const { alumni } = await resetUserInput();
  const [submissions, photos] = await Promise.all([
    deleteAllDocs(config.collections.submissions),
    deleteAllPhotos()
  ]);

  invalidatePublicStats();
  await audit(req, "data.resetInput", { meta: { alumni, submissions, photos, before } });
  res.json({ ok: true, reset: { alumni, submissions, photos } });
}));

const RESET_PHRASE = "ล้างข้อมูลทั้งหมด";

/**
 * Wipe every alumni record, submission, import job and stored photo so the
 * association can start the real round with a clean database after testing.
 *
 * Deliberately preserved: user accounts, system settings, and the audit log —
 * the record that this wipe happened must survive the wipe.
 */
router.post("/reset", requirePermission("data.reset"), requirePasswordConfirm, route(async (req, res) => {
  if (String(req.body?.confirm || "").trim() !== RESET_PHRASE) {
    throw badRequest(`เพื่อยืนยัน กรุณาพิมพ์ข้อความ "${RESET_PHRASE}" ให้ตรงทุกตัวอักษร`);
  }

  const before = await countDocs(config.collections.alumni);
  const [alumni, submissions, importJobs, photos] = await Promise.all([
    deleteAllDocs(config.collections.alumni),
    deleteAllDocs(config.collections.submissions),
    deleteAllDocs(config.collections.importJobs),
    deleteAllPhotos()
  ]);

  invalidatePublicStats();
  await audit(req, "data.reset", { meta: { alumni, submissions, importJobs, photos, before } });
  res.json({ ok: true, deleted: { alumni, submissions, importJobs, photos } });
}));

/* ------------------------------- audit log ------------------------------- */

router.get("/audit", requirePermission("audit.read"), route(async (req, res) => {
  const logs = await listDocs(config.collections.auditLogs, {
    where: req.query.action ? [["action", "==", String(req.query.action)]] : [],
    orderBy: ["at", "desc"],
    limit: Math.min(Number(req.query.limit) || 100, 500)
  });
  res.json({ logs });
}));

export default router;
