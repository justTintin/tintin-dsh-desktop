// test/tintin-material-lib-pick-logic.test.ts — 单镜「素材库」tab 取用归一纯逻辑（§D）。
// 语义镜头命中 / 关键词网格项 → { parentId, startS?, endS? }。先红后绿（IRON-04），含边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import { shotEntryToPick, gridItemToPick } from '../src/composables/materialLibPickLogic'
import type { MaterialShotEntry } from '../src/composables/materialLibraryLogic'

const entry = (over: Partial<MaterialShotEntry>): MaterialShotEntry =>
  ({ key: 'k', parentId: 0, shotId: null, startS: 0, endS: 0, score: 0, filename: '', reason: '', thumbRel: '', ...over }) as MaterialShotEntry

describe('shotEntryToPick（语义镜头命中 → stock 载荷）', () => {
  it('合法 parentId + 合法范围 → 带 startS/endS', () => {
    expect(shotEntryToPick(entry({ parentId: 456, startS: 12, endS: 16.5 }))).toEqual({ parentId: 456, startS: 12, endS: 16.5 })
  })
  it('合法 parentId 但无有效范围（endS<=startS）→ 整条无范围', () => {
    expect(shotEntryToPick(entry({ parentId: 7, startS: 5, endS: 5 }))).toEqual({ parentId: 7 })
  })
  it('parentId 非法（<=0/非数）/null → null', () => {
    expect(shotEntryToPick(entry({ parentId: 0, startS: 1, endS: 2 }))).toBeNull()
    expect(shotEntryToPick(entry({ parentId: NaN }))).toBeNull()
    expect(shotEntryToPick(null)).toBeNull()
  })
})

describe('gridItemToPick（关键词网格项 → stock 载荷）', () => {
  it('material_id 优先于 id', () => {
    expect(gridItemToPick({ material_id: 11, id: 999 })).toEqual({ parentId: 11 })
  })
  it('无 material_id → 回落 id', () => {
    expect(gridItemToPick({ id: 22 })).toEqual({ parentId: 22 })
  })
  it('整条素材（无 start_s/end_s）→ 无范围；带合法范围 → 附范围', () => {
    expect(gridItemToPick({ id: 33 })).toEqual({ parentId: 33 })
    expect(gridItemToPick({ id: 33, start_s: 2, end_s: 8 })).toEqual({ parentId: 33, startS: 2, endS: 8 })
  })
  it('id 缺失/非法/null/非对象 → null', () => {
    expect(gridItemToPick({})).toBeNull()
    expect(gridItemToPick({ id: 0 })).toBeNull()
    expect(gridItemToPick(null)).toBeNull()
  })
})
