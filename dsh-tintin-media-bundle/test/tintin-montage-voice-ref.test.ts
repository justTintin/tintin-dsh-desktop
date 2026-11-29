// test/tintin-montage-voice-ref.test.ts — 口播音频随脚本跨机同步·纯函数回归
// （2026-09-30 用户裁决 B：克隆 wav 上传音频库 category=口播→「配音」池，脚本根字段
//  voice_audio_id/voice_dur_sec 附加与恢复；本测试锁定附加条件与解包容错口径）
import { describe, expect, it } from 'vitest'
import {
  attachVoiceRef,
  voiceRefFromScriptDetail,
  arollSegmentsFromScriptDetail,
  arollTrackFromScriptDetail,
  taskIdOfSubmitResponse,
  inflightArollSegTasks,
  attachServerAroll,
  arollPreviewWindows,
  arollChannelError,
} from '../src/composables/copywritingMontageVoiceRefLogic'
// 编排壳（上传/下载 IPC 桥接）随本测试进入 typecheck 覆盖（6bc1c32 同模式）；
// 其行为依赖 window.tintin 运行时，不在此单测，由克隆→上传→应用脚本链路实测覆盖。
import '../src/composables/copywritingMontage/useCopywritingMontageVoiceSync'

describe('attachVoiceRef（保存侧：payload 根附加口播引用）', () => {
  it('id 非空附加 voice_audio_id/voice_dur_sec，时长钳 0 保留 3 位小数', () => {
    const p1: Record<string, unknown> = { topic: 't' }
    attachVoiceRef(p1, { voiceAudioId: '42', voiceDurSec: 12.34567 })
    expect(p1).toEqual({ topic: 't', voice_audio_id: '42', voice_dur_sec: 12.346 })

    const p2: Record<string, unknown> = {}
    attachVoiceRef(p2, { voiceAudioId: 7, voiceDurSec: -3 })
    expect(p2).toEqual({ voice_audio_id: '7', voice_dur_sec: 0 })
  })

  it('id 空/空白/缺失 → 不附加任何字段（旧脚本形态不变）', () => {
    for (const tab of [{ voiceAudioId: '', voiceDurSec: 9 }, { voiceAudioId: '  ' }, {}, undefined]) {
      const p: Record<string, unknown> = { topic: 't' }
      attachVoiceRef(p, tab as { voiceAudioId?: unknown })
      expect(p).toEqual({ topic: 't' })
    }
  })
})

describe('voiceRefFromScriptDetail（恢复侧：详情根提取，兼容 script 包裹）', () => {
  it('裸 dict 与 {script:{...}} 包裹同解；数值/字符串字段宽容取值', () => {
    const bare = { topic: 't', voice_audio_id: '42', voice_dur_sec: 8.5 }
    const wrapped = { script: { voice_audio_id: 42, voice_dur_sec: '7.25' } }
    expect(voiceRefFromScriptDetail(bare)).toEqual({ audioId: '42', durSec: 8.5 })
    expect(voiceRefFromScriptDetail(wrapped)).toEqual({ audioId: '42', durSec: 7.25 })
  })

  it('缺失/非法/非对象输入 → 空 id + 0 时长（调用方跳过恢复）', () => {
    expect(voiceRefFromScriptDetail({ topic: 't' })).toEqual({ audioId: '', durSec: 0 })
    expect(voiceRefFromScriptDetail({ voice_audio_id: '  ', voice_dur_sec: 'x' })).toEqual({ audioId: '', durSec: 0 })
    expect(voiceRefFromScriptDetail(null)).toEqual({ audioId: '', durSec: 0 })
    expect(voiceRefFromScriptDetail('str')).toEqual({ audioId: '', durSec: 0 })
  })
})

