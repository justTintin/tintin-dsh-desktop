// ═══════════════════════════════════════════════════════════════
// autoBindOnlineTrackLogic.ts — 分镜自动绑定「在线搜索」轨纯逻辑
// （客户端镜头级素材检索接入·自动绑定 §B）。进入第三步时逐镜用服务端镜头检索
// （fetchShotPool → ServerShotPoolItem，已带 parentId/startS/endS）取 top-1 命中，
// 映射为 stock 轨写入载荷；纳入所有镜（不按 markMaterial 过滤），且不触碰 clipGroups。
// 本文件零 IPC/DOM/URL，纯函数可单测（IRON-07）；HTTP/URL 编排在数据层（面板 + gen）。
// ═══════════════════════════════════════════════════════════════
import type { ServerShotPoolItem } from './copywritingMontageAssignLogic'
import { hasPlayableRange } from './shotRangePlayback'

/** 逐镜自动绑定入参：某镜 + 其服务端镜头候选（按相关度序，取首个合法项）。 */
export interface AutoBindShotInput<TShot = unknown> {
  shot: TShot
  candidates: ReadonlyArray<ServerShotPoolItem | null | undefined>
}

/** 已分配窗口（跨镜累积，错开避让的碰撞判据数据）。 */
export interface AssignedWindow {
  parentId: number
  startS: number
  endS: number
}

/** 自动绑定动作：写入该镜 stock 轨所需的父源 + 裁切时间范围（秒）。 */
export interface AutoBindAction<TShot = unknown> {
  shot: TShot
  parentId: number
  startS: number
  endS: number
}

/** 合法命中（parentId>0 且 endS>startS）。 */
function isValidHit(hit: ServerShotPoolItem | null | undefined): hit is ServerShotPoolItem {
  if (!hit) return false
  const parentId = Number(hit.parentId)
  if (!Number.isFinite(parentId) || parentId <= 0) return false
  return hasPlayableRange(hit.startS, hit.endS)
}

/** 撞窗判据（2026-12-06 用户裁决「切片窗口错开」）：同父源且区间重叠（开区间交叠）；
 *  不同父源同窗口数值不算撞（不同素材画面不同）。 */
function collidesWith(hit: ServerShotPoolItem, assigned: ReadonlyArray<AssignedWindow>): boolean {
  const parentId = Number(hit.parentId)
  const startS = Number(hit.startS)
  const endS = Number(hit.endS)
  return assigned.some((w) => Number(w.parentId) === parentId && startS < Number(w.endS) && endS > Number(w.startS))
}

/** 首个合法命中：parentId>0 且 endS>startS；无合法项/空/null → null。 */
export function pickTopShotHit(
  candidates: ReadonlyArray<ServerShotPoolItem | null | undefined> | null | undefined,
): ServerShotPoolItem | null {
  for (const c of candidates || []) {
    if (isValidHit(c)) return c
  }
  return null
}

/**
 * 逐镜 → stock 轨绑定动作列表（纯选择，不发请求、不 mutate shot）。
 * 命中为空的镜跳过（不清除既有 clipGroups/slots）；输出仅含 parentId/startS/endS，
 * 由调用方（数据层）buildMediaServeUrl 后写 shot.slots.stock。
 *
 * 窗口错开（2026-12-06 用户裁决）：`assigned` 传入此前镜已绑定的窗口（调用方跨镜
 * 累积），选择时优先取与已分配窗口不撞（同父源且区间重叠=撞）的首个合法候选，
 * 候选全撞才回落 top-1——绝不比旧行为差；不撞的命中随选中入避让表，后续镜自动避让。
 */
export function planAutoBind<TShot = unknown>(
  inputs: ReadonlyArray<AutoBindShotInput<TShot> | null | undefined> | null | undefined,
  assigned: ReadonlyArray<AssignedWindow> = [],
): AutoBindAction<TShot>[] {
  const taken: AssignedWindow[] = [...assigned]
  const out: AutoBindAction<TShot>[] = []
  for (const inp of inputs || []) {
    if (!inp || !inp.shot) continue
    const valid = (inp.candidates || []).filter(isValidHit)
    const hit = valid.find((c) => !collidesWith(c, taken)) ?? valid[0] ?? null
    if (!hit) continue
    const window: AssignedWindow = { parentId: Number(hit.parentId), startS: Number(hit.startS), endS: Number(hit.endS) }
    taken.push(window)
    out.push({ shot: inp.shot, ...window })
  }
  return out
}
