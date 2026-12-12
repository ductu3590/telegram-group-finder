import { parseKeywords } from "./core.js";
import { store } from "./store.js";
import * as tg from "./tg.js";
import { xlsxBlob, csvBlob, download } from "./export.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let rows = [], visible = [], sortKey = "score", sortDir = -1, stopFlag = false, running = false, lastKeywords = [];

// ------------------------------------------------------------------ tabs
function showTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("hidden", t.id !== "tab-" + name));
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); showTab(a.dataset.goto); }));

function setMsg(text, kind = "err") { $("login-msg").textContent = text; $("login-msg").className = "msg " + kind; }

function setLoggedIn(me) {
  const name = me ? [me.firstName, me.lastName].filter(Boolean).join(" ") : "";
  $("who").innerHTML = me ? `Đã đăng nhập: <b>${esc(name)}</b>${me.username ? " @" + esc(me.username) : ""} · <a href="#" id="btn-logout">Đăng xuất</a>` : "";
  $("nav-search").disabled = !me;
  $("btn-send").disabled = !me;
  if (me) $("btn-logout").addEventListener("click", async (e) => {
    e.preventDefault();
    if (!confirm("Đăng xuất Telegram và xóa mọi dữ liệu của tool trên trình duyệt này?")) return;
    await tg.logout(); location.reload();
  });
}

// ------------------------------------------------------------------ login
function waitFor(stepId, inputId, btnId) {
  ["step-phone", "step-code", "step-pw"].forEach((s) => $(s).classList.toggle("hidden", s !== stepId));
  $(inputId).value = ""; $(inputId).focus();
  return new Promise((resolve) => {
    const go = () => { const v = $(inputId).value.trim(); if (!v) return; cleanup(); resolve(v); };
    const key = (e) => { if (e.key === "Enter") go(); };
    const cleanup = () => { $(btnId).removeEventListener("click", go); $(inputId).removeEventListener("keydown", key); };
    $(btnId).addEventListener("click", go);
    $(inputId).addEventListener("keydown", key);
  });
}

$("btn-send-code").addEventListener("click", async () => {
  const api = { apiId: $("api_id").value.trim(), apiHash: $("api_hash").value.trim() };
  const phone = $("phone").value.replace(/[\s.-]/g, "");
  if (!/^\d+$/.test(api.apiId)) return setMsg("API ID phải là dãy số.");
  if (!/^[0-9a-f]{32}$/i.test(api.apiHash)) return setMsg("API Hash phải gồm 32 ký tự 0-9, a-f.");
  if (!/^\+\d{8,15}$/.test(phone)) return setMsg("Số điện thoại phải ở dạng +84912345678.");
  $("btn-send-code").disabled = true;
  setMsg("Đang kết nối Telegram…", "ok");
  try {
    const me = await tg.login(api, phone, $("remember").checked, {
      askCode: () => { setMsg("Telegram đã gửi mã vào app Telegram của anh.", "ok"); return waitFor("step-code", "code", "btn-code"); },
      askPassword: (hint) => { $("pw-hint").textContent = hint ? `(gợi ý: ${hint})` : ""; setMsg("Tài khoản bật xác minh 2 bước.", "ok"); return waitFor("step-pw", "password", "btn-pw"); },
      onError: (m) => setMsg(m),
    });
    setMsg("Đăng nhập thành công.", "ok");
    setLoggedIn(me);
    showTab("search");
  } catch (e) {
    setMsg(tg.friendlyError(e.errorMessage || e.message || String(e)));
    ["step-phone", "step-code", "step-pw"].forEach((s) => $(s).classList.toggle("hidden", s !== "step-phone"));
  } finally { $("btn-send-code").disabled = false; }
});

// ------------------------------------------------------------------ search
function log(m) {
  $("log").classList.remove("hidden");
  $("log").textContent += `${new Date().toLocaleTimeString("vi-VN")} ${m}\n`;
  $("log").scrollTop = 1e9;
}

$("btn-run").addEventListener("click", async () => {
  if (running) return;
  const keywords = parseKeywords($("keywords").value);
  if (!keywords.length) return alert("Chưa nhập từ khóa");
  const opt = {
    type: $("type").value, minMembers: +$("min_members").value || 0, minScore: +$("min_score").value || 0,
    sample: Math.min(Math.max(+$("sample").value || 0, 0), 100), noDetails: $("no_details").checked,
    noExpand: $("no_expand").checked, delay: 2,
  };
  running = true; stopFlag = false; lastKeywords = keywords;
  $("btn-run").disabled = true; $("btn-stop").classList.remove("hidden"); $("log").textContent = "";
  $("job-status").textContent = "Đang chạy… (giữ tab này mở)";
  try {
    rows = await tg.search(keywords, opt, log, () => stopFlag);
    store.setResults({ at: Date.now(), keywords, rows });
    const kept = rows.filter((r) => !r.excluded);
    $("job-status").textContent = `Xong: ${kept.length}/${rows.length} đạt bộ lọc.`;
    render(); updateMeta();
    if ($("send_when_done").checked && kept.length) {
      const n = await tg.sendToSaved(kept, `Kết quả tìm: ${keywords.slice(0, 3).join(", ")}`, await xlsxBlob(rows), log);
      log(`Đã gửi ${n} tin + file Excel về Saved Messages.`);
    }
  } catch (e) {
    log("Lỗi: " + (e.errorMessage || e.message)); $("job-status").textContent = "Có lỗi, xem log.";
  } finally {
    running = false; $("btn-run").disabled = false; $("btn-stop").classList.add("hidden");
  }
});
$("btn-stop").addEventListener("click", () => { stopFlag = true; });
window.addEventListener("beforeunload", (e) => { if (running) { e.preventDefault(); e.returnValue = ""; } });

