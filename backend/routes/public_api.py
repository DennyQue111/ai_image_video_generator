"""Stable API-key surface for external image-generation clients."""
import asyncio
import logging
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from routes.generation import TextToImageRequest, text_to_image
from services.comfyui_client import get_comfyui_client
from services.generation_assets import _save_comfyui_image
from services.auth_store import current_user, user_cache_root

router = APIRouter(prefix="/api/v1", tags=["public-api"])
_generation_lock = asyncio.Lock()
logger = logging.getLogger(__name__)


class ImageGenerationRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=8000)
    width: int = Field(default=1024, ge=256, le=2048)
    height: int = Field(default=1024, ge=256, le=2048)
    steps: int = Field(default=20, ge=1, le=60)
    seed: int = Field(default=-1, ge=-1, le=2**32 - 1)


@router.post("/images")
async def generate_image(request: ImageGenerationRequest, user=Depends(current_user)):
    """Generate a Flux.2 image. Bearer API Keys are accepted on this endpoint only."""
    payload = TextToImageRequest(
        prompt=request.prompt,
        model="comfyui-flux2",
        width=request.width,
        height=request.height,
        steps=request.steps,
        seed=request.seed,
    )
    if _generation_lock.locked():
        raise HTTPException(status_code=429, detail="外部 API 当前已有生成任务，请稍后重试")
    async with _generation_lock:
        return await text_to_image(payload)


@router.post("/images/edits")
async def edit_image(
    prompt: str = Form(..., min_length=1, max_length=8000),
    images: list[UploadFile] = File(..., description="1-9 reference images; PNG, JPEG, or WebP"),
    width: int = Form(1024, ge=256, le=2048),
    height: int = Form(1024, ge=256, le=2048),
    steps: int = Form(20, ge=1, le=60),
    guidance: float = Form(4.0, ge=0.0, le=20.0),
    seed: int = Form(1, ge=0, le=2**32 - 1),
    user=Depends(current_user),
):
    """Edit an image with the local Flux.2 Klein multi-reference workflow.

    Files are uploaded as multipart data to avoid making the backend fetch
    caller-controlled URLs. API-key requests use the same per-user output area
    as the authenticated web app.
    """
    if not prompt.strip():
        raise HTTPException(status_code=422, detail="prompt 不能为空")
    if not 1 <= len(images) <= 9:
        raise HTTPException(status_code=422, detail="需要上传1到9张参考图片")
    if _generation_lock.locked():
        raise HTTPException(status_code=429, detail="外部 API 当前已有生成任务，请稍后重试")

    type_by_suffix = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    client = get_comfyui_client()
    if not await client.check_connection():
        raise HTTPException(status_code=503, detail="本地 ComfyUI 未运行")

    async with _generation_lock:
        try:
            workflow = client._build_flux_kontext_i2i_workflow(
                prompt=prompt.strip(), steps=steps, guidance=guidance, seed=seed,
                num_images=len(images), width=width, height=height,
            )
            total_bytes = 0
            for index, image in enumerate(images):
                content_type = (image.content_type or "").split(";", 1)[0].lower()
                suffix = Path(image.filename or "reference.png").suffix.lower()
                detected_type = type_by_suffix.get(suffix)
                if content_type not in {*type_by_suffix.values(), "application/octet-stream"}:
                    raise HTTPException(status_code=415, detail=f"第{index + 1}张图片格式不支持，请使用 PNG、JPEG 或 WebP")
                if content_type == "application/octet-stream":
                    content_type = detected_type or content_type
                if content_type not in type_by_suffix.values():
                    raise HTTPException(status_code=415, detail=f"第{index + 1}张图片格式不支持，请使用 PNG、JPEG 或 WebP")
                data = await image.read(20 * 1024 * 1024 + 1)
                if not data:
                    raise HTTPException(status_code=422, detail=f"第{index + 1}张图片为空")
                if len(data) > 20 * 1024 * 1024:
                    raise HTTPException(status_code=413, detail=f"单张图片不能超过20MB（第{index + 1}张超限）")
                total_bytes += len(data)
                if total_bytes > 60 * 1024 * 1024:
                    raise HTTPException(status_code=413, detail="参考图片总大小不能超过60MB")
                signatures = {
                    "image/png": data.startswith(b"\x89PNG\r\n\x1a\n"),
                    "image/jpeg": data.startswith(b"\xff\xd8\xff"),
                    "image/webp": len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP",
                }
                if not signatures[content_type]:
                    raise HTTPException(status_code=415, detail=f"第{index + 1}张图片的文件内容与格式不匹配")
                if suffix not in type_by_suffix or type_by_suffix[suffix] != content_type:
                    suffix = {"image/jpeg": ".jpg", "image/webp": ".webp"}.get(content_type, ".png")
                uploaded = await client.upload_image_bytes(data, f"api_reference_{index + 1}{suffix}")
                workflow[str(100 + index)]["inputs"]["image"] = uploaded["name"]

            result = await client._submit_and_wait(workflow, 900, "Flux.2 Klein public i2i")
            outputs = result.get("images", [])
            if not outputs:
                raise HTTPException(status_code=500, detail="ComfyUI 未返回生成图片")
            output = outputs[0]
            comfyui_url = client.get_image_url(
                output["filename"], output.get("subfolder", ""), output.get("type", "output")
            )
            output_dir = user_cache_root() / "generation" / "exports" / "image_to_image"
            saved = _save_comfyui_image(comfyui_url, output_dir, "flux2_i2i")
            return {"success": True, "model": "comfyui-flux-kontext", "images": [saved]}
        except HTTPException:
            raise
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Public Flux.2 image edit failed")
            raise HTTPException(status_code=500, detail=f"Flux.2 图生图失败: {exc}") from exc
        finally:
            for image in images:
                await image.close()
