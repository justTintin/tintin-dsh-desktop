// ═══════════════════════════════════════════════════════════════
// copywritingMontageTrackLogic.ts — 文案混剪·分镜四轨视频源解析纯逻辑
// （2026-11-28 用户裁决：A-Roll 退役按镜制改整体停顿段制——分镜轨道=素材绑定轨
//   (clipGroups 既有)/AI生成轨/在线搜索轨；合成时每镜至少一条轨道有内容（"必须有一个"）；
//   两复选互不影响（markMaterial/markAI），合成时标记轨优先；
//   无标记按 ai>stock 兜底。纯逻辑层不做任何 IPC/DOM（IRON-06 分层））
// （2026-12-06 用户裁决第五轨接入：+Remotion 轨（slots.remotion，需求文档 §3.3）——
//   markRemotion 勾选且动效有产物 → 最优先；无勾选时作末位兜底）
// ═══════════════════════════════════════════════════════════════
import type { ShotTrackSlots, StoryboardShot } from './opsStoryboardLogic'
import type { ShotHit } from './storyboardShotMatchLogic'

export type ShotTrack = 'gen' | 'stock' | 'material' | 'remotion'

/** 轨道解析结果：track=该镜合成采用的轨道；local=非素材轨的本地产物路径 */
export interface ShotTrackResolve {
  track: ShotTrack
  local?: string
}

/** 有无该轨产物（素材轨由调用方以 clipGroups 非空判定传入） */
function slotOf(shot: Pick<StoryboardShot, 'slots'>, track: keyof ShotTrackSlots): string | undefined {
  return shot.slots?.[track]?.local || undefined
}

/** stock 轨绑定判定（2026-12-04 用户裁决：引用绑定也算有货——bindStockShotSlot 只写
 *  整条父源 serve url + 裁切范围、local 留空待装配时就地切片；瓦片/裁切播放走 url，
 *  「未绑定素材」误报的根因即此处只认 local）。返回 local（本地产物=路径；引用绑定=''）；
 *  无绑定 → null */
function stockBound(shot: Pick<StoryboardShot, 'slots'>): { local: string } | null {
  const s = shot.slots?.stock
  if (!s) return null
  if (String(s.local ?? '').trim()) return { local: s.local }
  if (String(s.url ?? '').trim() || s.parentId != null) return { local: '' }
  return null
}

/** 单镜轨道解析（合成预检与逐镜取用的唯一判据）：
 *  ①勾选 Remotion 且动效轨有产物 → remotion（2026-12-06 用户裁决「生成默认绑定后勾选」+
 *    需求文档 §3.3 优先级建议：动效为按镜生成的确定性成品，勾选即最优先）；
 *  ②标记 AI 且 AI 轨有货 → gen；③素材轨有绑定 → material（现状一镜多片走 clipGroups）；
 *  ④无标记兜底 ai > stock > remotion（stock 引用绑定也算，local 空由装配侧就地切片；
 *    remotion 无 local=产物未下载完成，不兜底）；
 *  ⑤全空 → null（合成校验报「必须有一个」） */
export function resolveShotTrack(
  shot: Pick<StoryboardShot, 'markAI' | 'markRemotion' | 'slots'>,
  hasMaterial: boolean,
): ShotTrackResolve | null {
  const gen = slotOf(shot, 'gen')
  const rem = slotOf(shot, 'remotion')
  const stock = stockBound(shot)
  if (shot.markRemotion && rem) return { track: 'remotion', local: rem }
  if (shot.markAI && gen) return { track: 'gen', local: gen }
  if (hasMaterial) return { track: 'material' }
  if (gen) return { track: 'gen', local: gen }
  if (stock) return { track: 'stock', local: stock.local }
  if (rem) return { track: 'remotion', local: rem }
  return null
}

/* ── stock 引用绑定 → 就地切片（2026-12-05 服务端契约对齐）──
 * resolveShotTrack 对引用绑定回 local=''，装配侧就地切片取件后**下载落本地**，再把真实
 * 本地路径回写 slots.stock.local（local 契约=本地产物路径：导出器交给合成、瓦片 toFileUrl
 * 播放——不能存取件短链 URL）。入参与文件名是纯决策，放这里可单测。 */

/** 整条素材引用的缺省切片时长（秒）＝轨道行时长口径 max(1, 分镜时长||3) 的同一兜底 */
export const STOCK_WHOLE_FALLBACK_SEC = 3

/** stock 槽引用 → /material/slice 取件入参（ShotHit）：materialId=父源 id、无 shot_id、
 *  秒原值（buildSliceBody 转毫秒）。parentId 缺失/非正数 → null（无法切片；服务端对
 *  material_id=0 回 400）。
 *  裁切区间有效（endS>startS）→ 原样；缺失/非法 = 整条素材引用（素材库手选不带范围）→
 *  从起点（缺省 0）起切够该镜用量 wholeDurSec（秒；非法回 3s）。不能发 0–0：2026-12-05
 *  实弹 0–0 只回 0.29s 空片段（服务端仅按 handle 兜底）；素材比分镜短时服务端自动钳到片尾。 */
