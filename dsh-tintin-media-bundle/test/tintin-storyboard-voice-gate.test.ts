// test/tintin-storyboard-voice-gate.test.ts — 生成分镜前必须先克隆声音（2026-11-29 用户裁决）
// 背景：分镜各镜时长原由 LLM 按经验估，与已克隆口播的真实时长对不上（用户报障「原来的分镜不准」）。
// 本用例钉死三步：①门控（缺声音不许生成）②prompt 写入实测总时长 ③解析后各镜时长等比对齐实测总时长。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildCopywritingStoryboardPrompt, fitShotDurationsToTotal } from '../src/composables/copywritingMontageStep2ConcatLogic'
import { storyboardVoiceGate } from '../src/composables/copywritingMontageStep3VoiceLogic'
import { ratioOfLayout, layoutOfRatio } from '../src/composables/opsStoryboardLogic'

describe('storyboardVoiceGate（缺克隆声音不许生成分镜）', () => {
  it('全部已克隆（wav 在 + 时长>0）→ 放行（空串）', () => {
    expect(storyboardVoiceGate([
      { name: '文案A', voiceWav: 'C:/cache/a.wav', voiceDurSec: 12.5 },
      { name: '文案B', voiceWav: 'C:/cache/b.wav', voiceDurSec: 30 },
    ])).toBe('')
  })
  it('缺 wav / 时长为 0 → 阻断并点名缺声音的文案', () => {
    const msg = storyboardVoiceGate([
      { name: '文案A', voiceWav: 'C:/cache/a.wav', voiceDurSec: 12.5 },
      { name: '痛点式', voiceWav: '', voiceDurSec: 0 },
    ])
    expect(msg).toContain('先生成声音克隆再生成分镜')
    expect(msg).toContain('痛点式')
    expect(msg).not.toContain('文案A')
    expect(msg).toContain('1. 文案口播')
  })
  it('只有 wav 没有时长（时长未知）同样阻断；超过 5 份时截断并报总数', () => {
    expect(storyboardVoiceGate([{ name: 'A', voiceWav: 'C:/a.wav', voiceDurSec: 0 }])).not.toBe('')
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `文案${i + 1}`, voiceWav: '', voiceDurSec: 0 }))
    const msg = storyboardVoiceGate(many)
    expect(msg).toContain('等 7 份')
    expect(msg).toContain('文案1、文案2、文案3、文案4、文案5')
    expect(msg).not.toContain('文案6')
  })
  it('空目标（没有可生成对象）→ 不拦（由调用方报「文案为空」）', () => {
    expect(storyboardVoiceGate([])).toBe('')
    expect(storyboardVoiceGate(undefined as never)).toBe('')
  })
})

describe('buildCopywritingStoryboardPrompt（把口播实测总时长写进提示词）', () => {
  it('给了实测时长：system 里是硬性规则（各镜之和=该值 ±0.5s），userPrompt 带同一数值', () => {
    const { systemPrompt, userPrompt } = buildCopywritingStoryboardPrompt('文案', 'vertical', 128.44)
    expect(systemPrompt).toContain('实测总时长 128.4 秒')
    expect(systemPrompt).toContain('之和必须等于 128.4 秒')
    expect(systemPrompt).toContain('±0.5 秒')
    expect(userPrompt).toContain('实测总时长 128.4 秒')
    expect(userPrompt).toContain('竖屏（9:16）')
  })
  it('未给时长（老流程/无声音）：提示词不含时长规则，保持原口径', () => {
    const { systemPrompt, userPrompt } = buildCopywritingStoryboardPrompt('文案', 'horizontal')
    expect(systemPrompt).not.toContain('实测总时长')
    expect(systemPrompt).not.toContain('时长规则（硬性）')
    expect(userPrompt).toContain('横屏（16:9）')
    expect(userPrompt).not.toContain('实测总时长')
  })
})

