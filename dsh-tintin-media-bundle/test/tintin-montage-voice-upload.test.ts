// test/tintin-montage-voice-upload.test.ts — 克隆收尾不占按钮·回归
// （2026-11-29 用户报障「声音克隆已经完成了，但按钮上的进度还在处理」）
// 实测样本（1129 批次「261129-1340 目前全球AI领域」，本机 tintin-workspace/copy-montage/voice）：
// wav 13:46:05 落盘 → .aligned.srt 13:47:11 才回（主进程 whisperx 字幕对齐，批次调用在此期间
// 不返回）→ 批次返回后渲染层又在忙态内串行 await 口播上传音频库（120s 超时）才释放 voiceBusy
// ——全程状态行停在「正在克隆声音 1/1（100%）」、按钮转圈。
// 三条回归：① 状态行两态文案（纯函数 cloneStatusLineOf）；② 批次返回即释放忙态、上传转后台
// 且先于脚本同步（源码契约，同 tintin-media-render-smoke.test.ts 保存路径契约模式）；③ 后台
// 上传按定格产物上传、tab 已换口播时旧产物库 id 不回写（window.tintin 桩，同
// tintin-server-task.test.ts 模式）。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { cloneStatusLineOf } from '../src/composables/copywritingMontageStep3VoiceLogic'
import { uploadTabVoiceWav } from '../src/composables/copywritingMontage/useCopywritingMontageVoiceSync'

describe('cloneStatusLineOf（克隆状态行两态）', () => {
  const names = ['261129-1340 目前全球AI领域']
  it('合成中：原口径不变（已完成数 + 进行到哪个 + 百分比）', () => {
    expect(cloneStatusLineOf(names, 0, 1, 37, false)).toBe('正在克隆声音 0/1：第 1/1 个「261129-1340 目前全球AI领域」（37%）')
    expect(cloneStatusLineOf(['甲', '乙', '丙'], 1, 3, 33, false)).toBe('正在克隆声音 1/3：第 2/3 个「乙」（33%）')
  })
  it('对齐中（全部 wav 已落盘、批次未返回）：改述为对齐阶段并点名末条', () => {
    expect(cloneStatusLineOf(names, 1, 1, 100, true)).toBe('声音已生成 1/1，正在对齐字幕：第 1/1 个「261129-1340 目前全球AI领域」…')
    expect(cloneStatusLineOf(['甲', '乙'], 2, 2, 100, true)).toBe('声音已生成 2/2，正在对齐字幕：第 2/2 个「乙」…')
  })
  it('空队列 / total=0 → 空串（不炸）', () => {
    expect(cloneStatusLineOf([], 0, 0, 0, true)).toBe('')
    expect(cloneStatusLineOf(names, 0, 0, 0, false)).toBe('')
  })
})

