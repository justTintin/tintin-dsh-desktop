// test/tintin-montage-voice-binding.test.ts — 克隆声音与脚本绑定（渲染层契约）
// 2026-11-29 服务端接口变更：POST /indextts/tts 新增可选 script_id ——
//   传了且脚本存在 → 音频自动入库 + 回写脚本 voice_audio_id/voice_dur_sec；
//   脚本不存在 → 404 生成前拒绝；不传 → 行为不变。二进制响应里 audio_id 在 X-Audio-Id 头。
// 客户端因此：①克隆前先为标签建档 ②任务随带 scriptId ③从响应 audioIds 回写 voiceAudioId
// ④不再调 /audio/library/upload（原 uploadTabVoiceWav 已删除）。
// 本文件用源码契约钉住这些接线（克隆主流程依赖 IPC/文件系统，行为由宿主用例
// tintin-voice-script-bind 覆盖）。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const step3Src = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStep3Voice.ts', import.meta.url), 'utf8')
const syncSrc = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageVoiceSync.ts', import.meta.url), 'utf8')

describe('克隆声音与脚本绑定（渲染层接线）', () => {
  const cloneBody = (): string => {
    const from = step3Src.indexOf('async function cloneAllTabVoices')
    const to = step3Src.indexOf('async function retryFailedClones')
    expect(from).toBeGreaterThan(-1)
    expect(to).toBeGreaterThan(from)
    return step3Src.slice(from, to)
  }

  it('克隆前先为每个标签建档（服务端脚本不存在会 404 拒绝），建档失败点名并中止整批', () => {
    const body = cloneBody()
    const ensureAt = body.indexOf('await ensureTabScriptRecord(tab)')
    const batchAt = body.indexOf('voiceCloneBatch?.')
    expect(ensureAt).toBeGreaterThan(-1)
    expect(ensureAt).toBeLessThan(batchAt) // 建档必须先于提交
    expect(body).toContain('脚本建档失败')
    expect(body).toContain('已中止本次克隆')
  })

  it('任务随带 scriptId（宿主据此逐条填 script_id，多脚本批次不串）', () => {
    expect(cloneBody()).toContain("scriptId: String(tab.scriptId || '')")
  })

  it('audio_id 取自响应 audioIds 回写 tab.voiceAudioId；绑定失败原文可见', () => {
    const body = cloneBody()
    expect(body).toContain('res.audioIds?.[tk.videoPath]')
    expect(body).toContain('tab.voiceAudioId = aid')
    expect(body).toContain('res.bindErrors?.[tk.videoPath]')
    expect(body).toContain('声音已生成，但脚本绑定失败')
  })

  it('时长与既有分镜不一致（>0.5s）提示重生成分镜，但不阻断', () => {
    const body = cloneBody()
    expect(body).toContain('diff > 0.5')
    expect(body).toContain('声音时长与分镜不一致')
    expect(body).toContain('不阻断后续步骤')
  })

  it('不再手工上传音频库：uploadTabVoiceWav 已删除，克隆链不再调 audioLibraryUpload', () => {
    expect(syncSrc).not.toContain('export async function uploadTabVoiceWav') // 注释里保留迁移说明，只钉实现
    expect(syncSrc).not.toContain('audioLibraryUpload(')
    expect(step3Src).not.toContain('uploadTabVoiceWav(')
    expect(step3Src).not.toContain('uploadClonedVoicesThenSync')
  })
})
