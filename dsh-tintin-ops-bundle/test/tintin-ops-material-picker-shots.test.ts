// test/tintin-ops-material-picker-shots.test.ts — 选择素材弹窗镜头级解析纯逻辑
// （客户端镜头级素材检索接入 · 设计 §6.3/§8/§9）。ops 包独立，不依赖 media 包，
// 故本层自带 mapShotsToItems 容错解析（同 pickListItems 口径）。先红后绿（IRON-04）。
import { describe, expect, it } from 'vitest'
import {
  buildShotThumbUrl,
  mapShotsToItems,
  shotRangeTextOf,
  shotItemToRef,
  buildSliceBody,
  extractSliceFile,
  extractTaskId,
  isTaskFinished,
} from '../src/composables/opsMaterialPickerData'

describe('mapShotsToItems（§8 /material/search/shots → 弹窗条目，附 start_s/end_s）', () => {
  it('解析 {results:[raw]} 为带时间范围的镜头条目', () => {
    const items = mapShotsToItems({
      results: [
        { parent_id: 456, shot_id: 123, start_s: 12, end_s: 16.5, score: 0.87, thumb_url: '/material/shot_thumb/123', filename: 'a.mp4', reason: '特写' },
      ],
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ is_shot: true, parent_id: 456, shot_id: 123, start_s: 12, end_s: 16.5, score: 0.87, id: 456 })
  })
  it('兼容裸数组；缺 parent_id 丢弃；无 shot_id 用 parent 兜底 thumb', () => {
    expect(mapShotsToItems([{ parent_id: 2, start_s: 1, end_s: 3 }])).toHaveLength(1)
    expect(mapShotsToItems([{ start_s: 5 }])).toHaveLength(0)
    const noShot = mapShotsToItems({ items: [{ parent_id: 9 }] })
    expect(noShot[0].thumb_url).toBe('')
  })
  it('空/非法 → []（不抛）', () => {
    expect(mapShotsToItems(null)).toEqual([])
    expect(mapShotsToItems({ results: [] })).toEqual([])
    expect(mapShotsToItems('bad')).toEqual([])
  })
})

describe('shotRangeTextOf / buildShotThumbUrl', () => {
  it('条目时间范围副文案', () => {
    expect(shotRangeTextOf({ start_s: 12, end_s: 16.5 })).toBe('12.0s–16.5s')
    expect(shotRangeTextOf({ start_s: 5 })).toBe('')
    expect(shotRangeTextOf({})).toBe('')
  })
  it('缩略图绝对 URL：有 serverUrl + shotId；否则空串', () => {
    expect(buildShotThumbUrl('http://h:8000/', 123)).toBe('http://h:8000/material/shot_thumb/123')
    expect(buildShotThumbUrl('', 123)).toBe('')
    expect(buildShotThumbUrl('http://h:8000', null)).toBe('')
  })
})

// ── §C 取用走 slice（ops 副本）：切片入参/取件解析纯函数 ──
describe('shotItemToRef / buildSliceBody（§C 秒→毫秒，shot_id 优先）', () => {
  it('镜头项 → ref；buildSliceBody 优先 shot_id 转毫秒', () => {
    const ref = shotItemToRef({ is_shot: true, parent_id: 456, shot_id: 123, start_s: 12, end_s: 16.5 })
    expect(ref).toMatchObject({ shotId: 123, parentId: 456, startS: 12, endS: 16.5 })
    expect(buildSliceBody(ref!, { format: 'mp4' })).toEqual({ shot_id: 123, start_ms: 12000, end_ms: 16500, format: 'mp4' })
  })
  it('无 shot_id → 回落 material_id(=parent)；id 兑底 parent', () => {
    const ref = shotItemToRef({ is_shot: true, id: 789, start_s: 1, end_s: 3 })
    expect(ref).toMatchObject({ shotId: null, parentId: 789 })
    expect(buildSliceBody(ref!)).toEqual({ material_id: 789, start_ms: 1000, end_ms: 3000 })
  })
  it('非镜头项/缺时间范围/end≤start → null', () => {
    expect(shotItemToRef({ material_id: 1, start_s: 2, end_s: 5 })).toBeNull()
    expect(shotItemToRef({ is_shot: true, material_id: 1, start_s: 5, end_s: 5 })).toBeNull()
    expect(shotItemToRef(null)).toBeNull()
  })
})

describe('extractSliceFile / extractTaskId / isTaskFinished（取件容错）', () => {
  it('extractSliceFile：file_url/url/path 及 result/data 包裹；无 → 空串', () => {
    expect(extractSliceFile({ file_url: '/f.mp4' })).toBe('/f.mp4')
    expect(extractSliceFile({ result: { url: '/r.mp4' } })).toBe('/r.mp4')
    expect(extractSliceFile({ data: { path: '/d.mp4' } })).toBe('/d.mp4')
    expect(extractSliceFile(null)).toBe('')
  })
  it('extractTaskId：task_id/id/job_id，data 包裹；无 → 空串', () => {
    expect(extractTaskId({ task_id: 'm_1' })).toBe('m_1')
    expect(extractTaskId({ data: { id: 9 } })).toBe('9')
    expect(extractTaskId({})).toBe('')
  })
  it('isTaskFinished：完成态/progress≥100/已带产物；进行中=false', () => {
    expect(isTaskFinished({ status: 'success' })).toBe(true)
    expect(isTaskFinished({ progress: 100 })).toBe(true)
    expect(isTaskFinished({ file_url: '/f.mp4' })).toBe(true)
    expect(isTaskFinished({ status: 'running', progress: 40 })).toBe(false)
  })
})
