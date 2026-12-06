// test/tintin-shot-track-resolve.test.ts — 三轨解析回归（2026-11-28 用户裁决：
// A-Roll 退役按镜制改整体停顿段制——分镜轨道=素材绑定/AI生成/在线搜索；
// 合成时每镜至少一条轨道有内容；标记轨优先；无标记素材轨兜底，再按 ai > stock；
// 全空报缺。）
import { describe, expect, it } from 'vitest'
import { markedShotIdxs, resolveShotTrack, stockSlotHit, stockSliceFileName, stockWholeNeedSec } from '../src/composables/copywritingMontageTrackLogic'
import type { StoryboardShot } from '../src/composables/opsStoryboardLogic'

const shot = (over: Partial<Pick<StoryboardShot, 'markAI' | 'markRemotion' | 'slots'>> = {}): StoryboardShot =>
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

describe('resolveShotTrack stock 引用绑定（2026-12-04 用户裁决：绑引用即算有视频）', () => {
  it('local 空但有 url（bindStockShotSlot 引用绑定形态）→ stock 轨，local 空串待装配切片', () => {
    expect(resolveShotTrack(shot({ slots: { stock: { local: '', url: 'http://s/serve/4669', parentId: 4669, startS: 19.04, endS: 26.2 } } }), false))
      .toEqual({ track: 'stock', local: '' })
  })
  it('local/url 均空但 parentId 在 → 引用绑定成立', () => {
    expect(resolveShotTrack(shot({ slots: { stock: { local: '', url: '', parentId: 811729 } } }), false))
      .toEqual({ track: 'stock', local: '' })
  })
  it('stock 全空字段（local/url 空、无 parentId）→ 仍视为未绑定 null', () => {
    expect(resolveShotTrack(shot({ slots: { stock: { local: '', url: '' } } }), false)).toBeNull()
  })
  it('引用绑定位次不变：gen 有产物仍优先 gen；素材轨兜底优先于引用绑定', () => {
    expect(resolveShotTrack(shot({ slots: { gen: { local: 'g.mp4' }, stock: { local: '', url: 'u' } } }), false))
      .toEqual({ track: 'gen', local: 'g.mp4' })
    expect(resolveShotTrack(shot({ slots: { stock: { local: '', url: 'u' } } }), true))
      .toEqual({ track: 'material' })
  })
})

// ── stock 引用绑定 → 就地切片（2026-12-05 服务端契约对齐）──
// 旧实现把 requestShotSlice 的返回值（签名短链 URL）直接写进 slots.stock.local /
// clipLocalPath——而 local 的契约是「本地产物路径」（导出器交给合成、瓦片 toFileUrl 播放）。
// 修正口径：槽引用 → 取件入参 → 取件后立即下载落本地 → local 写真实路径。
describe('stock 引用绑定 → 切片取件入参与本地文件名（2026-12-05 服务端契约对齐）', () => {
  it('正：槽 parentId + 秒区间 → ShotHit（materialId=parentId、无 shot_id；秒原值交 buildSliceBody 转毫秒）', () => {
    expect(stockSlotHit({ parentId: 4669, startS: 19.04, endS: 26.2 }, 3))
      .toEqual({ shotId: null, parentId: 4669, materialId: 4669, startS: 19.04, endS: 26.2, score: 0, thumbUrl: '', filename: '', reason: '' })
  })
  it('边界：parentId 缺失/0/负数/非数 → null（无法切片；服务端对 material_id=0 回 400）', () => {
    expect(stockSlotHit(undefined, 3)).toBeNull()
    expect(stockSlotHit({ parentId: undefined, startS: 1, endS: 2 }, 3)).toBeNull()
    expect(stockSlotHit({ parentId: 0, startS: 1, endS: 2 }, 3)).toBeNull()
    expect(stockSlotHit({ parentId: -3, startS: 1, endS: 2 }, 3)).toBeNull()
    expect(stockSlotHit({ parentId: Number.NaN, startS: 1, endS: 2 }, 3)).toBeNull()
  })
  it('整条素材引用（无有效区间）→ 从 0 起切够该镜用量（2026-12-05 实测：0–0 服务端只回 0.29s 空片段）', () => {
    // 素材库手选整条素材：bindStockShotSlot 只带 parentId
    expect(stockSlotHit({ parentId: 7 }, 2)).toMatchObject({ startS: 0, endS: 2 })
    expect(stockSlotHit({ parentId: 7, startS: -2, endS: 'x' } as unknown as { parentId: number; startS: number; endS: number }, 4.5))
      .toMatchObject({ startS: 0, endS: 4.5 })
    // 只有起点合法（end≤start）→ 从起点起切够用量
    expect(stockSlotHit({ parentId: 7, startS: 5, endS: 3 }, 2)).toMatchObject({ startS: 5, endS: 7 })
  })
  it('边界：用量缺失/非法 → 回 3s（轨道行时长 max(1, 分镜时长||3) 的同一兜底）', () => {
    expect(stockSlotHit({ parentId: 7 }, 0)).toMatchObject({ startS: 0, endS: 3 })
    expect(stockSlotHit({ parentId: 7 }, Number.NaN)).toMatchObject({ startS: 0, endS: 3 })
    expect(stockSlotHit({ parentId: 7, startS: 4.2, endS: 4.2 }, -1)).toMatchObject({ startS: 4.2, endS: 7.2 })
  })
  it('正：本地文件名按引用确定（父源 id + 毫秒区间）——同引用重切覆写同一文件，不留孤儿', () => {
    expect(stockSliceFileName(4669, 19.04, 26.2)).toBe('stock_4669_19040-26200.mp4')
    expect(stockSliceFileName(7, 0, 0)).toBe('stock_7_0-0.mp4')
  })
  it('边界：非法区间钳成非负且 end≥start；非法 id 归 0', () => {
    expect(stockSliceFileName(7, -1, 2.5)).toBe('stock_7_0-2500.mp4')
    expect(stockSliceFileName(7, 3, 1)).toBe('stock_7_3000-3000.mp4')
    expect(stockSliceFileName(Number.NaN, 0, 1)).toBe('stock_0_0-1000.mp4')
  })
})

