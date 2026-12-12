// Mọi dữ liệu chỉ nằm trên trình duyệt của người dùng. Server không nhận bất kỳ dữ liệu nào.
const P = "tgf_";
const DETAIL_TTL = 72 * 3600 * 1000;
const MAX_CACHE = 3000;

function area(remember) { return remember ? localStorage : sessionStorage; }

export const store = {
  getApi() { return JSON.parse(localStorage.getItem(P + "api") || sessionStorage.getItem(P + "api") || "null"); },
  setApi(api, remember) { area(remember).setItem(P + "api", JSON.stringify(api)); },
  getSession() { return localStorage.getItem(P + "session") || sessionStorage.getItem(P + "session") || ""; },
  setSession(s, remember) { area(remember).setItem(P + "session", s); },
  remembered() { return localStorage.getItem(P + "api") !== null; },

  getResults() { return JSON.parse(localStorage.getItem(P + "results") || "null"); },
  setResults(obj) { try { localStorage.setItem(P + "results", JSON.stringify(obj)); } catch { /* đầy bộ nhớ: bỏ qua */ } },

  getDetail(id) {
    const c = JSON.parse(localStorage.getItem(P + "cache") || "{}")[id];
    return c && Date.now() - c._at < DETAIL_TTL ? c : null;
  },
  putDetails(map) {
    let cache = JSON.parse(localStorage.getItem(P + "cache") || "{}");
    Object.assign(cache, map);
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHE) {
      keys.sort((a, b) => cache[a]._at - cache[b]._at).slice(0, keys.length - MAX_CACHE).forEach((k) => delete cache[k]);
    }
    try { localStorage.setItem(P + "cache", JSON.stringify(cache)); } catch { localStorage.removeItem(P + "cache"); }
  },

  clearAll() {
    for (const s of [localStorage, sessionStorage]) Object.keys(s).filter((k) => k.startsWith(P)).forEach((k) => s.removeItem(k));
  },
};
