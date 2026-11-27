"""RunningHub API client kept independent from the local ComfyUI client."""

import asyncio
import logging
import os
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import requests

from constants import PROJECT_FILE_PATH
from services.auth_store import user_cache_root
from services.generation_assets import _resolve_image_data

logger = logging.getLogger(__name__)

API_BASE = "https://www.runninghub.cn/openapi/v2"
PIKA_PROMPT_NODE_ID = "10"
PIKA_DURATION_NODE_ID = "8"
PIKA_FPS_NODE_ID = "19"
PIKA_WIDTH_NODE_ID = "37"
PIKA_HEIGHT_NODE_ID = "38"
# The published 5-slot app uses even-numbered LoadImage node IDs. The 9-slot
# export preserves this pattern for slots 6-9.
PIKA_IMAGE_NODE_IDS = tuple(str(20 + 2 * index) for index in range(9))


class RunningHubClient:
    """Submit and query RunningHub tasks without touching the local ComfyUI path."""

    def __init__(self) -> None:
        self.api_key = os.getenv("RUNNINGHUB_API_KEY", "").strip()
        self.app_id = os.getenv("RUNNINGHUB_PIKA_APP_ID", "").strip()
        self.webhook_url = os.getenv(
            "RUNNINGHUB_WEBHOOK_URL",
            "https://app.dennyqueaivideo.com/api/runninghub/webhook",
        ).strip()
        self.webhook_token = os.getenv("RUNNINGHUB_WEBHOOK_TOKEN", "").strip()

    def _require_config(self) -> None:
        if not self.api_key:
            raise RuntimeError("backend/.env 未配置 RUNNINGHUB_API_KEY")
        if not self.app_id:
            raise RuntimeError("backend/.env 未配置 RUNNINGHUB_PIKA_APP_ID（请填入发布后的 9 图应用 ID）")
        if not self.webhook_token:
            raise RuntimeError("backend/.env 未配置 RUNNINGHUB_WEBHOOK_TOKEN")

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}"}

    def _upload_image_sync(self, image_url: str) -> str:
        data, mime_type, ext = _resolve_image_data(image_url)
        response = requests.post(
            f"{API_BASE}/media/upload/binary",
            headers=self._headers(),
            files={"file": (f"reference.{ext}", data, mime_type)},
            timeout=120,
        )
        response.raise_for_status()
        payload = response.json()
        if payload.get("code") not in (None, 0):
            raise RuntimeError(f"RunningHub 图片上传失败: {payload.get('message') or payload}")
        file_name = (payload.get("data") or {}).get("fileName")
        if not file_name:
            raise RuntimeError("RunningHub 图片上传没有返回 fileName")
        return str(file_name)

    async def submit_pika_video(
        self,
        *,
        prompt: str,
        reference_images: list[str],
        width: int,
        height: int,
        duration_seconds: float,
        fps: int,
    ) -> dict[str, Any]:
        self._require_config()
        if len(reference_images) > len(PIKA_IMAGE_NODE_IDS):
            raise ValueError("RunningHub MiniMax Pika 最多支持 9 张参考图")

        uploaded = await asyncio.gather(*[
            asyncio.to_thread(self._upload_image_sync, image_url)
            for image_url in reference_images
        ])
        node_info_list: list[dict[str, str]] = [
            {"nodeId": PIKA_PROMPT_NODE_ID, "fieldName": "prompt", "fieldValue": prompt, "description": "prompt"},
            {"nodeId": PIKA_DURATION_NODE_ID, "fieldName": "value", "fieldValue": str(duration_seconds), "description": "duration_seconds"},
            {"nodeId": PIKA_FPS_NODE_ID, "fieldName": "value", "fieldValue": str(fps), "description": "fps"},
            {"nodeId": PIKA_WIDTH_NODE_ID, "fieldName": "value", "fieldValue": str(width), "description": "width"},
            {"nodeId": PIKA_HEIGHT_NODE_ID, "fieldName": "value", "fieldValue": str(height), "description": "height"},
        ]
        uploaded_by_slot = dict(zip(PIKA_IMAGE_NODE_IDS, uploaded))
        for node_id in PIKA_IMAGE_NODE_IDS:
            node_info_list.append({
                "nodeId": node_id,
                "fieldName": "image",
                # Explicitly clear every unused slot so saved defaults cannot leak
                # into a request with fewer reference images.
                "fieldValue": uploaded_by_slot.get(node_id, "None"),
                "description": "image",
            })

        body = {
            "addMetadata": True,
            "nodeInfoList": node_info_list,
            "instanceType": "default",
            "usePersonalQueue": "false",
            "webhookUrl": f"{self.webhook_url}?{urlencode({'token': self.webhook_token})}",
        }
        response = await asyncio.to_thread(
            requests.post,
            f"{API_BASE}/run/ai-app/{self.app_id}",
            headers={**self._headers(), "Content-Type": "application/json"},
            json=body,
            timeout=120,
        )
        response.raise_for_status()
        payload = response.json()
        if payload.get("errorCode") or not payload.get("taskId"):
            raise RuntimeError(payload.get("errorMessage") or f"RunningHub 未创建任务: {payload}")
        return payload

    async def query_task(self, task_id: str) -> dict[str, Any]:
        self._require_config()
        response = await asyncio.to_thread(
            requests.post,
            f"{API_BASE}/query",
            headers={**self._headers(), "Content-Type": "application/json"},
            json={"taskId": task_id},
            timeout=60,
        )
        response.raise_for_status()
        payload = response.json()
        if payload.get("status") == "SUCCESS":
            payload["videos"] = await self.save_video_results(task_id, payload.get("results") or [])
        return payload

    async def save_video_results(self, task_id: str, results: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self._save_video_results, task_id, results)

    @staticmethod
    def _save_video_results(task_id: str, results: list[dict[str, Any]]) -> list[dict[str, Any]]:
        output_dir = user_cache_root() / "generation" / "exports" / "image_to_video" / "runninghub"
        output_dir.mkdir(parents=True, exist_ok=True)
        saved: list[dict[str, Any]] = []
        for index, result in enumerate(results):
            if str(result.get("outputType", "")).lower().lstrip(".") not in {"mp4", "webm", "mov", "mkv"}:
                continue
            filename = f"runninghub_{task_id}_{index + 1}.{str(result['outputType']).lower().lstrip('.')}"
            path = output_dir / filename
            if not path.exists():
                response = requests.get(result["url"], timeout=300)
                response.raise_for_status()
                path.write_bytes(response.content)
            relative = path.relative_to(PROJECT_FILE_PATH).as_posix()
            saved.append({
                "filename": filename,
                "local_path": str(path),
                "url": f"/static/projects/{relative}",
                "source_url": result["url"],
            })
        return saved


_client: RunningHubClient | None = None


def get_runninghub_client() -> RunningHubClient:
    global _client
    if _client is None:
        _client = RunningHubClient()
    return _client
