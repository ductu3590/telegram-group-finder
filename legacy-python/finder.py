#!/usr/bin/env python3
"""
Telegram Group Finder: tìm nhóm/kênh Telegram CÔNG KHAI theo từ khóa và xuất bảng.

- Chỉ đọc: dùng contacts.SearchRequest (tìm kiếm toàn cục của Telegram) và đọc
  thông tin công khai của nhóm/kênh. KHÔNG join nhóm, KHÔNG gửi tin.
- Đăng nhập bằng tài khoản Telegram của chính bạn (API ID/HASH lấy ở my.telegram.org).
"""
import argparse
import asyncio
import csv
import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from telethon import TelegramClient, errors
from telethon.tl.functions.channels import GetFullChannelRequest
from telethon.tl.functions.contacts import SearchRequest
from telethon.tl.types import Channel

DATA_DIR = Path(os.getenv("DATA_DIR", "./data"))
CACHE_FILE = DATA_DIR / "cache.json"
MAX_FLOOD_WAIT = int(os.getenv("MAX_FLOOD_WAIT", "600"))  # giây; chờ lâu hơn thì dừng


# ---------------------------------------------------------------- text helpers
def strip_accents(s: str) -> str:
    s = s.replace("đ", "d").replace("Đ", "D")
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", strip_accents(s or "").lower()).strip()


def expand_keywords(keywords):
    """Thêm biến thể không dấu và viết liền để tăng độ phủ tìm kiếm."""
    out = []
    for k in keywords:
        k = k.strip()
        if not k or k.startswith("#"):
            continue
        for v in (k, strip_accents(k), k.replace(" ", "")):
            if v and v.lower() not in {x.lower() for x in out}:
                out.append(v)
    return out


# Mẫu nhận diện chính sách quảng cáo (so khớp trên văn bản đã bỏ dấu, chữ thường)
ADS_BANNED = [
    r"cam (quang cao|qc|spam|pr|link|rao vat)", r"khong (quang cao|qc|spam|pr|gui link|rao vat)",
    r"nghiem cam", r"no (ads?|spam|advertis\w*|promo\w*|links?|selling)", r"ads? (not allowed|prohibited|forbidden)",
    r"spam.{0,15}(ban|kick|block)", r"(ban|kick).{0,15}spam", r"\bkhong pr\b",
]
ADS_PAID = [
    r"(lien he|ib|inbox|ibx).{0,25}(quang cao|qc|ads|pr)", r"(nhan|bao gia|booking|dat) (quang cao|qc|ads|pr)",
    r"(ads|advertis\w*|promo\w*|pr)\s*[:@]", r"for (ads|advertis\w*|promo\w*|cooperation)", r"(paid|book) (ads|post|pin)",
    r"(quang cao|qc|ads) (tra phi|co phi|lien he)", r"ghim bai",
]
ADS_ALLOWED = [
    r"(cho phep|duoc|thoai mai|tu do|free) (quang cao|qc|dang bai|pr|ads)", r"ads? allowed", r"free ads",
    r"rao vat", r"mua ban", r"cho (dang|rao)", r"(group|nhom) (quang cao|rao|pr|ads)", r"self.?promo\w* (ok|allowed)",
]


def detect_ads_policy(text: str):
    t = norm(text)
    hits = lambda pats: [m.group(0) for p in pats for m in [re.search(p, t)] if m]
    banned, paid, allowed = hits(ADS_BANNED), hits(ADS_PAID), hits(ADS_ALLOWED)
    if banned:
        return "cấm", banned
    if paid:
        return "trả phí/liên hệ admin", paid
    if allowed:
        return "cho phép", allowed
    return "không rõ", []


def relevance(keywords, title, about, username):
    hay = norm(f"{title} {username} {about}")
    title_n = norm(f"{title} {username}")
    score = 0
    for k in keywords:
        kn = norm(k)
        if not kn:
            continue
        if kn in title_n or kn.replace(" ", "") in title_n.replace(" ", ""):
            score += 3
        elif kn in hay:
            score += 1
    return score


def activity_label(days_since_last, posts_per_day):
    if days_since_last is None:
        return "không đọc được"
    if days_since_last > 30:
        return "chết (>30 ngày)"
    if days_since_last > 7:
        return "thấp"
    if posts_per_day is not None and posts_per_day >= 10:
        return "rất cao"
    if posts_per_day is not None and posts_per_day >= 1:
        return "cao"
    return "trung bình"


# --------------------------------------------------------------- telegram ops
_LOG = [lambda m: print(m, file=sys.stderr)]  # được collect() thay bằng hàm log của web/CLI


