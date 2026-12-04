// ═══════════════════════════════════════════════════════════════
// hybridSearchLogic.ts — 关键词 + 嵌入向量混合检索结果合并纯逻辑
// （2026-12-03 用户裁决：服务端已上线双路检索——
//   · 图视域 GET /material/list?search=&search_mode=keyword|vector
//   · 音频   GET /audio/library?keyword=（关键词）
//            GET /audio/library/search?q=（CLAP 512 维语义，带 score）
// 服务端无单一「混合」端点（search_mode=hybrid 会退回 keyword），故客户端
// 并发两路后按 id 去重合并：关键词命中排前（精确名/标签优先），向量补充语义
// 相近条目。无 vue/HTTP 依赖，可单测；合并下沉纯函数层（铁律 8 / IRON-06）。
// ═══════════════════════════════════════════════════════════════

/** 条目去重键：material_id ?? id ?? ''（图视域 materialGridKey 同口径；
 *  音频条目仅 id，material_id 缺失自然回落 id） */
export function hybridItemKey(it: Record<string, unknown> | null | undefined): string {
  return String(it?.material_id ?? it?.id ?? '').trim()
}

/** 关键词命中在前、向量补充去重合并。
 *  - keyFn 提取去重键（默认 hybridItemKey）；同键只保留首次出现（关键词侧优先）
 *  - 空键（无 id）条目无法判重，各自原样保留，绝不丢弃
 *  - 不修改入参数组 */
export function mergeHybridById<T>(
  keywordItems: readonly T[],
  vectorItems: readonly T[],
  keyFn: (it: T) => string = hybridItemKey as (it: T) => string,
): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  const push = (it: T): void => {
    const k = keyFn(it)
    if (k) {
      if (seen.has(k)) return
      seen.add(k)
    }
    out.push(it)
  }
  for (const it of keywordItems) push(it)
  for (const it of vectorItems) push(it)
  return out
}

/** 混合检索 total 估算：两路 total 相加（去重前上界，供分页器使用）。
 *  任一路 total 缺失（<0，服务端未给分页字段）→ 退回另一路；两路皆缺 → -1
 *  （调用方退化为单页不分页，同 pickListTotal 口径）。 */
export function hybridTotalOf(keywordTotal: number, vectorTotal: number): number {
  if (keywordTotal < 0 && vectorTotal < 0) return -1
  if (keywordTotal < 0) return vectorTotal
  if (vectorTotal < 0) return keywordTotal
  return keywordTotal + vectorTotal
}
