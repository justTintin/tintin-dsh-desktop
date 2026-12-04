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
