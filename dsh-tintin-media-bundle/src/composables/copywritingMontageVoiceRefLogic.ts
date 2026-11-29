// ═══════════════════════════════════════════════════════════════
// copywritingMontageVoiceRefLogic.ts — 文案混剪口播音频跨机同步·纯逻辑
// （2026-09-30 用户裁决 B：克隆产物 wav 上传服务端音频库，脚本载荷携带
//  audio id 引用，换机应用脚本后按 id 下载回填——机制对齐 09-29 A′ 素材绑定
//  clip_groups 的「保存附加字段 / 恢复按标识重建」双端模式。）
// 契约依据：
//   · 上传 POST /audio/library/upload（multipart file+category+tags），
//     category='口播' → 服务端归一「配音」池（四值枚举 配乐/音效/配音/其它，
//     别名表大小写不敏感、去括号容错——2026-09-30 服务端口径）
//   · 下载 GET /audio/library/{id}/file（audio/x-wav，404=不存在，已实测）
//   · 脚本根字段透传：detail.product 根字段回学同证（选择脚本带回产品上下文）
// 本文件不做任何 IPC / DOM 操作（铁律 6/7 分层）。
// ═══════════════════════════════════════════════════════════════

import { arollRefOf, type ArollProductRef } from './arollProductRefLogic'

/** 保存侧：脚本载荷根附加口播音频库引用。
 *  id 为空（未上传/上传失败）不附加任何字段——旧脚本形态保持逐字节不变；
 *  时长钳 0 并保留 3 位小数（服务端存数值，恢复侧据此回填 voiceDurSec）。 */
export function attachVoiceRef(
  payload: Record<string, unknown>,
  tab: { voiceAudioId?: unknown; voiceDurSec?: unknown },
): void {
  const id = String(tab?.voiceAudioId ?? '').trim()
  if (!id) return
  payload.voice_audio_id = id
  payload.voice_dur_sec = Math.max(0, Math.round((Number(tab?.voiceDurSec) || 0) * 1000) / 1000)
}

/** 恢复侧：脚本详情根提取口播引用。
 *  解包口径与 parseScriptDetail 同源：兼容 {script:{...}} 包裹 / 裸 dict；
 *  字段宽容取值（缺失/非法 → 空 id + 0 时长，调用方据此跳过恢复）。 */
export function voiceRefFromScriptDetail(data: unknown): { audioId: string; durSec: number } {
  if (!data || typeof data !== 'object') return { audioId: '', durSec: 0 }
  const raw = data as Record<string, unknown>
  const s = (raw.script && typeof raw.script === 'object' ? raw.script : raw) as Record<string, unknown>
  return {
    audioId: String(s.voice_audio_id ?? '').trim(),
    durSec: Math.max(0, Number(s.voice_dur_sec) || 0),
  }
}

/** 保存侧：脚本载荷根附加 A-Roll 整体轨素材引用（2026-11-28 停顿段整段制）。
 *  materialId 缺失（未生成）不附加任何字段——旧脚本形态保持逐字节不变。 */
export function attachArollTrack(
  payload: Record<string, unknown>,
  tab: { arollTrack?: { local?: unknown; taskId?: unknown; materialId?: unknown } },
): void {
  const mid = Number(tab?.arollTrack?.materialId)
  if (!Number.isFinite(mid) || mid <= 0) return
  payload.aroll_material_id = Math.trunc(mid)
  const tid = String(tab?.arollTrack?.taskId ?? '').trim()
  if (tid) payload.aroll_track_task_id = tid
}

/** 恢复侧：脚本详情根提取 A-Roll 整体轨引用（兼容 {script:{...}} 包裹 / 裸 dict）。
 *  无产物 → materialId=0 且 materialPath=''，调用方据此跳过恢复。
 *  来源次序：①服务端 aroll 块的整条产物（权威；2026-11-29 契约：生成的 A-roll 不入素材库，
 *  整条地址=aroll.material_path 相对路径，旧值 material://N / material_id 仍认）；
 *  ②aroll 块无产物时回落客户端随保存带回的根字段 aroll_material_id（2026-11-28 起，旧已入库
 *  A-roll）。实拍直绑（source=material）是用户自己的素材库视频，不属于本客户端生成的整体轨，
 *  不恢复。 */
