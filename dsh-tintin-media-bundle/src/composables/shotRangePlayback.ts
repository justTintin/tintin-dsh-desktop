// ═══════════════════════════════════════════════════════════════
// shotRangePlayback.ts — 分镜裁切范围播放纯逻辑（客户端镜头级素材检索接入·自动绑定 §C）。
// 自动绑定/素材库手动取用把服务端镜头命中写入 shot.slots.stock（整条父源 serve URL +
// startS/endS）。弹窗播放整条父源，用 HTML5 currentTime 限定 [startS,endS] 循环：
// 播放头越上界回跳起点、低于下界前跳起点。本文件零 DOM/IPC，纯函数可单测（IRON-07）；
// 视频元素接线在 CopywritingStoryboard.vue。
// ═══════════════════════════════════════════════════════════════

/** 合法可裁切播放范围：两端有限数且 endS>startS（startS 可为 0；null/undefined 视为无效）。 */
export function hasPlayableRange(startS: unknown, endS: unknown): boolean {
  if (startS == null || endS == null) return false
  const s = Number(startS)
  const e = Number(endS)
  return Number.isFinite(s) && Number.isFinite(e) && s >= 0 && e > s
}

/**
 * 播放头越界判定：返回需要 seek 到的目标秒，null=无需干预（继续播放）。
 * 无合法范围（endS<=startS 或非数）→ null（透传，整条自由播放）。
 * - t < startS → startS（前跳到起点）
 * - t >= endS → startS（到上界回环）
 * - 其余（含 t===startS）→ null
 */
export function clampToRange(t: number, startS: number, endS: number): number | null {
  if (!Number.isFinite(t)) return null
  if (!hasPlayableRange(startS, endS)) return null
  const s = Number(startS)
  const e = Number(endS)
  if (t < s) return s
  if (t >= e) return s
  return null
}

/** 裁切范围标注文案：`12.0s–16.5s`；无合法范围 → 空串。 */
export function formatRangeLabel(startS: unknown, endS: unknown): string {
  if (!hasPlayableRange(startS, endS)) return ''
  return `${Number(startS).toFixed(1)}s–${Number(endS).toFixed(1)}s`
}
