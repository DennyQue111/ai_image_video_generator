export function getClipTimelineDuration(clip) {
  const duration = Number(clip?.timelineDuration)
  return Number.isFinite(duration) && duration > 0
    ? duration
    : Math.max(0, (Number(clip?.end) || 0) - (Number(clip?.start) || 0))
}

export function getClipSpeedAt(clip) {
  return Number(clip?.speed) > 0 ? Number(clip.speed) : 1
}

export function getClipSourceTime(clip, clipOffset) {
  const sourceTime = (Number(clip?.start) || 0)
    + Math.max(0, Number(clipOffset) || 0) * getClipSpeedAt(clip)
  const sourceEnd = Number.isFinite(clip?.sourceDuration) ? clip.sourceDuration : clip?.end
  return Number.isFinite(sourceEnd) ? Math.min(sourceEnd, sourceTime) : sourceTime
}