export function arollTrackFromScriptDetail(data: unknown): ArollProductRef & { taskId: string } {
  const none = { materialId: 0, materialPath: '', taskId: '' }
  if (!data || typeof data !== 'object') return none
  const raw = data as Record<string, unknown>
  const s = (raw.script && typeof raw.script === 'object' ? raw.script : raw) as Record<string, unknown>
  const aroll = (s.aroll && typeof s.aroll === 'object' && !Array.isArray(s.aroll) ? s.aroll : {}) as Record<string, unknown>
  const blockRef = String(aroll.source ?? '') === 'material'
    ? { materialId: 0, materialPath: '' }
    : arollRefOf(aroll.material_id, aroll.material_path)
  const ref = blockRef.materialPath || blockRef.materialId > 0 ? blockRef : arollRefOf(s.aroll_material_id, '')
  return { ...ref, taskId: String(s.aroll_track_task_id ?? '').trim() }
}

// ── A-Roll 停顿段制·服务端契约纯逻辑（2026-11-28 契约对齐；依据=服务端
//    10.118.47.54:8000 openapi 实时文本 + 探针任务 2063-2065 实测）──────────

/** 服务端脚本详情 aroll.segments 归一段清单（探针实测字段：{index,start,end,status[,error]}，
 *  完成后逐段回写产物引用）。index=段序号 0-based，即段任务的 arseq。
 *  产物引用（2026-11-29 契约，1129 实测）：done 段 material_id 恒 null、material_path=
 *  /api/storyboard/scripts/{sid}/aroll/file/rhythmNN.mp4?v={hash8}、file=rhythmNN.mp4；
 *  2026-11-29 前已入库的旧段仍是 material_id（materialId 兜底认）。 */
export interface ServerArollSegment {
  arseq: number
  startSec: number
  endSec: number
  materialId: number
  materialPath: string
  file: string
  taskId: string
  status: string
  error: string
}
export function arollSegmentsFromScriptDetail(data: unknown): ServerArollSegment[] {
  if (!data || typeof data !== 'object') return []
  const raw = data as Record<string, unknown>
  const s = (raw.script && typeof raw.script === 'object' ? raw.script : raw) as Record<string, unknown>
  const aroll = (s.aroll && typeof s.aroll === 'object' ? s.aroll : null) as Record<string, unknown> | null
  const list = aroll && Array.isArray(aroll.segments) ? aroll.segments : []
  return list.map((x, i) => {
    const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const idx = Number(r.index)
    const st = Number(r.start)
    const en = Number(r.end)
    const ref = arollRefOf(r.material_id, r.material_path)
    return {
      arseq: Number.isInteger(idx) && idx >= 0 ? idx : i,
      startSec: Number.isFinite(st) && st > 0 ? st : 0,
      endSec: Number.isFinite(en) && en > 0 ? en : 0,
      materialId: ref.materialId,
      materialPath: ref.materialPath,
      file: String(r.file ?? '').trim(),
      taskId: String(r.task_id ?? '').trim(),
      status: String(r.status ?? ''),
      error: String(r.error ?? ''),
    }
  })
}

/** 段任务提交响应取任务号。独立逐段端点 POST /digital-human/aroll/segment 实测 202
 *  {task_id,poll,seq,script_id,mode}；旧 /scheduled/tasks 回 {id,…}（后补 task_id 双键）——
 *  id 优先、task_id 兜底。兼容宿主未拆的 {data:{…}} 信封（1128 事故：段分支曾把
 *  httpRequest 信封整包丢回，顶层无任何任务号键 →「提交响应缺 task_id」）。 */
export function taskIdOfSubmitResponse(res: unknown): string {
  const r = (res && typeof res === 'object' ? res : {}) as Record<string, unknown>
  const d = (r.data && typeof r.data === 'object' ? r.data : null) as Record<string, unknown> | null
  return String(r.id ?? r.task_id ?? d?.id ?? d?.task_id ?? '').trim()
}

/** 宿主通道错误对象归一（server:arollGenerate 非 2xx：{error,status?,detail?}）。
 *  detail 文案分流（服务端实测原文）：「缺口播音频」=服务端还没有这条口播（aroll.audio_id
 *  与脚本 voice_audio_id 皆无）→ 回落整条模式一次；「未切分」=脚本 aroll 块未经派发 → 需先
 *  整条模式切分派发。validation 错误的 detail 是数组，拼成一行文本。 */
