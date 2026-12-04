// test/tintin-montage-server-gen.test.ts — 服务端专用分镜生成链契约回归
// （2026-12-04 用户裁决：文案智剪「AI 生成分镜」主链切 POST /api/storyboard/generate。
//  钉死：提交体契约（copy/ratio 映射/topic/product）、轮询口径（running 继续/失败抛/
//  瞬时轮询异常容忍）、result.script_id → 拉脚本（data 包裹）→ normalizeShot（prompt
//  字段保留）→ fitShotDurationsToTotal（服务端无 voice_dur_sec，客户端对齐）、各失败
//  形态显式报错。真实产物形态按 2026-12-04 script_50b98b4cd3b7 实测节选。）
import { describe, expect, it, beforeAll } from 'vitest'
import { generateStoryboardViaServer } from '../src/composables/copywritingMontageServerGen'

type PostCall = { path: string; payload: Record<string, unknown> }
type GetCall = { path: string }

let lastPost: PostCall | null = null
const getCalls: GetCall[] = []
/** 各端点行为（用例改写） */
let submitReply: () => unknown = () => ({ task_id: 't_1', poll: '/tasks/unified/t_1', video_type: 'product_showcase' })
let pollReplies: unknown[] = []
let scriptReply: () => unknown = () => ({})

const REAL_SHOTS = [
  {
    index: 1, shot_type: '特写', visual: '昏暗电竞房内，冷蓝色屏幕光', duration: 2,
    prompt_zh: '【顶层】围绕甩鼠落空失误', prompt_en: '[Topline] Around a missed flick shot',
    prompt_struct: { en: { time: 'Night indoor' } }, prompt_src_hash: 'a1b2c3',
    audio: '打游戏甩狙总打空，', sfx: '急促鼠标滑动声',
  },
  {
    index: 2, shot_type: '近景', visual: '手腕悬空，手指僵在半空', duration: 6,
    prompt_zh: '【主体】黑色哑光电竞鼠标', prompt_en: '[Subject] matte black esports mouse',
    audio: '我告诉你，是鼠标抢先飘了。', sfx: '',
  },
]

beforeAll(() => {
  ;(globalThis as unknown as { window: unknown }).window = {
    tintin: {
      server: {
        post: async (path: string, payload: Record<string, unknown>) => {
          lastPost = { path, payload }
          return submitReply()
        },
        get: async (path: string) => {
          getCalls.push({ path })
          if (path.includes('/tasks/unified/')) {
            const r = pollReplies.shift()
            if (r instanceof Error) throw r
            return r
          }
          if (path.includes('/api/storyboard/scripts/')) return scriptReply()
          throw new Error(`意外 GET ${path}`)
        },
      },
      env: {},
    },
  }
})

const OPTS = { pollMs: 5, timeoutMs: 5000, layout: 'vertical' as string | undefined, voiceDurSec: 8 }

