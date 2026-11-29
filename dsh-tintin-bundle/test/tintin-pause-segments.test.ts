// test/tintin-pause-segments.test.ts — 停顿段段界计算回归
// （2026-11-28 用户裁决「≤20s 是硬要求」：此前超长尾段无条件推入+合并不查上限，
//  实测产出 21.2s/24.4s 段；修=贪心硬上限 20.0s（优先静音中点、无停顿按时长硬切兜底）。
//  注：纯声学无语义——语义停顿属服务端 rhythm 分段领域，客户端此为兜底。）
import { describe, expect, it } from 'vitest'
import { computePauseSegments } from '../lib/montage/ffmpeg-gate.js'

const near = (arr: number[][], eps = 0.01): string => JSON.stringify(arr.map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]))

console.log('VT-DEBUG', JSON.stringify(computePauseSegments([], 62, 20)), JSON.stringify(computePauseSegments([], 62)))
describe('computePauseSegments：≤20s 硬上限 + 静音优先（2026-11-28 用户裁决）', () => {
  it('静音中点优先：均匀分布的停顿被采用，段长都不超上限', () => {
    // 45s 音频，静音中点在 9/18/27/36
    const sil = [[8.8, 9.2], [17.8, 18.2], [26.8, 27.2], [35.8, 36.2]]
    const out = computePauseSegments(sil, 45)
    // 贪心取窗口内最远中点：0→18（18≤20）、18→36（18）、36→45（9）
    expect(near(out)).toBe('[[0,18],[18,36],[36,45]]')
    for (const [a, b] of out) expect(b - a).toBeLessThanOrEqual(20)
  })

  it('超长无停顿：按时长硬切 20s（用户报障的 24.4s 段不再出现）', () => {
    const out = computePauseSegments([], 62) // 62s 连续语流、无静音
    for (const [a, b] of out) expect(b - a).toBeLessThanOrEqual(20)
    expect(near(out)).toBe('[[0,20],[20,40],[40,60],[60,62]]') // 2s 尾段 <1.2? 否=独立
  })

  it('混合：有部分停顿+超长语流——静音优先、不足处硬切兜底', () => {
    // 50s：仅一个停顿中点 15；15→50 有 35s 无停顿 → 15+20=35 硬切
    const sil = [[14.8, 15.2]]
    const out = computePauseSegments(sil, 50)
    for (const [a, b] of out) expect(b - a).toBeLessThanOrEqual(20)
    expect(near(out)).toBe('[[0,15],[15,35],[35,50]]')
  })

  it('停顿中点超出 20s 窗口：硬切 20s 优先（[0,24] 会破上限，贪心不可前瞻）', () => {
    const sil = [[23.8, 24.2]] // 唯一停顿中点 24>20——窗口内无候选 → 硬切
    const out = computePauseSegments(sil, 25)
    expect(near(out)).toBe('[[0,20],[20,25]]')
    for (const [a, b] of out) expect(b - a).toBeLessThanOrEqual(20)
  })

  it('短段合并在上限内时执行（1.5s 尾段并入 [20,39.5]→[20,41]≤20）', () => {
    // 41s：停顿中点 20 → [0,20]；20→41=21>20 → 窗口 (20,40] 内无中点 → 硬切 [20,40]；
    // 尾段 [40,41]（1s<1.2）并入 [20,40] → [20,41]=21>20 ✗ → 不并，独立保留
    const sil = [[19.8, 20.2]]
    const out = computePauseSegments(sil, 41)
    expect(near(out)).toBe('[[0,20],[20,40],[40,41]]')
    for (const [a, b] of out) expect(b - a).toBeLessThanOrEqual(20)
  })

  it('非法输入：时长缺失/过短返回空', () => {
    expect(computePauseSegments([], 0)).toEqual([])
    expect(computePauseSegments([], 0.3)).toEqual([])
  })
})