// ── A-Roll 停顿段制·服务端契约纯逻辑（2026-11-28 契约对齐；字段形态取自服务端
//    10.118.47.54:8000 探针任务 2063-2065 实测样本）──
describe('arollSegmentsFromScriptDetail（脚本详情 aroll.segments → 归一段清单）', () => {
  it('实测样本形态 {index,start,end,status}：arseq=index（0-based）、material_id/task_id/error 宽容提取', () => {
    // 探针 2063 切分派发后 + 段任务失败回写后的真实形态（字段逐字同服务端）
    const detail = {
      id: 'script_6415e49d567e', voice_audio_id: 5646,
      aroll: {
        mode: 'rhythm', error: null, source: 'digital_human', status: 'running', audio_id: 5646,
        segments: [
          { index: 0, start: 0, end: 9.9, status: 'failed', error: '数字人生成失败(段 0): RuntimeError: ...' },
          { index: 1, start: 9.9, end: 18.4, status: 'done', material_id: 811501, task_id: 2066 },
        ],
        image_path: '/srv/a.png', segment_count: 2,
      },
    }
    expect(arollSegmentsFromScriptDetail(detail)).toEqual([
      { arseq: 0, startSec: 0, endSec: 9.9, materialId: 0, materialPath: '', file: '', taskId: '', status: 'failed', error: '数字人生成失败(段 0): RuntimeError: ...' },
      { arseq: 1, startSec: 9.9, endSec: 18.4, materialId: 811501, materialPath: '', file: '', taskId: '2066', status: 'done', error: '' },
    ])
  })

  it('1129 实测（生成的 A-roll 不入素材库）：done 段 material_id=null + material_path 相对路径 + file；failed 段无产物键', () => {
    // 1129 只读探针 script_cb7acac9e73a（12 段里 2 段 done）——字段逐字同服务端。注意 done 段
    // 可残留上轮失败的 error 文本：产物有无只看引用，不按 error 判
    const detail = {
      id: 'script_cb7acac9e73a', voice_audio_id: 5649, voice_dur_sec: 151.04,
      aroll: {
        mode: 'rhythm', error: null, source: 'digital_human', status: 'running', audio_id: 5649, segment_count: 12,
        segments: [
          { index: 0, start: 0, end: 7.142, duration: 7.142, file: 'rhythm00.mp4', status: 'done', error: '数字人生成失败(段 0): RuntimeError: ...', material_id: null, material_path: '/api/storyboard/scripts/script_cb7acac9e73a/aroll/file/rhythm00.mp4?v=9018eb0e' },
          { index: 1, start: 7.142, end: 21.224, duration: 14.082, file: 'rhythm01.mp4', status: 'done', material_id: null, material_path: '/api/storyboard/scripts/script_cb7acac9e73a/aroll/file/rhythm01.mp4?v=30f94f4b' },
          { index: 2, start: 21.224, end: 40.55, status: 'failed', error: '数字人生成失败(段 2): RuntimeError: ...' },
        ],
      },
    }
    expect(arollSegmentsFromScriptDetail(detail)).toEqual([
      { arseq: 0, startSec: 0, endSec: 7.142, materialId: 0, materialPath: '/api/storyboard/scripts/script_cb7acac9e73a/aroll/file/rhythm00.mp4?v=9018eb0e', file: 'rhythm00.mp4', taskId: '', status: 'done', error: '数字人生成失败(段 0): RuntimeError: ...' },
      { arseq: 1, startSec: 7.142, endSec: 21.224, materialId: 0, materialPath: '/api/storyboard/scripts/script_cb7acac9e73a/aroll/file/rhythm01.mp4?v=30f94f4b', file: 'rhythm01.mp4', taskId: '', status: 'done', error: '' },
      { arseq: 2, startSec: 21.224, endSec: 40.55, materialId: 0, materialPath: '', file: '', taskId: '', status: 'failed', error: '数字人生成失败(段 2): RuntimeError: ...' },
    ])
  })

  it('缺 index 按位置补 0-based；{script:{...}} 包裹同解；无 aroll/segments/非法输入 → 空清单', () => {
    expect(arollSegmentsFromScriptDetail({ aroll: { segments: [{ start: 1, end: 3 }, { start: 3, end: 7 }] } }).map((x) => x.arseq)).toEqual([0, 1])
    expect(arollSegmentsFromScriptDetail({ script: { aroll: { segments: [{ index: 4, start: 0, end: 1 }] } } })[0]?.arseq).toBe(4)
    expect(arollSegmentsFromScriptDetail({ aroll: {} })).toEqual([])
    expect(arollSegmentsFromScriptDetail({})).toEqual([])
    expect(arollSegmentsFromScriptDetail(null)).toEqual([])
    expect(arollSegmentsFromScriptDetail({ error: 'HTTP 404' })).toEqual([])
  })
})

