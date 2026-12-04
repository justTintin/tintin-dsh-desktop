// ═══════════════════════════════════════════════════════════════
// copywritingMontageServerGen — 文案智剪分镜·服务端专用生成链
// （2026-12-04 用户裁决：「AI 生成分镜」主链切 POST /api/storyboard/generate——
//  服务端升级（双语结构化提示词 prompt_zh/en、prompt_struct、检索风格路融合）
//  只在该链产出；客户端 LLM 代理链（buildCopywritingStoryboardPrompt +
//  /llm/chat/completions）保留为调用方失败回退，实测其返回仅老 6 字段。
//  链路：POST generate（异步任务，实测返回 {task_id, poll, video_type}）
//    → GET /tasks/unified/{id} 轮询（mapTaskStatus 口径同仿视频 Part1）
//    → result.script_id → GET scripts/{id}（data 包裹）→ normalizeShot
//    → fitShotDurationsToTotal（服务端无 voice_dur_sec 参数，时长对齐在客户端）。
//  实测（2026-12-04 script_50b98b4cd3b7）：7 镜 ~45s；audio=文案原文逐段切分；
//  脚本提交即落库——调用方回学 scriptId/topic 走「同 topic 覆盖更新」保脚本身份。
// ═══════════════════════════════════════════════════════════════
import { normalizeShot, ratioOfLayout, type StoryboardShot } from './opsStoryboardLogic'
import { fitShotDurationsToTotal } from './copywritingMontageStep2ConcatLogic'
import { extractTaskObj, mapTaskStatus } from './copywritingMontageCommonLogic'
import { getTintin } from './useSettingsConfig'
import { API_PATHS } from '@/types/server-api'
import { clientError, clientWarn } from '../utils/clientLog'

const TAG = 'copywriting-montage'

/** 提交 60s / 轮询间隔 3s / 总预算 300s（对齐 LLM 链超时口径；实测 7 镜 ~45s） */
const SUBMIT_TIMEOUT_MS = 60_000
const POLL_INTERVAL_MS = 3_000
const GEN_TOTAL_TIMEOUT_MS = 300_000

export interface ServerGenProduct {
  brand?: string
  model?: string
  category?: string
  name?: string
}

export interface ServerGenOptions {
  /** tab.layout 口径（'vertical'|'horizontal'）→ 服务端 ratio 9:16/16:9（ratioOfLayout） */
  layout?: string
  /** 已克隆声音实测总时长（秒）：仅客户端时长拟合用（GenerateBody 无该参数） */
  voiceDurSec?: number
  /** 服务端脚本 topic（空=服务端默认 分镜生成_YYYYMMDD_HHMM） */
  topic?: string
  product?: ServerGenProduct
  /** 轮询间隔毫秒（测试用；默认 3s） */
  pollMs?: number
  /** 总预算毫秒（测试用；默认 300s） */
  timeoutMs?: number
}

export interface ServerGenResult {
  shots: StoryboardShot[]
  /** 服务端已落库脚本 id（tab 回学保脚本身份，里程碑保存「同 topic 覆盖更新」写回同一脚本） */
  scriptId: string
  /** 服务端脚本选题（tab.topic 空时回学） */
  topic: string
  /** 服务端建议视频类型（suggest-type 产物，如 product_showcase） */
  videoType: string
}

function productBody(p?: ServerGenProduct): Record<string, string> | null {
  const out = {
    brand: String(p?.brand || '').trim(),
    model: String(p?.model || '').trim(),
    category: String(p?.category || '').trim(),
    name: String(p?.name || '').trim(),
  }
  return Object.values(out).some(Boolean) ? out : null
}

/**
 * 服务端专用分镜生成（提交 → 轮询 → 拉脚本 → 归一 + 时长对齐）。
 * 失败一律抛可读错误，由调用方回退客户端 LLM 链（回退决策在调用方，本模块只如实报错）。
 */
