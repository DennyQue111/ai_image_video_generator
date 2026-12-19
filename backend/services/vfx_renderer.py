"""Server-side renderer for the current text/transform/mask/lightning VFX graph."""
import math
import os
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont


def interpolate(base, keyframes, frame):
    points = sorted((float(k), v) for k, v in (keyframes or {}).items())
    if not points:
        return base
    before = next((item for item in reversed(points) if item[0] <= frame), None)
    after = next((item for item in points if item[0] >= frame), None)
    if before is None:
        return points[0][1]
    if after is None or after[0] == before[0] or not isinstance(before[1], (int, float)) or not isinstance(after[1], (int, float)):
        return before[1]
    ratio = (frame - before[0]) / (after[0] - before[0])
    return before[1] + (after[1] - before[1]) * ratio


def _font(size):
    candidates = [
        os.getenv("VFX_FONT_PATH", ""),
        "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            try:
                return ImageFont.truetype(candidate, max(1, int(size)))
            except OSError:
                pass
    return ImageFont.load_default()


def _edges_for(edges, target, handle=None):
    return next((edge for edge in edges if edge.get("target") == target and (handle is None or edge.get("targetHandle") == handle)), None)


def _resolve_layer(node_id, nodes, edges, visited=None):
    visited = set() if visited is None else visited
    if not node_id or node_id in visited:
        return None
    node = next((item for item in nodes if item.get("id") == node_id), None)
    if not node:
        return None
    visited = visited | {node_id}
    kind = node.get("type")
    if kind == "vfxText":
        mask_edge = _edges_for(edges, node_id, "mask-in")
        mask_node = next((item for item in nodes if mask_edge and item.get("id") == mask_edge.get("source") and item.get("type") == "vfxMask"), None)
        return {"kind": "text", "textNode": node, "transforms": [], "maskNode": mask_node}
    if kind == "vfxLightning":
        return {"kind": "lightning", "lightningNode": node, "transforms": []}
    if kind != "basicTransform":
        return None
    edge = _edges_for(edges, node_id, "layer-in")
    upstream = _resolve_layer(edge.get("source") if edge else None, nodes, edges, visited)
    if upstream:
        upstream["transforms"].append(node)
    return upstream


def _resolve_composition(nodes, edges):
    merge = next((node for node in nodes if node.get("type") == "vfxMerge"), None)
    if not merge:
        return None
    primary_edge = _edges_for(edges, merge["id"], "layer-in")
    secondary_edge = _edges_for(edges, merge["id"], "layer-in-2")
    primary = _resolve_layer(primary_edge.get("source") if primary_edge else None, nodes, edges)
    secondary = _resolve_layer(secondary_edge.get("source") if secondary_edge else None, nodes, edges)
    if not primary and not secondary:
        return None
    return primary, secondary, float(merge.get("data", {}).get("mix", .5))


def _evaluated_mask(node, frame):
    data = node.get("data", {})
    keys = data.get("keyframes", {})
    return {**data,
            "x": interpolate(data.get("x", 50), keys.get("x"), frame),
            "y": interpolate(data.get("y", 50), keys.get("y"), frame),
            "scale": interpolate(data.get("scale", 1), keys.get("scale"), frame),
            "reveal": interpolate(data.get("reveal", 1), keys.get("reveal"), frame)}


def _mask_alpha(mask, width, height):
    alpha = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(alpha)
    cx, cy = float(mask.get("x", 50))/100*width, float(mask.get("y", 50))/100*height
    scale = max(.01, float(mask.get("scale", 1)))
    shape = mask.get("shape")
    reveal = max(0, min(1, float(mask.get("reveal", 1))))
    if shape == "custom":
        points = [(cx + (float(p.get("x", 50))-50)*width/100*scale, cy + (float(p.get("y", 50))-50)*height/100*scale) for p in mask.get("points", [])]
        if len(points) >= 3 and mask.get("closed", True):
            draw.polygon(points, fill=255)
    elif shape == "wipe":
        hw, hh = width*reveal/2*scale, height/2*scale
        draw.rectangle((cx-hw,cy-hh,cx+hw,cy+hh), fill=255)
    else:
        rx, ry = width*.5*reveal*scale, height*.5*reveal*scale
        draw.ellipse((cx-rx,cy-ry,cx+rx,cy+ry), fill=255)
    feather = max(0, float(mask.get("feather", 0)))
    return alpha.filter(ImageFilter.GaussianBlur(feather)) if feather else alpha


def _draw_text(layer, frame, width, height):
    node = layer["textNode"]
    data = node.get("data", {})
    keys = data.get("keyframes", {})
    text = str(interpolate(data.get("text", ""), keys.get("text"), frame) or "")
    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    if not text:
        return image
    font_size = max(1, int(float(interpolate(data.get("fontSize", 48), keys.get("fontSize"), frame))*width/320))
    font = _font(font_size)
    bbox = ImageDraw.Draw(image).textbbox((0, 0), text, font=font, stroke_width=0)
    tx, ty = (width-(bbox[2]-bbox[0]))/2-bbox[0], (height-(bbox[3]-bbox[1]))/2-bbox[1]
    depth = max(1, min(24, round(float(interpolate(data.get("depth", 8), keys.get("depth"), frame)))))
    opacity = max(0, min(1, float(interpolate(data.get("opacity", 1), keys.get("opacity"), frame))))
    rgba = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.text((tx, ty+7), text, font=font, fill=(0,0,0,190))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    rgba.alpha_composite(shadow)
    rd = ImageDraw.Draw(rgba)
    # Extruded side face, matching the legacy canvas renderer's warm stone edge.
    for step in range(depth, 0, -1):
        rd.text((tx+step*.7, ty+step*.7), text, font=font, fill="#3c332b" if step % 2 else "#79634a")
    color = data.get("color", "#ffffff")
    rd.text((tx, ty), text, font=font, fill=color, stroke_width=max(1, round(float(interpolate(data.get("bevel", 1.2), keys.get("bevel"), frame))*1.2)), stroke_fill=(255,255,255,110))
    if layer.get("maskNode"):
        mask = _mask_alpha(_evaluated_mask(layer["maskNode"], frame), width, height)
        rgba.putalpha(ImageChops.multiply(rgba.getchannel("A"), mask))
    rgba.putalpha(rgba.getchannel("A").point(lambda value: round(value*opacity)))
    transform_x = sum(float(interpolate(t.get("data", {}).get("x", 0), t.get("data", {}).get("keyframes", {}).get("x"), frame)) for t in layer["transforms"])*width/320
    transform_y = sum(float(interpolate(t.get("data", {}).get("y", 0), t.get("data", {}).get("keyframes", {}).get("y"), frame)) for t in layer["transforms"])*height/180
    rotation = sum(float(interpolate(t.get("data", {}).get("rotation", 0), t.get("data", {}).get("keyframes", {}).get("rotation"), frame)) for t in layer["transforms"])
    scale = math.prod(float(interpolate(t.get("data", {}).get("scale", 1), t.get("data", {}).get("keyframes", {}).get("scale"), frame)) for t in layer["transforms"])
    return _apply_transform(rgba, scale, rotation, transform_x, -transform_y, width, height)


def _apply_transform(image, scale, rotation, dx, dy, width, height):
    scale = max(.01, min(20, float(scale)))
    if abs(scale-1) > .0001:
        image = image.resize((max(1,round(image.width*scale)), max(1,round(image.height*scale))), Image.Resampling.LANCZOS)
    if abs(rotation) > .0001:
        image = image.rotate(-rotation, resample=Image.Resampling.BICUBIC, expand=True)
    canvas = Image.new("RGBA", (max(1, int(width)), max(1, int(height))), (0,0,0,0))
    canvas.alpha_composite(image, (int((width-image.width)/2+dx), int((height-image.height)/2+dy)))
    return canvas


def _draw_lightning(layer, frame, width, height):
    node = layer["lightningNode"]
    data = node.get("data", {})
    keys = data.get("keyframes", {})
    interp = lambda name, default: float(interpolate(data.get(name, default), keys.get(name), frame))
    transforms = layer["transforms"]
    tx = sum(float(interpolate(t.get("data", {}).get("x",0),t.get("data",{}).get("keyframes",{}).get("x"),frame)) for t in transforms)*width/320
    ty = -sum(float(interpolate(t.get("data", {}).get("y",0),t.get("data",{}).get("keyframes",{}).get("y"),frame)) for t in transforms)*height/180
    scale = math.prod(float(interpolate(t.get("data",{}).get("scale",1),t.get("data",{}).get("keyframes",{}).get("scale"),frame)) for t in transforms)
    angle = (interp("angle",90)+sum(float(interpolate(t.get("data",{}).get("rotation",0),t.get("data",{}).get("keyframes",{}).get("rotation"),frame)) for t in transforms))*math.pi/180
    x, y = interp("x",50)*width/100+tx, interp("y",45)*height/100+ty
    length, spread = interp("length",110)*height/100*scale, interp("spread",24)*width/100*scale
    count = max(1,min(20,round(interp("count",3))))
    brightness = max(0,min(1,interp("brightness",1)))*(.72+.28*abs(math.sin(frame*.8)))
    image = Image.new("RGBA",(width,height),(0,0,0,0))
    glow = Image.new("RGBA",(width,height),(0,0,0,0)); gd=ImageDraw.Draw(glow)
    d=ImageDraw.Draw(image)
    color=data.get("color", "#9fe8ff")
    for bolt in range(count):
        offset=0 if count==1 else (bolt/(count-1)-.5)*spread
        sx=x+math.cos(angle+math.pi/2)*offset; sy=y+math.sin(angle+math.pi/2)*offset
        ex=sx+math.cos(angle)*length; ey=sy+math.sin(angle)*length
        pts=[(sx,sy)]
        for segment in range(1,9):
            t=segment/9; jitter=math.sin(frame*.72+bolt*15+segment*8)*min(width,height)*.025
            pts.append((sx+(ex-sx)*t+math.cos(angle+math.pi/2)*jitter,sy+(ey-sy)*t+math.sin(angle+math.pi/2)*jitter))
        pts.append((ex,ey))
        gd.line(pts,fill=color,width=15,joint="curve")
        d.line(pts,fill=color,width=5,joint="curve"); d.line(pts,fill="#ffffff",width=2,joint="curve")
    glow=glow.filter(ImageFilter.GaussianBlur(13))
    image.alpha_composite(glow)
    image.putalpha(image.getchannel("A").point(lambda value: round(value*brightness)))
    return image


def _draw_layer(layer, frame, width, height):
    if layer["kind"] == "text":
        return _draw_text(layer,frame,width,height)
    return _draw_lightning(layer,frame,width,height)


def render_frame(nodes, edges, frame, width=960, height=540):
    composition = _resolve_composition(nodes, edges)
    output = Image.new("RGBA",(width,height),(0,0,0,0))
    if not composition:
        return output
    primary, secondary, mix = composition
    mix=max(0,min(1,mix))
    for layer, opacity in ((primary,mix if primary and secondary else (1 if primary else 0)),(secondary,1-mix if primary and secondary else (1 if secondary else 0))):
        if not layer or opacity<=0:
            continue
        image=_draw_layer(layer,frame,width,height)
        alpha=image.getchannel("A").point(lambda value: round(value*opacity))
        image.putalpha(alpha)
        output.alpha_composite(image)
    return output
