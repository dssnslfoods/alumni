import { ZipArchive } from "archiver";
import ExcelJS from "exceljs";
import { normalizeText } from "./alumni.js";
import { openPhotoStream } from "./photos.js";

/**
 * Design-team handoff package.
 *
 * The whole point is that the graphic designer never has to match a photo to a
 * person by hand. Every record gets a stable sequence number, the photo file is
 * named after it, and the data file carries that exact filename — so an
 * InDesign data merge places 10,000 portraits unattended.
 */

/** Strip characters that break filenames or InDesign paths. */
function fileSafe(value) {
  return normalizeText(value)
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 40);
}

/**
 * Follow-up states that mean the person has died. The built-in key is
 * `deceased`, but administrators can define their own follow-up options, so an
 * option labelled ถึงแก่กรรม or เสียชีวิต counts too.
 */
export function deceasedStateKeys(followUpOptions = []) {
  const keys = new Set(["deceased"]);
  followUpOptions.forEach((opt) => {
    if (/ถึงแก่กรรม|เสียชีวิต/.test(String(opt?.label || ""))) keys.add(opt.key);
  });
  return keys;
}

export function photoFolder(batch) {
  return `batch-${String(batch).padStart(2, "0")}`;
}

/**
 * Assign layout order and the canonical photo filename.
 * Sequence restarts per batch, so รุ่น 45 numbering is independent of รุ่น 46.
 *
 * Codes are stable: records that already carry a `handoffCode` keep it.
 * New records receive the next available number so existing codes never shift.
 * Pass `allRecords` (the full batch, including unapproved) so the max-sequence
 * scan sees codes assigned to records that were later unapproved.
 *
 * Returns `{ rows, newCodes }` — callers that persist codes should write
 * `newCodes` back to the database.
 */
export function buildHandoffRows(records, { allRecords, deceasedStates = deceasedStateKeys() } = {}) {
  const maxSeq = new Map();
  (allRecords || records).forEach((record) => {
    if (record.handoffCode) {
      const match = record.handoffCode.match(/-(\d+)$/);
      if (match) {
        const seq = parseInt(match[1], 10);
        maxSeq.set(record.batch, Math.max(maxSeq.get(record.batch) || 0, seq));
      }
    }
  });

  const thaiCollator = new Intl.Collator("th-TH");
  const sorted = [...records].sort((a, b) => {
    const aFirst = a.currentFirstName || a.legalFirstName;
    const bFirst = b.currentFirstName || b.legalFirstName;
    return thaiCollator.compare(aFirst, bFirst)
      || thaiCollator.compare(a.currentLastName || a.legalLastName, b.currentLastName || b.legalLastName)
      || a.batch - b.batch
      || String(a.id).localeCompare(String(b.id));
  });
  const newCodes = [];

  const rows = sorted.map((record) => {
    let code = record.handoffCode;
    let sequence;

    if (code) {
      const match = code.match(/-(\d+)$/);
      sequence = match ? parseInt(match[1], 10) : 0;
    } else {
      sequence = (maxSeq.get(record.batch) || 0) + 1;
      maxSeq.set(record.batch, sequence);
      code = `${String(record.batch).padStart(2, "0")}-${String(sequence).padStart(4, "0")}`;
      newCodes.push({ id: record.id, handoffCode: code });
    }

    const firstName = record.currentFirstName || record.legalFirstName;
    const lastName = record.currentLastName || record.legalLastName;
    const hasPhoto = record.photo?.choice === "upload" && Boolean(record.photo?.storagePath);

    return {
      record,
      sequence,
      code,
      firstName,
      lastName,
      hasPhoto,
      deceased: deceasedStates.has(record.followUp?.state),
      lowResolution: hasPhoto && record.photo?.print?.quality === "low",
      photoPath: hasPhoto ? `photos/${photoFolder(record.batch)}/${code}-${fileSafe(firstName)}-${fileSafe(lastName)}.jpg` : ""
    };
  });

  return { rows, newCodes };
}

