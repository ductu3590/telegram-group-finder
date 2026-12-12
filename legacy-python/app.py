"""Giao diện web cho Telegram Group Finder (chỉ đọc). Chạy: uvicorn app:app --host 0.0.0.0 --port 8000"""
import asyncio
import base64
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel
from telethon import TelegramClient, errors

import finder

OUT_DIR = Path(os.getenv("OUT_DIR", "./output"))
STATIC = Path(__file__).parent / "static"
WEB_PASSWORD = os.getenv("WEB_PASSWORD", "")
# Nơi nhận báo cáo: mặc định Saved Messages ("me") của chính tài khoản đăng nhập.
# Có thể đặt username kênh/nhóm riêng của anh, ví dụ REPORT_CHAT=@kenh_cua_toi
REPORT_CHAT = os.getenv("REPORT_CHAT", "").strip() or "me"

app = FastAPI(title="Telegram Group Finder")
state = {"client": None, "phone": None, "phone_code_hash": None, "need_password": False}
job = {"state": "idle", "logs": [], "rows": [], "files": {}, "started": None, "task": None, "stop": False}


# ------------------------------------------------------------ bảo vệ bằng mật khẩu (tùy chọn)
@app.middleware("http")
async def basic_auth(request: Request, call_next):
    if WEB_PASSWORD:
        hdr = request.headers.get("authorization", "")
        ok = False
        if hdr.startswith("Basic "):
            try:
                _, pw = base64.b64decode(hdr[6:]).decode().split(":", 1)
                ok = secrets.compare_digest(pw, WEB_PASSWORD)
            except Exception:
                ok = False
        if not ok:
            return Response(status_code=401, headers={"WWW-Authenticate": 'Basic realm="finder"'})
    return await call_next(request)


async def get_client():
    if state["client"] is None:
        api_id, api_hash = os.getenv("TG_API_ID"), os.getenv("TG_API_HASH")
        if not api_id or not api_hash:
            raise HTTPException(400, "Thiếu TG_API_ID / TG_API_HASH trong file .env")
        finder.DATA_DIR.mkdir(parents=True, exist_ok=True)
        state["client"] = TelegramClient(str(finder.DATA_DIR / "session"), int(api_id), api_hash)
    c = state["client"]
    if not c.is_connected():
        await c.connect()
    return c


@app.on_event("shutdown")
async def shutdown():
    if state["client"]:
        await state["client"].disconnect()


@app.get("/")
async def index():
    return FileResponse(STATIC / "index.html")


# ------------------------------------------------------------------ đăng nhập
@app.get("/api/status")
async def status():
    try:
        c = await get_client()
    except HTTPException as e:
        return {"configured": False, "authorized": False, "error": e.detail, "job": job_view()}
    me = None
    authorized = await c.is_user_authorized()
    if authorized:
        u = await c.get_me()
        me = {"name": " ".join(x for x in [u.first_name, u.last_name] if x), "username": u.username}
    return {"configured": True, "authorized": authorized, "me": me, "job": job_view()}


class PhoneIn(BaseModel):
    phone: str


class CodeIn(BaseModel):
    code: str = ""
    password: str = ""


@app.post("/api/login/send-code")
async def send_code(body: PhoneIn):
    c = await get_client()
    try:
        r = await c.send_code_request(body.phone.strip())
    except errors.PhoneNumberInvalidError:
        raise HTTPException(400, "Số điện thoại không hợp lệ (dạng +84...)")
    except errors.FloodWaitError as e:
        raise HTTPException(429, f"Telegram yêu cầu chờ {e.seconds} giây")
    state["phone"], state["phone_code_hash"] = body.phone.strip(), r.phone_code_hash
    state["need_password"] = False
    return {"ok": True}


@app.post("/api/login/verify")
async def verify(body: CodeIn):
    c = await get_client()
    try:
        if state["need_password"]:  # mã OTP đã đúng, chỉ còn bước mật khẩu 2 lớp
            if not body.password:
                return {"ok": False, "need_password": True}
            await c.sign_in(password=body.password)
        else:
            await c.sign_in(state["phone"], body.code.strip(), phone_code_hash=state["phone_code_hash"])
    except errors.SessionPasswordNeededError:
        state["need_password"] = True
        if not body.password:
            return {"ok": False, "need_password": True}
        await c.sign_in(password=body.password)
    except (errors.PhoneCodeInvalidError, errors.PhoneCodeExpiredError):
        raise HTTPException(400, "Mã OTP sai hoặc đã hết hạn")
    except errors.PasswordHashInvalidError:
        raise HTTPException(400, "Mật khẩu 2 lớp không đúng")
    return {"ok": True}


@app.post("/api/logout")
async def logout():
    c = await get_client()
    await c.log_out()
    state["client"] = None
    return {"ok": True}