export interface ArollChannelError {
  error: string
  status: number
  detailText: string
  noAudio: boolean
  notDispatched: boolean
}
export function arollChannelError(res: unknown): ArollChannelError | null {
  if (!res || typeof res !== 'object' || !('error' in (res as Record<string, unknown>))) return null
  const r = res as { error?: unknown; status?: unknown; detail?: unknown; message?: unknown }
  const detailText = Array.isArray(r.detail)
    ? r.detail.map((x) => (x && typeof x === 'object' ? String((x as { loc?: unknown; msg?: unknown }).msg ?? '') : String(x))).join('; ')
    : String(r.detail ?? '')
  const error = String(r.error || r.message || '未知错误')
  const text = `${error} ${detailText}`
  return {
    error,
    status: Number(r.status) || 0,
    detailText,
    noAudio: /缺口播音频|voice_audio_id/.test(text),
    notDispatched: /未切分|先提交一次 stage=aroll/.test(text),
  }
}

/** 干跑切分预览响应 → 段窗口（POST /digital-human/aroll/rhythm-preview 实测 200
 *  {script_id,audio_id,total,max_seg,windows:[{index,start,end,duration}],semantics:[…]}）。
 *  与切分派发同一算法同一数据源——preview 的 windows 就是提交后的 aroll.segments。 */
export function arollPreviewWindows(data: unknown): Array<{ arseq: number; startSec: number; endSec: number }> {
  if (!data || typeof data !== 'object') return []
  const raw = data as Record<string, unknown>
  const s = (raw.data && typeof raw.data === 'object' ? raw.data : raw) as Record<string, unknown>
  const list = Array.isArray(s.windows) ? s.windows : []
  return list.map((x, i) => {
    const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const idx = Number(r.index)
    const st = Number(r.start)
    const en = Number(r.end)
    return {
      arseq: Number.isInteger(idx) && idx >= 0 ? idx : i,
      startSec: Number.isFinite(st) && st >= 0 ? st : 0,
      endSec: Number.isFinite(en) && en > 0 ? en : 0,
    }
  })
}

/** 在途段任务索引：GET /scheduled/tasks?status=running|queued 的 items 里挑出本脚本的
 *  aroll_segment 任务（arseq → 任务号）。整条模式主任务完成后服务端自动排入全部段任务——
 *  探针实证对同段再提交会生成第二份，提交前先按它接入跟踪。 */
export function inflightArollSegTasks(list: unknown, scriptId: string, into = new Map<number, string>()): Map<number, string> {
  const items = Array.isArray(list) ? list : (list && typeof list === 'object' ? (list as { items?: unknown }).items : null)
  for (const it of (Array.isArray(items) ? items : [])) {
    const t = (it && typeof it === 'object' ? it : {}) as { id?: unknown; task_id?: unknown; params?: Record<string, unknown> }
    const p = t.params || {}
    if (String(p.stage) !== 'aroll_segment' || String(p.script_id) !== scriptId) continue
    const tid = String(t.id ?? t.task_id ?? '').trim()
    const seq = Number(p.arseq)
    if (tid && Number.isInteger(seq) && seq >= 0 && !into.has(seq)) into.set(seq, tid)
  }
  return into
}

/** 保存侧：带回服务端脚本现存的 A-Roll 块与口播引用（实测：脚本保存=整份覆盖，载荷缺
 *  aroll / voice_audio_id 即被清空——切分派发产出的 aroll.segments 会被客户端任意一次
 *  同步冲掉，逐段提交随即失败）。detail=保存前 GET /api/storyboard/scripts/{id} 原样；
 *  aroll 非空对象才附加（缺失/空对象=旧脚本形态逐字节不变）；voice_audio_id 仅当载荷
 *  未自带且服务端有值时带回。返回是否带回了 aroll 块。 */
export function attachServerAroll(payload: Record<string, unknown>, detail: unknown): boolean {
  if (!detail || typeof detail !== 'object') return false
  const raw = detail as Record<string, unknown>
  const s = (raw.script && typeof raw.script === 'object' ? raw.script : raw) as Record<string, unknown>
  let attached = false
  const aroll = s.aroll
  if (aroll && typeof aroll === 'object' && !Array.isArray(aroll) && Object.keys(aroll).length > 0) {
    payload.aroll = JSON.parse(JSON.stringify(aroll))
    attached = true
  }
  const vaid = Number(s.voice_audio_id) || 0
  if (vaid > 0 && payload.voice_audio_id === undefined) {
    payload.voice_audio_id = Math.trunc(vaid)
    if (!(Number(payload.voice_dur_sec) > 0)) payload.voice_dur_sec = Math.max(0, Number(s.voice_dur_sec) || 0)
  }
  return attached
}
