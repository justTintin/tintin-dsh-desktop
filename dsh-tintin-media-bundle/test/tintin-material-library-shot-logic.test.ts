// test/tintin-material-library-shot-logic.test.ts — 素材库镜头级条目解析/展示纯逻辑
// （客户端镜头级素材检索接入 · 设计 §6.3/§8/§9）。钉死：/material/search/shots
// 响应 → 镜头条目（parent/shot/时间范围/缩略图相对路径）、时间范围与时长副文案、
// 空/非法容错。先红后绿（IRON-04）；边界用例（IRON-10）。
import { describe, expect, it } from 'vitest'
import {
  mapShotEntries,
  shotDurationText,
  shotHitToEntry,
  shotRangeText,
  gridItemToShotHit,
} from '../src/composables/materialLibraryLogic'

describe('shotHitToEntry / mapShotEntries（§8 响应 → 素材库镜头条目）', () => {
  const hit = { shotId: 123, parentId: 456, materialId: null, startS: 12, endS: 16.5, score: 0.87, thumbUrl: '', filename: 'a.mp4', reason: '特写' }
  it('有 shotId → 相对缩略图路径回填 shot_thumb', () => {
    const e = shotHitToEntry(hit)
    expect(e).toMatchObject({ parentId: 456, shotId: 123, startS: 12, endS: 16.5, score: 0.87 })
    expect(e.thumbRel).toBe('/material/shot_thumb/123')
    expect(e.key).toContain('material://456')
  })
  it('已带 thumbUrl → 优先原样', () => {
    expect(shotHitToEntry({ ...hit, thumbUrl: '/x/y.jpg' }).thumbRel).toBe('/x/y.jpg')
  })
  it('无 shotId → thumbRel 空、key 用起始毫秒兜底', () => {
    const e = shotHitToEntry({ ...hit, shotId: null })
    expect(e.thumbRel).toBe('')
    expect(e.key).toContain('#12000')
  })
  it('mapShotEntries 复用容错解析（裸数组/{results}/非法，入参为原始 snake_case 响应）', () => {
    const raw = { parent_id: 456, shot_id: 123, start_s: 12, end_s: 16.5, score: 0.87, filename: 'a.mp4' }
    expect(mapShotEntries({ results: [raw] })).toHaveLength(1)
    expect(mapShotEntries([raw])).toHaveLength(1)
    expect(mapShotEntries(null)).toEqual([])
    expect(mapShotEntries('bad')).toEqual([])
  })
})

describe('shotRangeText / shotDurationText（副文案，边界容错）', () => {
  it('正常范围与时长', () => {
    expect(shotRangeText(12, 16.5)).toBe('12.0s–16.5s')
    expect(shotDurationText(12, 16.5)).toBe('4.5s')
  })
  it('end≤start 或非法 → 空串；start==end 时长空但范围可显示', () => {
    expect(shotDurationText(16.5, 16.5)).toBe('')
    expect(shotDurationText(NaN, 5)).toBe('')
    expect(shotRangeText(0, 0)).toBe('')
    expect(shotRangeText(5, 4)).toBe('')
  })
})

describe('gridItemToShotHit（§C 取用走 slice：网格镜头命中项 → 切片入参）', () => {
  it('正：is_shot 且时间范围合法 → ShotHit（shot_id/material_id/start_s/end_s）', () => {
    const h = gridItemToShotHit({ is_shot: true, material_id: 456, shot_id: 123, start_s: 12, end_s: 16.5, score: 0.87, filename: 'a.mp4' })
    expect(h).toMatchObject({ shotId: 123, parentId: 456, startS: 12, endS: 16.5, score: 0.87, filename: 'a.mp4' })
  })
  it('无 shot_id → shotId=null（slice 回落 material_id）；id 兑底 parentId', () => {
    const h = gridItemToShotHit({ is_shot: true, id: 789, start_s: 1, end_s: 3 })
    expect(h).toMatchObject({ shotId: null, parentId: 789, startS: 1, endS: 3 })
  })
  it('边界：非镜头项/缺时间范围/end≤start/非法 → null（调用方回退整条）', () => {
    expect(gridItemToShotHit({ material_id: 1, start_s: 2, end_s: 5 })).toBeNull() // 无 is_shot
    expect(gridItemToShotHit({ is_shot: true, material_id: 1, start_s: 2 })).toBeNull() // 缺 end
    expect(gridItemToShotHit({ is_shot: true, material_id: 1, start_s: 5, end_s: 5 })).toBeNull() // end≤start
    expect(gridItemToShotHit({ is_shot: true, material_id: 'x', start_s: 1, end_s: 2 })).toBeNull() // parent 非数
    expect(gridItemToShotHit(null)).toBeNull()
    expect(gridItemToShotHit(undefined)).toBeNull()
  })
})
