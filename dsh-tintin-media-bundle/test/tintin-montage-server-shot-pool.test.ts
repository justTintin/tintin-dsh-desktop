// 文案智剪「智能匹配」服务端镜头池通道（客户端镜头级素材检索接入计划 §D-logic）。
// 场景：本地 /montage/split 分割池之外，新增 POST /material/search/shots/batch 命中的
// 服务端镜头候选，映射为 AssignPoolItem 兼容条目（携带 parent/shot/时间范围），与本地池
// 并存并复用「景别桶 + 时长窗 + 评分」排序。IRON-04 先红后绿；IRON-10 正 + 边界。
import { describe, expect, it } from 'vitest'
import {
  mapServerShotsToPool,
  mergeAssignPools,
  buildAssignCandidateSet,
  addShotPoolToScenes,
  type ServerShotPoolItem,
} from '../src/composables/copywritingMontageAssignLogic'
import { mapBatchShotHits } from '../src/composables/storyboardShotMatchLogic'
import type { ShotHit } from '../src/composables/storyboardShotMatchLogic'
import type { AssignPoolItem } from '../src/composables/copywritingMontageStep2ConcatLogic'
import type { SplitSceneRow } from '../src/composables/copywritingMontageStep1SplitLogic'

const row = (idx: number, duration: number, shotType = ''): SplitSceneRow =>
  ({ idx, name: `s${idx}`, sourceName: `s${idx}`, startSec: 0, endSec: duration, duration, shotType }) as unknown as SplitSceneRow
const item = (key: string, idx: number, duration: number): AssignPoolItem => ({ key, scene: row(idx, duration) })

const hit = (over: Partial<ShotHit>): ShotHit => ({
  shotId: null, parentId: 1, materialId: null, startS: 0, endS: 4, score: 0.5, thumbUrl: '', filename: '', reason: '', ...over,
})

describe('mapServerShotsToPool：镜头命中 → 分配池条目', () => {
  it('正：唯一 idx 递增、时长=end-start、sourceName=material://{parent}、携带切片字段', () => {
    const items = mapServerShotsToPool([
      hit({ shotId: 101, parentId: 5, startS: 2, endS: 6, score: 0.9, filename: 'a.mp4', reason: '跑步' }),
      hit({ shotId: null, parentId: 7, startS: 1, endS: 3, score: 0.4 }),
    ], 1)
    expect(items.length).toBe(2)
    expect(items[0]!.scene.idx).toBe(1)
    expect(items[1]!.scene.idx).toBe(2)
    expect(items[0]!.scene.duration).toBe(4)      // 6-2
    expect(items[0]!.scene.sourceName).toBe('material://5')
    expect(items[0]!.scene.score).toBe(0.9)
    expect(items[0]!.parentId).toBe(5)
    expect(items[0]!.shotId).toBe(101)
    expect(items[0]!.key).toContain('material://5')
    expect(items[1]!.shotId).toBeNull()
    expect(items[1]!.scene.mediaType).toBe('video')
  })

  it('边界：startIdx 偏移、空数组/含 null 一律安全', () => {
    const off = mapServerShotsToPool([hit({ parentId: 3 })], 10)
    expect(off.map((i: ServerShotPoolItem) => i.scene.idx)).toEqual([10])
    expect(mapServerShotsToPool([])).toEqual([])
    expect(mapServerShotsToPool([null as unknown as ShotHit])).toEqual([])
  })
})

describe('mergeAssignPools：本地池 + 服务端池并存去重', () => {
  it('正：base 优先、按键去重、保序', () => {
    const m = mergeAssignPools([item('x', 1, 3), item('y', 2, 5)], [item('y', 9, 5), item('z', 3, 2)])
    expect(m.map((i) => i.key)).toEqual(['x', 'y', 'z'])
    // y 保留 base 版本（scene.idx=2 而非 extra 的 9）
    expect(m.find((i) => i.key === 'y')!.scene.idx).toBe(2)
  })

  it('边界：任一为空/含 null 不影响另一侧', () => {
    expect(mergeAssignPools([item('x', 1, 3)], [])).toHaveLength(1)
    expect(mergeAssignPools([], [item('z', 1, 2)])).toHaveLength(1)
    expect(mergeAssignPools([null as unknown as AssignPoolItem], [undefined as unknown as AssignPoolItem])).toEqual([])
  })
})