export function stockSlotHit(
  slot: { parentId?: unknown; startS?: unknown; endS?: unknown } | null | undefined,
  wholeDurSec = 0,
): ShotHit | null {
  const parentId = Number(slot?.parentId)
  if (!Number.isFinite(parentId) || parentId <= 0) return null
  const startS = Math.max(0, Number(slot?.startS) || 0)
  const endRaw = Number(slot?.endS) || 0
  const need = Number(wholeDurSec)
  const endS = endRaw > startS ? endRaw : startS + (Number.isFinite(need) && need > 0 ? need : STOCK_WHOLE_FALLBACK_SEC)
  return {
    shotId: null,
    parentId,
    materialId: parentId,
    startS,
    endS,
    score: 0,
    thumbUrl: '',
    filename: '',
    reason: '',
  }
}

/** 整条素材引用的取件时长（秒）：max(轨道行用量, 分镜时长×旁白缩放)。出方案的镜标按旁白
 *  时长等比缩放（voiceScale），导出拟合 Σ视频槽位=旁白（2026-11-27 裁决）会整体放大
 *  B-roll 槽位——切片必须备足最大消耗，否则草稿 source_timerange 超出切片实际长度。 */
export function stockWholeNeedSec(shotDurSec: number, voiceScale = 1): number {
  const dur = Math.max(1, Number(shotDurSec) || 3)
  const scale = Math.max(0.2, Math.min(4, Number(voiceScale) || 1))
  return Math.round(Math.max(dur, dur * scale) * 100) / 100
}

/** stock 切片本地临时文件名：按引用（父源 id + 毫秒区间）确定——同引用重切覆写同一文件
 *  （不留孤儿）；换绑新引用=新文件，旧文件交切片 TTL 清理。区间钳成非负且 end≥start。 */
export function stockSliceFileName(parentId: number, startS: number, endS: number): string {
  const id = Math.max(0, Math.trunc(Number(parentId) || 0))
  const a = Math.max(0, Math.round((Number(startS) || 0) * 1000))
  const b = Math.max(a, Math.round((Number(endS) || 0) * 1000))
  return `stock_${id}_${a}-${b}.mp4`
}

/** 批量标记过滤：复选标记命中且该轨尚无产物的镜下标（重复点批量不重做已完成的；
 *  markAI 对应 slots.gen） */
/** 第①步→第②步门控（2026-11-05 用户裁定）：至少一个 tab 生成了分镜（纯文案 tab 不算；
 *  2026-11-26 悬浮导航接管按钮后由容器消费，逻辑层单一来源） */
export function hasAnySplitShots(tabs: Array<{ shots: unknown[] }>): boolean {
  return tabs.some((t) => t.shots.length > 0)
}

export function markedShotIdxs(shots: Array<Pick<StoryboardShot, 'markAI' | 'slots'>>, mode: 'ai'): number[] {
  return shots
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.markAI && !slotOf(s, 'gen'))
    .map(({ i }) => i)
}

// ── A-Roll 整体轨补位（2026-11-29 用户裁决「已经生成 A-roll 的情况下可以生成剪辑方案」）──
// A-Roll 自 2026-11-28 起是 tab 级整体轨（停顿段制），不参与逐镜 resolveShotTrack；
// 因此「每镜至少一条轨道」的预检会在 A-Roll 已生成时仍拦下缺 B-roll 的分镜。
// 口径：有 A-Roll 整体轨 → 允许出方案，缺 B-roll 的镜用 A-Roll 在该镜时间窗内的片段补位。

/** A-Roll 整体轨是否可用（整条 local 或任一段有本地产物） */
export function arollBaseAvailable(track: { local?: unknown; segments?: unknown } | null | undefined): boolean {
  if (String(track?.local ?? '').trim()) return true
  const segs = Array.isArray(track?.segments) ? track!.segments! : []
  return segs.some((s) => String((s as { local?: unknown })?.local ?? '').trim())
}

/** A-Roll 片段（源裁剪口径） */
export interface ArollPiece { local: string; startSec: number; endSec: number }

/** 取 A-Roll 在 [startSec,endSec]（口播时间轴，秒）内的片段：
 *  · 有分段产物 → 逐段求交集，返回每段文件内的裁剪区间（一段可能被切到多镜，故按交集）
 *  · 只有整条产物 → 单个片段，裁剪区间即该时间窗
 *  无可用产物/窗口非法 → 空数组（调用方据此显式报缺）。纯函数。 */
export function arollClipPieces(
  track: { local?: unknown; segments?: unknown } | null | undefined,
  startSec: number,
  endSec: number,
): ArollPiece[] {
  const from = Math.max(0, Number(startSec) || 0)
  const to = Math.max(from, Number(endSec) || 0)
  if (to - from <= 0) return []
  const segs = (Array.isArray(track?.segments) ? track!.segments! : []) as Array<{ local?: unknown; startSec?: unknown; endSec?: unknown }>
  const valid = segs.filter((s) => String(s?.local ?? '').trim() && Number(s?.endSec) > Number(s?.startSec))
  if (valid.length) {
    const out: ArollPiece[] = []
    for (const s of valid) {
      const segStart = Number(s.startSec) || 0
      const segEnd = Number(s.endSec) || 0
      const a = Math.max(from, segStart)
      const b = Math.min(to, segEnd)
      if (b - a > 0.01) out.push({ local: String(s.local), startSec: Math.round((a - segStart) * 1000) / 1000, endSec: Math.round((b - segStart) * 1000) / 1000 })
    }
    if (out.length) return out
  }
  const whole = String(track?.local ?? '').trim()
  return whole ? [{ local: whole, startSec: Math.round(from * 1000) / 1000, endSec: Math.round(to * 1000) / 1000 }] : []
}