export function handoffSummary(rows) {
  const byBatch = new Map();
  rows.forEach((row) => {
    const current = byBatch.get(row.record.batch) || { batch: row.record.batch, people: 0, photos: 0, placeholders: 0, bytes: 0 };
    current.people += 1;
    if (row.hasPhoto) {
      current.photos += 1;
      current.bytes += row.record.photo?.bytes || 0;
    } else {
      current.placeholders += 1;
    }
    byBatch.set(row.record.batch, current);
  });

  const batches = [...byBatch.values()].sort((left, right) => left.batch - right.batch);
  return {
    batches,
    totals: batches.reduce(
      (carry, item) => ({
        people: carry.people + item.people,
        photos: carry.photos + item.photos,
        placeholders: carry.placeholders + item.placeholders,
        bytes: carry.bytes + item.bytes
      }),
      { people: 0, photos: 0, placeholders: 0, bytes: 0 }
    )
  };
}

const CONTACT_LABELS = { email: "อีเมล", line: "LINE", phone: "โทรศัพท์" };

function primaryContact(record) {
  const contact = (record.contacts || [])[0];
  return contact || null;
}

const HIGHLIGHT_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF3CD" } };
const HIGHLIGHT_HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFC107" } };
const MEMORIAL_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE4DDEE" } };
const MEMORIAL_MARK_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF6B5B8A" } };
const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2E5939" } };
const HEADER_FONT = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
const STRIPE_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F5F5" } };
const BORDER_THIN = { style: "thin", color: { argb: "FFD9D9D9" } };
const BORDERS = { top: BORDER_THIN, bottom: BORDER_THIN, left: BORDER_THIN, right: BORDER_THIN };
const DATA_FONT = { size: 10 };

function styleSheet(sheet, rowCount, { headerFill = HEADER_FILL, headerFont = HEADER_FONT } = {}) {
  const row1 = sheet.getRow(1);
  row1.font = headerFont;
  row1.fill = headerFill;
  row1.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  row1.height = 28;
  for (let c = 1; c <= sheet.columnCount; c++) row1.getCell(c).border = BORDERS;
  for (let r = 2; r <= rowCount + 1; r++) {
    const row = sheet.getRow(r);
    row.font = DATA_FONT;
    row.alignment = { vertical: "middle" };
    if (r % 2 === 0) row.fill = STRIPE_FILL;
    for (let c = 1; c <= sheet.columnCount; c++) row.getCell(c).border = BORDERS;
  }
}

const LAYOUT_COLUMNS = [
  ["ลำดับ", (row) => row.code, 12],
  ["เลขประจำตัวนิสิต", (row) => row.record.reportedStudentId || row.record.studentId || "", 18],
  ["รุ่น", (row) => row.record.batch, 8],
  ["คำนำหน้า", (row) => row.record.title || "", 12],
  ["ชื่อ", (row) => row.firstName, 18],
  ["นามสกุล", (row) => row.lastName, 20],
  ["ชื่อ-นามสกุล", (row) => `${row.firstName} ${row.lastName}`, 28],
  ["ชื่อสมัยเรียน", (row) => `${row.record.legalFirstName} ${row.record.legalLastName}`, 28],
  ["เปลี่ยนชื่อ", (row) => {
    const r = row.record;
    const changed = (r.currentFirstName && r.currentFirstName !== r.legalFirstName) || (r.currentLastName && r.currentLastName !== r.legalLastName);
    return changed ? "ใช่" : "";
  }, 10, { highlight: true }],
  ["เคยเป็นอาจารย์", (row) => row.record.wasFaculty ? "ใช่" : "", 14, { highlight: true }],
  ["ตำแหน่งวิชาการ", (row) => row.record.wasFaculty ? (row.record.facultyTitle || "อาจารย์") : "", 18],
  ["ศิษย์เก่าดีเด่น", (row) => row.record.outstandingAlumni ? "ใช่" : "", 14, { highlight: true }],
  ["ปี พ.ศ. ที่ได้รับ", (row) => row.record.outstandingAlumni ? (row.record.outstandingYear === "n/a" ? "จำไม่ได้" : (row.record.outstandingYear || "")) : "", 16],
  // From the follow-up status, so the designer can lay these people out as memorials.
  ["ถึงแก่กรรม", (row) => (row.deceased ? "ใช่" : ""), 12, { highlight: true }],
  ["ประเภทช่องทางติดต่อ", (row) => { const c = primaryContact(row.record); return c ? (CONTACT_LABELS[c.type] || c.type) : ""; }, 20],
  ["ช่องทางติดต่อ", (row) => { const c = primaryContact(row.record); return c?.value || ""; }, 28],
  ["มีรูป", (row) => (row.hasPhoto ? "มี" : "ไม่มี — ใช้ภาพคณะแทน"), 20],
  ["ขนาดพิมพ์สูงสุด", (row) => (row.hasPhoto && row.record.photo?.print ? `${row.record.photo.print.widthMm} x ${row.record.photo.print.heightMm} มม.` : ""), 20],
  ["คุณภาพงานพิมพ์", (row) => (!row.hasPhoto ? "" : row.lowResolution ? "ความละเอียดต่ำ" : "ปกติ"), 18],
  ["ไฟล์รูป", (row) => row.photoPath, 46]
];

