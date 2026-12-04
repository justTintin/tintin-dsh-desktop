// ═══════════════════════════════════════════════════════════════
// sliceCacheTtl.ts — 切片/合成临时文件 TTL 清理编排（数据层）
// （客户端镜头级素材检索接入 · 设计 §7.2/§7.3）。渲染层无 readdir/stat，故用
// localStorage 时间戳注册表（sliceCacheTtlLogic 纯函数）+ 既有 montage_cache 守护
// 删除通道 window.tintin.server.montageDeleteBadFinal 落地。纯逻辑在 sliceCacheTtlLogic，
// 本文件只做存储/IPC 编排（IRON-06）。桥接不可用（预览态）/隐私模式 localStorage
// 抛错 → 全部静默降级，不影响主流程。
// ═══════════════════════════════════════════════════════════════
import {
  parseRegistry,
  serializeRegistry,
  withRegisteredPath,
  selectExpired,
  SLICE_TTL_MS,
  type SliceCacheEntry,
} from './sliceCacheTtlLogic'

/** localStorage 键（版本前缀，结构变更可换 key 平滑迁移） */
const REGISTRY_KEY = 'dsh.montage.sliceCache.v1'

function store(): Storage | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null } catch (_) { return null }
}
function readRegistry(): SliceCacheEntry[] {
  const s = store()
  if (!s) return []
  try { return parseRegistry(s.getItem(REGISTRY_KEY)) } catch (_) { return [] }
}
function writeRegistry(entries: SliceCacheEntry[]): void {
  const s = store()
  if (!s) return
  try { s.setItem(REGISTRY_KEY, serializeRegistry(entries)) } catch (_) { /* 配额/隐私模式：忽略 */ }
}

/** 登记一个落盘临时文件（当前时间戳），供后续 TTL 清理；空路径无操作 */
export function registerSliceTemp(path: string, now: number = Date.now()): void {
  if (!path) return
  writeRegistry(withRegisteredPath(readRegistry(), path, now))
}

/**
 * 清理超过 TTL 的临时文件：expired 路径逐个经 montageDeleteBadFinal（仅 montage_cache
 * 内，防误删）删除；删除失败项保留原时间戳待下次重试，成功项移出注册表防泄漏。
 * 无删除通道（预览态/桥接缺失）→ 直接返回，不改写注册表。
 */
export async function pruneExpiredSliceTemp(
  ttlMs: number = SLICE_TTL_MS,
  now: number = Date.now(),
): Promise<{ deleted: number; failed: number }> {
  const entries = readRegistry()
  if (!entries.length) return { deleted: 0, failed: 0 }
  const del = (typeof window !== 'undefined') ? window.tintin?.server?.montageDeleteBadFinal : undefined
  if (typeof del !== 'function') return { deleted: 0, failed: 0 }
  const { expired, keep } = selectExpired(entries, now, ttlMs)
  if (!expired.length) return { deleted: 0, failed: 0 }
  const tsByPath = new Map(entries.map((e) => [e.path, e.ts]))
  const remaining = keep.slice()
  let deleted = 0
  let failed = 0
  for (const p of expired) {
    let ok = false
    try {
      const r = await del(p)
      ok = !!r && !('error' in r)
    } catch (_) {
      ok = false
    }
    if (ok) deleted++
    else { failed++; remaining.push({ path: p, ts: tsByPath.get(p) ?? now }) }
  }
  writeRegistry(remaining)
  return { deleted, failed }
}
