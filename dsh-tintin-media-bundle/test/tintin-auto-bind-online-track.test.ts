// test/tintin-auto-bind-online-track.test.ts — 分镜自动绑定「在线搜索」轨纯逻辑
// （客户端镜头级素材检索接入·自动绑定 §B）。逐镜取 top-1 服务端镜头命中 → stock 轨
// 载荷（parentId/startS/endS），纳入所有镜（不按 markMaterial 过滤）、不产 clipGroups。
// 先红后绿（IRON-04），含边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import { pickTopShotHit, planAutoBind, type AutoBindShotInput, type AssignedWindow } from '../src/composables/autoBindOnlineTrackLogic'
import type { ServerShotPoolItem } from '../src/composables/copywritingMontageAssignLogic'

const cand = (parentId: number, startS: number, endS: number): ServerShotPoolItem =>
  ({ key: `k${parentId}`, scene: {}, parentId, shotId: null, startS, endS }) as unknown as ServerShotPoolItem

describe('pickTopShotHit（首个合法命中）', () => {
  it('取第一条 parentId>0 且 endS>startS 的命中', () => {
    expect(pickTopShotHit([cand(5, 1, 3), cand(6, 2, 4)])?.parentId).toBe(5)
  })
  it('跳过非法（parentId<=0 或 endS<=startS），取后续合法项', () => {
    expect(pickTopShotHit([cand(0, 1, 3), cand(7, 5, 5), cand(8, 2, 6)])?.parentId).toBe(8)
  })
  it('空/全非法/null → null', () => {
    expect(pickTopShotHit([])).toBeNull()
    expect(pickTopShotHit([cand(0, 1, 2), cand(3, 4, 4)])).toBeNull()
    expect(pickTopShotHit([null, undefined])).toBeNull()
  })
})

describe('planAutoBind（逐镜 → stock 载荷）', () => {
  const shotA = { index: 1, markMaterial: true }
  const shotB = { index: 2, markMaterial: false }
  it('纳入所有镜：未勾选 markMaterial 的镜同样产 action', () => {
    const inputs: AutoBindShotInput<Record<string, unknown>>[] = [
      { shot: shotA, candidates: [cand(10, 0, 4)] },
      { shot: shotB, candidates: [cand(11, 2, 7)] },
    ]
    const actions = planAutoBind(inputs)
    expect(actions).toHaveLength(2)
    expect(actions[0]).toEqual({ shot: shotA, parentId: 10, startS: 0, endS: 4 })
    expect(actions[1]).toEqual({ shot: shotB, parentId: 11, startS: 2, endS: 7 })
  })
  it('空命中镜跳过（不产 action，也不清空既有绑定）', () => {
    const actions = planAutoBind([{ shot: shotA, candidates: [] }, { shot: shotB, candidates: [cand(12, 1, 2)] }])
    expect(actions).toHaveLength(1)
    expect(actions[0].shot).toBe(shotB)
  })
  it('action 只含 stock 轨字段，不带 clipGroups 相关键', () => {
    const [a] = planAutoBind([{ shot: shotA, candidates: [cand(13, 1, 3)] }])
    expect(Object.keys(a).sort()).toEqual(['endS', 'parentId', 'shot', 'startS'])
  })
})

describe('planAutoBind 窗口错开（2026-12-06 用户裁决）', () => {
  const shotA = { index: 1 }
  const shotB = { index: 2 }

  it('候选全撞（同父源同窗口）→ 回落 top-1，绝不比旧行为差', () => {
    const actions = planAutoBind([
      { shot: shotA, candidates: [cand(10, 3.5, 7.5)] },
      { shot: shotB, candidates: [cand(10, 3.5, 7.5)] },
    ])
    expect(actions).toEqual([
      { shot: shotA, parentId: 10, startS: 3.5, endS: 7.5 },
      { shot: shotB, parentId: 10, startS: 3.5, endS: 7.5 },
    ])
  })

  it('有备选不撞 → 第二镜自动避让取窗口不同的次优候选', () => {
    const actions = planAutoBind([
      { shot: shotA, candidates: [cand(10, 3.5, 7.5)] },
      { shot: shotB, candidates: [cand(10, 3.5, 7.5), cand(10, 8, 12)] },
    ])
    expect(actions[1]).toEqual({ shot: shotB, parentId: 10, startS: 8, endS: 12 })
  })

  it('区间重叠也算撞（同父源开区间交叠），无重叠备选则避让', () => {
    const actions = planAutoBind([
      { shot: shotA, candidates: [cand(10, 0, 8)] },
      { shot: shotB, candidates: [cand(10, 6, 12), cand(10, 9, 14)] },
    ])
    expect(actions[1]).toEqual({ shot: shotB, parentId: 10, startS: 9, endS: 14 })
  })

  it('不同父源同窗口数值不算撞（不同素材画面不同），保持 top-1', () => {
    const actions = planAutoBind([
      { shot: shotA, candidates: [cand(10, 3.5, 7.5)] },
      { shot: shotB, candidates: [cand(11, 3.5, 7.5)] },
    ])
    expect(actions[1]).toEqual({ shot: shotB, parentId: 11, startS: 3.5, endS: 7.5 })
  })

  it('assigned 入参尊重调用方已分配窗口（跨镜累积的另一种形态）', () => {
    const assigned: AssignedWindow[] = [{ parentId: 10, startS: 3.5, endS: 7.5 }]
    const actions = planAutoBind(
      [{ shot: shotA, candidates: [cand(10, 3.5, 7.5), cand(10, 8, 12)] }],
      assigned,
    )
    expect(actions[0]).toEqual({ shot: shotA, parentId: 10, startS: 8, endS: 12 })
    expect(assigned).toEqual([{ parentId: 10, startS: 3.5, endS: 7.5 }]) // 不 mutate 入参
  })

  it('非法候选（parentId<=0）不参与避让，合法命中照常选出', () => {
    const actions = planAutoBind([
      { shot: shotA, candidates: [cand(10, 3.5, 7.5)] },
      { shot: shotB, candidates: [cand(0, 3.5, 7.5), cand(10, 3.5, 7.5)] },
    ])
    expect(actions[1]).toEqual({ shot: shotB, parentId: 10, startS: 3.5, endS: 7.5 })
  })
})