describe('buildAssignCandidateSet：服务端池通道（并存排序复用）', () => {
  it('正：传入 serverPool 时并入候选，不传时仅本地池（向后兼容）', () => {
    const localPool = [item('l1', 1, 3)]
    const serverPool = mapServerShotsToPool([hit({ parentId: 8, startS: 0, endS: 10, score: 0.95 })], 100)
    const shot = { duration: 10, shot_type: '', visual: 'x' } as never
    // 不传 serverPool → 只有本地池条目
    const without = buildAssignCandidateSet([shot], localPool)
    expect(without.some((i) => i.key.startsWith('material://8'))).toBe(false)
    // 传 serverPool → 服务端镜头条目进入候选（时长窗命中）
    const withS = buildAssignCandidateSet([shot], localPool, 40, serverPool)
    expect(withS.length).toBe(2)
    expect(withS.some((i) => i.key.startsWith('material://8'))).toBe(true)
  })

  it('边界：本地池空但服务端池有货 → 候选来自服务端池；两者皆空 → []', () => {
    const serverPool = mapServerShotsToPool([hit({ parentId: 2, startS: 1, endS: 5 })])
    const r = buildAssignCandidateSet([{ duration: 4 } as never], [], 40, serverPool)
    expect(r.length).toBe(1)
    expect(buildAssignCandidateSet([{ duration: 4 } as never], [], 40, [])).toEqual([])
    expect(buildAssignCandidateSet([], [], 40, [])).toEqual([])
  })
})

describe('mapBatchShotHits：/material/search/shots/batch 响应扁平化', () => {
  it('正：按 shot_index 分组形态 → 展平 + 组级 parent_id 回落', () => {
    const grouped = {
      results: [
        { shot_index: 0, parent_id: 5, results: [{ shot_id: 101, start_s: 2, end_s: 6, score: 0.8 }] },
        { shot_index: 1, results: [{ parent_id: 7, shot_id: 202, start_s: 1, end_s: 3 }] },
      ],
    }
    const flat = mapBatchShotHits(grouped)
    expect(flat.length).toBe(2)
    expect(flat[0]!.parentId).toBe(5)   // 组级 parent 回落到无 parent 的命中
    expect(flat[0]!.endS).toBe(6)
    expect(flat[1]!.parentId).toBe(7)   // 命中自带 parent 优先
  })

  it('边界：裸数组形态等价 mapShotHits；null/无 parent 命中丢弃', () => {
    const flatArr = mapBatchShotHits({ results: [{ parent_id: 9, shot_id: 1, start_s: 0, end_s: 4 }] })
    expect(flatArr.length).toBe(1)
    expect(flatArr[0]!.parentId).toBe(9)
    expect(mapBatchShotHits(null)).toEqual([])
    // 分组内命中既无自身 parent 又无组级 parent → 无法定位源片，丢弃
    expect(mapBatchShotHits({ results: [{ results: [{ shot_id: 1, start_s: 0, end_s: 2 }] }] })).toEqual([])
  })
})

describe('addShotPoolToScenes：服务端镜头条目注入选择池（对齐 addOnlineToPool）', () => {
  it('正：idx 不与现有冲突、serverPath 稳定唯一、clipUrl 回填、byIdx 映射', () => {
    const scenes = [row(1, 3)] as unknown as SplitSceneRow[]
    const items = mapServerShotsToPool([
      { shotId: 101, parentId: 5, materialId: null, startS: 2, endS: 6, score: 0.9, thumbUrl: '', filename: 'a.mp4', reason: '' },
      { shotId: null, parentId: 5, materialId: null, startS: 2, endS: 6, score: 0.9, thumbUrl: '', filename: '', reason: '' }, // 同源同起止 → 去重 skip
    ], 1)
    const r = addShotPoolToScenes(items, scenes, { clipUrlOf: (i) => `slice://${i.parentId}` })
    expect(r.added).toBe(1)
    expect(r.skipped).toBe(1)
    expect(scenes.length).toBe(2)
    const injected = scenes[1]!
    expect(injected.idx).toBe(2)               // 现有 max=1 → next=2
    expect(injected.serverPath).toBe('material://5#2000-6000')
    expect(injected.clipUrl).toBe('slice://5')
    expect([...r.byIdx.keys()]).toEqual([2])
  })

  it('边界：空池/非法 parent 不注入，仅回计数', () => {
    const scenes = [] as unknown as SplitSceneRow[]
    expect(addShotPoolToScenes([], scenes).added).toBe(0)
    expect(addShotPoolToScenes([null as unknown as ServerShotPoolItem], scenes).added).toBe(0)
    expect(scenes.length).toBe(0)
  })
})
