// test/tintin-audio-kind-map.test.ts — audio_library.category → kind 映射纯逻辑
// （2026-12-05 实测回归：服务端 TTS 管线内部入库 category 落库裸值「口播」，
//  GET /audio/categories 实证 count=10 越轨值；客户端映射此前无该别名 →
//  行内分类下拉显示「未分类」。抽离 audioLibraryKindLogic 后本文件锁契约：
//  口播=配音池别名（2026-09-30 契约口径）+ 全部历史别名 + 未知回落。）
// 先红后绿（IRON-04）；含边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import { AUDIO_KIND_TEXT, categoryToKind } from '../src/composables/audioLibraryKindLogic'

describe('categoryToKind（口播别名归一 + 历史别名 + 未知回落）', () => {
  it('正：口播 → voice（2026-12-05 实测主案例：script_*_voice_*.wav 落库裸值）', () => {
    expect(categoryToKind('口播')).toBe('voice')
  })
  it('正：配音/voice → voice', () => {
    expect(categoryToKind('配音')).toBe('voice')
    expect(categoryToKind('voice')).toBe('voice')
  })
  it('正：音乐族别名（音乐/配乐/BGM/music）→ music', () => {
    expect(categoryToKind('音乐')).toBe('music')
    expect(categoryToKind('配乐')).toBe('music')
    expect(categoryToKind('BGM')).toBe('music')
    expect(categoryToKind('music')).toBe('music')
  })
  it('正：音效族（音效/sfx）→ sfx', () => {
    expect(categoryToKind('音效')).toBe('sfx')
    expect(categoryToKind('sfx')).toBe('sfx')
  })
  it('正：其它族（其它/other）与 UI 族（UI/ui）', () => {
    expect(categoryToKind('其它')).toBe('other')
    expect(categoryToKind('other')).toBe('other')
    expect(categoryToKind('UI')).toBe('ui')
    expect(categoryToKind('ui')).toBe('ui')
  })
  it("边界：空串/null/undefined/非字符串 → ''（未分类）", () => {
    expect(categoryToKind('')).toBe('')
    expect(categoryToKind(null)).toBe('')
    expect(categoryToKind(undefined)).toBe('')
    expect(categoryToKind(0)).toBe('')
    expect(categoryToKind({})).toBe('')
  })
  it("边界：未知枚举值（含大小写变体 ViCe）不猜测 → ''", () => {
    expect(categoryToKind('口播 copy')).toBe('')
    expect(categoryToKind('ViCe')).toBe('')
    expect(categoryToKind('VOICE')).toBe('')
  })
})

describe('AUDIO_KIND_TEXT（kind 过滤码 → 展示名，供 kindName 回落）', () => {
  it('正：五码齐全且与分类下拉中文一致', () => {
    expect(AUDIO_KIND_TEXT.voice).toBe('配音')
    expect(AUDIO_KIND_TEXT.sfx).toBe('音效')
    expect(AUDIO_KIND_TEXT.music).toBe('音乐')
    expect(AUDIO_KIND_TEXT.other).toBe('其它')
    expect(AUDIO_KIND_TEXT.ui).toBe('UI')
  })
  it('正：映射与展示自洽——每个 categoryToKind 非空结果都有展示名', () => {
    for (const c of ['口播', '配音', 'voice', '音乐', '配乐', 'BGM', 'music', '音效', 'sfx', '其它', 'other', 'UI', 'ui']) {
      const k = categoryToKind(c)
      expect(AUDIO_KIND_TEXT[k]).toBeTruthy()
    }
  })
})
