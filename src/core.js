// Xử lý văn bản, chấm điểm liên quan, nhận diện chính sách quảng cáo. Chạy hoàn toàn trên trình duyệt.

export function stripAccents(s) {
  return (s || "").replace(/đ/g, "d").replace(/Đ/g, "D").normalize("NFD").replace(/[̀-ͯ]/g, "");
}
export const norm = (s) => stripAccents(s).toLowerCase().replace(/\s+/g, " ").trim();

export function parseKeywords(text) {
  return text.split(/[\n,]/).map((k) => k.trim()).filter((k) => k && !k.startsWith("#"));
}

/** Thêm biến thể không dấu và viết liền để tăng độ phủ tìm kiếm. */
export function expandKeywords(keywords) {
  const out = [];
  const seen = new Set();
  for (const k of keywords) {
    for (const v of [k, stripAccents(k), k.replace(/\s+/g, "")]) {
      if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); out.push(v); }
    }
  }
  return out;
}

const ADS_BANNED = [
  /cam (quang cao|qc|spam|pr|link|rao vat)/, /khong (quang cao|qc|spam|pr|gui link|rao vat)/, /nghiem cam/,
  /no (ads?|spam|advertis\w*|promo\w*|links?|selling)/, /ads? (not allowed|prohibited|forbidden)/,
  /spam.{0,15}(ban|kick|block)/, /(ban|kick).{0,15}spam/, /\bkhong pr\b/,
];
const ADS_PAID = [
  /(lien he|ib|inbox|ibx).{0,25}(quang cao|qc|ads|pr)/, /(nhan|bao gia|booking|dat) (quang cao|qc|ads|pr)/,
  /(ads|advertis\w*|promo\w*|pr)\s*[:@]/, /for (ads|advertis\w*|promo\w*|cooperation)/, /(paid|book) (ads|post|pin)/,
  /(quang cao|qc|ads) (tra phi|co phi|lien he)/, /ghim bai/,
];
const ADS_ALLOWED = [
  /(cho phep|duoc|thoai mai|tu do|free) (quang cao|qc|dang bai|pr|ads)/, /ads? allowed/, /free ads/,
  /rao vat/, /mua ban/, /cho (dang|rao)/, /(group|nhom) (quang cao|rao|pr|ads)/, /self.?promo\w* (ok|allowed)/,
];

export function detectAdsPolicy(text) {
  const t = norm(text);
  const hits = (pats) => pats.map((p) => t.match(p)).filter(Boolean).map((m) => m[0]);
  const banned = hits(ADS_BANNED), paid = hits(ADS_PAID), allowed = hits(ADS_ALLOWED);
  if (banned.length) return ["cấm", banned];
  if (paid.length) return ["trả phí/liên hệ admin", paid];
  if (allowed.length) return ["cho phép", allowed];
  return ["không rõ", []];
}

export function relevance(keywords, title, about, username) {
  const titleN = norm(`${title} ${username}`);
  const hay = norm(`${title} ${username} ${about}`);
  let score = 0;
  for (const k of keywords) {
    const kn = norm(k);
    if (!kn) continue;
    if (titleN.includes(kn) || titleN.replace(/ /g, "").includes(kn.replace(/ /g, ""))) score += 3;
    else if (hay.includes(kn)) score += 1;
  }
  return score;
}

export function activityLabel(days, perDay) {
  if (days == null) return "không đọc được";
  if (days > 30) return "chết (>30 ngày)";
  if (days > 7) return "thấp";
  if (perDay != null && perDay >= 10) return "rất cao";
  if (perDay != null && perDay >= 1) return "cao";
  return "trung bình";
}

/** Ghép danh sách link thành các tin ≤ 4096 ký tự để gửi về Saved Messages. */
export function formatReport(rows, title = "Danh sách nhóm Telegram", maxLen = 3900) {
  const chunks = [];
  let cur = `📋 ${title} (${rows.length} mục)\n`;
  rows.forEach((r, i) => {
    const line = `\n${i + 1}. ${r.title} · ${r.type} · ${(r.members || 0).toLocaleString("vi-VN")} TV · QC: ${r.ads_policy}\n${r.link}\n`;
    if (cur.length + line.length > maxLen) { chunks.push(cur); cur = ""; }
    cur += line;
  });
  if (cur.trim()) chunks.push(cur);
  return chunks;
}
