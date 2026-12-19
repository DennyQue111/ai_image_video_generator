"""Server-side VFX preview and video rendering endpoints."""
import re
import shutil
import subprocess
import uuid
from io import BytesIO
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from constants import PROJECT_FILE_PATH
from services.auth_store import user_cache_root
from services.vfx_renderer import render_frame

router = APIRouter()


class VfxRenderRequest(BaseModel):
    nodes: list = Field(default_factory=list)
    edges: list = Field(default_factory=list)
    frame: int = Field(0, ge=0, le=2400)
    width: int = Field(960, ge=64, le=1920)
    height: int = Field(540, ge=64, le=1080)
    duration_frames: int = Field(120, ge=1, le=2400)
    frame_rate: int = Field(24, ge=1, le=60)
    name: str = "VFX"


@router.post("/api/vfx-render/frame")
async def render_vfx_preview(request: VfxRenderRequest):
    try:
        image = await run_in_threadpool(render_frame, request.nodes, request.edges, request.frame, request.width, request.height)
        output = BytesIO()
        image.save(output, format="PNG")
        output.seek(0)
        return StreamingResponse(output, media_type="image/png", headers={"Cache-Control": "no-store"})
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"VFX 预览渲染失败: {exc}") from exc


@router.post("/api/vfx-render/export")
def export_vfx_video(request: VfxRenderRequest):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(status_code=503, detail="未找到 FFmpeg，无法渲染 VFX 视频")
    output_dir = user_cache_root() / "editPanel" / "uploads" / "video"
    output_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^\w\-\u4e00-\u9fff]+", "_", request.name).strip("_") or "VFX"
    filename = f"{safe_name}_{uuid.uuid4().hex[:8]}.webm"
    target = output_dir / filename
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
               "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{request.width}x{request.height}",
               "-r", str(request.frame_rate), "-i", "pipe:0", "-an", "-c:v", "libvpx-vp9",
               "-deadline", "good", "-cpu-used", "4", "-crf", "18", "-b:v", "0",
               "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", str(target)]
    process = None
    try:
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        for frame in range(request.duration_frames):
            image = render_frame(request.nodes, request.edges, frame, request.width, request.height)
            process.stdin.write(image.tobytes())
        process.stdin.close()
        stderr = process.stderr.read().decode("utf-8", errors="replace") if process.stderr else ""
        code = process.wait(timeout=max(120, request.duration_frames / request.frame_rate * 30))
        if code != 0:
            raise RuntimeError(stderr[-2000:] or f"FFmpeg exited with code {code}")
        relative = target.relative_to(PROJECT_FILE_PATH).as_posix()
        return {"success": True, "filename": filename, "url": f"/static/projects/{relative}",
                "asset_id": relative, "type": "video", "duration_frames": request.duration_frames,
                "frame_rate": request.frame_rate, "width": request.width, "height": request.height}
    except Exception as exc:
        if process and process.poll() is None:
            process.kill()
            process.wait()
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"VFX 视频导出失败: {exc}") from exc