// ------------------------------------------------------------------ results
const COLS = [["score", "Điểm"], ["title", "Tên"], ["type", "Loại"], ["members", "Thành viên"], ["online", "Online"],
  ["activity", "Hoạt động"], ["days_since_last_post", "Ngày từ tin cuối"], ["posts_per_day", "Tin/ngày"], ["ads_policy", "Quảng cáo"], ["about", "Mô tả"]];

function adsTag(p) {
  const cls = { "cho phép": "t-ok", "trả phí/liên hệ admin": "t-paid", "cấm": "t-bad" }[p] || "t-unk";
  return `<span class="tag ${cls}">${esc(p)}</span>`;
}
function render() {
  $("thead").innerHTML = COLS.map(([k, l]) => `<th data-k="${k}">${l}${sortKey === k ? (sortDir < 0 ? " ▼" : " ▲") : ""}</th>`).join("");
  const t = $("f-text").value.toLowerCase(), ads = $("f-ads").value, typ = $("f-type").value, act = $("f-act").value, mem = +$("f-mem").value || 0;
  visible = rows.filter((r) => ($("f-excl").checked || !r.excluded) &&
      (!t || `${r.title} ${r.about} ${r.username}`.toLowerCase().includes(t)) && (!ads || r.ads_policy === ads) &&
      (!typ || r.type === typ) && (r.members || 0) >= mem && (!act || (r.days_since_last_post != null && r.days_since_last_post <= 7)))
    .sort((a, b) => { const x = a[sortKey] ?? -Infinity, y = b[sortKey] ?? -Infinity; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
  $("count").textContent = `(${visible.length}/${rows.length})`;
  $("tbody").innerHTML = visible.map((r) => `<tr>
    <td class="num">${r.score}</td>
    <td><a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a><br><span class="muted">@${esc(r.username)}</span>${r.scam_or_fake ? ' <span class="tag t-bad">SCAM/FAKE</span>' : ""}</td>
    <td>${esc(r.type)}</td>
    <td class="num">${(r.members || 0).toLocaleString("vi-VN")}</td>
    <td class="num">${r.online ?? ""}</td>
    <td>${esc(r.activity)}</td>
    <td class="num">${r.days_since_last_post ?? ""}</td>
    <td class="num">${r.posts_per_day ?? ""}</td>
    <td>${adsTag(r.ads_policy)}${r.ads_evidence ? `<br><span class="muted">${esc(r.ads_evidence)}</span>` : ""}</td>
    <td class="about">${r.excluded ? `<span class="tag t-bad">Bị loại: ${esc(r.excluded)}</span><br>` : ""}${esc(r.about)}</td></tr>`).join("");
}
function updateMeta() {
  const saved = store.getResults();
  $("results-meta").textContent = saved ? `Lượt tìm lúc ${new Date(saved.at).toLocaleString("vi-VN")} · từ khóa: ${saved.keywords.join(", ")} · lưu trong trình duyệt này` : "Chưa có kết quả.";
}
$("thead").addEventListener("click", (e) => { const k = e.target.closest("th")?.dataset.k; if (!k) return; sortDir = sortKey === k ? -sortDir : -1; sortKey = k; render(); });
["f-text", "f-mem"].forEach((id) => $(id).addEventListener("input", render));
["f-ads", "f-type", "f-act", "f-excl"].forEach((id) => $(id).addEventListener("change", render));

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
$("btn-xlsx").addEventListener("click", async () => rows.length && download(await xlsxBlob(rows), `telegram_groups_${stamp()}.xlsx`));
$("btn-csv").addEventListener("click", () => rows.length && download(csvBlob(rows), `telegram_groups_${stamp()}.csv`));
$("btn-send").addEventListener("click", async () => {
  if (!tg.getClient()) return alert("Cần đăng nhập Telegram trước");
  if (!visible.length) return alert("Không có mục nào đang hiện");
  if (!confirm(`Gửi ${visible.length} link (kèm file Excel) về Saved Messages của anh?`)) return;
  $("btn-send").disabled = true; $("send-msg").textContent = "Đang gửi…";
  try {
    const n = await tg.sendToSaved(visible, `Danh sách nhóm: ${(lastKeywords.length ? lastKeywords : store.getResults()?.keywords || []).slice(0, 3).join(", ")}`, await xlsxBlob(visible));
    $("send-msg").textContent = `Đã gửi ${n} tin + file Excel về Saved Messages.`;
  } catch (e) { $("send-msg").textContent = "Lỗi: " + (e.errorMessage || e.message); }
  $("btn-send").disabled = false;
});

$("btn-wipe").addEventListener("click", async (e) => {
  e.preventDefault();
  if (!confirm("Xóa API, phiên đăng nhập, kết quả và cache của tool trên trình duyệt này? (Phiên Telegram cũng được đăng xuất)")) return;
  await tg.logout(); location.reload();
});

// ------------------------------------------------------------------ khởi động
(async () => {
  const saved = store.getResults();
  if (saved) { rows = saved.rows; render(); }
  updateMeta();
  const api = store.getApi();
  if (api) { $("api_id").value = api.apiId; $("api_hash").value = api.apiHash; $("remember").checked = store.remembered(); }
  if (store.getSession()) {
    showTab("login"); setMsg("Đang khôi phục phiên đăng nhập…", "ok");
    try {
      const me = await tg.resume();
      if (me) { setLoggedIn(me); setMsg("", "ok"); showTab("search"); return; }
      setMsg("Phiên đã hết hạn, đăng nhập lại.");
    } catch (e) { setMsg("Không khôi phục được phiên: " + (e.errorMessage || e.message)); }
  } else showTab(api ? "login" : "guide");
  setLoggedIn(null);
})();
