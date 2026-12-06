// test/tintin-bgm-auto-match.test.ts — BGM 自动匹配查询词派生回归
// （2026-12-06 用户裁决「选择背景音乐时自动匹配、默认选中相应音乐」：
//  打开 BGM 弹窗以激活分镜文案派生语义检索查询——旁白/台词优先、画面描述兜底、
//  镜序拼接截 120 字；无文案线索回退默认列表。本文件钉死查询词派生纯函数。）
import { describe, expect, it } from 'vitest'
import { bgmAutoQueryOf } from '../src/composables/copywritingMontageStep4FxBgmLogic'

const shot = (audio?: string, visual?: string): { audio?: string; visual?: string } => ({ audio, visual })

describe('bgmAutoQueryOf（分镜文案 → BGM 语义检索查询词）', () => {
  it('旁白/台词优先、镜序拼接（；分隔）', () => {
    expect(bgmAutoQueryOf([
      shot('轻快的产品介绍', '产品图特写'),
      shot('低音节奏感强调品质', '旋转展示'),
    ])).toBe('轻快的产品介绍；低音节奏感强调品质')
  })

  it('无旁白镜取画面描述兜底', () => {
    expect(bgmAutoQueryOf([shot('', '户外露营场景'), shot('激昂旋律')])).toBe('户外露营场景；激昂旋律')
  })

  it('折叠换行与连续空白', () => {
    expect(bgmAutoQueryOf([shot('激昂的\n  背景   音乐', '')])).toBe('激昂的 背景 音乐')
  })

  it('截断 120 字（语义检索实效长度）', () => {
    const long = '节奏'.repeat(100) // 200 字
    expect(bgmAutoQueryOf([shot(long)])).toHaveLength(120)
  })

  it('全空/空数组/含 null 镜 → 空串（调用方回退默认列表）', () => {
    expect(bgmAutoQueryOf([])).toBe('')
    expect(bgmAutoQueryOf([shot(), shot('', '  ')])).toBe('')
    expect(bgmAutoQueryOf([null, undefined])).toBe('')
    expect(bgmAutoQueryOf(null)).toBe('')
  })
})
