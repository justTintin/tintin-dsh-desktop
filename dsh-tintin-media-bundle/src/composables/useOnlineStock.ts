// useOnlineStock — 在线免版权素材搜索（POST /material/stock_search）与条目归一化。
// 素材库「在线搜索」与文案混剪「选择素材 → 在线搜索」共用这一份；契约实测
// 响应 {items[{id,type,thumb,url,width,height,duration_sec,author,provider}],page,provider}，
// 无 total——满页才继续翻，空页视为到底。下载走 window.tintin.server.downloadResult。
import { API_PATHS } from '../types/server-api'

export interface OnlineItem {
  id?: string
  type?: string
  thumb?: string
  url?: string
  width?: number
  height?: number
  duration_sec?: number
  author?: string
  provider?: string
}

export interface OnlineStockPage {
  items: OnlineItem[]
  page: number
  /** 2026-12-06: 服务端对该 query 的全部在线候选已被 exclude_ids 剔光（HTTP 502
   *  「视频无可用在线源」）——业务态而非系统错误，调用方按「候选耗尽」友好提示。 */
  exhausted?: boolean
}

export const ONLINE_STOCK_PER = 30

/** 服务端硬契约（2026-12-06 实测 347 版）：query maxLength=100（超长 422）、
 *  exclude_ids maxItems=200。发送前在此统一收口，调用方无需各自截断。 */
export const ONLINE_STOCK_QUERY_MAX = 100
export const ONLINE_STOCK_EXCLUDE_MAX = 200

export function onlineKey(it: OnlineItem): string {
  return String(it.url || it.id || '')
}

/**
 * 收集一组镜头 stock 轨上已绑定的在线素材 id（去重；超过服务端 200 上限时保留
 * 先出现的——shot 顺序即绑定先后）。入参只要求 slots 形状，纯函数可单测（IRON-07）。
 */
export function collectOnlineIds(
  slotsList: ReadonlyArray<{ stock?: { onlineId?: string } } | undefined | null>,
): string[] {
  const seen = new Set<string>()
  for (const slots of slotsList || []) {
    const id = String(slots?.stock?.onlineId ?? '').trim()
    if (id && !seen.has(id)) seen.add(id)
    if (seen.size >= ONLINE_STOCK_EXCLUDE_MAX) break
  }
  return [...seen]
}

export function onlineSafeName(it: OnlineItem): string {
  const raw = String(it.author || it.provider || '')
  const tail = String(it.id || it.url || '').split(/[?&#/]/).filter(Boolean).pop() || 'online'
  return `${raw}-${tail}`.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 80)
}

export async function searchOnlineStock(
  query: string,
  kind: 'video' | 'image',
  page: number,
  per = ONLINE_STOCK_PER,
  excludeIds: ReadonlyArray<string> = [],
): Promise<OnlineStockPage> {
  // 服务端硬契约收口：query ≤100（超长 422）；exclude_ids=同脚本已绑定素材 id，
  // 服务端整条剔除并自动跨源回落，全源剔光返回 502「无可用在线源」→ exhausted 业务态。
  const q = query.trim().slice(0, ONLINE_STOCK_QUERY_MAX)
  const exclude = [...new Set(excludeIds.map((id) => String(id).trim()).filter(Boolean))].slice(0, ONLINE_STOCK_EXCLUDE_MAX)
  const res = await window.tintin.server.post<{ items?: unknown; page?: number; error?: unknown; detail?: unknown }>(
    API_PATHS.material.stockSearch,
    { query: q, kind, page, per, exclude_ids: exclude },
    {},
    60_000,
  )
  if (res === null) throw new Error('服务端不可达')
  if (res && typeof res === 'object' && 'error' in res) {
    // 候选耗尽业务态：bridge 把 HTTP 502 的 detail 包进 error（个别版本可能落 detail 字段），
    // 两处文本都比对「无可用在线源」，命中即返回 exhausted 而非抛错。
    const body = res as { error?: unknown; detail?: unknown }
    const errText = `${String(body.error ?? '')} ${String(body.detail ?? '')}`
    if (/无可用在线源/u.test(errText)) return { items: [], page, exhausted: true }
    throw new Error(String(body.error || '搜索失败'))
  }
  const items = Array.isArray(res?.items) ? (res.items as OnlineItem[]) : []
  return { items, page: Number(res?.page) || page }
}

export function onlineToClipUrl(it: OnlineItem): string {
  return String(it.url || '')
}

export function onlineServerPath(it: OnlineItem): string {
  return `stock:${onlineKey(it)}`
}
