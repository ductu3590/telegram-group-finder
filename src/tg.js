// Kết nối MTProto TRỰC TIẾP từ trình duyệt tới Telegram (WebSocket tới *.web.telegram.org).
// Server của trang web không tham gia và không nhìn thấy số điện thoại, mã OTP hay phiên đăng nhập.
import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions";
import { CustomFile } from "telegram/client/uploads";
import { Buffer } from "buffer";
import { store } from "./store.js";
import { expandKeywords, detectAdsPolicy, relevance, activityLabel, formatReport } from "./core.js";

let client = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_FLOOD_WAIT = 600;

export function makeClient(api, session = "") {
  client = new TelegramClient(new StringSession(session), Number(api.apiId), api.apiHash, {
    connectionRetries: 5,
    useWSS: true,
    floodSleepThreshold: 0, // tự xử lý FloodWait để hiện thông báo
    deviceModel: "Telegram Group Finder (web)",
    appVersion: "2.0",
  });
  client.setLogLevel("error");
  return client;
}

export function getClient() { return client; }

async function connectWithTimeout(ms = 25000) {
  let t;
  const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(
    "Không kết nối được tới Telegram. Mạng hoặc VPN có thể đang chặn *.web.telegram.org; thử mạng khác.")), ms); });
  try { await Promise.race([client.connect(), timeout]); } finally { clearTimeout(t); }
}

/** Khôi phục phiên đã lưu trong trình duyệt (nếu có). */
export async function resume() {
  const api = store.getApi();
  const session = store.getSession();
  if (!api || !session) return null;
  makeClient(api, session);
  await connectWithTimeout();
  if (!(await client.checkAuthorization())) return null;
  return client.getMe();
}

/**
 * Đăng nhập. ui cung cấp các hàm async: askCode(), askPassword(hint), onError(msg).
 */
export async function login(api, phone, remember, ui) {
  makeClient(api);
  await connectWithTimeout();
  await client.start({
    phoneNumber: async () => phone,
    phoneCode: async () => ui.askCode(),
    password: async (hint) => ui.askPassword(hint),
    onError: async (err) => {
      const m = err.errorMessage || err.message || String(err);
      const retry = ["PHONE_CODE_INVALID", "PASSWORD_HASH_INVALID"].some((x) => m.includes(x));
      ui.onError(friendlyError(m));
      return !retry; // true = dừng, false = hỏi lại
    },
  });
  store.setApi(api, remember);
  store.setSession(client.session.save(), remember);
  return client.getMe();
}

export async function logout() {
  try { if (client) await client.invoke(new Api.auth.LogOut()); } catch { /* bỏ qua */ }
  try { if (client) await client.disconnect(); } catch { /* bỏ qua */ }
  client = null;
  store.clearAll();
}

export function friendlyError(m) {
  if (m.includes("API_ID_INVALID") || m.includes("API_ID_PUBLISHED_FLOOD")) return "API ID/API Hash không hợp lệ. Kiểm tra lại ở my.telegram.org.";
  if (m.includes("PHONE_NUMBER_INVALID")) return "Số điện thoại không hợp lệ. Nhập dạng +84912345678.";
  if (m.includes("PHONE_CODE_INVALID")) return "Mã OTP sai, nhập lại.";
  if (m.includes("PHONE_CODE_EXPIRED")) return "Mã OTP đã hết hạn. Tải lại trang và gửi mã mới.";
  if (m.includes("PASSWORD_HASH_INVALID")) return "Mật khẩu 2 lớp không đúng, nhập lại.";
  if (m.includes("FLOOD")) return "Telegram tạm chặn do thao tác quá nhiều. Đợi một lúc rồi thử lại. " + m;
  return m;
}

async function call(fn, label, log) {
  for (let i = 0; i < 3; i++) {
    try { return await fn(); } catch (e) {
      const s = e.seconds;
      if (e.errorMessage && e.errorMessage.includes("FLOOD") && s) {
        if (s > MAX_FLOOD_WAIT) { log(`! Telegram yêu cầu chờ ${s}s (${label}), quá lâu. Dừng để bảo vệ tài khoản.`); throw e; }
        log(`… Telegram yêu cầu chờ ${s}s (${label}), đang chờ`);
        await sleep((s + 2) * 1000);
        continue;
      }
      throw e;
    }
  }
}
const isFlood = (e) => e && e.errorMessage && e.errorMessage.includes("FLOOD");

function chatUsername(c) {
  if (c.username) return c.username;
  for (const u of c.usernames || []) if (u.active) return u.username;
  return "";
}
function chatType(c) { return c.gigagroup ? "broadcast group" : c.megagroup ? "nhóm" : "kênh"; }
const isGroup = (c) => !!(c.megagroup || c.gigagroup);

async function fetchDetails(c, sample, log) {
  const d = { about: "", members: c.participantsCount ?? null, online: null, last_post: null, posts_per_day: null, error: "" };
  try {
    const full = await call(() => client.invoke(new Api.channels.GetFullChannel({ channel: c })), `chi tiết ${c.title}`, log);
    d.about = full.fullChat.about || "";
    d.members = full.fullChat.participantsCount ?? d.members;
    d.online = full.fullChat.onlineCount ?? null;
  } catch (e) { if (isFlood(e)) throw e; d.error = "full: " + (e.errorMessage || e.message); }
  if (sample > 0) {
    try {
      const msgs = await call(() => client.getMessages(c, { limit: sample }), `tin nhắn ${c.title}`, log);
      const dates = [...msgs].map((m) => m && m.date).filter(Boolean);
      if (dates.length) {
        const newest = Math.max(...dates), oldest = Math.min(...dates);
        d.last_post = newest * 1000;
        const spanDays = Math.max((newest - oldest) / 86400, 1 / 24);
        d.posts_per_day = dates.length > 1 ? Math.round((dates.length / spanDays) * 100) / 100 : null;
      }
    } catch (e) { if (isFlood(e)) throw e; d.error = (d.error + " msgs: " + (e.errorMessage || e.message)).trim(); }
  }
  return d;
}

