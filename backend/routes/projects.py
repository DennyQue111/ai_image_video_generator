"""独立自由画布项目的持久化路由。"""
import json
import logging
import re
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from constants import PROJECT_FILE_PATH
from services.auth_store import current_user

logger = logging.getLogger(__name__)
router = APIRouter()
# 与镜头表、Concepts 分开，避免被误认为影片项目资料。
FREE_CANVAS_DIR = Path(PROJECT_FILE_PATH) / "freeCanvas" / "jsons"
FREE_CANVAS_DIR.mkdir(parents=True, exist_ok=True)
EDITING_STUDIO_DIR = Path(PROJECT_FILE_PATH) / "editPanel" / "jsons"
EDITING_STUDIO_DIR.mkdir(parents=True, exist_ok=True)


def _safe_name(name: str) -> str:
    return re.sub(r"[\\/:*?\"<>|]", "_", name).strip() or "untitled"


def _user_dir(user_id: str, feature: str) -> Path:
    path = Path(PROJECT_FILE_PATH) / "users" / user_id / feature / "jsons"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _path(name: str, user_id: str) -> Path:
    return _user_dir(user_id, "freeCanvas") / f"{_safe_name(name)}.json"


class SaveProjectRequest(BaseModel):
    name: str
    nodes: list = Field(default_factory=list)
    edges: list = Field(default_factory=list)


class SaveEditingProjectRequest(BaseModel):
    name: str
    clips: list = Field(default_factory=list)
    tracks: list = Field(default_factory=list)
    frame_rate: float | None = None
    timebase: str = "seconds"


class SaveVfxProjectRequest(BaseModel):
    name: str
    nodes: list = Field(default_factory=list)
    edges: list = Field(default_factory=list)
    duration_frames: int = 120
    frame_rate: float = 24


def _editing_path(name: str, user_id: str) -> Path:
    return _user_dir(user_id, "editPanel") / f"{_safe_name(name)}.json"


def _vfx_path(name: str, user_id: str) -> Path:
    return _user_dir(user_id, "vfx") / f"{_safe_name(name)}.json"


@router.post("/api/vfx-projects/save")
async def save_vfx_project(request: SaveVfxProjectRequest, user=Depends(current_user)):
    name = _safe_name(request.name)
    saved_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    data = {
        "name": name,
        "version": 1,
        "saved_at": saved_at,
        "nodes": request.nodes,
        "edges": request.edges,
        "duration_frames": max(1, min(2400, request.duration_frames)),
        "frame_rate": max(1, min(120, request.frame_rate)),
    }
    _vfx_path(name, user["id"]).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"success": True, "name": name, "filename": f"{name}.json", "updated_at": saved_at}


@router.get("/api/editing-projects")
async def list_editing_projects(user=Depends(current_user)):
    projects = []
    user_dir = _user_dir(user["id"], "editPanel")
    files = list(user_dir.glob("*.json"))
    if user["role"] == "admin": files += list(EDITING_STUDIO_DIR.glob("*.json"))
    for file in sorted(set(files), key=lambda p: p.stat().st_mtime, reverse=True):
        stat = file.stat()
        projects.append({"name": file.stem, "filename": file.name, "size": stat.st_size,
                         "updated_at": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S")})
    return {"success": True, "projects": projects}


@router.post("/api/editing-projects/save")
async def save_editing_project(request: SaveEditingProjectRequest, user=Depends(current_user)):
    name = _safe_name(request.name)
    data = {"name": name, "version": 2 if request.timebase == "frames" else 1, "timebase": request.timebase, "saved_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "clips": request.clips, "tracks": request.tracks, "frame_rate": request.frame_rate}
    _editing_path(name, user["id"]).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"success": True, "name": name, "filename": f"{name}.json", "updated_at": data["saved_at"]}


@router.get("/api/editing-projects/{name}")
async def load_editing_project(name: str, user=Depends(current_user)):
    path = _editing_path(name, user["id"])
    if not path.exists() and user["role"] == "admin": path = EDITING_STUDIO_DIR / f"{_safe_name(name)}.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"剪辑台项目不存在: {name}")
    try:
        return {"success": True, "project": json.loads(path.read_text(encoding="utf-8"))}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"剪辑台项目文件损坏: {exc}") from exc


@router.delete("/api/editing-projects/{name}")
async def delete_editing_project(name: str, user=Depends(current_user)):
    path = _editing_path(name, user["id"])
    if not path.exists() and user["role"] == "admin": path = EDITING_STUDIO_DIR / f"{_safe_name(name)}.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"剪辑台项目不存在: {name}")
    path.unlink()
    return {"success": True, "name": name}


@router.get("/api/projects")
async def list_projects(user=Depends(current_user)):
    projects = []
    user_dir = _user_dir(user["id"], "freeCanvas")
    files = list(user_dir.glob("*.json"))
    if user["role"] == "admin": files += list(FREE_CANVAS_DIR.glob("*.json"))
    for file in sorted(set(files), key=lambda p: p.stat().st_mtime, reverse=True):
        stat = file.stat()
        projects.append({"name": file.stem, "filename": file.name, "size": stat.st_size,
                         "updated_at": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S")})
    return {"success": True, "projects": projects}


@router.post("/api/projects/save")
async def save_project(request: SaveProjectRequest, user=Depends(current_user)):
    name = _safe_name(request.name)
    data = {"name": name, "version": 1, "saved_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "nodes": request.nodes, "edges": request.edges}
    _path(name, user["id"]).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"success": True, "name": name, "filename": f"{name}.json", "updated_at": data["saved_at"]}


@router.get("/api/projects/{name}")
async def load_project(name: str, user=Depends(current_user)):
    path = _path(name, user["id"])
    if not path.exists() and user["role"] == "admin": path = FREE_CANVAS_DIR / f"{_safe_name(name)}.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"自由画布项目不存在: {name}")
    try:
        return {"success": True, "project": json.loads(path.read_text(encoding="utf-8"))}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"自由画布项目文件损坏: {exc}") from exc


@router.delete("/api/projects/{name}")
async def delete_project(name: str, user=Depends(current_user)):
    path = _path(name, user["id"])
    if not path.exists() and user["role"] == "admin": path = FREE_CANVAS_DIR / f"{_safe_name(name)}.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"自由画布项目不存在: {name}")
    path.unlink()
    return {"success": True, "name": name}