async def safe_call(coro_factory, label=""):
    """Gọi API, tự chờ khi bị FloodWait (giới hạn tốc độ của Telegram)."""
    for _ in range(3):
        try:
            return await coro_factory()
        except errors.FloodWaitError as e:
            if e.seconds > MAX_FLOOD_WAIT:
                _LOG[0](f"  ! FloodWait {e.seconds}s quá lâu ({label}). Dừng để bảo vệ tài khoản.")
                raise
            _LOG[0](f"  … Telegram yêu cầu chờ {e.seconds}s ({label}), đang chờ")
            await asyncio.sleep(e.seconds + 2)
    return None


async def search_keyword(client, q, limit):
    res = await safe_call(lambda: client(SearchRequest(q=q, limit=limit)), f"search '{q}'")
    found = []
    for c in (res.chats if res else []):
        if isinstance(c, Channel) and chat_username(c):  # chỉ lấy nhóm/kênh công khai có username
            found.append(c)
    return found


def chat_username(c):
    if getattr(c, "username", None):
        return c.username
    for u in getattr(c, "usernames", None) or []:
        if u.active:
            return u.username
    return ""


def chat_type(c):
    if getattr(c, "gigagroup", False):
        return "broadcast group"
    if getattr(c, "megagroup", False):
        return "nhóm"
    return "kênh"


async def fetch_details(client, c, sample):
    d = {"about": "", "members": getattr(c, "participants_count", None), "online": None,
         "last_post": None, "posts_per_day": None, "linked_chat_id": None, "error": ""}
    try:
        full = await safe_call(lambda: client(GetFullChannelRequest(c)), f"full {c.id}")
        fc = full.full_chat
        d["about"] = fc.about or ""
        d["members"] = fc.participants_count or d["members"]
        d["online"] = getattr(fc, "online_count", None)
        d["linked_chat_id"] = getattr(fc, "linked_chat_id", None)
    except errors.FloodWaitError:
        raise
    except Exception as e:  # nhóm hạn chế, bị khóa…
        d["error"] = f"full: {type(e).__name__}"
    if sample > 0:
        try:
            msgs = await safe_call(lambda: client.get_messages(c, limit=sample), f"msgs {c.id}")
            dates = [m.date for m in (msgs or []) if m and m.date]
            if dates:
                newest, oldest = max(dates), min(dates)
                d["last_post"] = newest.isoformat()
                span_days = max((newest - oldest).total_seconds() / 86400, 1 / 24)
                d["posts_per_day"] = round(len(dates) / span_days, 2) if len(dates) > 1 else None
        except errors.FloodWaitError:
            raise
        except Exception as e:
            d["error"] = (d["error"] + f" msgs: {type(e).__name__}").strip()
    return d


# ------------------------------------------------------------------- outputs
COLUMNS = ["excluded", "score", "title", "type", "username", "link", "members", "online", "activity",
           "days_since_last_post", "posts_per_day", "ads_policy", "ads_evidence", "about",
           "matched_queries", "chat_id", "scam_or_fake", "error"]


def write_outputs(all_rows, out_dir: Path, stamp: str):
    out_dir.mkdir(parents=True, exist_ok=True)
    rows = [r for r in all_rows if not r.get("excluded")]
    excluded = [r for r in all_rows if r.get("excluded")]
    csv_path = out_dir / f"telegram_groups_{stamp}.csv"
    with open(csv_path, "w", newline="", encoding="utf-8-sig") as f:  # utf-8-sig để Excel đọc tiếng Việt
        w = csv.DictWriter(f, fieldnames=COLUMNS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows + excluded)  # mục bị loại nằm cuối, có cột excluded ghi lý do
    paths = [csv_path]
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font
        wb = Workbook()
        widths = {"title": 40, "about": 60, "ads_evidence": 30, "link": 32, "matched_queries": 30, "excluded": 30}
        for n, (name, data) in enumerate((("groups", rows), ("bi_loai", excluded))):
            ws = wb.active if n == 0 else wb.create_sheet()
            ws.title = name
            ws.append(COLUMNS)
            for cell in ws[1]:
                cell.font = Font(bold=True)
            for r in data:
                ws.append([r.get(k) for k in COLUMNS])
            for i, r in enumerate(data, start=2):
                ws.cell(row=i, column=COLUMNS.index("link") + 1).hyperlink = r["link"]
            for idx, col in enumerate(COLUMNS, start=1):
                ws.column_dimensions[ws.cell(row=1, column=idx).column_letter].width = widths.get(col, 14)
            ws.auto_filter.ref = ws.dimensions
            ws.freeze_panes = "C2"
        xlsx_path = out_dir / f"telegram_groups_{stamp}.xlsx"
        wb.save(xlsx_path)
        paths.append(xlsx_path)
    except ImportError:
        pass
    return paths