describe('fitShotDurationsToTotal（各镜时长等比对齐口播实测总时长）', () => {
  const shots = (ds: number[]) => ds.map((duration, i) => ({ index: i + 1, duration, visual: `v${i}` }))
  const sum = (xs: Array<{ duration: number }>) => Math.round(xs.reduce((a, b) => a + b.duration, 0) * 10) / 10

  it('按原比例缩放：3/5/2 镜、实测 60 秒 → 18/30/12，总和恰为 60', () => {
    const out = fitShotDurationsToTotal(shots([3, 5, 2]), 60)
    expect(out.map((s) => s.duration)).toEqual([18, 30, 12])
    expect(sum(out)).toBe(60)
  })
  it('非整除时舍入漂移补到末镜，总和精确等于实测时长', () => {
    const out = fitShotDurationsToTotal(shots([1, 1, 1]), 10)
    expect(out.map((s) => s.duration)).toEqual([3.3, 3.3, 3.4])
    expect(sum(out)).toBe(10)
    const out2 = fitShotDurationsToTotal(shots([7, 11, 13, 17]), 47.7)
    expect(sum(out2)).toBe(47.7)
  })
  it('极短镜保底 0.5 秒（不产生 0 秒镜）；总时长过短时不强行保底', () => {
    const out = fitShotDurationsToTotal(shots([100, 1]), 10)
    expect(out[1]!.duration).toBeGreaterThanOrEqual(0.5)
    expect(sum(out)).toBe(10)
    const tiny = fitShotDurationsToTotal(shots([1, 1, 1]), 0.9)
    expect(sum(tiny)).toBeCloseTo(0.9, 1)
  })
  it('未克隆声音（total<=0）/ 空数组 / 非法值 → 原样返回；不修改入参', () => {
    const input = shots([3, 5])
    expect(fitShotDurationsToTotal(input, 0)).toEqual(input)
    expect(fitShotDurationsToTotal(input, Number.NaN)).toEqual(input)
    expect(fitShotDurationsToTotal([], 30)).toEqual([])
    expect(input.map((s) => s.duration)).toEqual([3, 5]) // 入参未被改写
    const out = fitShotDurationsToTotal(input, 16)
    expect(out).not.toBe(input) // 返回新数组
    expect(out[0]).not.toBe(input[0])
  })
  it('模型漏给 duration（全 0）→ 均分实测时长', () => {
    const out = fitShotDurationsToTotal(shots([0, 0, 0, 0]), 40)
    expect(out.map((s) => s.duration)).toEqual([10, 10, 10, 10])
  })
})

// ── 接线源码契约（防后续改动把门控/对齐摘掉，测试全绿但需求丢失）──
const tabsSrc = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStoryboardTabs.ts', import.meta.url), 'utf8')
const step3Src = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStep3Voice.ts', import.meta.url), 'utf8')
const storyboardVueSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/CopywritingStoryboard.vue', import.meta.url), 'utf8')

describe('接线：两条生成路径都过门控，并按时长对齐', () => {
  it('批量路径：genStoryboardsForTabs 先过 storyboardVoiceGate，prompt 带时长，写入前 fit', () => {
    const body = tabsSrc.slice(tabsSrc.indexOf('async function genStoryboardsForTabs'), tabsSrc.indexOf('return {\n    addStoryboardTab'))
    const gateAt = body.indexOf('storyboardVoiceGate(tabs)')
    const promptAt = body.indexOf('buildCopywritingStoryboardPrompt(copy, ratio, voiceDurSec)')
    const fitAt = body.indexOf('fitShotDurationsToTotal(parsed.shots, voiceDurSec)')
    expect(gateAt).toBeGreaterThan(-1)
    expect(promptAt).toBeGreaterThan(gateAt)
    expect(fitAt).toBeGreaterThan(promptAt)
  })
  it('单稿路径：genStoryboard 门控在生成之前；新 tab 继承同旁白的已克隆声音', () => {
    const body = step3Src.slice(step3Src.indexOf('async function genStoryboard'), step3Src.indexOf('/** 保存分镜脚本'))
    expect(body).toContain('storyboardVoiceGate([active])')
    expect(body.indexOf('storyboardVoiceGate([active])')).toBeLessThan(body.indexOf('buildCopywritingStoryboardPrompt(copy, ratio, voiceDurSec)'))
    expect(body).toContain('fitShotDurationsToTotal(parsed.shots, voiceDurSec)')
    expect(body).toContain('liveTab.voiceWav = active.voiceWav')
  })
  it('界面：缺声音时「AI 生成分镜脚本」按钮禁用并给出原因', () => {
    expect(storyboardVueSrc).toContain('storyboardVoiceGate(copyTabs.value)') // 2026-11-30：门控改为对候选脚本集合判定
    expect(storyboardVueSrc).toMatch(/:disabled="!!voiceGateMsg"/)
    expect(storyboardVueSrc).toContain('class="sb-voice-gate"')
  })
})