describe('generateStoryboardViaServer 提交契约', () => {
  it('提交体：copy/ratio(layout 映射)/topic/product 齐全，返回归一+时长对齐的镜头', async () => {
    pollReplies = [
      { data: { id: 't_1', status: 'running', progress: 10 } },
      { data: { id: 't_1', status: 'completed', result: { script_id: 'script_x', shot_count: 2, version: 1 } } },
    ]
    scriptReply = () => ({ data: { topic: '分镜生成_20261204_1538', shots: REAL_SHOTS } })
    const r = await generateStoryboardViaServer('打游戏甩狙总打空', {
      ...OPTS, topic: '鼠标文案', product: { brand: 'TechVision', model: 'X9', category: '鼠标' },
    })
    expect(lastPost!.path).toBe('/api/storyboard/generate')
    expect(lastPost!.payload).toMatchObject({
      copy: '打游戏甩狙总打空', ratio: '9:16', topic: '鼠标文案',
      product: { brand: 'TechVision', model: 'X9', category: '鼠标' },
    })
    expect(r.scriptId).toBe('script_x')
    expect(r.topic).toBe('分镜生成_20261204_1538')
    expect(r.videoType).toBe('product_showcase')
    // normalizeShot：prompt 字段逐镜保留
    expect(r.shots[0]!.prompt_zh).toContain('【顶层】')
    expect(r.shots[1]!.prompt_en).toContain('[Subject]')
    // 时长对齐：2+6=8=voiceDurSec，原样保留
    expect(r.shots.map((s) => s.duration)).toEqual([2, 6])
    expect(getCalls.some((c) => c.path.includes('/tasks/unified/t_1'))).toBe(true)
  })

  it('layout=horizontal → ratio 16:9；无 topic/product 不带键', async () => {
    pollReplies = [{ data: { status: 'completed', result: { script_id: 's2' } } }]
    scriptReply = () => ({ data: { topic: '', shots: [REAL_SHOTS[0]] } })
    await generateStoryboardViaServer('文案', { ...OPTS, layout: 'horizontal' })
    expect(lastPost!.payload.ratio).toBe('16:9')
    expect('topic' in lastPost!.payload).toBe(false)
    expect('product' in lastPost!.payload).toBe(false)
  })

  it('voiceDurSec 与脚本时长不符时客户端等比对齐（服务端无该参数）', async () => {
    pollReplies = [{ data: { status: 'completed', result: { script_id: 's3' } } }]
    scriptReply = () => ({ data: { topic: 't', shots: REAL_SHOTS } })
    const r = await generateStoryboardViaServer('文案', { ...OPTS, voiceDurSec: 4 })
    const sum = r.shots.reduce((s, x) => s + (Number(x.duration) || 0), 0)
    expect(Math.abs(sum - 4)).toBeLessThanOrEqual(0.6)
  })
})

describe('generateStoryboardViaServer 失败形态（显式报错，回退决策在调用方）', () => {
  it('提交离线（null）→ 抛错', async () => {
    submitReply = () => null
    await expect(generateStoryboardViaServer('文案', OPTS)).rejects.toThrow('OFFLINE')
  })

  it('提交缺 task_id → 抛错并带实得字段', async () => {
    submitReply = () => ({ video_type: 'x' })
    await expect(generateStoryboardViaServer('文案', OPTS)).rejects.toThrow('task_id')
  })

  it('任务失败 → 抛服务端错误文案', async () => {
    submitReply = () => ({ task_id: 't_9' })
    pollReplies = [{ data: { status: 'failed', error: 'LLM 超时' } }]
    await expect(generateStoryboardViaServer('文案', OPTS)).rejects.toThrow('LLM 超时')
  })

  it('轮询瞬时网络异常容忍，恢复后继续到完成', async () => {
    pollReplies = [new Error('ECONNRESET'), { data: { status: 'completed', result: { script_id: 's4' } } }]
    scriptReply = () => ({ data: { topic: 't', shots: [REAL_SHOTS[0]] } })
    const r = await generateStoryboardViaServer('文案', OPTS)
    expect(r.scriptId).toBe('s4')
  })

  it('轮询预算耗尽 → 显式超时报错', async () => {
    submitReply = () => ({ task_id: 't_10' })
    pollReplies = [{ data: { status: 'running' } }]
    await expect(generateStoryboardViaServer('文案', { ...OPTS, timeoutMs: 300, pollMs: 50 })).rejects.toThrow('超时')
  })

  it('完成但 result 缺 script_id → 抛错', async () => {
    pollReplies = [{ data: { status: 'completed', result: { shot_count: 3 } } }]
    await expect(generateStoryboardViaServer('文案', OPTS)).rejects.toThrow('script_id')
  })

  it('脚本无镜头 → 抛错', async () => {
    pollReplies = [{ data: { status: 'completed', result: { script_id: 's5' } } }]
    scriptReply = () => ({ data: { topic: 't', shots: [] } })
    await expect(generateStoryboardViaServer('文案', OPTS)).rejects.toThrow('无镜头')
  })

  it('空文案 → 抛错（不发请求）', async () => {
    submitReply = () => { throw new Error('不应发请求') }
    await expect(generateStoryboardViaServer('  ', OPTS)).rejects.toThrow('口播文案为空')
  })
})