def format_report(rows, title="Danh sách nhóm Telegram", max_len=3900):
    """Ghép danh sách link thành các tin nhắn ≤ 4096 ký tự để gửi về Telegram của chính mình."""
    head = f"📋 {title} ({len(rows)} mục)\n"
    chunks, cur = [], head
    for i, r in enumerate(rows, 1):
        mem = f"{r.get('members') or 0:,}".replace(",", ".")
        line = f"\n{i}. {r['title']} · {r['type']} · {mem} TV · QC: {r['ads_policy']}\n{r['link']}\n"
        if len(cur) + len(line) > max_len:
            chunks.append(cur)
            cur = ""
        cur += line
    if cur.strip():
        chunks.append(cur)
    return chunks


# ---------------------------------------------------------------------- main
def load_cache():
    try:
        return json.loads(CACHE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_cache(cache):
    CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")


def read_keywords(lines):
    return [k.strip() for k in lines if k.strip() and not k.strip().startswith("#")]


async def collect(client, base_keywords, args, log=print, should_stop=lambda: False):
    """Lõi tìm kiếm dùng chung cho CLI và web. Trả về danh sách dòng đã sắp xếp."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    _LOG[0] = log
    queries = expand_keywords(base_keywords) if not args.no_expand else base_keywords
    cache = load_cache()
    found = {}  # id -> (chat, set(queries))
    log(f"Tìm {len(queries)} truy vấn…")
    for i, q in enumerate(queries, 1):
        if should_stop():
            log("Đã dừng theo yêu cầu.")
            break
        try:
            chats = await search_keyword(client, q, args.limit)
        except errors.FloodWaitError:
            log("Dừng tìm do FloodWait quá lâu.")
            break
        new = 0
        for c in chats:
            if c.id not in found:
                found[c.id] = (c, set())
                new += 1
            found[c.id][1].add(q)
        log(f"  [{i}/{len(queries)}] '{q}': {len(chats)} kết quả, {new} mới (tổng {len(found)})")
        await asyncio.sleep(args.delay)

    def is_group(c):
        return bool(getattr(c, "megagroup", False) or getattr(c, "gigagroup", False))
    items = [(c, qs) for c, qs in found.values()
             if args.type == "all" or (args.type == "group") == is_group(c)]
    log(f"Lấy chi tiết {len(items)} nhóm/kênh…")

    now = datetime.now(timezone.utc)
    rows = []
    for i, (c, qs) in enumerate(items, 1):
        if should_stop():
            log("Đã dừng theo yêu cầu; xuất phần đã có.")
            break
        key = str(c.id)
        cached = cache.get(key)
        fresh = cached and (now - datetime.fromisoformat(cached["_at"])).total_seconds() < args.cache_hours * 3600
        if args.no_details:
            d = {"about": "", "members": getattr(c, "participants_count", None)}
        elif fresh:
            d = cached
        else:
            try:
                d = await fetch_details(client, c, args.sample)
            except errors.FloodWaitError:
                log("Dừng lấy chi tiết do FloodWait; xuất phần đã có.")
                break
            d["_at"] = now.isoformat()
            cache[key] = d
            if i % 20 == 0:
                save_cache(cache)
            await asyncio.sleep(args.delay)

        members = d.get("members") or 0
        username = chat_username(c)
        days = None
        if d.get("last_post"):
            days = round((now - datetime.fromisoformat(d["last_post"])).total_seconds() / 86400, 1)
        policy, evidence = detect_ads_policy(f"{c.title}\n{d.get('about', '')}")
        rel = relevance(base_keywords, c.title, d.get("about", ""), username)
        rows.append({
            "score": rel, "title": c.title, "type": chat_type(c), "username": username,
            "link": f"https://t.me/{username}", "members": members, "online": d.get("online"),
            "activity": activity_label(days, d.get("posts_per_day")) if not args.no_details else "",
            "days_since_last_post": days, "posts_per_day": d.get("posts_per_day"),
            "ads_policy": policy, "ads_evidence": "; ".join(evidence),
            "about": (d.get("about") or "").replace("\n", " ")[:500],
            "matched_queries": ", ".join(sorted(qs)), "chat_id": c.id,
            "scam_or_fake": "CÓ" if getattr(c, "scam", False) or getattr(c, "fake", False) else "",
            "error": d.get("error", ""),
        })
        r = rows[-1]
        reasons = []
        if members < args.min_members:
            reasons.append(f"{members} thành viên < {args.min_members}" if members else
                           f"không đọc được số thành viên (< {args.min_members})")
        if rel < args.min_score:
            reasons.append(f"điểm liên quan {rel} < {args.min_score}")
        r["excluded"] = "; ".join(reasons)
        mark = "✗" if reasons else "✓"
        extra = f" — LOẠI: {r['excluded']}" if reasons else ""
        err = f" [lỗi: {r['error']}]" if r["error"] else ""
        log(f"  {mark} [{i}/{len(items)}] {c.title} (@{username}) · {members} TV · điểm {rel} · QC: {policy}{extra}{err}")
    save_cache(cache)

    rows.sort(key=lambda r: (r["score"], r["members"] or 0), reverse=True)
    kept = [r for r in rows if not r["excluded"]]
    log(f"Kết quả: giữ {len(kept)}/{len(rows)}.")
    if len(kept) < len(rows):
        n_mem = sum("thành viên" in r["excluded"] for r in rows)
        n_score = sum("điểm" in r["excluded"] for r in rows)
        log(f"  Bị loại: {n_mem} do số thành viên, {n_score} do điểm liên quan "
            f"(bộ lọc hiện tại: thành viên ≥ {args.min_members}, điểm ≥ {args.min_score}). "
            "Các mục bị loại vẫn có trong sheet 'bi_loai' của file Excel.")
    n_err = sum(bool(r["error"]) for r in rows)
    if n_err:
        log(f"  {n_err} mục không đọc được đầy đủ chi tiết (xem cột error).")
    return rows


async def run(args):
    api_id, api_hash = os.getenv("TG_API_ID"), os.getenv("TG_API_HASH")
    if not api_id or not api_hash:
        sys.exit("Thiếu TG_API_ID / TG_API_HASH (đặt trong file .env). Lấy ở https://my.telegram.org")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    raw = list(args.keyword or [])
    if args.keywords_file:
        raw += Path(args.keywords_file).read_text(encoding="utf-8").splitlines()
    base_keywords = read_keywords(raw)
    if not base_keywords:
        sys.exit("Chưa có từ khóa. Dùng -k 'facebook ads' hoặc --keywords-file keywords.txt")
    client = TelegramClient(str(DATA_DIR / "session"), int(api_id), api_hash)
    await client.start(phone=os.getenv("TG_PHONE") or None)  # lần đầu hỏi SĐT + OTP trên terminal
    try:
        rows = await collect(client, base_keywords, args)
    finally:
        await client.disconnect()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M")
    for p in write_outputs(rows, Path(args.out), stamp):
        print(f"Đã ghi: {p}")
    print(f"Tổng: {sum(not r['excluded'] for r in rows)} nhóm/kênh đạt bộ lọc ({len(rows)} tìm thấy).")


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Tìm nhóm/kênh Telegram công khai theo từ khóa (chỉ đọc).")
    p.add_argument("-k", "--keyword", action="append", help="Từ khóa (lặp lại -k nhiều lần)")
    p.add_argument("-f", "--keywords-file", help="File từ khóa, mỗi dòng một từ")
    p.add_argument("--type", choices=["all", "group", "channel"], default="all")
    p.add_argument("--limit", type=int, default=100, help="Số kết quả tối đa mỗi truy vấn (Telegram thường trả ≤ ~50)")
    p.add_argument("--min-members", type=int, default=0)
    p.add_argument("--min-score", type=int, default=0, help="Lọc theo điểm liên quan tối thiểu")
    p.add_argument("--sample", type=int, default=30, help="Số tin gần nhất đọc để đo mức hoạt động (0 = bỏ qua)")
    p.add_argument("--delay", type=float, default=2.0, help="Giây nghỉ giữa các lệnh gọi API")
    p.add_argument("--cache-hours", type=float, default=72, help="Dùng lại chi tiết đã lấy trong N giờ")
    p.add_argument("--no-expand", action="store_true", help="Không tự thêm biến thể không dấu/viết liền")
    p.add_argument("--no-details", action="store_true", help="Chỉ tìm, không lấy mô tả/hoạt động (nhanh hơn)")
    p.add_argument("-o", "--out", default=os.getenv("OUT_DIR", "./output"))
    return p.parse_args(argv)


if __name__ == "__main__":
    asyncio.run(run(parse_args()))
