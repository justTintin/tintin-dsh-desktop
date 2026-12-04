// test/tintin-material-lib-pick-logic.test.ts — 单镜「素材库」tab 取用归一纯逻辑（§D）。
// 语义镜头命中 / 关键词网格项 → { parentId, startS?, endS? }。先红后绿（IRON-04），含边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import { shotEntryToPick, gridItemToPick, extractKeywordQuery } from '../src/composables/materialLibPickLogic'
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

describe('extractKeywordQuery 关键词检索词提取（2026-12-04 用户裁决：不拼整句）', () => {
  it('产品简档分段为最强关键词，prompt_struct 主体/场景随后', () => {
    const k = extractKeywordQuery({
      productBrief: 'JBL / 音箱 / GO5',
      promptStruct: { zh: { subject: '红色音箱', scene: '客厅桌面' } },
      visual: '画面从暗处亮起，一只红色 JBL GO5 音箱被人从画面右侧缓缓推入客厅桌面中央',
    })
    expect(k).toContain('JBL')
    expect(k).toContain('GO5')
    expect(k).toContain('红色音箱')
    expect(k).not.toContain('画面从暗处亮起')
  })
  it('无产品简档回退 prompt_struct.en 主体；无 struct 回退 prompt_zh【主体】标签', () => {
    const k1 = extractKeywordQuery({ promptStruct: { en: { subject: 'matte black esports mouse' } } })
    expect(k1).toContain('matte black esports mouse')
    const k2 = extractKeywordQuery({ promptZh: '【顶层】整体氛围【主体】黑色哑光电竞鼠标，低角度微距【场景】桌面' })
    expect(k2).toContain('黑色哑光电竞鼠标')
  })
  it('全部缺失 → 画面描述头 20 字兜底；去重与长度上限', () => {
    expect(extractKeywordQuery({ visual: '一只红色音箱在客厅桌面上', maxLen: 10 })).toHaveLength(10)
    const dup = extractKeywordQuery({ productBrief: 'JBL / JBL / 音箱' })
    expect(dup.match(/JBL/g) ?? []).toHaveLength(1)
  })
})
