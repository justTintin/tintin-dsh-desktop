// test/tintin-montage-aroll-fill.test.ts — A-Roll 整体轨补位回归
// （2026-11-29 用户裁决「已经生成 A-roll 的情况下可以生成剪辑方案」：A-Roll 自 1128 起是 tab 级
//  整体轨、不参与逐镜 resolveShotTrack，导致「每镜至少一条轨道」的预检在 A-Roll 已生成时仍拦下
//  缺 B-roll 的分镜。口径=有 A-Roll 整体轨即放行，缺 B-roll 的镜用 A-Roll 在该镜时间窗的片段补位。）
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { arollBaseAvailable, arollClipPieces } from '../src/composables/copywritingMontageTrackLogic'

describe('arollBaseAvailable（A-Roll 整体轨是否可用）', () => {
  it('整条 local 存在 → 可用', () => {
    expect(arollBaseAvailable({ local: 'C:/cache/aroll_full.mp4' })).toBe(true)
  })
  it('只有分段产物（停顿段制主路径）→ 任一有 local 即可用', () => {
    expect(arollBaseAvailable({ segments: [{ local: '' }, { local: 'C:/cache/seg_2.mp4' }] })).toBe(true)
  })
  it('无产物 / 空对象 / 未生成 → 不可用', () => {
    expect(arollBaseAvailable(undefined)).toBe(false)
    expect(arollBaseAvailable(null)).toBe(false)
    expect(arollBaseAvailable({})).toBe(false)
    expect(arollBaseAvailable({ local: '  ' })).toBe(false)
    expect(arollBaseAvailable({ segments: [{ local: '' }] })).toBe(false)
    expect(arollBaseAvailable({ segments: [] })).toBe(false)
  })
})

describe('arollClipPieces（A-Roll 在镜时间窗内的片段）', () => {
  const segs = [
    { local: 'C:/cache/seg_1.mp4', startSec: 0, endSec: 10 },
    { local: 'C:/cache/seg_2.mp4', startSec: 10, endSec: 22 },
  ]
  it('整条产物：按时间窗直接裁（源偏移=窗口本身）', () => {
    expect(arollClipPieces({ local: 'C:/cache/full.mp4' }, 5, 12)).toEqual([
      { local: 'C:/cache/full.mp4', startSec: 5, endSec: 12 },
    ])
  })
  it('分段产物：单段内窗口 → 每段文件内裁剪区间（从段起点算偏移）', () => {
    expect(arollClipPieces({ segments: segs }, 3, 8)).toEqual([
      { local: 'C:/cache/seg_1.mp4', startSec: 3, endSec: 8 },
    ])
  })
  it('跨段的镜：按交集拆成多片（组内多片拼接）', () => {
    expect(arollClipPieces({ segments: segs }, 8, 15)).toEqual([
      { local: 'C:/cache/seg_1.mp4', startSec: 8, endSec: 10 },
      { local: 'C:/cache/seg_2.mp4', startSec: 0, endSec: 5 },
    ])
  })
  it('分段缺本地产物 → 回落整条产物', () => {
    expect(arollClipPieces({ local: 'C:/cache/full.mp4', segments: [{ local: '', startSec: 0, endSec: 5 }] }, 1, 4)).toEqual([
      { local: 'C:/cache/full.mp4', startSec: 1, endSec: 4 },
    ])
  })
  it('窗口落在段外 / 无产物 / 非法窗口 → 空（调用方显式报缺，不静默）', () => {
    expect(arollClipPieces({ segments: segs }, 30, 40)).toEqual([])
    expect(arollClipPieces({}, 0, 5)).toEqual([])
    expect(arollClipPieces(undefined, 0, 5)).toEqual([])
    expect(arollClipPieces({ local: 'C:/cache/full.mp4' }, 5, 5)).toEqual([])
    expect(arollClipPieces({ local: 'C:/cache/full.mp4' }, Number.NaN, 5)).toEqual([
      { local: 'C:/cache/full.mp4', startSec: 0, endSec: 5 },
    ])
  })
})

// ── 接线源码契约：预检放行 + 补位行 + 面板按钮门控 ──
const concatSrc = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStep2Concat.ts', import.meta.url), 'utf8')
const panelSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/CopywritingStep2Panel.vue', import.meta.url), 'utf8')

