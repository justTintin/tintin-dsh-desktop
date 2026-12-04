// ═══════════════════════════════════════════════════════════════
// materialLibPickLogic.ts — 单镜「素材库」tab 取用归一纯逻辑（客户端镜头级素材检索接入·自动绑定 §D）。
// 语义镜头命中（MaterialShotEntry，来自 /material/search/shots）与关键词网格项（PickerItem，
// 来自 /material/list）统一归一为写 stock 轨所需的 { parentId, startS?, endS? }：
// parentId 合法（>0）才产出；带合法裁切范围（endS>startS）则附 startS/endS，否则整条无范围。
// 本文件零 IPC/DOM/URL，纯函数可单测（IRON-07）；HTTP 在数据层，URL 拼装经 bindStockShotSlot。
// ═══════════════════════════════════════════════════════════════
import type { MaterialShotEntry } from './materialLibraryLogic'
import type { PickerItem } from './useWorkbenchPickers'
import { hasPlayableRange } from './shotRangePlayback'

/** stock 轨写入载荷：父源 id + 可选裁切范围（秒）。 */
export interface LibPick { parentId: number; startS?: number; endS?: number }

/** 语义镜头命中 → 载荷（parentId 非法 → null；合法范围附 startS/endS，否则整条）。 */
export function shotEntryToPick(e: MaterialShotEntry | null | undefined): LibPick | null {
  if (!e) return null
  const parentId = Number(e.parentId)
  if (!Number.isFinite(parentId) || parentId <= 0) return null
  const startS = Number(e.startS)
  const endS = Number(e.endS)
  return hasPlayableRange(startS, endS) ? { parentId, startS, endS } : { parentId }
}

/** 关键词网格项 → 载荷（material_id 优先回落 id；条目带 start_s/end_s 则按裁切范围）。 */
export function gridItemToPick(it: PickerItem | null | undefined): LibPick | null {
  if (!it || typeof it !== 'object') return null
  const parentId = Number((it as Record<string, unknown>).material_id ?? (it as Record<string, unknown>).id)
  if (!Number.isFinite(parentId) || parentId <= 0) return null
  const startS = Number((it as Record<string, unknown>).start_s)
  const endS = Number((it as Record<string, unknown>).end_s)
  return hasPlayableRange(startS, endS) ? { parentId, startS, endS } : { parentId }
}

/** 关键词模式检索词提取（2026-12-04 用户裁决：关键词检索不拼整句——服务端
 *  /material/list 是名称/品牌/型号/分类的结构化文本匹配，整段画面描述命中率差；
 *  从现成结构化数据提取实体，零 LLM 成本）。纯函数。
 *  优先级：产品简档分段（品牌/品类/型号）→ prompt_struct.zh/en 的主体·场景值 →
 *  prompt_zh 的【主体】标签段头 24 字 → 画面描述头 20 字兜底；去重拼接，≤48 字。 */
export function extractKeywordQuery(input: {
  productBrief?: string
  promptStruct?: Record<string, unknown> | null
  promptZh?: string
  visual?: string
  maxLen?: number
}): string {
  const parts: string[] = []
  const push = (v: unknown): void => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim()
    if (s && !parts.includes(s)) parts.push(s)
  }
  // 1) 产品简档："JBL / 音箱 / GO5"——分段全是强关键词（素材库条目自带 product 元数据）
  for (const seg of String(input.productBrief || '').split('/')) push(seg)
  // 2) prompt_struct.zh/en 的主体·场景（生成链结构化值，短实体）
  for (const key of ['zh', 'en'] as const) {
    const src = input.promptStruct?.[key]
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      const o = src as Record<string, unknown>
      push(o.subject)
      push(o.scene)
    }
  }
  // 3) prompt_zh 标签串：【主体】…（截到下一个标签，取头 24 字）
  const m = /【主体】([^【]{1,24})/.exec(String(input.promptZh || ''))
  if (m) push(m[1])
  // 4) 兜底：画面描述头 20 字（比整句强；有实体时不会走到这）
  const vis = String(input.visual || '').trim()
  if (!parts.length && vis) push(Array.from(vis).slice(0, 20).join(''))
  const maxLen = Math.max(8, Number(input.maxLen) || 48)
  const joined = parts.join(' ')
  const chars = Array.from(joined)
  return chars.length > maxLen ? chars.slice(0, maxLen).join('') : joined
}
