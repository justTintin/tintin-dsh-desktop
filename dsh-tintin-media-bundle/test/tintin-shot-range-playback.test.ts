// test/tintin-shot-range-playback.test.ts — 分镜裁切范围播放纯逻辑（客户端镜头级素材
// 检索接入·自动绑定 §C）。整条父源 seek 限定 [startS,endS] 循环：零 DOM，先红后绿
// （IRON-04），含边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import { clampToRange, formatRangeLabel, hasPlayableRange } from '../src/composables/shotRangePlayback'

describe('clampToRange（播放头越界回跳判定）', () => {
  it('范围内 → null（继续播放，不打断）', () => {
    expect(clampToRange(14, 12, 16.5)).toBeNull()
    expect(clampToRange(12, 12, 16.5)).toBeNull() // 起点即下界，保持
  })
  it('越上界（>=endS）→ 回跳 startS（循环）', () => {
    expect(clampToRange(16.5, 12, 16.5)).toBe(12)
    expect(clampToRange(20, 12, 16.5)).toBe(12)
  })
  it('低于下界（<startS）→ 前跳 startS', () => {
    expect(clampToRange(3, 12, 16.5)).toBe(12)
  })
  it('非法/无范围（endS<=startS 或非数）→ null（透传，整条自由播放）', () => {
    expect(clampToRange(5, 12, 12)).toBeNull()
    expect(clampToRange(5, 16, 12)).toBeNull()
    expect(clampToRange(Number.NaN, 12, 16)).toBeNull()
    expect(clampToRange(5, Number.NaN, 16)).toBeNull()
  })
})

describe('hasPlayableRange / formatRangeLabel（范围标注）', () => {
  it('hasPlayableRange：合法 endS>startS>0 → true；否则 false', () => {
    expect(hasPlayableRange(12, 16.5)).toBe(true)
    expect(hasPlayableRange(0, 5)).toBe(true)
    expect(hasPlayableRange(12, 12)).toBe(false)
    expect(hasPlayableRange(undefined, 12)).toBe(false)
    expect(hasPlayableRange(12, undefined)).toBe(false)
  })
  it('formatRangeLabel：12.0s–16.5s；无范围 → 空串', () => {
    expect(formatRangeLabel(12, 16.5)).toBe('12.0s–16.5s')
    expect(formatRangeLabel(0, 3)).toBe('0.0s–3.0s')
    expect(formatRangeLabel(12, 12)).toBe('')
    expect(formatRangeLabel(null, 5)).toBe('')
  })
})
