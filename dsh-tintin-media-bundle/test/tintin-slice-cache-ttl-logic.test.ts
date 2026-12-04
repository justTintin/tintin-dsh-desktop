// test/tintin-slice-cache-ttl-logic.test.ts — 切片临时文件 TTL 清理纯逻辑
// （客户端镜头级素材检索接入 · 设计 §7.2/§7.3「临时文件不入素材库、按 TTL 清理」）。
// 渲染层桥接无 readdir/stat，故用 localStorage 时间戳注册表 + 既有 montage_cache 守护
// 删除通道实现；本文件只测纯函数（注册表解析/序列化/登记/过期选择）。
// 先红后绿（IRON-04）；含边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import {
  SLICE_TTL_MS,
  parseRegistry,
  serializeRegistry,
  withRegisteredPath,
  selectExpired,
} from '../src/composables/sliceCacheTtlLogic'

describe('parseRegistry（注册表反序列化容错）', () => {
  it('正：合法数组解析并保留 path/ts', () => {
    expect(parseRegistry('[{"path":"/a/1.mp4","ts":100},{"path":"/a/2.mp4","ts":200}]'))
      .toEqual([{ path: '/a/1.mp4', ts: 100 }, { path: '/a/2.mp4', ts: 200 }])
  })
  it('同路径重复 → 去重保留最新 ts', () => {
    expect(parseRegistry('[{"path":"/x","ts":100},{"path":"/x","ts":300},{"path":"/x","ts":200}]'))
      .toEqual([{ path: '/x', ts: 300 }])
  })
  it('边界：缺字段/ts 非正数/非对象条目 → 丢弃', () => {
    expect(parseRegistry('[{"path":"/ok","ts":5},{"path":""},{"ts":9},{"path":"/bad","ts":0},{"path":"/neg","ts":-1},"str",null]'))
      .toEqual([{ path: '/ok', ts: 5 }])
  })
  it('空/非法/非字符串 JSON → []（不抛）', () => {
    expect(parseRegistry(null)).toEqual([])
    expect(parseRegistry('')).toEqual([])
    expect(parseRegistry('not json')).toEqual([])
    expect(parseRegistry('{}')).toEqual([])
    expect(parseRegistry(123)).toEqual([])
  })
})

describe('serializeRegistry（序列化往返）', () => {
  it('写入后 parse 回等价数组', () => {
    const e = [{ path: '/a', ts: 1 }, { path: '/b', ts: 2 }]
    expect(parseRegistry(serializeRegistry(e))).toEqual(e)
    expect(serializeRegistry([])).toBe('[]')
  })
})

describe('withRegisteredPath（登记/更新，容量上限）', () => {
  it('新路径追加；同路径更新 ts', () => {
    const base = [{ path: '/a', ts: 1 }]
    expect(withRegisteredPath(base, '/b', 2)).toEqual([{ path: '/a', ts: 1 }, { path: '/b', ts: 2 }])
    expect(withRegisteredPath(base, '/a', 9)).toEqual([{ path: '/a', ts: 9 }])
  })
  it('空路径 → 原样返回（不登记）', () => {
    const base = [{ path: '/a', ts: 1 }]
    expect(withRegisteredPath(base, '', 5)).toEqual(base)
  })
  it('超容量 → 仅保留最新 max 条（按 ts 新在前）', () => {
    const base = [{ path: '/a', ts: 1 }, { path: '/b', ts: 2 }]
    const out = withRegisteredPath(base, '/c', 3, 2)
    expect(out).toHaveLength(2)
    expect(out.map((x) => x.path)).toEqual(['/b', '/c'])
  })
})

describe('selectExpired（过期选择）', () => {
  it('早于 now-ttl → expired（含路径）；较新保留', () => {
    const now = 1_000_000
    const ttl = 1000
    const entries = [
      { path: '/old', ts: now - ttl - 1 },
      { path: '/edge', ts: now - ttl },
      { path: '/new', ts: now - 100 },
    ]
    const { expired, keep } = selectExpired(entries, now, ttl)
    expect(expired).toEqual(['/old'])
    expect(keep.map((x) => x.path)).toEqual(['/edge', '/new'])
  })
  it('缺省用 SLICE_TTL_MS；非法 ts 计入 expired（清出注册表防泄漏）', () => {
    const now = Date.now()
    const { expired, keep } = selectExpired(
      [{ path: '/ancient', ts: 1 }, { path: '/fresh', ts: now - 1000 }],
      now,
    )
    expect(expired).toContain('/ancient')
    expect(keep.map((x) => x.path)).toEqual(['/fresh'])
    expect(SLICE_TTL_MS).toBeGreaterThan(0)
  })
  it('空注册表 → 全空', () => {
    expect(selectExpired([], Date.now())).toEqual({ expired: [], keep: [] })
  })
})