// ── 源码契约：忙态窗口止于批次调用返回；上传+同步走后台链且次序不变 ──
const step3VoiceSrc = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStep3Voice.ts', import.meta.url), 'utf8')
describe('cloneAllTabVoices 忙态口径（源码契约）', () => {
  const fnBody = (startMarker: string, endMarker: string): string => {
    const from = step3VoiceSrc.indexOf(startMarker)
    const to = step3VoiceSrc.indexOf(endMarker, from + 1)
    expect(from).toBeGreaterThan(-1)
    expect(to).toBeGreaterThan(from)
    return step3VoiceSrc.slice(from, to)
  }
  it('忙态窗口=批次调用返回即止：窗口内不再 await 上传/同步（转后台链）', () => {
    const body = fnBody('async function cloneAllTabVoices', '/** 克隆收尾后台链')
    const batchAt = body.indexOf('window.tintin?.server?.voiceCloneBatch?.(')
    const releaseAt = body.indexOf('voiceBusy.value = false')
    expect(batchAt).toBeGreaterThan(-1)
    expect(releaseAt).toBeGreaterThan(batchAt)
    const busyWindow = body.slice(batchAt, releaseAt)
    expect(busyWindow).not.toMatch(/await uploadTabVoiceWav\(/)
    expect(busyWindow).not.toMatch(/await syncStoryboardsToServer\(/)
    expect(busyWindow).toContain('void uploadClonedVoicesThenSync(')
  })
  it('后台链次序不变：上传先于脚本同步（同轮携带 voiceAudioId）', () => {
    const body = fnBody('async function uploadClonedVoicesThenSync', '/** 只重试上一轮失败的 tab')
    const uploadAt = body.indexOf('await uploadTabVoiceWav(tab, it.wav)')
    expect(uploadAt).toBeGreaterThan(-1)
    expect(uploadAt).toBeLessThan(body.indexOf('await syncStoryboardsToServer()'))
  })
  it('轮询判定全部 wav 落盘 → 对齐阶段标记置位（状态行改述的事实来源）', () => {
    const body = fnBody('async function cloneAllTabVoices', '/** 克隆收尾后台链')
    expect(body).toMatch(/if \(k >= tasks\.length\) \{[^}]*clonePostProcessing\.value = true/)
  })
})

// ── 后台上传：按定格产物上传；tab 已换口播时旧产物库 id 不回写 ──
type UploadPayload = { filePath: string }
function stubUpload(handler: (p: UploadPayload) => Promise<unknown>): void {
  ;(globalThis as unknown as { window: unknown }).window = {
    tintin: { server: { audioLibraryUpload: handler } },
  }
}
afterEach(() => { delete (globalThis as unknown as { window?: unknown }).window })

const makeTab = (voiceWav: string) => ({ id: 't1', scriptId: 's1', voiceWav, voiceDurSec: 151, voiceAudioId: '' })

describe('uploadTabVoiceWav（克隆收尾后台·按定格产物上传）', () => {
  it('按调用方定格的 wav 路径上传，成功回写 voiceAudioId', async () => {
    const calls: string[] = []
    stubUpload(async (p) => { calls.push(p.filePath); return { id: 42 } })
    const tab = makeTab('C:/cache/old.wav')
    await uploadTabVoiceWav(tab, 'C:/cache/old.wav')
    expect(calls).toEqual(['C:/cache/old.wav'])
    expect(tab.voiceAudioId).toBe('42')
  })
  it('上传期间 tab 已重新克隆换产物：旧产物的库 id 不回写', async () => {
    let release: (v: unknown) => void = () => {}
    const calls: string[] = []
    stubUpload((p) => { calls.push(p.filePath); return new Promise((r) => { release = r }) })
    const tab = makeTab('C:/cache/old.wav')
    const pending = uploadTabVoiceWav(tab, 'C:/cache/old.wav')
    tab.voiceWav = 'C:/cache/new.wav' // 后台上传期间用户重新克隆
    release({ id: 42 })
    await pending
    expect(calls).toEqual(['C:/cache/old.wav'])
    expect(tab.voiceAudioId).toBe('')
  })
  it('缺省上传 tab 当前口播；无口播不发起上传', async () => {
    const calls: string[] = []
    stubUpload(async (p) => { calls.push(p.filePath); return { id: 7 } })
    const tab = makeTab('C:/cache/cur.wav')
    await uploadTabVoiceWav(tab)
    expect(calls).toEqual(['C:/cache/cur.wav'])
    expect(tab.voiceAudioId).toBe('7')
    await uploadTabVoiceWav(makeTab(''))
    expect(calls).toEqual(['C:/cache/cur.wav'])
  })
  it('上传失败 best-effort：不抛出、不回写', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubUpload(async () => ({ error: 'boom' }))
    const tab = makeTab('C:/cache/old.wav')
    await expect(uploadTabVoiceWav(tab, 'C:/cache/old.wav')).resolves.toBeUndefined()
    expect(tab.voiceAudioId).toBe('')
    errSpy.mockRestore()
  })
})
