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

/** 自动绑定动作：写入该镜 stock 轨所需的父源 + 裁切时间范围（秒）。 */
export interface AutoBindAction<TShot = unknown> {
  shot: TShot
  parentId: number
  startS: number
  endS: number
}

/** 首个合法命中：parentId>0 且 endS>startS；无合法项/空/null → null。 */
export function pickTopShotHit(
  candidates: ReadonlyArray<ServerShotPoolItem | null | undefined> | null | undefined,
): ServerShotPoolItem | null {
  for (const c of candidates || []) {
    if (!c) continue
    const parentId = Number(c.parentId)
    if (!Number.isFinite(parentId) || parentId <= 0) continue
    if (!hasPlayableRange(c.startS, c.endS)) continue
    return c
  }
  return null
}

/**
 * 逐镜 → stock 轨绑定动作列表（纯选择，不发请求、不 mutate shot）。
 * 命中为空的镜跳过（不清除既有 clipGroups/slots）；输出仅含 parentId/startS/endS，
 * 由调用方（数据层）buildMediaServeUrl 后写 shot.slots.stock。
 */
export function planAutoBind<TShot = unknown>(
  inputs: ReadonlyArray<AutoBindShotInput<TShot> | null | undefined> | null | undefined,
): AutoBindAction<TShot>[] {
  const out: AutoBindAction<TShot>[] = []
  for (const inp of inputs || []) {
    if (!inp || !inp.shot) continue
    const top = pickTopShotHit(inp.candidates)
    if (!top) continue
    out.push({ shot: inp.shot, parentId: Number(top.parentId), startS: Number(top.startS), endS: Number(top.endS) })
  }
  return out
}
