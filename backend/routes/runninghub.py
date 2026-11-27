"""RunningHub video generation routes, isolated from the local ComfyUI routes."""

import logging
import hmac
import os

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from services.runninghub_client import get_runninghub_client
from services.auth_store import REQUEST_USER, get_runninghub_task_user, save_runninghub_task, user_cache_root

logger = logging.getLogger(__name__)
router = APIRouter()


class RunningHubPikaRequest(BaseModel):
    prompt: str = Field(..., min_length=1, description="MiniMax H3 Pika 视频提示词")
    reference_images: list[str] = Field(default_factory=list, max_length=9, description="0-9 张参考图 URL")
    width: int = Field(1344, ge=256, le=2048)
    height: int = Field(768, ge=256, le=2048)
    duration: float = Field(8, gt=0, le=15)
    fps: int = Field(24, ge=1, le=60)


@router.post("/api/runninghub/minimax-pika")
async def submit_runninghub_pika(request: RunningHubPikaRequest):
    """Submit to RunningHub; does not call or require the local ComfyUI service."""
    if not request.prompt.strip():
        raise HTTPException(status_code=400, detail="prompt 不能为空")
    try:
        client = get_runninghub_client()
        result = await client.submit_pika_video(
            prompt=request.prompt,
            reference_images=request.reference_images,
            width=request.width,
            height=request.height,
            duration_seconds=request.duration,
            fps=request.fps,
        )
        task_id = str(result.get("taskId") or result.get("task_id") or "").strip()
        if not task_id:
            raise RuntimeError("RunningHub 返回结果中没有 taskId，无法关联当前账号")
        save_runninghub_task(task_id, user_cache_root().name)
        return {"success": True, **result}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("RunningHub Pika submission failed")
        raise HTTPException(status_code=502, detail=f"RunningHub 提交失败: {exc}") from exc


@router.get("/api/runninghub/tasks/{task_id}")
async def get_runninghub_task(task_id: str):
    """Query a RunningHub task and locally cache its MP4 when it completes."""
    owner = get_runninghub_task_user(task_id)
    if not owner or owner["id"] != user_cache_root().name:
        raise HTTPException(status_code=404, detail="RunningHub 任务不存在")
    try:
        result = await get_runninghub_client().query_task(task_id)
        return result
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("RunningHub task query failed, task_id=%s", task_id)
        raise HTTPException(status_code=502, detail=f"RunningHub 查询失败: {exc}") from exc


@router.post("/api/runninghub/webhook")
async def runninghub_webhook(request: Request):
    """Receive task completion callbacks and cache successful video outputs locally."""
    expected_token = os.getenv("RUNNINGHUB_WEBHOOK_TOKEN", "").strip()
    provided_token = request.query_params.get("token", "")
    if not expected_token or not hmac.compare_digest(provided_token, expected_token):
        raise HTTPException(status_code=401, detail="无效的 RunningHub webhook token")

    try:
        payload = await request.json()
        task_id = str(payload.get("taskId") or "").strip()
        if not task_id:
            raise HTTPException(status_code=400, detail="RunningHub webhook 缺少 taskId")
        owner = get_runninghub_task_user(task_id)
        if not owner:
            raise HTTPException(status_code=404, detail="未找到 webhook 对应的任务")
        context_token = REQUEST_USER.set(owner)
        status = str(payload.get("status") or "").upper()
        results = payload.get("results") or []
        if status == "SUCCESS" and results:
            videos = await get_runninghub_client().save_video_results(task_id, results)
            return {"success": True, "taskId": task_id, "status": status, "videos": videos}
        if status in {"FAILED", "CANCELED"}:
            return {"success": True, "taskId": task_id, "status": status}
        # Some callbacks only include the task ID. Query the authoritative API
        # response in that case, then cache the output using the same code path.
        result = await get_runninghub_client().query_task(task_id)
        return {"success": True, **result}
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("RunningHub webhook processing failed")
        raise HTTPException(status_code=500, detail=f"RunningHub webhook 处理失败: {exc}") from exc
    finally:
        if "context_token" in locals():
            REQUEST_USER.reset(context_token)