/** Multi-sheet workbook: layout data, per-batch counts, and what still needs chasing. */
export function buildHandoffWorkbook(rows, { generatedBy, generatedAt } = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ระบบหนังสืออนุสรณ์ สภจ. 2569";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("ข้อมูลสำหรับจัดหน้า", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = LAYOUT_COLUMNS.map(([header, , width]) => ({ header, key: header, width }));
  rows.forEach((row) => sheet.addRow(Object.fromEntries(LAYOUT_COLUMNS.map(([header, read]) => [header, read(row)]))));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: LAYOUT_COLUMNS.length } };
  styleSheet(sheet, rows.length);

  const highlightCols = LAYOUT_COLUMNS.map(([, , , opts], i) => (opts?.highlight ? i + 1 : null)).filter(Boolean);
  highlightCols.forEach((col) => {
    sheet.getRow(1).getCell(col).fill = HIGHLIGHT_HEADER_FILL;
    sheet.getRow(1).getCell(col).font = { bold: true, size: 11 };
    for (let r = 2; r <= rows.length + 1; r++) {
      const cell = sheet.getRow(r).getCell(col);
      cell.fill = HIGHLIGHT_FILL;
      cell.alignment = { vertical: "middle", horizontal: "center" };
    }
  });

  rows.forEach((row, index) => {
    if (!row.hasPhoto) {
      const cell = sheet.getRow(index + 2).getCell(LAYOUT_COLUMNS.length);
      cell.font = { size: 10, color: { argb: "FFA73F3A" }, bold: true };
    }
  });

  // People who have died: the whole row in a memorial tint, the flag itself solid.
  const deceasedCol = LAYOUT_COLUMNS.findIndex(([header]) => header === "ถึงแก่กรรม") + 1;
  rows.forEach((row, index) => {
    if (!row.deceased) return;
    const excelRow = sheet.getRow(index + 2);
    for (let c = 1; c <= LAYOUT_COLUMNS.length; c++) excelRow.getCell(c).fill = MEMORIAL_FILL;
    const mark = excelRow.getCell(deceasedCol);
    mark.fill = MEMORIAL_MARK_FILL;
    mark.font = { bold: true, size: 11, color: { argb: "FFFFFFFF" } };
  });

  const summary = handoffSummary(rows);
  const overview = workbook.addWorksheet("สรุปตามรุ่น");
  overview.columns = [
    { header: "รุ่น", key: "batch", width: 10 },
    { header: "จำนวนคน", key: "people", width: 14 },
    { header: "มีรูป", key: "photos", width: 12 },
    { header: "ใช้ภาพคณะแทน", key: "placeholders", width: 18 },
    { header: "ขนาดรูปรวม (MB)", key: "size", width: 20 },
    { header: "โฟลเดอร์รูป", key: "folder", width: 20 }
  ];
  summary.batches.forEach((item) => overview.addRow({
    batch: item.batch,
    people: item.people,
    photos: item.photos,
    placeholders: item.placeholders,
    size: Number((item.bytes / 1024 / 1024).toFixed(2)),
    folder: `photos/${photoFolder(item.batch)}`
  }));
  overview.addRow({});
  const totalRow = overview.addRow({
    batch: "รวม",
    people: summary.totals.people,
    photos: summary.totals.photos,
    placeholders: summary.totals.placeholders,
    size: Number((summary.totals.bytes / 1024 / 1024).toFixed(2))
  });
  totalRow.font = { bold: true, size: 11 };
  totalRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F5E9" } };
  for (let c = 1; c <= overview.columnCount; c++) totalRow.getCell(c).border = BORDERS;
  styleSheet(overview, summary.batches.length);

  const missing = workbook.addWorksheet("ต้องใช้ภาพคณะแทน");
  missing.columns = [
    { header: "ลำดับ", key: "code", width: 12 },
    { header: "รุ่น", key: "batch", width: 8 },
    { header: "ชื่อ-นามสกุล", key: "name", width: 30 },
    { header: "เหตุผล", key: "reason", width: 34 }
  ];
  const missingRows = rows.filter((row) => !row.hasPhoto);
  missingRows.forEach((row) => missing.addRow({
    code: row.code,
    batch: row.record.batch,
    name: `${row.firstName} ${row.lastName}`,
    reason: row.record.photo?.choice === "placeholder" ? "เจ้าตัวเลือกไม่แสดงรูป" : "ยังไม่ได้ส่งรูป"
  }));
  styleSheet(missing, missingRows.length, { headerFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFC62828" } } });

  const lowRes = workbook.addWorksheet("รูปความละเอียดต่ำ");
  lowRes.columns = [
    { header: "ลำดับ", key: "code", width: 12 },
    { header: "รุ่น", key: "batch", width: 8 },
    { header: "ชื่อ-นามสกุล", key: "name", width: 30 },
    { header: "ขนาดไฟล์ (พิกเซล)", key: "px", width: 20 },
    { header: "พิมพ์ได้สูงสุด", key: "mm", width: 20 },
    { header: "ไฟล์รูป", key: "file", width: 46 }
  ];
  const lowResRows = rows.filter((row) => row.lowResolution);
  lowResRows.forEach((row) => lowRes.addRow({
    code: row.code,
    batch: row.record.batch,
    name: `${row.firstName} ${row.lastName}`,
    px: `${row.record.photo.width} x ${row.record.photo.height}`,
    mm: `${row.record.photo.print.widthMm} x ${row.record.photo.print.heightMm} มม.`,
    file: row.photoPath
  }));
  styleSheet(lowRes, lowResRows.length, { headerFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFE65100" } } });

  const info = workbook.addWorksheet("ข้อมูลชุดส่งมอบ");
  info.columns = [{ width: 28 }, { width: 60 }];
  const infoRows = [
    ["สร้างเมื่อ", generatedAt || new Date().toISOString()],
    ["สร้างโดย", generatedBy || "-"],
    ["จำนวนคนทั้งหมด", summary.totals.people],
    ["มีรูป", summary.totals.photos],
    ["ใช้ภาพคณะแทน", summary.totals.placeholders],
    ["รูปความละเอียดต่ำ", rows.filter((row) => row.lowResolution).length],
    ["ความละเอียดรูป", "ทุกไฟล์ฝัง 300 dpi ไว้แล้ว วางใน InDesign จะได้ขนาดจริงทันที"],
    ["คอลัมน์ไฟล์รูป", "ตรงกับ path ในโฟลเดอร์ photos/ ของไฟล์ ZIP รูปภาพ"],
    ["หมายเหตุ", "ไฟล์นี้ไม่มีรหัสเข้าและไม่มีอีเมล/เบอร์โทรที่ใช้ติดตามงานภายใน"]
  ];
  infoRows.forEach(([label, value]) => {
    const row = info.addRow([label, value]);
    row.getCell(1).font = { bold: true, size: 11, color: { argb: "FF2E5939" } };
    row.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F5E9" } };
    row.getCell(2).font = { size: 11 };
    row.getCell(1).border = BORDERS;
    row.getCell(2).border = BORDERS;
    row.height = 24;
  });

  return workbook;
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * CSV for InDesign Data Merge.
 *
 * InDesign treats a column whose header starts with `@` as an image path, so
 * `@รูปภาพ` places the portrait automatically. A UTF-8 BOM is required or Thai
 * text arrives as mojibake.
 */
export function buildDataMergeCsv(rows) {
  const headers = ["@รูปภาพ", ...LAYOUT_COLUMNS.filter(([header]) => header !== "ไฟล์รูป").map(([header]) => header)];
  const lines = [headers.map(csvCell).join(",")];

  rows.forEach((row) => {
    const cells = [
      row.photoPath || "",
      ...LAYOUT_COLUMNS.filter(([header]) => header !== "ไฟล์รูป").map(([, read]) => read(row))
    ];
    lines.push(cells.map(csvCell).join(","));
  });

  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join("\r\n"), "utf8")]);
}

export function buildReadme(rows, { generatedBy, generatedAt, batches } = {}) {
  const summary = handoffSummary(rows);
  return [
    "ชุดส่งมอบข้อมูลสำหรับจัดทำหนังสืออนุสรณ์ สภจ. 2569",
    "===========================================================",
    "",
    `สร้างเมื่อ : ${generatedAt || new Date().toISOString()}`,
    `สร้างโดย   : ${generatedBy || "-"}`,
    `รุ่นที่รวมอยู่ : ${batches?.length ? batches.join(", ") : "ทุกรุ่น"}`,
    `จำนวนคน    : ${summary.totals.people}`,
    `มีรูป       : ${summary.totals.photos}`,
    `ใช้ภาพคณะแทน : ${summary.totals.placeholders}`,
    `ถึงแก่กรรม   : ${rows.filter((row) => row.deceased).length}`,
    "",
    "สิ่งที่อยู่ในชุดนี้",
    "-----------------------------------------------------------",
    "ข้อมูลนิสิตเก่า.xlsx   ตารางข้อมูลสำหรับจัดหน้า พร้อมชีตสรุปตามรุ่น",
    "                       และชีตรายชื่อที่ต้องใช้ภาพคณะแทน",
    "data-merge.csv         ไฟล์สำหรับ InDesign Data Merge (UTF-8 BOM)",
    "photos/batch-NN/       รูปถ่าย แยกโฟลเดอร์ตามรุ่น",
    "",
    "วิธีใช้กับ InDesign Data Merge",
    "-----------------------------------------------------------",
    "1. แตกไฟล์ ZIP ของทุกรุ่นลงในโฟลเดอร์เดียวกัน",
    "   โครงสร้างจะรวมกันเป็น photos/batch-45, photos/batch-46 ... โดยอัตโนมัติ",
    "2. วาง data-merge.csv ไว้ระดับเดียวกับโฟลเดอร์ photos/",
    "3. ใน InDesign เปิด Window > Utilities > Data Merge > Select Data Source",
    "   แล้วเลือก data-merge.csv",
    "4. คอลัมน์ @รูปภาพ จะขึ้นเป็น field รูปภาพ ลากวางลงกรอบรูปในเทมเพลตได้เลย",
    "5. คอลัมน์อื่นลากวางเป็นข้อความได้ตามปกติ",
    "6. กด Create Merged Document เพื่อวางทั้งรุ่นในครั้งเดียว",
    "",
    "หมายเหตุ",
    "-----------------------------------------------------------",
    "* คอลัมน์ ลำดับ (เช่น 45-0012) ตรงกับชื่อไฟล์รูป ใช้ตรวจสอบย้อนกลับได้",
    "* ช่องทางติดต่อเลือกได้อย่างเดียว (อีเมล / LINE / โทรศัพท์)",
    "  คอลัมน์ ประเภทช่องทางติดต่อ บอกว่าเป็นช่องทางใด ใช้เลือกไอคอนให้ตรง",
    "  คอลัมน์ ช่องทางติดต่อ คือค่าที่จะพิมพ์ลงหนังสือ",
    "* คอลัมน์ ถึงแก่กรรม = ใช่ สำหรับผู้ที่สถานะติดตามเป็นถึงแก่กรรม/เสียชีวิต",
    "  ใช้จัดหน้าแบบไว้อาลัยได้ ในไฟล์ Excel แถวของผู้ถึงแก่กรรมระบายสีม่วงอ่อนไว้ทั้งแถว",
    "* คนที่ไม่มีรูป ช่องไฟล์รูปจะว่าง ให้ใช้ภาพคณะแทนตามที่เจ้าตัวเลือกไว้",
    "  รายชื่อทั้งหมดดูได้ในชีต ต้องใช้ภาพคณะแทน",
    "* รูปทุกไฟล์ผ่านการเตรียมสำหรับงานพิมพ์มาแล้ว:",
    "    - หมุนตาม EXIF ให้ตั้งตรง และย่อให้ไม่เกิน 945 x 1259 พิกเซล",
    "    - ฝังความละเอียด 300 dpi ไว้ในไฟล์ วางใน InDesign จะได้ขนาดจริงทันที",
    "    - แปลงเป็น sRGB และใช้ chroma 4:4:4 เพื่อไม่ให้ขอบสีเพี้ยนตอนพิมพ์",
    "    - ลบ metadata ทั้งหมดรวมถึงพิกัด GPS ที่กล้องมือถือฝังมา",
    "* รายชื่อที่รูปความละเอียดต่ำกว่าเกณฑ์อยู่ในชีต รูปความละเอียดต่ำ",
    "  ยังใช้ได้ในกรอบเล็ก แต่ไม่ควรขยายใหญ่",
    "* หากตัวอักษรไทยใน CSV เพี้ยน ให้เปิดด้วย Excel แล้วบันทึกใหม่เป็น UTF-16",
    "",
    "ข้อมูลส่วนบุคคล (PDPA)",
    "-----------------------------------------------------------",
    "ข้อมูลชุดนี้เผยแพร่ได้เฉพาะในหนังสืออนุสรณ์ตามที่เจ้าของข้อมูลยินยอมเท่านั้น",
    "ไม่มีรหัสเข้า และไม่มีอีเมล/เบอร์โทรที่ใช้ติดตามงานภายใน",
    "กรุณาเก็บไฟล์ในที่ปลอดภัย และลบเมื่อจบงานออกแบบ",
    ""
  ].join("\n");
}

/**
 * Stream a ZIP of one batch straight to the response.
 *
 * Photos are already JPEG, so the archive uses no compression — that keeps
 * memory flat and the CPU idle while several hundred megabytes stream through.
 */
export async function streamPhotoArchive(res, rows, { batch, generatedBy, generatedAt } = {}) {
  const archive = new ZipArchive({ store: true });
  archive.on("warning", (error) => console.error("zip warning", error?.message));
  archive.pipe(res);

  const withPhotos = rows.filter((row) => row.hasPhoto);
  archive.append(buildReadme(rows, { generatedBy, generatedAt, batches: batch ? [batch] : [] }), { name: "อ่านก่อน-README.txt" });

  for (const row of withPhotos) {
    const stream = await openPhotoStream(row.record.photo);
    if (!stream) continue;
    archive.append(stream, { name: row.photoPath });
  }

  await archive.finalize();
  return withPhotos.length;
}
