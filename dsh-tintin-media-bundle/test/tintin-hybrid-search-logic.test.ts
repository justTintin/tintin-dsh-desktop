// test/tintin-hybrid-search-logic.test.ts — 关键词+向量混合合并纯逻辑回归
// （2026-12-03 用户裁决：客户端并发 keyword+vector 两路后按 id 去重合并，
//  关键词命中排前、向量补充语义相近；服务端无单一 hybrid 端点）。
// 先红后绿（IRON-04）：正向（去重+排序）+ 边界（空键/空数组/total 缺失）。
import { describe, expect, it } from 'vitest'
import {
  hybridItemKey,
  hybridTotalOf,
  mergeHybridById,
} from '../src/composables/hybridSearchLogic'

describe('hybridItemKey（material_id 优先回落 id）', () => {
  it('material_id 优先、回落 id、trim、缺失空串', () => {
    expect(hybridItemKey({ material_id: 'm1', id: 7 })).toBe('m1')
    expect(hybridItemKey({ id: 7 })).toBe('7')
    expect(hybridItemKey({ material_id: '  m9 ' })).toBe('m9')
    expect(hybridItemKey({})).toBe('')
    expect(hybridItemKey(null)).toBe('')
  })
})

describe('mergeHybridById（关键词在前 + 向量去重补充）', () => {
  it('同 id 只保留关键词侧首次出现，向量侧重复项丢弃', () => {
    const kw = [{ id: 1 }, { id: 2 }]
    const vec = [{ id: 2, score: 0.9 }, { id: 3, score: 0.8 }]
    const merged = mergeHybridById(kw, vec)
    expect(merged).toEqual([{ id: 1 }, { id: 2 }, { id: 3, score: 0.8 }])
    // 关键词侧的 id=2 原对象保留（非向量侧带 score 的那条）
    expect(merged[1]).toBe(kw[1])
  })

  it('关键词命中整体排在向量补充之前', () => {
    const merged = mergeHybridById([{ id: 'a' }, { id: 'b' }], [{ id: 'c' }, { id: 'd' }])
    expect(merged.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('空键（无 id）条目不判重、各自保留', () => {
    const merged = mergeHybridById([{ x: 1 }, { id: 5 }], [{ y: 2 }, { id: 5 }])
    // 两条空键保留 + id=5 去重一次 = 3 条
    expect(merged).toHaveLength(3)
    expect(merged.filter((m) => m.id === 5)).toHaveLength(1)
  })

  it('任一侧为空 → 返回另一侧（不新增/不丢）', () => {
    expect(mergeHybridById([], [{ id: 1 }])).toEqual([{ id: 1 }])
    expect(mergeHybridById([{ id: 1 }], [])).toEqual([{ id: 1 }])
    expect(mergeHybridById([], [])).toEqual([])
  })

  it('自定义 keyFn（音频仅 id，无 material_id）', () => {
    const keyFn = (it: { mid: string }): string => it.mid
    const merged = mergeHybridById([{ mid: 'a' }], [{ mid: 'a' }, { mid: 'b' }], keyFn)
    expect(merged.map((x) => x.mid)).toEqual(['a', 'b'])
  })

  it('不修改入参数组', () => {
    const kw = [{ id: 1 }]
    const vec = [{ id: 2 }]
    mergeHybridById(kw, vec)
    expect(kw).toEqual([{ id: 1 }])
    expect(vec).toEqual([{ id: 2 }])
  })
})

describe('hybridTotalOf（两路 total 相加，缺失兜底）', () => {
  it('两路皆有值 → 相加（上界）', () => {
    expect(hybridTotalOf(52, 2753)).toBe(2805)
  })
  it('一路缺失(-1) → 退回另一路', () => {
    expect(hybridTotalOf(-1, 100)).toBe(100)
    expect(hybridTotalOf(100, -1)).toBe(100)
  })
  it('两路皆缺失 → -1（单页不分页）', () => {
    expect(hybridTotalOf(-1, -1)).toBe(-1)
  })
})