describe('arollTrackFromScriptDetail（恢复侧：整条产物引用——1129 起生成的 A-roll 不入素材库）', () => {
  it('服务端 aroll 块（权威，优先）：生成的整条=material_path 相对路径原样带回，material_id 恒 null → 0', () => {
    expect(arollTrackFromScriptDetail({ aroll_material_id: 811493, aroll: { source: 'digital_human', status: 'done', material_id: null, material_path: '/api/storyboard/scripts/script_x/aroll/file/full.mp4?v=abcd1234' } }))
      .toEqual({ materialId: 0, materialPath: '/api/storyboard/scripts/script_x/aroll/file/full.mp4?v=abcd1234', taskId: '' })
  })
  it('旧已入库 A-roll：aroll.material_id / material://N 归一为素材库 id（/material/serve 取回口径不变）', () => {
    expect(arollTrackFromScriptDetail({ aroll: { source: 'digital_human', material_id: 811493 } })).toEqual({ materialId: 811493, materialPath: '', taskId: '' })
    expect(arollTrackFromScriptDetail({ script: { aroll: { mode: 'rhythm', material_path: 'material://811494' } } })).toEqual({ materialId: 811494, materialPath: '', taskId: '' })
  })
  it('aroll 块无产物时回落客户端根字段 aroll_material_id / aroll_track_task_id（1128 起口径不变）', () => {
    expect(arollTrackFromScriptDetail({ aroll_material_id: 811493, aroll_track_task_id: '2063', aroll: { mode: 'per_shot', status: 'done' } }))
      .toEqual({ materialId: 811493, materialPath: '', taskId: '2063' })
  })
  it('实拍直绑 source=material 是用户素材库视频，不当作整体轨恢复；无产物/非法输入 → 空', () => {
    expect(arollTrackFromScriptDetail({ aroll: { source: 'material', material_id: 555, material_path: 'material://555' } })).toEqual({ materialId: 0, materialPath: '', taskId: '' })
    expect(arollTrackFromScriptDetail({ aroll: { source: 'digital_human', status: 'running' } })).toEqual({ materialId: 0, materialPath: '', taskId: '' })
    expect(arollTrackFromScriptDetail({})).toEqual({ materialId: 0, materialPath: '', taskId: '' })
    expect(arollTrackFromScriptDetail(null)).toEqual({ materialId: 0, materialPath: '', taskId: '' })
  })
})

