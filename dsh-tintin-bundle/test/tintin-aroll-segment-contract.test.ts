// test/tintin-aroll-segment-contract.test.ts — A-Roll 通道·服务端契约回归
// （2026-11-28 两轮。第一轮根因：宿主按 stage='aroll'+arseq(1-based) 提交 / `if (p.arseq)` 把
//  0-based 的 arseq=0 当假值。第二轮（服务端接口修正①②③后对齐）：独立逐段端点
//  POST /digital-human/aroll/segment + 干跑预览 /digital-human/aroll/rhythm-preview；并修掉
//  「宿主把 httpRequest 信封 {data,status,headers,raw} 整包丢回渲染层」——这才是「提交响应缺
//  task_id」的直接原因（上一版用例的桩直接返回内层对象，没模拟信封，所以没拦住）。）
// 本文件的 httpRequest 桩按真实 createHttpRequest 形态：2xx 回信封、非 2xx reject 带
// status/response。契约字段取自服务端 10.118.47.54:8000 openapi + 探针实测。
import { describe, expect, it } from 'vitest'
import { createChannelTable } from '../lib/channel-table.js'
import { isExpectedOfflineError } from 'dsh-tintin-shared/lib/server-proxy.js'

type Call = { method: string; url: string; opts: { body?: unknown; headers?: Record<string, string> } }
type ChannelTable = Record<string, (args: unknown[]) => Promise<unknown> | unknown>

/** 注入面桩：httpRequest 记录调用并按真实信封形态返回；其余工厂参数给无害占位。 */
function makeTable(httpResult: unknown, httpError?: { status: number; body: unknown }) {
  const calls: Call[] = []
  const noop = () => {}
  const logger = { info: noop, warn: noop, error: noop, debug: noop }
  const httpRequest = async (method: string, url: string, opts?: { body?: unknown; headers?: Record<string, string> }) => {
    calls.push({ method, url, opts: { body: opts?.body, headers: opts?.headers } })
    if (httpError) {
      // 同 createHttpRequest：非 2xx reject，message=「HTTP <status>：<body 前 300 字>」+ status + response
      const err = new Error(`HTTP ${httpError.status}：${JSON.stringify(httpError.body).slice(0, 300)}`) as Error & { status?: number; response?: unknown }
      err.status = httpError.status
      err.response = httpError.body
      throw err
    }
    return { data: httpResult, status: 200, headers: {}, raw: Buffer.from('{}') } // 真实信封
  }
  const deps = {
    ctx: { logger }, config: {},
    httpRequest,
    getServerUrl: () => 'http://127.0.0.1:8766', getMachineId: async () => 'machine', getBinDir: () => '',
    resolveBinary: (name: string) => name, resolveCacheDir: async () => 'C:/cache', ytdlpBin: 'yt-dlp',
    multipartPost: async () => ({}), audioMimeOf: () => 'audio/wav', isExpectedOfflineError,
    montageDeps: { httpRequest, isExpectedOfflineError, getServerUrl: () => 'http://127.0.0.1:8766' },
    syncOpenfilmAssets: noop, mediaUnlocked: new Map(), MEDIA_UNLOCK_CAP: 256, VIDEO_MIME: {},
  }
  const table = createChannelTable(deps as never) as ChannelTable
  const channel = table['server:arollGenerate']
  if (!channel) throw new Error('missing native channel: server:arollGenerate')
  return { channel, calls }
}

