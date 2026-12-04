// ═══════════════════════════════════════════════════════════════
// sliceCacheTtlLogic.ts — 切片/合成临时文件 TTL 清理纯逻辑
// （客户端镜头级素材检索接入 · 设计 §7.2/§7.3「临时文件不入素材库、按 TTL 清理」）。
// 渲染层桥接（window.tintin.liveclip/server）无 readdir/stat，无法枚举 montage_cache
// 目录内文件修改时间，故改用「localStorage 时间戳注册表」记录每个落盘临时文件，挂载时
// 按 TTL 选过期项、经既有 montage_cache 守护删除通道（server.montageDeleteBadFinal）清理。
// 本文件零 DOM/localStorage/IPC，纯函数可单测（IRON-07）；读写编排在 sliceCacheTtl.ts。
// ═══════════════════════════════════════════════════════════════

/** 一条临时文件登记：绝对路径 + 落盘时间戳（ms） */
export interface SliceCacheEntry {
  path: string
  ts: number
}

/** 临时文件默认保留时长：7 天（超期于下次进入混剪流程时清理） */
export const SLICE_TTL_MS: number = 7 * 24 * 60 * 60 * 1000
/** 注册表条目上限（防 localStorage 无限增长；超限丢弃最旧） */
export const SLICE_REGISTRY_MAX: number = 500

/**
 * 反序列化注册表（容错）：接受已解析数组或 JSON 字符串；非法/缺字段/ts≤0 → 丢弃；
 * 同路径重复 → 保留最新 ts；顺序按首次出现。任何异常 → []（不抛）。
 */
export function parseRegistry(raw: unknown): SliceCacheEntry[] {
  let arr: unknown = raw
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return []
    try { arr = JSON.parse(s) } catch (_) { return [] }
  }
  if (!Array.isArray(arr)) return []
  const map = new Map<string, number>()
  for (const it of arr) {
    if (!it || typeof it !== 'object') continue
    const e = it as Record<string, unknown>
    const path = typeof e.path === 'string' ? e.path.trim() : ''
    const ts = Number(e.ts)
    if (!path || !Number.isFinite(ts) || ts <= 0) continue
    const prev = map.get(path)
    if (prev == null || ts > prev) map.set(path, ts)
  }
  return [...map].map(([path, ts]) => ({ path, ts }))
}

/** 序列化注册表（写入 localStorage 前的稳定形态） */
export function serializeRegistry(entries: SliceCacheEntry[]): string {
  const clean: SliceCacheEntry[] = []
  for (const e of entries) if (e && e.path && Number.isFinite(e.ts) && e.ts > 0) clean.push({ path: e.path, ts: e.ts })
  return JSON.stringify(clean)
}

/**
 * 登记/更新一个临时文件路径（同路径更新 ts；空路径/非法 ts → 不登记，原样返回）。
 * 超过 max → 仅保留 ts 最新的 max 条（升序排列，最旧被挤掉）。
 */
export function withRegisteredPath(
  entries: SliceCacheEntry[],
  path: string,
  ts: number,
  max: number = SLICE_REGISTRY_MAX,
): SliceCacheEntry[] {
  const p = String(path || '').trim()
  const valid = (entries || []).filter((e) => e && e.path && Number.isFinite(e.ts) && e.ts > 0)
  if (!p || !Number.isFinite(ts) || ts <= 0) return valid
  const next = [...valid.filter((e) => e.path !== p), { path: p, ts }]
  const cap = Math.max(1, Math.floor(Number(max) || SLICE_REGISTRY_MAX))
  if (next.length <= cap) return next
  return next.sort((a, b) => a.ts - b.ts).slice(next.length - cap)
}

/**
 * 过期选择：ts < now - ttlMs（或非法 ts）→ 归入 expired（路径），否则 keep。
 * 返回 expired 路径列表（供删除）与 keep（供回写注册表）。缺省 TTL = SLICE_TTL_MS。
 */
export function selectExpired(
  entries: SliceCacheEntry[],
  now: number,
  ttlMs: number = SLICE_TTL_MS,
): { expired: string[]; keep: SliceCacheEntry[] } {
  const cutoff = now - Math.max(0, Number(ttlMs) || SLICE_TTL_MS)
  const expired: string[] = []
  const keep: SliceCacheEntry[] = []
  for (const e of entries || []) {
    if (!e || !e.path) continue
    if (!Number.isFinite(e.ts) || e.ts <= 0 || e.ts < cutoff) expired.push(e.path)
    else keep.push({ path: e.path, ts: e.ts })
  }
  return { expired, keep }
}
