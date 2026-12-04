// test/tintin-storyboard-bilingual-prompt.test.ts — 分镜双语提示词契约回归
// （2026-12-04 实测 POST /api/storyboard/generate 产物：逐镜 prompt_zh/prompt_en/
//  prompt_full_en/prompt_struct/prompt_src_hash/prompt_error 六字段（7/7 镜齐全，
//  extra=allow 存储）。用户裁决：展示服务端自带提示词、本端不改 LLM 请求；
//  UI 画面描述下方默认折叠；保存链路必须透传全部 prompt 字段防洗掉服务端
//  增量重生成状态（detailed-prompts 按 prompt_src_hash 判 skipped_unchanged）。
//  UI 渲染归 render-smoke 覆盖，本文件钉数据契约。）
import { describe, expect, it } from 'vitest'
import {
  normalizeShot,
  parseStoryboardShots,
  toServerShot,
  type StoryboardShot,
} from '../src/composables/opsStoryboardLogic'

/** 2026-12-04 实测真实产物形态（script_50b98b4cd3b7 shot[0] 节选） */
const REAL_SHOT = {
  index: 1,
  shot_type: '特写',
  visual: '昏暗电竞房内，冷蓝色屏幕光从右侧打在鼠标垫上',
  prompt_zh: '【顶层】围绕甩鼠落空失误，手部快速甩动鼠标，商业产品摄影风格。',
  prompt_en: '[Topline] Around a missed flick shot, a hand rapidly flicks a mouse, commercial product photography style.',
  prompt_full_en: '[Topline] Around a missed flick shot, a hand rapidly flicks a mouse, commercial product photography style.',
  prompt_struct: { en: { time: 'Night indoor', scene: 'mousepad texture', camera: 'Close-up, low angle' } },
  prompt_src_hash: '1d33fcbbc45fbee914656b32cfbd80d4',
  prompt_error: '',
  audio: '打游戏甩狙总打空，',
  sfx: '急促鼠标滑动声',
  duration: 3.0,
}

describe('normalizeShot 服务端结构化提示词解析', () => {
  it('实测产物六字段全部解析', () => {
    const shot = normalizeShot(REAL_SHOT, 1)
    expect(shot.prompt_zh).toContain('【顶层】')
    expect(shot.prompt_en).toContain('[Topline]')
    expect(shot.prompt_full_en).toContain('[Topline]')
    expect(shot.prompt_struct).toEqual(REAL_SHOT.prompt_struct)
    expect(shot.prompt_src_hash).toBe('1d33fcbbc45fbee914656b32cfbd80d4')
    expect(shot.prompt_error).toBe('')
  })

  it('prompt_struct 非对象形态回退 undefined', () => {
    expect(normalizeShot({ prompt_struct: 'bad' }, 1).prompt_struct).toBeUndefined()
    expect(normalizeShot({ prompt_struct: [1] }, 1).prompt_struct).toBeUndefined()
  })

  it('老脚本（无 prompt 字段）缺省为空，不受影响', () => {
    const shot = normalizeShot({ index: 1, visual: '画面', audio: '', sfx: '', duration: 3 }, 1)
    expect(shot.prompt_zh).toBe('')
    expect(shot.prompt_en).toBe('')
    expect(shot.prompt_full_en).toBe('')
    expect(shot.prompt_struct).toBeUndefined()
    expect(shot.prompt_src_hash).toBe('')
    expect(shot.prompt_error).toBe('')
  })
})

describe('parseStoryboardShots 透传生成链路的提示词字段', () => {
  it('JSON 数组含 prompt_* 时逐镜保留', () => {
    const content = JSON.stringify([
      REAL_SHOT,
      { index: 2, shot_type: '近景', visual: '画面二', prompt_zh: '【主体】鼠标特写', prompt_en: '[Subject] mouse close-up', audio: '旁白二', sfx: '', duration: 3 },
    ])
    const parsed = parseStoryboardShots(content)
    expect(parsed.fallback).toBe(false)
    expect(parsed.shots[0]!.prompt_en).toContain('[Topline]')
    expect(parsed.shots[1]!.prompt_zh).toBe('【主体】鼠标特写')
  })
})

describe('toServerShot 提示词保存契约（extra=allow 透传往返）', () => {
  const base = (over: Partial<StoryboardShot>): StoryboardShot =>
    normalizeShot({ index: 1, shot_type: '特写', visual: '画面', audio: '旁白', sfx: '', duration: 3, ...over }, 1)

  it('实测产物六字段非空时全部携带', () => {
    const payload = toServerShot(normalizeShot(REAL_SHOT, 1))
    expect(payload.prompt_zh).toContain('【顶层】')
    expect(payload.prompt_en).toContain('[Topline]')
    expect(payload.prompt_full_en).toContain('[Topline]')
    expect(payload.prompt_struct).toEqual(REAL_SHOT.prompt_struct)
    expect(payload.prompt_src_hash).toBe('1d33fcbbc45fbee914656b32cfbd80d4')
    // 空串不携带（老脚本载荷不变）
    expect('prompt_error' in payload).toBe(false)
  })

  it('老脚本不携带任何 prompt 字段（载荷逐字节不变）', () => {
    const payload = toServerShot(base({}))
    for (const k of ['prompt_zh', 'prompt_en', 'prompt_full_en', 'prompt_struct', 'prompt_src_hash', 'prompt_error']) {
      expect(k in payload).toBe(false)
    }
  })

  it('保存→读取往返保留（模拟服务端 extra=allow 原样透传）', () => {
    const saved = toServerShot(normalizeShot(REAL_SHOT, 1))
    const reloaded = normalizeShot(JSON.parse(JSON.stringify(saved)), 1)
    expect(reloaded.prompt_zh).toContain('【顶层】')
    expect(reloaded.prompt_en).toContain('[Topline]')
    expect(reloaded.prompt_struct).toEqual(REAL_SHOT.prompt_struct)
    expect(reloaded.prompt_src_hash).toBe('1d33fcbbc45fbee914656b32cfbd80d4')
  })
})
