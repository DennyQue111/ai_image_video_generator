"""Account, session and personal API-key endpoints."""
import hashlib
import secrets
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from services.auth_store import (
    SESSION_COOKIE, _connect, create_session, current_user, current_session_user, user_can_access_page,
    hash_password, verify_password, user_cache_root,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=12, max_length=256)


class LoginCredentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class RegistrationCredentials(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=256)


class KeyRequest(BaseModel):
    label: str = Field(min_length=1, max_length=80)


class PagePermissions(BaseModel):
    permissions: dict[str, bool]


def _issue_session(user, request: Request, response: Response):
    token = create_session(user["id"])
    # The app is served through HTTPS in production, while local development
    # commonly uses plain HTTP. Respect the forwarded scheme from Cloudflare
    # or another reverse proxy so local browsers can store the session cookie.
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip().lower()
    cloudflare_visitor = request.headers.get("cf-visitor", "").replace(" ", "").lower()
    is_https = forwarded_proto == "https" or request.url.scheme == "https" or '"scheme":"https"' in cloudflare_visitor
    response.set_cookie(SESSION_COOKIE, token, httponly=True, secure=is_https, samesite="lax", max_age=14 * 86400, path="/")
    return {"success": True, "user": {"id": user["id"], "username": user["username"], "role": user["role"]}}


def _initialize_user_storage(user_id: str):
    account_root = user_cache_root(user_id)
    for page_dir in ("freeCanvas", "shotBreakdown", "editPanel"):
        (account_root / page_dir).mkdir(parents=True, exist_ok=True)


@router.post("/login")
async def login(request: LoginCredentials, response: Response, http_request: Request):
    with _connect() as db:
        user = db.execute("SELECT * FROM users WHERE username=?", (request.username.strip(),)).fetchone()
    if not user or not verify_password(request.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    return _issue_session(user, http_request, response)


@router.post("/register", status_code=201)
async def register(request: RegistrationCredentials, response: Response, http_request: Request):
    username = request.username.strip()
    if len(username) < 3:
        raise HTTPException(status_code=422, detail="用户名至少需要3个字符")
    user_id = secrets.token_hex(16)
    try:
        with _connect() as db:
            db.execute("INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,'user')",
                       (user_id, username, hash_password(request.password)))
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="用户名已存在") from exc

    # Create the account root and separate page directories immediately. The
    # individual feature routes populate their own subfolders as needed.
    _initialize_user_storage(user_id)
    with _connect() as db:
        user = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    return _issue_session(user, http_request, response)


@router.post("/logout")
async def logout(request: Request, response: Response):
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        with _connect() as db:
            db.execute("DELETE FROM sessions WHERE token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"success": True}


@router.get("/me")
async def me(user=Depends(current_user)):
    return {"user": {"id": user["id"], "username": user["username"], "role": user["role"]}}


@router.post("/keys")
async def create_api_key(request: KeyRequest, user=Depends(current_session_user)):
    secret = "aiv_" + secrets.token_urlsafe(36)
    key_id = secrets.token_hex(12)
    with _connect() as db:
        active = db.execute("SELECT COUNT(*) FROM api_keys WHERE user_id=? AND revoked=0", (user["id"],)).fetchone()[0]
        if active >= 5:
            raise HTTPException(status_code=409, detail="每个账号最多保留5个有效 API Key，请先撤销不再使用的 Key")
        db.execute("INSERT INTO api_keys(id,user_id,label,key_hash,key_prefix) VALUES(?,?,?,?,?)",
                   (key_id, user["id"], request.label.strip(), hashlib.sha256(secret.encode()).hexdigest(), secret[:12]))
    # Plaintext is returned exactly once; only the hash is stored.
    return {"id": key_id, "label": request.label.strip(), "key": secret}


@router.get("/keys")
async def list_api_keys(user=Depends(current_session_user)):
    with _connect() as db:
        rows = db.execute("SELECT id,label,key_prefix,created_at,revoked FROM api_keys WHERE user_id=? ORDER BY created_at DESC", (user["id"],)).fetchall()
    return {"keys": [dict(row) for row in rows]}


@router.delete("/keys/{key_id}")
async def revoke_api_key(key_id: str, user=Depends(current_session_user)):
    with _connect() as db:
        result = db.execute("UPDATE api_keys SET revoked=1 WHERE id=? AND user_id=?", (key_id, user["id"]))
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="API Key 不存在")
    return {"success": True}


@router.post("/users")
async def create_user(request: Credentials, user=Depends(current_session_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="只有管理员可以创建账号")
    username = request.username.strip()
    try:
        with _connect() as db:
            user_id = secrets.token_hex(16)
            db.execute("INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,'user')",
                       (user_id, username, hash_password(request.password)))
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="用户名已存在") from exc
    _initialize_user_storage(user_id)
    return {"success": True, "username": username}


@router.get("/users")
async def list_users(user=Depends(current_session_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="只有管理员可以查看账号")
    with _connect() as db:
        rows = db.execute("SELECT id,username,role,created_at FROM users ORDER BY created_at").fetchall()
    return {"users": [dict(row) for row in rows]}


@router.get("/permissions")
async def get_permissions(user=Depends(current_session_user)):
    pages = ("free_canvas", "shot_breakdown", "editing", "vfx")
    return {"permissions": {page: user["role"] == "admin" or user_can_access_page(user["id"], page) for page in pages}}


@router.put("/users/{user_id}/permissions")
async def set_user_permissions(user_id: str, request: PagePermissions, user=Depends(current_session_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="只有管理员可以修改页面权限")
    allowed = {"free_canvas", "shot_breakdown", "editing", "vfx"}
    if set(request.permissions) - allowed:
        raise HTTPException(status_code=400, detail="包含未知页面权限")
    with _connect() as db:
        if not db.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone():
            raise HTTPException(status_code=404, detail="账号不存在")
        for page, enabled in request.permissions.items():
            db.execute("INSERT INTO user_permissions(user_id,page_id,enabled) VALUES(?,?,?) ON CONFLICT(user_id,page_id) DO UPDATE SET enabled=excluded.enabled",
                       (user_id, page, int(enabled)))
    return {"success": True}


@router.get("/users/{user_id}/permissions")
async def get_user_permissions(user_id: str, user=Depends(current_session_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="只有管理员可以查看账号权限")
    with _connect() as db:
        exists = db.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone()
    if not exists:
        raise HTTPException(status_code=404, detail="账号不存在")
    pages = ("free_canvas", "shot_breakdown", "editing", "vfx")
    return {"permissions": {page: user_can_access_page(user_id, page) for page in pages}}
