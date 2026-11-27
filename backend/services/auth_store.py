"""SQLite-backed accounts, sessions, and personal API keys."""
import hashlib
import hmac
import os
import secrets
import sqlite3
from contextvars import ContextVar
from pathlib import Path

from fastapi import HTTPException, Request
from constants import CACHE_ROOT, resolve_cache_path

DB_PATH = Path(os.getenv("APP_DATA_DIR", Path.home() / ".ai_image_video_generator")) / "auth.sqlite3"
SESSION_COOKIE = "aivideo_session"
REQUEST_USER = ContextVar("request_user", default=None)


def user_cache_root(user_id: str | None = None) -> Path:
    user = REQUEST_USER.get()
    owner_id = user_id or (user or {}).get("id")
    if not owner_id:
        raise HTTPException(status_code=401, detail="需要身份验证")
    root = CACHE_ROOT / "users" / owner_id
    root.mkdir(parents=True, exist_ok=True)
    return root


def resolve_owned_cache_path(relative_path: str | Path, user_id: str | None = None, allow_admin_legacy: bool = True, is_admin: bool | None = None) -> Path:
    """Resolve a cache URL and enforce that it belongs to the active account."""
    resolved = resolve_cache_path(relative_path)
    user = REQUEST_USER.get() or {}
    cache_root = CACHE_ROOT.resolve()
    try:
        resolved.relative_to(user_cache_root(user_id).resolve())
        return resolved
    except ValueError:
        pass
    if allow_admin_legacy and (is_admin if is_admin is not None else user.get("role") == "admin"):
        try:
            resolved.relative_to(cache_root)
            return resolved
        except ValueError:
            pass
    raise HTTPException(status_code=404, detail="素材不存在")


def _connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_auth_store():
    with _connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS api_keys (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          label TEXT NOT NULL, key_hash TEXT UNIQUE NOT NULL, key_prefix TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, revoked INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS api_key_usage (
          id INTEGER PRIMARY KEY AUTOINCREMENT, key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
          used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS user_permissions (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          page_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY(user_id,page_id)
        );
        CREATE TABLE IF NOT EXISTS runninghub_tasks (
          task_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        """)
        username = os.getenv("APP_ADMIN_USERNAME", "").strip()
        password = os.getenv("APP_ADMIN_PASSWORD", "")
        if username and password and not db.execute("SELECT 1 FROM users LIMIT 1").fetchone():
            if len(username) < 3 or len(username) > 64 or len(password) < 12:
                raise RuntimeError("首次管理员账号需用户名至少3位、密码至少12位")
            db.execute("INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,'admin')",
                       (secrets.token_hex(16), username, hash_password(password)))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return f"{salt.hex()}:{digest.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        salt_hex, digest_hex = encoded.split(":", 1)
        expected = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), 310_000)
        return hmac.compare_digest(expected.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def create_session(user_id: str) -> str:
    token = secrets.token_urlsafe(40)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with _connect() as db:
        db.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+14 days'))", (token_hash, user_id))
    return token


def current_user(request: Request):
    bearer = request.headers.get("authorization", "")
    api_key = bearer[7:].strip() if bearer.lower().startswith("bearer ") else ""
    session = request.cookies.get(SESSION_COOKIE)
    with _connect() as db:
        row = None
        if api_key.startswith("aiv_"):
            row = db.execute("SELECT u.* FROM api_keys k JOIN users u ON u.id=k.user_id WHERE k.key_hash=? AND k.revoked=0",
                             (hashlib.sha256(api_key.encode()).hexdigest(),)).fetchone()
        elif session:
            row = db.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now')",
                             (hashlib.sha256(session.encode()).hexdigest(),)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="请先登录或提供有效 API Key")
    return dict(row)


def current_session_user(request: Request):
    session = request.cookies.get(SESSION_COOKIE)
    if not session:
        raise HTTPException(status_code=401, detail="此操作需要网页登录")
    token_hash = hashlib.sha256(session.encode()).hexdigest()
    with _connect() as db:
        row = db.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now')", (token_hash,)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="网页登录已过期")
    return dict(row)


def user_can_access_page(user_id: str, page_id: str) -> bool:
    with _connect() as db:
        row = db.execute("SELECT enabled FROM user_permissions WHERE user_id=? AND page_id=?", (user_id, page_id)).fetchone()
    return row is None or bool(row["enabled"])


def save_runninghub_task(task_id: str, user_id: str):
    with _connect() as db:
        db.execute("INSERT OR REPLACE INTO runninghub_tasks(task_id,user_id) VALUES(?,?)", (task_id, user_id))


def get_runninghub_task_user(task_id: str):
    with _connect() as db:
        row = db.execute("SELECT u.* FROM runninghub_tasks t JOIN users u ON u.id=t.user_id WHERE t.task_id=?", (task_id,)).fetchone()
    return dict(row) if row else None


def consume_api_key_request(request: Request, daily_limit: int = 30):
    bearer = request.headers.get("authorization", "")
    api_key = bearer[7:].strip() if bearer.lower().startswith("bearer ") else ""
    if not api_key.startswith("aiv_"):
        return
    with _connect() as db:
        row = db.execute("SELECT id,user_id FROM api_keys WHERE key_hash=? AND revoked=0", (hashlib.sha256(api_key.encode()).hexdigest(),)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="API Key 无效或已撤销")
        count = db.execute("SELECT COUNT(*) FROM api_key_usage WHERE key_id=? AND used_at>datetime('now','-1 day')", (row["id"],)).fetchone()[0]
        if count >= daily_limit:
            raise HTTPException(status_code=429, detail="该 API Key 已达到每日 30 次调用上限")
        user_count = db.execute("SELECT COUNT(*) FROM api_key_usage au JOIN api_keys ak ON ak.id=au.key_id WHERE ak.user_id=? AND au.used_at>datetime('now','-1 day')", (row["user_id"],)).fetchone()[0]
        if user_count >= daily_limit:
            raise HTTPException(status_code=429, detail="该账号已达到每日 30 次外部 API 调用上限")
        db.execute("INSERT INTO api_key_usage(key_id) VALUES(?)", (row["id"],))