describe('taskIdOfSubmitResponse（段任务提交响应取任务号——契约③）', () => {
  it('独立逐段端点实测 202 {task_id,poll,seq,script_id,mode} → 取 task_id；旧 /scheduled/tasks 键 id 也认', () => {
    expect(taskIdOfSubmitResponse({ task_id: 2064, poll: '/tasks/unified/2064', seq: 0, script_id: 'script_x', mode: 'arseq' })).toBe('2064')
    expect(taskIdOfSubmitResponse({ id: 2065, status: 'queued', queue_position: 1 })).toBe('2065')
  })
  it('兼容宿主未拆的 {data:{…}} 信封（1128 事故：信封整包丢回 → 顶层无任务号键 →「缺 task_id」）', () => {
    expect(taskIdOfSubmitResponse({ data: { task_id: 2064, poll: '/tasks/unified/2064' }, status: 202, headers: {}, raw: {} })).toBe('2064')
    expect(taskIdOfSubmitResponse({ data: { id: 7 }, status: 200 })).toBe('7')
  })
  it('id 优先于 task_id；两者皆无（含信封内也无）→ 空（调用方报「缺任务号」）；非法输入 → 空', () => {
    expect(taskIdOfSubmitResponse({ id: 7, task_id: 8 })).toBe('7')
    expect(taskIdOfSubmitResponse({ status: 'queued' })).toBe('')
    expect(taskIdOfSubmitResponse({ data: { status: 'queued' }, status: 200 })).toBe('')
    expect(taskIdOfSubmitResponse(null)).toBe('')
    expect(taskIdOfSubmitResponse('x')).toBe('')
  })
})

describe('arollPreviewWindows（干跑切分预览响应 → 段窗口——契约①）', () => {
  it('探针实测形态（script_54662d5ec44c）：windows[{index,start,end,duration}] → arseq=index（0-based）', () => {
    const res = {
      script_id: 'script_54662d5ec44c', audio_id: 5631, total: 3, max_seg: 20,
      windows: [
        { index: 0, start: 0, end: 19.958, duration: 19.958 },
        { index: 1, start: 19.958, end: 38.083, duration: 18.125 },
        { index: 2, start: 38.083, end: 55.214, duration: 17.131 },
      ],
      semantics: [{ time: 2.007, score: 2 }, { time: 7.966, score: 2 }],
    }
    expect(arollPreviewWindows(res)).toEqual([
      { arseq: 0, startSec: 0, endSec: 19.958 },
      { arseq: 1, startSec: 19.958, endSec: 38.083 },
      { arseq: 2, startSec: 38.083, endSec: 55.214 },
    ])
  })

  it('缺 index 按位置补；{data:{…}} 信封同解；无 windows/非法输入 → 空', () => {
    expect(arollPreviewWindows({ windows: [{ start: 1, end: 3 }, { start: 3, end: 7 }] }).map((x) => x.arseq)).toEqual([0, 1])
    expect(arollPreviewWindows({ data: { windows: [{ index: 4, start: 0, end: 1 }] } })[0]?.arseq).toBe(4)
    expect(arollPreviewWindows({ total: 0, windows: [] })).toEqual([])
    expect(arollPreviewWindows(null)).toEqual([])
    expect(arollPreviewWindows({ error: 'HTTP 400' })).toEqual([])
  })
})

describe('arollChannelError（宿主通道错误归一——按服务端 detail 原文分流）', () => {
  it('「缺口播音频」=服务端还没有这条口播（预览回落整条模式的判据）', () => {
    const e = arollChannelError({ error: 'HTTP 400：{"detail":"缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置：POST /digital-human/aroll（image+audio+script_id）"}', status: 400, detail: '缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置：POST /digital-human/aroll（image+audio+script_id）' })
    expect(e).toMatchObject({ status: 400, noAudio: true, notDispatched: false })
    expect(e?.detailText).toContain('缺口播音频')
  })
  it('「未切分」=脚本 aroll 块未经派发（提示重新提交触发重派发的判据）', () => {
    const e = arollChannelError({ error: 'HTTP 400：{"detail":"脚本 aroll 块未切分（mode≠rhythm）——先提交一次 stage=aroll（整条模式）切分派发"}', status: 400 })
    expect(e).toMatchObject({ status: 400, noAudio: false, notDispatched: true })
  })
  it('validation 错误 detail 为数组 → 拼成一行；非错误对象 → null；无 detail → 空串', () => {
    const e = arollChannelError({ error: 'HTTP 422：…', status: 422, detail: [{ type: 'missing', loc: ['body', 'arseq'], msg: 'Field required', input: null }] })
    expect(e?.detailText).toBe('Field required')
    expect(arollChannelError({ task_id: 1 })).toBeNull()
    expect(arollChannelError(null)).toBeNull()
    expect(arollChannelError({ error: '服务端不可达' })).toMatchObject({ status: 0, detailText: '', noAudio: false, notDispatched: false })
  })
})