describe('server:arollGenerate 段任务形态（契约③：独立逐段端点 POST /digital-human/aroll/segment）', () => {
  it('表单提交 script_id+arseq（x-www-form-urlencoded，arseq 0-based）；返回=拆过信封的内层对象', async () => {
    // 探针实测 202 形态：键 task_id（新端点）；旧 /scheduled/tasks 键 id——渲染层两个都认
    const { channel, calls } = makeTable({ task_id: 2064, poll: '/tasks/unified/2064', seq: 0, script_id: 'script_756b12954078', mode: 'arseq' })
    const res = await channel([{ scriptId: 'script_756b12954078', mode: 'segment', arseq: 3 }])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url).toBe('/digital-human/aroll/segment')
    expect(calls[0]?.opts.headers?.['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(String(calls[0]?.opts.body)).toBe('script_id=script_756b12954078&arseq=3')
    // 2049 包缺陷回归：绝不能把 {data,status,headers,raw} 信封整包丢回渲染层
    expect(res).toEqual({ task_id: 2064, poll: '/tasks/unified/2064', seq: 0, script_id: 'script_756b12954078', mode: 'arseq' })
    expect(res).not.toHaveProperty('data')
    expect(res).not.toHaveProperty('raw')
  })

  it('arseq=0 是合法段序号（0-based）——必须走段任务端点，不能因假值漏进整条模式', async () => {
    const { channel, calls } = makeTable({ task_id: 2064, poll: '/tasks/unified/2064', seq: 0 })
    await channel([{ scriptId: 'script_x', mode: 'segment', arseq: 0 }])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('/digital-human/aroll/segment')
    expect(String(calls[0]?.opts.body)).toBe('script_id=script_x&arseq=0')
  })

  it('旧调用形态（mode=arseq + arseq，未声明 segment）同样落到独立逐段端点；字符串序号归一为数字', async () => {
    const { channel, calls } = makeTable({ task_id: 1 })
    await channel([{ scriptId: 'script_x', mode: 'arseq', arseq: '2' }])
    expect(calls[0]?.url).toBe('/digital-human/aroll/segment')
    expect(String(calls[0]?.opts.body)).toBe('script_id=script_x&arseq=2')
  })

  it('参数校验不发请求：缺 scriptId / 缺 arseq / 段序号非法（负数、非整数）', async () => {
    const { channel, calls } = makeTable({})
    for (const p of [
      { scriptId: 'script_x', mode: 'segment' },
      { mode: 'segment', arseq: 0 },
      { scriptId: 'script_x', mode: 'segment', arseq: -1 },
      { scriptId: 'script_x', mode: 'segment', arseq: 'x' },
    ]) {
      const res = (await channel([p])) as { error: string }
      expect(res.error).toBeTruthy()
    }
    expect(calls).toHaveLength(0)
  })

  it('非 2xx：error 带 status 与响应体 detail（渲染层据 detail 分流：缺口播音频 / 未切分）', async () => {
    const body = { detail: '脚本 aroll 块未切分（mode≠rhythm）——先提交一次 stage=aroll（整条模式）切分派发' }
    const { channel, calls } = makeTable(null, { status: 400, body })
    const res = (await channel([{ scriptId: 'script_x', mode: 'segment', arseq: 0 }])) as { error: string; status: number; detail: string }
    expect(calls).toHaveLength(1)
    expect(res.status).toBe(400)
    expect(res.detail).toContain('未切分')
    expect(res.error).toContain('HTTP 400')
    expect(res.error).toContain('未切分')
  })
})

describe('server:arollGenerate 预览形态（契约①：干跑切分预览 POST /digital-human/aroll/rhythm-preview）', () => {
  it('表单提交 script_id；返回拆过信封的 {total,windows[…]}；缺 scriptId 不发请求', async () => {
    // 探针实测 200 形态（script_54662d5ec44c：10 段窗口）
    const windows = [{ index: 0, start: 0, end: 19.958, duration: 19.958 }, { index: 1, start: 19.958, end: 38.083, duration: 18.125 }]
    const { channel, calls } = makeTable({ script_id: 'script_54662d5ec44c', audio_id: 5631, total: 2, max_seg: 20, windows, semantics: [{ time: 2.007, score: 2 }] })
    const res = await channel([{ scriptId: 'script_54662d5ec44c', mode: 'preview' }])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('/digital-human/aroll/rhythm-preview')
    expect(calls[0]?.opts.headers?.['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(String(calls[0]?.opts.body)).toBe('script_id=script_54662d5ec44c')
    expect((res as { windows: unknown[] }).windows).toHaveLength(2)
    expect(res).not.toHaveProperty('data')
    const bad = (await channel([{ mode: 'preview' }])) as { error: string }
    expect(bad.error).toContain('scriptId')
    expect(calls).toHaveLength(1)
  })

  it('服务端还没有这条口播：400 detail「缺口播音频」原样带出', async () => {
    const body = { detail: '缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置：POST /digital-human/aroll（image+audio+script_id）' }
    const { channel } = makeTable(null, { status: 400, body })
    const res = (await channel([{ scriptId: 'script_x', mode: 'preview' }])) as { status: number; detail: string }
    expect(res.status).toBe(400)
    expect(res.detail).toContain('缺口播音频')
  })
})

describe('server:arollGenerate 整条模式（契约②：人物图+整条口播+script_id → 切分派发）', () => {
  it('无 mode/arseq：走 multipartPost，不经 httpRequest（不碰 /scheduled/tasks）', async () => {
    const { channel, calls } = makeTable({})
    await channel([{ imagePath: 'C:/cache/p.png', audioPath: 'C:/cache/voice.wav', scriptId: 'script_x', mode: '' }])
    expect(calls).toHaveLength(0)
  })

  it('段任务不再经 /scheduled/tasks、不再出现旧 stage=aroll 口径', async () => {
    const { channel, calls } = makeTable({ task_id: 1 })
    await channel([{ scriptId: 'script_x', mode: 'segment', arseq: 1 }])
    expect(calls.some((c) => c.url === '/scheduled/tasks')).toBe(false)
    expect(calls.some((c) => String(c.opts.body).includes('stage'))).toBe(false)
  })
})