describe('接线：有 A-Roll 的分镜不再被逐镜预检拦下', () => {
  it('预检只对「没有 A-Roll 整体轨」的分镜做逐镜检查', () => {
    expect(concatSrc).toContain('.filter((tab) => !arollBaseAvailable(tab.arollTrack))')
  })
  it('缺 B-roll 的镜用 A-Roll 时间窗片段补位，并回显补位镜数', () => {
    const body = concatSrc.slice(concatSrc.indexOf('for (const tab of tabs)'), concatSrc.indexOf('plan.copy = tab.narrative'))
    expect(body).toContain('arollClipPieces(tab.arollTrack, wStart, wEnd)')
    expect(body).toContain("serverPath: 'track:aroll'")
    expect(concatSrc).toContain('由 A-Roll 补位')
  })
  it('面板把 arollTrack 传给方案生成，并按 A-Roll 放宽按钮门控', () => {
    expect(panelSrc).toContain('arollTrack: s.arollTrack')
    expect(panelSrc).toContain('arollBaseAvailable(tab.arollTrack)')
  })
})

// ── 2026-11-30 用户原则：A-Roll 保留自带音轨（口型对齐），旁白轨只补未覆盖窗口 ──
import { voiceGapsAroundAroll } from '../src/composables/copywritingMontageStep4FxBgmLogic'

describe('voiceGapsAroundAroll（口播轨按 A-Roll 窗口切段，防双声）', () => {
  it('无 A-Roll 覆盖：整条旁白一段', () => {
    expect(voiceGapsAroundAroll(60_000_000, [])).toEqual([{ startUs: 0, durUs: 60_000_000, srcStartUs: 0 }])
  })
  it('A-Roll 全片覆盖：旁白轨为空（A-Roll 音轨即口播）', () => {
    expect(voiceGapsAroundAroll(60_000_000, [[0, 60_000_000]])).toEqual([])
  })
  it('中间被 A-Roll 覆盖：切成前后两段，源偏移=时间轴偏移', () => {
    expect(voiceGapsAroundAroll(60_000_000, [[20_000_000, 30_000_000]])).toEqual([
      { startUs: 0, durUs: 20_000_000, srcStartUs: 0 },
      { startUs: 30_000_000, durUs: 30_000_000, srcStartUs: 30_000_000 },
    ])
  })
  it('多窗口/重叠/越界：按顺序收敛，碎片（<10ms）丢弃', () => {
    expect(voiceGapsAroundAroll(50_000_000, [[0, 10_000_000], [10_000_000, 25_000_000], [49_995_000, 60_000_000]])).toEqual([
      { startUs: 25_000_000, durUs: 24_995_000, srcStartUs: 25_000_000 },
    ])
    expect(voiceGapsAroundAroll(0, [[0, 1]])).toEqual([])
  })
})

const step4Src = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStep4Final.ts', import.meta.url), 'utf8')
const exporterSrc = readFileSync(new URL('../../dsh-tintin-bundle/lib/jianying/jianying-exporter.js', import.meta.url), 'utf8')

describe('导出：A-Roll 保留自带音轨（源码契约）', () => {
  it('A-Roll 补位行识别为 aroll 轨（不再误判 material）', () => {
    expect(step4Src).toContain(": sp.startsWith('track:aroll') ? 'aroll'")
  })
  it('逐段静音：仅非 A-Roll 段静音（A-Roll 口型音轨保留）', () => {
    expect(step4Src).toContain('muteVideoAudio: false') // 2026-11-30：所有视频轨保留原声
  })
  it('旁白轨：有 A-Roll → 整条保留但默认静音；无 A-Roll → 正常发声', () => {
    expect(step4Src).toContain('if (arollWins.length) voiceClips.push(')
    expect(step4Src).toContain('mute: true')
    expect(step4Src).toContain('mute: false')
    expect(exporterSrc).toContain('volume: vc.mute ? 0 : 1.0')
  })
  it('无 A-Roll 时旁白轨按窗口切段（无窗口=整条）并带源偏移；导出器支持 source_timerange 起点', () => {
    expect(step4Src).toContain('voiceGapsAroundAroll(voiceDurUs, arollWins)')
    expect(exporterSrc).toContain("source_timerange: { start: Math.max(0, Math.round(Number(vc.srcStartUs) || 0)), duration: vc.durUs }")
  })
})