describe('stockWholeNeedSec 整条引用取件时长（备足旁白缩放时间窗，防导出拟合拉伸超源）', () => {
  it('正：缩放>1 备足 dur×scale（导出拟合 Σ视频=旁白会放大槽位）；≤1 取 dur', () => {
    expect(stockWholeNeedSec(3, 1.5)).toBe(4.5)
    expect(stockWholeNeedSec(3, 1)).toBe(3)
    expect(stockWholeNeedSec(3, 0.6)).toBe(3)
  })
  it('边界：时长非法回 3s 兜底再乘缩放（与轨道行同口径）；scale 非法按 1；结果两位小数', () => {
    expect(stockWholeNeedSec(0, 2)).toBe(6)
    expect(stockWholeNeedSec(4, Number.NaN)).toBe(4)
    expect(stockWholeNeedSec(2.3333, 1.3)).toBe(3.03)
  })
})

describe('resolveShotTrack 第五轨 remotion（2026-12-06 用户裁决）', () => {
  it('勾选 markRemotion 且动效有产物 → 最优先取 remotion（压过 ai 标记/素材绑定/stock）', () => {
    const s = shot({
      markAI: true,
      markRemotion: true,
      slots: { remotion: { url: 'https://mg/r.mp4', local: 'r.mp4', templateId: 't1', taskId: 'task_1', durSec: 4 }, gen: { local: 'g.mp4' }, stock: { local: 's.mp4', url: 'u' } },
    })
    expect(resolveShotTrack(s, true)).toEqual({ track: 'remotion', local: 'r.mp4' })
  })

  it('有产物未勾选 → 作末位兜底（ai 标记/gen/素材/stock 都优先于它）', () => {
    const slots = { remotion: { url: 'https://mg/r.mp4', local: 'r.mp4', templateId: 't1', taskId: 'task_1', durSec: 4 } }
    expect(resolveShotTrack(shot({ slots: { ...slots, gen: { local: 'g.mp4' } } }), false))
      .toEqual({ track: 'gen', local: 'g.mp4' })
    expect(resolveShotTrack(shot({ slots }), false)).toEqual({ track: 'remotion', local: 'r.mp4' })
  })

  it('勾选但产物未下载完成（无 local，仅 url）→ 不取 remotion，按既有优先级兜底', () => {
    expect(resolveShotTrack(shot({ markRemotion: true, slots: { remotion: { url: 'https://mg/r.mp4' } } }), false))
      .toBeNull()
    // 有素材绑定时不被未就绪的 remotion 拦住
    expect(resolveShotTrack(shot({ markRemotion: true, slots: { remotion: { url: 'https://mg/r.mp4' }, stock: { local: 's.mp4', url: 'u' } } }), false))
      .toEqual({ track: 'stock', local: 's.mp4' })
  })

  it('全空仍 → null', () => {
    expect(resolveShotTrack(shot({ markRemotion: true }), false)).toBeNull()
  })
})
