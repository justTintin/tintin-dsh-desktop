// test/tintin-shot-track-resolve.test.ts — 三轨解析回归（2026-11-28 用户裁决：
// A-Roll 退役按镜制改整体停顿段制——分镜轨道=素材绑定/AI生成/在线搜索；
// 合成时每镜至少一条轨道有内容；标记轨优先；无标记素材轨兜底，再按 ai > stock；
// 全空报缺。）
import { describe, expect, it } from 'vitest'
import { markedShotIdxs, resolveShotTrack } from '../src/composables/copywritingMontageTrackLogic'
import type { StoryboardShot } from '../src/composables/opsStoryboardLogic'

const shot = (over: Partial<Pick<StoryboardShot, 'markAI' | 'slots'>> = {}): StoryboardShot =>
  ({ index: 1, markAI: undefined, slots: undefined, ...over }) as unknown as StoryboardShot

describe('resolveShotTrack 三轨解析（2026-11-28 A-Roll 退役按镜制）', () => {
  it('标记轨优先：ai 标记且有产物 → gen 轨', () => {
    expect(resolveShotTrack(shot({ markAI: true, slots: { gen: { local: 'g.mp4' } } }), true))
      .toEqual({ track: 'gen', local: 'g.mp4' })
  })

  it('标记 ai 缺产物、素材轨有 → material', () => {
    expect(resolveShotTrack(shot({ markAI: true }), true)).toEqual({ track: 'material' })
  })

  it('无标记：素材轨兜底优先；无绑定按 ai > stock', () => {
    expect(resolveShotTrack(shot(), true)).toEqual({ track: 'material' })
    expect(resolveShotTrack(shot({ slots: { gen: { local: 'g' }, stock: { local: 's', url: 'u' } } }), false))
      .toEqual({ track: 'gen', local: 'g' })
    expect(resolveShotTrack(shot({ slots: { stock: { local: 's', url: 'u' } } }), false))
      .toEqual({ track: 'stock', local: 's' })
  })

  it('全空 → null（合成校验报「必须有一个」）；空 local 视为无产物', () => {
    expect(resolveShotTrack(shot(), false)).toBeNull()
    expect(resolveShotTrack(shot({ slots: { gen: { local: '' } } }), false)).toBeNull()
  })
})

describe('markedShotIdxs 批量标记过滤', () => {
  it('只取复选命中且该轨尚无产物的镜下标', () => {
    const shots = [
      shot({ markAI: true }),
      shot({ markAI: true, slots: { gen: { local: 'done.mp4' } } }), // 已有产物不重做
      shot(),
    ]
    expect(markedShotIdxs(shots, 'ai')).toEqual([0])
  })
})