# -------------------------------------------------------------------- tìm kiếm
class SearchIn(BaseModel):
    keywords: str
    type: str = "all"
    min_members: int = 0
    min_score: int = 0
    sample: int = 30
    no_details: bool = False
    no_expand: bool = False
    send_when_done: bool = False


class SendIn(BaseModel):
    chat_ids: list[int] | None = None   # None = mọi mục đạt bộ lọc
    attach_file: bool = True


async def send_report(c, rows, attach_file=True, title="Danh sách nhóm Telegram"):
    """Gửi danh sách link về Telegram của CHÍNH người dùng (Saved Messages hoặc REPORT_CHAT)."""
    if not rows:
        raise HTTPException(400, "Không có mục nào để gửi")
    chunks = finder.format_report(rows, title)
    for i, text in enumerate(chunks):
        await finder.safe_call(lambda: c.send_message(REPORT_CHAT, text, link_preview=False), "gửi báo cáo")
        if i < len(chunks) - 1:
            await asyncio.sleep(1.5)
    if attach_file and job["files"].get("xlsx"):
        await finder.safe_call(lambda: c.send_file(REPORT_CHAT, job["files"]["xlsx"], caption="File Excel đầy đủ"),
                               "gửi file")
    return {"ok": True, "messages": len(chunks), "to": "Saved Messages" if REPORT_CHAT == "me" else REPORT_CHAT}


def job_view():
    return {k: job[k] for k in ("state", "started")} | {
        "logs": job["logs"][-300:], "count": sum(not r.get("excluded") for r in job["rows"]),
        "total": len(job["rows"]), "report_to": "Saved Messages" if REPORT_CHAT == "me" else REPORT_CHAT, "files": list(job["files"])}


@app.post("/api/search")
async def search(body: SearchIn):
    if job["state"] == "running":
        raise HTTPException(409, "Đang có một lượt tìm chạy")
    c = await get_client()
    if not await c.is_user_authorized():
        raise HTTPException(401, "Chưa đăng nhập Telegram")
    keywords = finder.read_keywords(body.keywords.replace(",", "\n").splitlines())
    if not keywords:
        raise HTTPException(400, "Chưa nhập từ khóa")
    if body.type not in ("all", "group", "channel"):
        raise HTTPException(400, "Loại không hợp lệ")
    args = SimpleNamespace(limit=100, delay=float(os.getenv("DELAY", "2")), cache_hours=72,
                           type=body.type, min_members=max(body.min_members, 0), min_score=max(body.min_score, 0),
                           sample=min(max(body.sample, 0), 100), no_details=body.no_details, no_expand=body.no_expand)
    job.update(state="running", logs=[], rows=[], files={}, stop=False,
               started=datetime.now(timezone.utc).isoformat())

    def log(msg):
        job["logs"].append(f"{datetime.now().strftime('%H:%M:%S')} {msg}")

    async def worker():
        try:
            rows = await finder.collect(c, keywords, args, log=log, should_stop=lambda: job["stop"])
            job["rows"] = rows
            stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
            for p in finder.write_outputs(rows, OUT_DIR, stamp):
                job["files"][p.suffix.lstrip(".")] = str(p)
            kept = [r for r in rows if not r["excluded"]]
            log(f"Xong: {len(kept)} nhóm/kênh đạt bộ lọc ({len(rows)} tìm thấy).")
            job["state"] = "done"
            if body.send_when_done and kept:
                r = await send_report(c, kept, title=f"Kết quả tìm: {', '.join(keywords[:3])}")
                log(f"Đã gửi {r['messages']} tin về {r['to']}.")
        except Exception as e:
            log(f"Lỗi: {type(e).__name__}: {e}")
            job["state"] = "error"

    job["task"] = asyncio.create_task(worker())
    return {"ok": True}


@app.post("/api/search/stop")
async def stop():
    job["stop"] = True
    return {"ok": True}


@app.post("/api/send")
async def send(body: SendIn):
    c = await get_client()
    if not await c.is_user_authorized():
        raise HTTPException(401, "Chưa đăng nhập Telegram")
    if body.chat_ids is None:
        rows = [r for r in job["rows"] if not r["excluded"]]
    else:
        wanted = set(body.chat_ids)
        rows = [r for r in job["rows"] if r["chat_id"] in wanted]
    return await send_report(c, rows, body.attach_file)


@app.get("/api/job")
async def get_job():
    return job_view()


@app.get("/api/results")
async def results():
    return JSONResponse(job["rows"])


@app.get("/api/download/{kind}")
async def download(kind: str):
    p = job["files"].get(kind)
    if not p:
        raise HTTPException(404, "Chưa có file")
    return FileResponse(p, filename=Path(p).name)
