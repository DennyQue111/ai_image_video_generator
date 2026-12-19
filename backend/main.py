import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

import logging

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)

from fastapi import FastAPI
from fastapi import Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.responses import FileResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from constants import PROJECT_FILE_PATH, resolve_cache_path
from routes.editing_studio import router as editing_studio_router
from routes.generation import router as generation_router
from routes.image_tools import router as image_tools_router
from routes.media import router as media_router
from routes.projects import router as projects_router
from routes.prompt_tools import router as prompt_tools_router
from routes.runninghub import router as runninghub_router
from routes.vfx_render import router as vfx_render_router
from routes.shot_breakdown import router as shot_breakdown_router
from routes.auth import router as auth_router
from routes.public_api import router as public_api_router
from services.auth_store import init_auth_store, current_user, REQUEST_USER, consume_api_key_request, user_can_access_page

app = FastAPI(title="AI 图片视频生成器", version="1.0.0")


@app.on_event("startup")
async def initialize_auth():
    init_auth_store()


@app.middleware("http")
async def require_api_identity(request: Request, call_next):
    path = request.url.path
    user = None
    context_token = None
    try:
        try:
            if path.startswith("/api/") and not path.startswith("/api/auth/") and path != "/api/runninghub/webhook":
                if request.headers.get("authorization", "").lower().startswith("bearer aiv_"):
                    if not path.startswith("/api/v1/"):
                        return JSONResponse(status_code=403, content={"detail": "API Key 仅可调用 /api/v1/ 公共接口"})
                    consume_api_key_request(request)
                user = current_user(request)
                context_token = REQUEST_USER.set(user)
            elif path.startswith("/static/projects/"):
                user = current_user(request)
                context_token = REQUEST_USER.set(user)
                relative = path.removeprefix("/static/projects/").split("/")
                if len(relative) < 3 or relative[0] != "users":
                    if user.get("role") != "admin":
                        return JSONResponse(status_code=404, content={"detail": "素材不存在"})
                elif relative[1] != user["id"] and user.get("role") != "admin":
                    return JSONResponse(status_code=404, content={"detail": "素材不存在"})
                elif user.get("role") != "admin":
                    feature_page = {"freeCanvas": "free_canvas", "shotBreakdown": "shot_breakdown", "editPanel": "editing", "generation": "free_canvas"}.get(relative[2])
                    if feature_page and not user_can_access_page(user["id"], feature_page):
                        return JSONResponse(status_code=403, content={"detail": "当前账号无权访问此页面素材"})
            if user and user.get("role") != "admin":
                if path.startswith(("/api/shot_breakdowns", "/api/concepts")):
                    page = "shot_breakdown"
                elif path.startswith(("/api/editing-projects", "/api/editing-media", "/api/editing-exports", "/api/editing-color")):
                    page = "editing"
                else:
                    page = "free_canvas"
                if not user_can_access_page(user["id"], page):
                    return JSONResponse(status_code=403, content={"detail": "当前账号无权访问此页面"})
        except Exception as exc:
            status = getattr(exc, "status_code", 401)
            detail = getattr(exc, "detail", "需要身份验证")
            return JSONResponse(status_code=status, content={"detail": detail})
        return await call_next(request)
    finally:
        if context_token is not None:
            REQUEST_USER.reset(context_token)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class CacheStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        resolved = resolve_cache_path(path)
        try:
            resolved.relative_to(Path(PROJECT_FILE_PATH).resolve())
        except ValueError:
            raise StarletteHTTPException(status_code=404)
        if not resolved.is_file():
            raise StarletteHTTPException(status_code=404)
        return FileResponse(resolved)


app.mount("/static/projects", CacheStaticFiles(directory=PROJECT_FILE_PATH), name="projects")


@app.get("/")
async def root():
    return {"message": "AI 图片视频生成器 API", "version": "1.0.0"}


app.include_router(generation_router)
app.include_router(auth_router)
app.include_router(public_api_router)
app.include_router(image_tools_router)
app.include_router(prompt_tools_router)
app.include_router(runninghub_router)
app.include_router(vfx_render_router)
app.include_router(editing_studio_router)
app.include_router(media_router)
app.include_router(projects_router)
app.include_router(shot_breakdown_router)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("DENNY_BACKEND_PORT", "8005")))