/** Tìm nhóm/kênh công khai theo từ khóa. Chỉ đọc: không join, không gửi tin vào nhóm. */
export async function search(baseKeywords, opt, log, shouldStop) {
  const queries = opt.noExpand ? baseKeywords : expandKeywords(baseKeywords);
  const found = new Map();
  log(`Tìm ${queries.length} truy vấn…`);
  for (let i = 0; i < queries.length; i++) {
    if (shouldStop()) { log("Đã dừng theo yêu cầu."); break; }
    const q = queries[i];
    let res;
    try { res = await call(() => client.invoke(new Api.contacts.Search({ q, limit: 100 })), `tìm '${q}'`, log); }
    catch (e) { if (isFlood(e)) break; log(`  lỗi '${q}': ${e.errorMessage || e.message}`); continue; }
    const chats = (res.chats || []).filter((c) => c.className === "Channel" && chatUsername(c));
    let fresh = 0;
    for (const c of chats) {
      const id = c.id.toString();
      if (!found.has(id)) { found.set(id, { c, qs: new Set() }); fresh++; }
      found.get(id).qs.add(q);
    }
    log(`  [${i + 1}/${queries.length}] '${q}': ${chats.length} kết quả, ${fresh} mới (tổng ${found.size})`);
    await sleep(opt.delay * 1000);
  }

  const items = [...found.values()].filter(({ c }) => opt.type === "all" || (opt.type === "group") === isGroup(c));
  log(`Lấy chi tiết ${items.length} nhóm/kênh…`);
  const rows = [];
  const newCache = {};
  const now = Date.now();
  for (let i = 0; i < items.length; i++) {
    if (shouldStop()) { log("Đã dừng theo yêu cầu; giữ phần đã có."); break; }
    const { c, qs } = items[i];
    const id = c.id.toString();
    let d;
    if (opt.noDetails) d = { about: "", members: c.participantsCount ?? null, error: "" };
    else {
      d = store.getDetail(id);
      if (!d) {
        try { d = await fetchDetails(c, opt.sample, log); }
        catch { log("Dừng lấy chi tiết do Telegram giới hạn tốc độ; giữ phần đã có."); break; }
        d._at = now;
        newCache[id] = d;
        if (Object.keys(newCache).length % 20 === 0) store.putDetails(newCache);
        await sleep(opt.delay * 1000);
      }
    }
    const members = d.members || 0;
    const username = chatUsername(c);
    const days = d.last_post ? Math.round(((now - d.last_post) / 86400000) * 10) / 10 : null;
    const [policy, evidence] = detectAdsPolicy(`${c.title}\n${d.about}`);
    const score = relevance(baseKeywords, c.title, d.about, username);
    const reasons = [];
    if (members < opt.minMembers) reasons.push(members ? `${members} thành viên < ${opt.minMembers}` : `không đọc được số thành viên (< ${opt.minMembers})`);
    if (score < opt.minScore) reasons.push(`điểm liên quan ${score} < ${opt.minScore}`);
    const row = {
      excluded: reasons.join("; "), score, title: c.title, type: chatType(c), username,
      link: `https://t.me/${username}`, members, online: d.online ?? null,
      activity: opt.noDetails ? "" : activityLabel(days, d.posts_per_day), days_since_last_post: days,
      posts_per_day: d.posts_per_day ?? null, ads_policy: policy, ads_evidence: evidence.join("; "),
      about: (d.about || "").replace(/\n/g, " ").slice(0, 500), matched_queries: [...qs].sort().join(", "),
      chat_id: id, scam_or_fake: c.scam || c.fake ? "CÓ" : "", error: d.error || "",
    };
    rows.push(row);
    const mark = reasons.length ? "✗" : "✓";
    log(`  ${mark} [${i + 1}/${items.length}] ${c.title} (@${username}) · ${members} TV · điểm ${score} · QC: ${policy}` +
      (reasons.length ? ` — LOẠI: ${row.excluded}` : "") + (row.error ? ` [lỗi: ${row.error}]` : ""));
  }
  store.putDetails(newCache);
  rows.sort((a, b) => b.score - a.score || b.members - a.members);
  const kept = rows.filter((r) => !r.excluded).length;
  log(`Xong: giữ ${kept}/${rows.length} mục.` + (kept < rows.length ? ` Mục bị loại vẫn xem được khi tick "Hiện cả mục bị loại".` : ""));
  return rows;
}

/** Gửi danh sách link (và file Excel) về Saved Messages của CHÍNH người dùng. */
export async function sendToSaved(rows, title, xlsxBlob, log = () => {}) {
  const chunks = formatReport(rows, title);
  for (let i = 0; i < chunks.length; i++) {
    await call(() => client.sendMessage("me", { message: chunks[i], linkPreview: false }), "gửi báo cáo", log);
    if (i < chunks.length - 1) await sleep(1500);
  }
  if (xlsxBlob) {
    const buf = Buffer.from(await xlsxBlob.arrayBuffer());
    const name = `telegram_groups_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.xlsx`;
    await call(() => client.sendFile("me", { file: new CustomFile(name, buf.length, "", buf), caption: "File Excel đầy đủ", forceDocument: true }), "gửi file", log);
  }
  return chunks.length;
}
