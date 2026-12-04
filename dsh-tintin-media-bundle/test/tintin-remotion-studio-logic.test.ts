// test/tintin-remotion-studio-logic.test.ts — Remotion 动效编辑器纯逻辑回归
// （2026-12-04 用户裁决：占位瓦片点击进编辑器，默认从当前分镜提取 Remotion 擅长场景
//  ——动画效果/数字显示/人物切片/原理讲解/数据表格等；零 LLM 关键词规则打分，
//  模板目录按 backend/category 与场景标签匹配排序；默认请求从分镜提取文案。
//  服务端契约 2026-12-04 实测：MGRequest duration 0.5~30、ratio 9:16/16:9。）
import { describe, expect, it } from 'vitest'
import {
  sceneHintsOf, matchTemplates, defaultParamsOf, defaultRequestOf,
  type RemotionTemplate,
} from '../src/composables/remotionStudioLogic'

describe('sceneHintsOf 场景标签提取（零 LLM 关键词规则）', () => {
  it('旁白命中数字/数据类（权重高于画面描述）', () => {
    const hints = sceneHintsOf({
      audio: '销量增长了 30%，卖爆了',
      visual: '一只鼠标在桌面上',
    })
    expect(hints[0]).toBe('number')
  })
  it('原理/结构词命中原理讲解；无任何命中兜底动画效果', () => {
    expect(sceneHintsOf({ visual: '拆解它的内部结构，看它如何工作' })).toContain('principle')
    expect(sceneHintsOf({ visual: '一只鼠标' })).toEqual(['anim'])
  })
  it('兜底动画效果垫底：命中其它场景时 anim 追加末尾', () => {
    const hints = sceneHintsOf({ audio: '参数对比表格一目了然' })
    expect(hints).toContain('table')
    expect(hints[hints.length - 1]).toBe('anim')
  })
})

describe('matchTemplates 模板按场景排序', () => {
  const tpls: RemotionTemplate[] = [
    { id: 'a_scene', backend: 'mg_scene' },
    { id: 'b_countdown', backend: 'countdown' },
    { id: 'c_quote', backend: 'quote' },
  ]
  it('数字显示场景 → countdown 模板排首位', () => {
    const ordered = matchTemplates(['number', 'anim'], tpls)
    expect(ordered[0]!.id).toBe('b_countdown')
  })
  it('无命中场景 → 原次序稳定', () => {
    expect(matchTemplates(['character'], tpls).map((t) => t.id)).toEqual(['a_scene', 'b_countdown', 'c_quote'])
  })
})

describe('defaultParamsOf / defaultRequestOf 默认值', () => {
  it('params schema → 默认参数对象', () => {
    expect(defaultParamsOf({ id: 't', params: [{ name: 'accent', default: '#ff0' }, { name: 'speed', default: 2 }] }))
      .toEqual({ accent: '#ff0', speed: 2 })
    expect(defaultParamsOf(null)).toEqual({})
  })
  it('标题=镜别·画面描述头 12 字；text=旁白原文；ratio 随 layout', () => {
    const r = defaultRequestOf({
      templateId: 't', visual: '9:16 竖屏，昏暗电竞房内一只握着鼠标的手',
      audio: '打游戏甩狙总打空', shotType: '特写', duration: 2.8, layout: 'vertical',
    })
    expect(r.template).toBe('t')
    expect(r.title).toContain('特写')
    expect(r.ratio).toBe('9:16')
    expect(r.text).toBe('打游戏甩狙总打空')
    expect(r.duration).toBe(2.8)
  })
  it('duration clamp 0.5~30（服务端硬上限）；layout 横屏 → 16:9', () => {
    expect(defaultRequestOf({ templateId: 't', duration: 0 }).duration).toBe(4)
    expect(defaultRequestOf({ templateId: 't', duration: -5 }).duration).toBe(0.5)
    expect(defaultRequestOf({ templateId: 't', duration: 99 }).duration).toBe(30)
    expect(defaultRequestOf({ templateId: 't', layout: 'horizontal' }).ratio).toBe('16:9')
  })
})
