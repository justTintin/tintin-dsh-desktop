// test/tintin-voice-script-bind.test.ts — 克隆音频与脚本绑定（2026-11-29 服务端接口变更）
// 服务端：POST /indextts/tts 新增可选 script_id（三引擎通用）——传了且脚本存在 → 音频自动入库 +
// 回写脚本 voice_audio_id/voice_dur_sec；脚本不存在 → 404 生成前拒绝；不传 → 行为不变。
// 二进制响应里 audio_id 放在 X-Audio-Id 头。客户端不再调 /audio/library/upload 手工绑定。
// 本用例钉住客户端侧三件事：①任务带 scriptId 时请求体带 script_id ②按任务取脚本 id（多脚本批次
// 不串） ③X-Audio-Id 回传为 audioIds、绑定失败原文回传为 bindErrors。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { createChannelTable } from '../lib/channel-table.js'
import { isExpectedOfflineError } from 'dsh-tintin-shared/lib/server-proxy.js'

/** 44 字节最小 WAV 头 + 一点数据（repairWavBytes/wavBytesDuration 可容忍） */
function tinyWav(): Buffer {
  const data = Buffer.alloc(3200) // 0.1s @16kHz mono 16bit
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(16000, 24)
  h.writeUInt32LE(32000, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

type TtsCall = { body: Record<string, unknown> }
let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tintin-bind-')) })
afterEach(() => { try { rmSync(dir, { recursive: true, force: true }) } catch (_) { /* ignore */ } })

function makeVoiceTable(opts: { audioId?: string; bindError?: string } = {}) {
  const ttsCalls: TtsCall[] = []
  const httpRequest = async (method: string, url: string, o?: { body?: Record<string, unknown> }) => {
    if (url.includes('/indextts/tts')) {
      ttsCalls.push({ body: (o?.body ?? {}) as Record<string, unknown> })
      return {
        data: {}, status: 200,
        headers: {
          'content-type': 'audio/wav',
          ...(opts.audioId ? { 'x-audio-id': opts.audioId } : {}),
          ...(opts.bindError ? { 'x-audio-bind-error': opts.bindError } : {}),
        },
        raw: tinyWav(),
      }
    }
    // 字幕对齐（transcribeAlignedRows）：回空行 → 保留估算 timing，不触发重试
    return { data: { segments: [], cues: [] }, status: 200, headers: { 'content-type': 'application/json' }, raw: Buffer.from('{"segments":[],"cues":[]}') }
  }
  const noop = () => {}
  const table = createChannelTable({
    ctx: { logger: { info: noop, warn: noop, error: noop, debug: noop } }, config: {},
    httpRequest, getServerUrl: () => 'http://10.118.47.54:8000', getMachineId: async () => 'm',
    getBinDir: () => '', resolveBinary: (n: string) => n, resolveCacheDir: () => dir,
    ytdlpBin: 'yt-dlp', multipartPost: async () => ({}), audioMimeOf: () => 'audio/wav',
    isExpectedOfflineError,
    montageDeps: { httpRequest, isExpectedOfflineError, getServerUrl: () => 'http://10.118.47.54:8000', resolveCacheDir: () => dir },
    syncOpenfilmAssets: noop, mediaUnlocked: new Map(), MEDIA_UNLOCK_CAP: 256, VIDEO_MIME: {},
  }) as Record<string, (args: unknown[]) => Promise<unknown> | unknown>
  const clone = table['voice:cloneBatch'] as (args: unknown[]) => Promise<Record<string, unknown>>
  return { clone, ttsCalls }
}

describe('voice:cloneBatch · script_id 绑定（2026-11-29 服务端接口）', () => {
  // 本组三个用例走真实文件 I/O（临时目录 + wav 读写 + 克隆批处理），空闲时 ~0.5-1s；
  // 全量并发/机器高载下曾突破 vitest 默认 5s 误报超时（2026-12-08）——显式放宽到 20s。
  it('任务带 scriptId → 请求体带 script_id；X-Audio-Id 回传为 audioIds（逐条按 videoPath 归属，多脚本不串）', async () => {
    const { clone, ttsCalls } = makeVoiceTable({ audioId: '4242' })
    const refPath = join(dir, 'ref.wav')
    writeFileSync(refPath, tinyWav())
    const out1 = join(dir, 'a.wav')
    const out2 = join(dir, 'b.wav')
    const res = await clone([{
      tasks: [
        { rowIdx: 0, text: '第一段文案。', videoPath: out1, outWavPath: out1, scriptId: 'script_aaa' },
        { rowIdx: 1, text: '第二段文案。', videoPath: out2, outWavPath: out2, scriptId: 'script_bbb' },
      ],
      sampleId: 109, refAudioPath: refPath, engine: 'voxcpm',
    }])
    expect(ttsCalls).toHaveLength(2)
    expect(ttsCalls.map((c) => c.body.script_id)).toEqual(['script_aaa', 'script_bbb'])
    expect(res.audioIds).toEqual({ [out1]: 4242, [out2]: 4242 })
    expect(res.bindErrors).toEqual({})
    expect(res.results[out1]).toBe(out1)
  }, 20000)

  it('任务不带 scriptId → 请求体无 script_id（向后兼容，旧路径不受影响）', async () => {
    const { clone, ttsCalls } = makeVoiceTable()
    const refPath = join(dir, 'ref.wav')
    writeFileSync(refPath, tinyWav())
    const out = join(dir, 'c.wav')
    const res = await clone([{
      tasks: [{ rowIdx: 0, text: '无脚本绑定的文案。', videoPath: out, outWavPath: out }],
      sampleId: 0, refAudioPath: refPath,
    }])
    expect(ttsCalls).toHaveLength(1)
    expect('script_id' in ttsCalls[0]!.body).toBe(false)
    expect(res.audioIds).toEqual({})
  }, 20000)

  it('绑定失败（服务端 X-Audio-Bind-Error）→ 声音照常返回，bindErrors 带原文（不静默）', async () => {
    const { clone } = makeVoiceTable({ bindError: '入库失败：db locked' })
    const refPath = join(dir, 'ref.wav')
    writeFileSync(refPath, tinyWav())
    const out = join(dir, 'd.wav')
    const res = await clone([{
      tasks: [{ rowIdx: 0, text: '绑定失败也要给声音。', videoPath: out, outWavPath: out, scriptId: 'script_x' }],
      refAudioPath: refPath,
    }])
    expect(res.results[out]).toBe(out) // 声音照常返回
    expect(res.bindErrors).toEqual({ [out]: '入库失败：db locked' })
  }, 20000)
})

// ── 宿主接线源码契约（渲染层契约在 media-bundle 的 tintin-montage-voice-binding 用例）──
const voiceIpcSrc = readFileSync(new URL('../lib/montage/voice-ipc.js', import.meta.url), 'utf8')

describe('宿主接线契约（源码）', () => {
  it('script_id 进 TTS 请求体、audio_id 从 X-Audio-Id 头取；带 script_id 不走客户端分句（避免逐句入库覆盖）', () => {
    expect(voiceIpcSrc).toContain("const taskScriptId = String(t.scriptId || '').trim()")
    expect(voiceIpcSrc).toContain('script_id: taskScriptId')
    expect(voiceIpcSrc).toContain('x-audio-id')
    expect(voiceIpcSrc).toContain("const scriptBound = !!(extra && String(extra.script_id || '').trim())")
    expect(voiceIpcSrc).toContain('if (!scriptBound && (extra &&')
  })
})
