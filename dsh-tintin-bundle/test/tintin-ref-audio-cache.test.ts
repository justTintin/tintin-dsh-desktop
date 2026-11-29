// test/tintin-ref-audio-cache.test.ts — 参考声音样本缓存/下载回归
// （2026-11-29 用户报障「批量克隆失败 Request timeout」：宿主日志
//  `http ✗ GET https://tintinai.tocmcc.cn/voice/samples/109/audio Request timeout`
//  → voice:cloneBatch 整批失败，TTS 一段都没开始。旧实现每批重下、固定 30s 超时、无重试。
//  本用例钉死：一次下载成功即本地缓存（后续批次零请求）、瞬态失败重试、彻底失败给可行动文案。）
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRefAudioCache } from '../lib/montage/voice-ipc.js'

type Call = { method: string; url: string; timeout?: number }

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tintin-refcache-')) })
afterEach(() => { try { rmSync(dir, { recursive: true, force: true }) } catch (_) { /* ignore */ } })

/** httpRequest 桩：按脚本序列返回/抛错；2xx 回真实信封 {data,status,headers,raw} */
function makeCache(script: Array<{ raw?: Buffer; err?: Error }>, opts: { serverUrl?: string } = {}) {
  const calls: Call[] = []
  const queue = [...script]
  const httpRequest = async (method: string, url: string, o?: { timeout?: number }) => {
    calls.push({ method, url, timeout: o?.timeout })
    const next = queue.shift() ?? { err: new Error('unexpected call') }
    if (next.err) throw next.err
    return { data: {}, status: 200, headers: {}, raw: next.raw ?? Buffer.alloc(0) }
  }
  const load = createRefAudioCache({
    httpRequest,
    resolveCacheDir: () => dir,
    getServerUrl: () => opts.serverUrl ?? 'http://10.118.47.54:8000',
    retryDelayMs: 0, // 测试不等退避
  })
  return { load, calls }
}

describe('参考声音样本缓存（一次下载长期复用）', () => {
  it('首次下载并落缓存；第二批同一样本零请求直接读盘（线路抖动不再阻断克隆）', async () => {
    const wav = Buffer.from('RIFF....WAVEfmt ', 'latin1')
    const { load, calls } = makeCache([{ raw: wav }])
    const first = await load({ refAudioUrl: '/voice/samples/109/audio', sampleId: 109 })
    expect(first).toBe(wav.toString('base64'))
    expect(calls).toEqual([{ method: 'GET', url: 'http://10.118.47.54:8000/voice/samples/109/audio', timeout: 120000 }])
    const second = await load({ refAudioUrl: '/voice/samples/109/audio', sampleId: 109 })
    expect(second).toBe(first)
    expect(calls).toHaveLength(1) // 缓存命中：不再请求
    expect(readFileSync(join(dir, 'ref_samples', 'sample_109.audio')).toString('latin1')).toBe(wav.toString('latin1'))
  })

  it('绝对地址原样使用；无 sampleId 时按 URL 分别缓存（不同样本不互相顶替）', async () => {
    const { load, calls } = makeCache([
      { raw: Buffer.from('aaa') },
      { raw: Buffer.from('bbb') },
    ])
    await load({ refAudioUrl: 'https://cdn.example.com/a.wav' })
    await load({ refAudioUrl: 'https://cdn.example.com/b.wav' })
    const again = await load({ refAudioUrl: 'https://cdn.example.com/a.wav' })
    expect(again).toBe(Buffer.from('aaa').toString('base64'))
    expect(calls.map((c) => c.url)).toEqual(['https://cdn.example.com/a.wav', 'https://cdn.example.com/b.wav'])
  })

  it('本地文件优先于缓存与网络（refAudioPath 存在即直读，零请求）', async () => {
    const { writeFileSync } = await import('node:fs')
    const local = join(dir, 'local.wav')
    writeFileSync(local, Buffer.from('LOCAL'))
    const { load, calls } = makeCache([])
    expect(await load({ refAudioPath: local, refAudioUrl: '/voice/samples/1/audio', sampleId: 1 })).toBe(Buffer.from('LOCAL').toString('base64'))
    expect(calls).toHaveLength(0)
  })

  it('瞬态失败重试（1129 实况 Request timeout/ECONNRESET）：第 3 次成功即返回并落缓存', async () => {
    const wav = Buffer.from('ok')
    const { load, calls } = makeCache([
      { err: new Error('Request timeout') },
      { err: new Error('read ECONNRESET') },
      { raw: wav },
    ])
    expect(await load({ refAudioUrl: '/voice/samples/7/audio', sampleId: 7 })).toBe(wav.toString('base64'))
    expect(calls).toHaveLength(3)
    expect(await load({ refAudioUrl: '/voice/samples/7/audio', sampleId: 7 })).toBe(wav.toString('base64'))
    expect(calls).toHaveLength(3) // 成功后缓存生效
  })

  it('三次全败：抛可行动文案（点名主机 + 指路改本工具服务设置/改用本地样本），不落空缓存', async () => {
    const { load, calls } = makeCache([
      { err: new Error('Request timeout') },
      { err: new Error('Request timeout') },
      { err: new Error('Request timeout') },
    ])
    const err = await load({ refAudioUrl: 'https://tintinai.tocmcc.cn/voice/samples/109/audio', sampleId: 109 })
      .then(() => null, (e: Error) => e)
    expect(err?.message).toMatch(/参考声音下载失败（tintinai\.tocmcc\.cn，已重试 3 次）/)
    expect(err?.message).toContain('服务设置')
    expect(err?.message).toContain('改用可直连的服务端地址')
    expect(err?.message).toContain('本地上传的音频样本')
    // 不硬编码任何具体地址（2026-11-29 用户纠正：媒体工具用本工具「服务设置」里的地址；全局地址只是留空兜底，
    // 不该被写进提示文案——实测 192.168.111.31:8000 不可达，写进去等于指错路）
    expect(err?.message).not.toMatch(/\d+\.\d+\.\d+\.\d+:\d+/)
    expect(calls).toHaveLength(3)
    // 失败后不留缓存：下一次仍会重新尝试（线路恢复即可继续）
    const retry = makeCache([{ raw: Buffer.from('ok') }])
    expect(await retry.load({ refAudioUrl: 'https://tintinai.tocmcc.cn/voice/samples/109/audio', sampleId: 109 })).toBe(Buffer.from('ok').toString('base64'))
  })

  it('空响应体视为失败并重试（不缓存空文件）；无参考来源返回 null（走服务端默认音色）', async () => {
    const { load, calls } = makeCache([{ raw: Buffer.alloc(0) }, { raw: Buffer.from('real') }])
    expect(await load({ refAudioUrl: '/voice/samples/3/audio', sampleId: 3 })).toBe(Buffer.from('real').toString('base64'))
    expect(calls).toHaveLength(2)
    const empty = makeCache([])
    expect(await empty.load({})).toBeNull()
    expect(empty.calls).toHaveLength(0)
  })
})