// ── 2026-11-30 用户裁决：生成分镜前先选脚本（上一步可能有多个脚本）──
describe('生成脚本选择（genStoryboard tabIds + 选择弹窗）', () => {
  it('生成入口支持按勾选脚本生成：genStoryboard(ratio,{tabIds}) → 只对选中且旁白非空的脚本生成', () => {
    const body = step3Src.slice(step3Src.indexOf('async function genStoryboard'), step3Src.indexOf('async function saveStoryboard'))
    expect(body).toContain('opts?.tabIds')
    expect(body).toContain('pickedIds.includes(t.id)')
    expect(body).toContain('await genStoryboardsForTabs(picked, ratio)')
    // 选中集合为空时点名提示，不静默
    expect(body).toContain('未选择脚本')
  })
  it('界面：按钮改为打开选择弹窗，确认后按勾选 id 生成；弹窗列脚本（已有分镜/当前/缺声音标记）', () => {
    expect(storyboardVueSrc).toContain('@click="openGenPick"')
    expect(storyboardVueSrc).toContain('选择要生成分镜的脚本')
    expect(storyboardVueSrc).toContain('genStoryboard(GEN_RATIO_LAYOUT[genAspect.value], { tabIds: ids })')
    expect(storyboardVueSrc).toContain('缺省勾选当前脚本')
    expect(storyboardVueSrc).toContain('已有分镜')
    expect(storyboardVueSrc).toContain('gen-pick-warn')
  })
})

// ── 2026-11-30 修复：同步/保存载荷 ratio 写死 vertical；重新生成后旧版文案徽标不消失 ──
describe('画幅口径与旁白快照（两项既有缺陷）', () => {
  it('ratioOfLayout / layoutOfRatio：vertical↔9:16、horizontal↔16:9，异常值回落竖屏', () => {
    expect(ratioOfLayout('vertical')).toBe('9:16')
    expect(ratioOfLayout('horizontal')).toBe('16:9')
    expect(ratioOfLayout(undefined)).toBe('9:16')
    expect(layoutOfRatio('9:16')).toBe('vertical')
    expect(layoutOfRatio('16:9')).toBe('horizontal')
    expect(layoutOfRatio('1:1')).toBe('vertical') // 文案混剪 layout 域无方形分支
  })

  it('四处脚本载荷不再写死 vertical：按 tab.layout 取 ratio（服务端口径 9:16/16:9）', () => {
    const calls = step3Src.match(/ratio: ratioOfLayout\(tab\.layout\)/g) || []
    expect(calls.length).toBe(4) // 按需建档 / 里程碑同步 / A-Roll 预置 / 手动保存
    expect(step3Src).not.toContain("ratio: 'vertical'")
  })

  it('应用脚本回填 tab.layout（服务端 ratio → layout），避免再次保存又写成竖屏', () => {
    const body = step3Src.slice(step3Src.indexOf('function applySelectedScript'), step3Src.indexOf('/** 批量克隆全部分镜的旁白'))
    expect(body).toContain('layoutOfRatio(detail.ratio)')
  })

  it('重新生成分镜后刷新 sourceNarrative（「分镜基于旧版文案」徽标随之消失）', () => {
    expect(tabsSrc).toContain('live.sourceNarrative = String(live.narrative || \'\').trim()')
    expect(step3Src).toContain('liveTab.sourceNarrative = String(liveTab.narrative || \'\').trim()')
  })
})