export async function generateStoryboardViaServer(copy: string, opts: ServerGenOptions = {}): Promise<ServerGenResult> {
  const text = String(copy || '').trim()
  if (!text) throw new Error('口播文案为空，无法生成分镜。')
  const t = getTintin()
  if (!t?.server?.post || !t?.server?.get) throw new Error('服务端不可达（OFFLINE），请检查服务端连接。')

  // 1) 提交异步生成任务
  const body: Record<string, unknown> = { copy: text, ratio: ratioOfLayout(opts.layout) }
  const topic = String(opts.topic || '').trim()
  if (topic) body.topic = topic
  const product = productBody(opts.product)
  if (product) body.product = product
  const submit = await t.server.post(API_PATHS.storyboard.generate, body, undefined, SUBMIT_TIMEOUT_MS)
  if (submit === null || submit === undefined) throw new Error('服务端不可达（OFFLINE），生成任务未提交')
  if (typeof submit === 'object' && 'error' in (submit as Record<string, unknown>)) {
    throw new Error(String((submit as Record<string, unknown>).error || '生成任务提交失败'))
  }
  const wrap = (typeof submit === 'object' && (submit as Record<string, unknown>).data instanceof Object
    ? ((submit as Record<string, unknown>).data as Record<string, unknown>)
    : (submit as Record<string, unknown>))
  const taskId = String(wrap.task_id ?? '').trim()
  const videoType = String(wrap.video_type ?? '').trim()
  if (!taskId) {
    throw new Error(`生成任务提交成功但缺 task_id（实得字段：${Object.keys(wrap).join(',') || '空'}）`)
  }

  // 2) 轮询 /tasks/unified/{id}：running 继续；瞬时网络错误容忍（2026-11-29 实测 ECONNRESET
  //    事故口径），只在总预算耗尽时报错
  const pollMs = Math.max(200, Number(opts.pollMs) || POLL_INTERVAL_MS)
  // 预算下限 1s（防 0/负值；显式小预算仅测试用——生产调用不传走默认 300s）
  const budgetMs = Math.max(1_000, Number(opts.timeoutMs) || GEN_TOTAL_TIMEOUT_MS)
  const deadline = Date.now() + budgetMs
  let result: Record<string, unknown> | null = null
  let lastPollErr: unknown = null
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs))
    let resp: unknown
    try {
      resp = await t.server.get(API_PATHS.tasks.unifiedItem(taskId))
    } catch (e) {
      lastPollErr = e
      continue
    }
    const task = extractTaskObj(resp)
    const info = mapTaskStatus(task.status ?? task.state, task)
    if (info.phase === 'running') continue
    if (info.phase === 'failed') throw new Error(info.error || `服务端生成任务失败（task=${taskId}）`)
    result = (task.result ?? {}) as Record<string, unknown>
    break
  }
  if (!result) {
    const tail = lastPollErr ? `（末次轮询异常：${(lastPollErr as Error)?.message || lastPollErr}）` : ''
    throw new Error(`服务端生成超时（预算 ${Math.round(budgetMs / 1000)} 秒，task=${taskId}）${tail}`)
  }

  // 3) result.script_id → 拉脚本 → 归一 + 时长对齐
  const sid = String(result.script_id ?? '').trim()
  if (!sid) {
    throw new Error(`生成完成但 result 缺 script_id（实得字段：${Object.keys(result).join(',') || '空'}）`)
  }
  let scriptResp: unknown
  try {
    scriptResp = await t.server.get(API_PATHS.storyboard.scriptsItem(sid))
  } catch (e) {
    clientError(TAG, `服务端分镜脚本读取失败 script=${sid}`, e)
    throw new Error(`生成完成但脚本读取失败（script=${sid}）：${(e as Error)?.message || e}`)
  }
  const script = (scriptResp && typeof scriptResp === 'object' && (scriptResp as Record<string, unknown>).data instanceof Object
    ? (scriptResp as Record<string, unknown>).data
    : scriptResp) as Record<string, unknown>
  const rawShots = Array.isArray(script.shots) ? script.shots : []
  if (!rawShots.length) throw new Error(`服务端脚本无镜头（script=${sid}），请重试。`)
  const shots = rawShots.map((s, i) => normalizeShot(s, i + 1))
  const voiceDurSec = Math.max(0, Number(opts.voiceDurSec) || 0)
  const fitted = voiceDurSec > 0 ? fitShotDurationsToTotal(shots, voiceDurSec) : shots
  clientWarn(TAG, `服务端分镜生成完成 script=${sid} shots=${fitted.length}（含服务端双语提示词）`)
  return {
    shots: fitted,
    scriptId: sid,
    topic: String(script.topic ?? ''),
    videoType,
  }
}
