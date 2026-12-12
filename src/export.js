import writeXlsxFile from "write-excel-file/universal-single-thread";

export const COLUMNS = [
  ["score", "Điểm"], ["title", "Tên"], ["type", "Loại"], ["username", "Username"], ["link", "Link"],
  ["members", "Thành viên"], ["online", "Online"], ["activity", "Hoạt động"], ["days_since_last_post", "Ngày từ tin cuối"],
  ["posts_per_day", "Tin/ngày"], ["ads_policy", "Quảng cáo"], ["ads_evidence", "Căn cứ"], ["about", "Mô tả"],
  ["matched_queries", "Từ khóa khớp"], ["scam_or_fake", "Scam/Fake"], ["excluded", "Lý do loại"], ["error", "Lỗi"],
];

function sheetData(rows) {
  const head = COLUMNS.map(([, label]) => ({ value: label, fontWeight: "bold" }));
  return [head, ...rows.map((r) => COLUMNS.map(([k]) => {
    const v = r[k];
    return v === null || v === undefined || v === "" ? null : { value: v, type: typeof v === "number" ? Number : String };
  }))];
}

export function xlsxBlob(rows) {
  const kept = rows.filter((r) => !r.excluded), excluded = rows.filter((r) => r.excluded);
  const columns = COLUMNS.map(([k]) => ({ width: { title: 40, about: 60, link: 32, ads_evidence: 28, matched_queries: 28, excluded: 30 }[k] || 13 }));
  return writeXlsxFile([
    { sheet: "groups", data: sheetData(kept), columns, stickyRowsCount: 1 },
    { sheet: "bi_loai", data: sheetData(excluded), columns, stickyRowsCount: 1 },
  ]).toBlob();
}

export function csvBlob(rows) {
  const esc = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [COLUMNS.map(([k]) => k).join(","), ...rows.map((r) => COLUMNS.map(([k]) => esc(r[k])).join(","))];
  return new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
}

export function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