describe('inflightArollSegTasks（在途段任务索引——整条模式主任务后服务端自动排入，防同段重复提交）', () => {
  const scriptId = 'script_756b12954078'
  it('只认本脚本的 aroll_segment 任务（arseq → 任务号），裸数组与 {items} 同解，可跨状态合并', () => {
    const running = { items: [
      { id: 2064, status: 'running', params: { arseq: 0, stage: 'aroll_segment', script_id: scriptId } },
      { id: 2063, status: 'running', params: { stage: 'aroll', script_id: scriptId } }, // 主任务不算段任务
      { id: 2055, status: 'running', params: { arseq: 0, stage: 'aroll_segment', script_id: 'script_39c20c10504c' } }, // 别的脚本
    ] }
    const m = inflightArollSegTasks(running, scriptId)
    expect([...m]).toEqual([[0, '2064']])
    const queued = [{ id: 2066, params: { arseq: 3, stage: 'aroll_segment', script_id: scriptId } }]
    expect([...inflightArollSegTasks(queued, scriptId, m)]).toEqual([[0, '2064'], [3, '2066']])
  })

  it('arseq=0 是合法键（0-based）；非法输入/无 items → 不新增', () => {
    expect([...inflightArollSegTasks(null, scriptId)]).toEqual([])
    expect([...inflightArollSegTasks({ items: 'x' }, scriptId)]).toEqual([])
    expect([...inflightArollSegTasks({ items: [{ id: 1, params: { arseq: -1, stage: 'aroll_segment', script_id: scriptId } }] }, scriptId)]).toEqual([])
  })
})

describe('attachServerAroll（保存侧带回服务端现存 aroll 块——防整份覆盖清空）', () => {
  // 探针实证（script_6415e49d567e）：不带 aroll 保存 → aroll={}、voice_audio_id=0；带回 → 完整保留
  const detail = { id: 'script_x', voice_audio_id: 5646, voice_dur_sec: 0, aroll: { mode: 'rhythm', source: 'digital_human', audio_id: 5646, segments: [{ index: 0, start: 0, end: 9.9, status: 'pending' }], image_path: '/srv/a.png' } }

  it('服务端 aroll 非空 → 原样带入载荷（深拷贝，不与 detail 共享引用）；载荷无口播引用时带回服务端的', () => {
    const payload: Record<string, unknown> = { topic: 't', shots: [] }
    expect(attachServerAroll(payload, detail)).toBe(true)
    expect(payload.aroll).toEqual(detail.aroll)
    expect(payload.aroll).not.toBe(detail.aroll)
    expect(payload.voice_audio_id).toBe(5646)
    expect(payload.voice_dur_sec).toBe(0)
  })

  it('载荷已自带口播引用（tab 克隆产物）时不覆盖；{script:{...}} 包裹同解', () => {
    const payload: Record<string, unknown> = { voice_audio_id: '42', voice_dur_sec: 12.5 }
    attachServerAroll(payload, { script: detail })
    expect(payload.voice_audio_id).toBe('42')
    expect(payload.voice_dur_sec).toBe(12.5)
    expect((payload.aroll as { segments: unknown[] }).segments).toHaveLength(1)
  })

  it('服务端 aroll 缺失/空对象 → 不附加（旧脚本形态逐字节不变）；非法输入 → false', () => {
    for (const d of [{ id: 's', aroll: {} }, { id: 's' }, null, 'x', { aroll: [] }]) {
      const payload: Record<string, unknown> = { topic: 't' }
      expect(attachServerAroll(payload, d)).toBe(false)
      expect(payload).toEqual({ topic: 't' })
    }
  })
})
