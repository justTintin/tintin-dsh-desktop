// useShotMaterialGen — 文案混剪分镜「按轨道」素材生产：在线搜索/AI生成（2026-11-28 用户裁决：
// A-Roll 退役按镜制改整体停顿段制，生产机械移出本文件——本文件只余 AI生成/在线搜索两轨）。
// 用户裁决 2026-11-26（四源四轨）：不同视频源=不同轨道各一占位——素材绑定轨=clipGroups
// 既有，本文件生产的 AI生成/在线搜索产物写 shot.slots（不再塞绑定池）；
// 每镜至少一条轨道有内容才能合成（校验在合成侧 resolveShotTrack）。
// 2026-11-25 用户报障历史：逐镜独立状态（阶段/进度/耗时）——同镜同轨防重入，跨镜跨轨并行。
import { ref, computed, type Ref } from 'vue'
import { API_PATHS } from '../types/server-api'
import { joinPath } from './copywritingMontage/context'
import { readCacheDir } from './useSettingsConfig'
import { clientError } from '../utils/clientLog'
import { extractTaskObj, mapTaskStatus } from './copywritingMontageCommonLogic'
import { onlineKey, onlineSafeName, type OnlineItem } from './useOnlineStock'
import { buildMediaServeUrl } from './workbenchChatContext'
import { markedShotIdxs } from './copywritingMontageTrackLogic'
import { arollSegmentsFromScriptDetail, arollPreviewWindows, arollChannelError, inflightArollSegTasks, taskIdOfSubmitResponse, type ServerArollSegment } from './copywritingMontageVoiceRefLogic'
import { arollRefOf, arollProductUrl, arollProductError, arollLocalFileName, type ArollProductRef } from './arollProductRefLogic'
import type { ShotTrackSlots } from './opsStoryboardLogic'
import type { StoryboardShot } from './opsStoryboardLogic'
import type { StoryboardTab } from './copywritingMontage/useCopywritingMontageStoryboardTabs'

const POLL_INTERVAL = 3_000
/** 单镜任务等待上限（2026-11-27 用户裁决：数字人≈1 分钟生成 1 秒视频、AI 生成同口径；
 *  **按各自开跑起算**——queued 排队不计入窗口，不设整批预算） */
const SHOT_TASK_TIMEOUT = 15 * 60_000
/** 排队等待兜底帽（防服务端队列僵死导致客户端永挂；正常到不了——串行队列 41 镜
 *  最坏 ≈10 小时内。超帽判该镜失败并取消，可单独重试） */
const QUEUE_WAIT_CAP = 24 * 60 * 60_000

/** A-Roll 单段任务超时=固定 25 分钟（2026-11-29 用户裁决「再明确，每个任务的超时是 25 分钟，取到后就是
 *  下一个任务」；此前= max(15 分, 段时长 × 75 墙秒) 且另设「10 分钟无进度信号」判死——一并收敛为本条）。
 *  自任务开跑起算（queued 排队不计时）；到点=请求取消该段、判超时、转下一段。 */
export const AROLL_SEG_WINDOW_MS = 25 * 60_000

/** 段执行时间（秒；0=无执行时间：待生成/尚未开跑）。执行中=now − startedAt 实时值；已完成/失败=定格的
 *  elapsedSec。startedAt 与 25 分钟窗口同锚（首次观测到开跑的时刻），列表显示与超时口径一致。 */
export function arollSegElapsedSec(seg: { phase?: string; startedAt?: number; elapsedSec?: number }, nowMs: number): number {
  if (seg.phase === 'done' || seg.phase === 'failed') return Math.max(0, Math.round(Number(seg.elapsedSec) || 0))
  if (seg.phase !== 'generating' && seg.phase !== 'downloading') return 0
  const started = Number(seg.startedAt) || 0
  return started > 0 ? Math.max(0, Math.round(((Number(nowMs) || 0) - started) / 1000)) : 0
}

/** 统一任务状态查询瞬态失败（网络抖动/5xx）的退避上限——逐镜 AI 生成与 A-Roll 段/派发执行器共用。口径同
 *  useServerTask（2026-10-13 用户裁定「轮询遇 5xx/网络错误=瞬态，重试而非停在旧态」；1124 重构=1.5× 退避、
 *  不叠发）。2026-11-29 实测事故：第 5 段第 9 次 GET /tasks/unified/2090 碰上 ECONNRESET（宿主日志 18:21:03），
 *  旧实现这一次 await 直接把整个执行器打断——异常逃逸、忙态永不复位、按钮永转、此后再没收到请求。 */
export const POLL_BACKOFF_MAX_MS = 30_000

/** 取消服务端统一任务并回显结果（POST /tasks/batch_cancel，契约=task_ids 键，1127 探针实证）。
 *  2026-11-27 用户裁决「不允许客户端已失败而服务端还在烧」——服务端文生视全局在途闸 cap=1、段任务串行，残留
 *  任务会堵死后续队列（2026-11-29 用户再申诉「失败还不取消不会造成阻塞吗」：此前仅「停止/超时」两条路径取消，
 *  状态查询抛错、排队超时、未预期异常都只判失败不取消）。各执行器约定：凡未观测到服务端终态就失败/中断的，
 *  一律经此取消并回显——原先 void 吞掉一切，路由未部署/契约不符时「客户端已失败、服务端照烧」永不可见。 */
async function cancelServerTask(taskId: string): Promise<string> {
  try {
    const cr = await window.tintin.server.post<Record<string, unknown>>('/tasks/batch_cancel', { task_ids: [taskId] }, {}, 30_000)
    return cr && typeof cr === 'object' && cr.error ? `取消失败：${String(cr.error)}` : '已请求取消'
  } catch (e) { return `取消请求失败：${errMsg(e)}` }
}

export type ShotTrackKey = keyof ShotTrackSlots

/** 单轨任务状态（分镜卡该轨瓦片进度卡数据源） */
export interface ShotGenState {
  /** submitting=提交任务 / generating=服务端生成中 / downloading=下载产物 / searching=自动绑定镜头检索中 / done=完成 / failed=失败 */
  phase: 'submitting' | 'generating' | 'downloading' | 'searching' | 'done' | 'failed'
  /** 0-100 服务端任务进度；-1=服务端未报进度（动画条兜底） */
  progress: number
  taskId: string
  msg: string
  startedAt: number
  elapsedSec: number
}

function errMsg(e: unknown): string { return e instanceof Error ? e.message : String(e) }

const ACTIVE_PHASES: ReadonlySet<ShotGenState['phase']> = new Set(['submitting', 'generating', 'downloading', 'searching'])

export function useShotMaterialGen(deps: {
  imageDuration: Ref<number>
  splitsJobId: Ref<string>
  activeLayout: Ref<string>
  productBrief: Ref<unknown>
  /** 激活 tab 的分镜数组（轨道产物写 shot.slots；批量按 markAI 复选过滤） */
  activeShots: () => StoryboardShot[]
  /** 激活 tab（A-Roll 整体轨：脚本/口播门控取自它，产物写 tab.arollTrack） */
  activeTab: () => StoryboardTab | null
  /** A-Roll rhythm 预置：脚本根级 aroll 块先经脚本 POST 落库（worker 校验
   *  aroll.source ∈ digital_human|material，缺失即拒——探针任务 2045 实败实证）。
   *  实现在 Step3Voice（payload 构造与脚本同步同源），失败上抛=中断生成 */
  syncArollPreset: (imagePath: string) => Promise<void>
  /** 按需为脚本建档并回学 scriptId（2026-11-29 步骤重排）：声音克隆/A-Roll 前移到第 1 步后，
   *  标签通常还没有分镜、也就还没在服务端建档（脚本同步会跳过零镜 tab）。A-Roll 用到 scriptId
   *  时经此按需建档（零镜脚本，服务端 ScriptIn 仅必填 topic）；失败上抛=面板显示原文。 */
  ensureScriptId: (tab: StoryboardTab) => Promise<string>
  /** 服务端基址（自动绑定/素材库取用写 stock 轨时经 buildMediaServeUrl 拼整条父源 URL，
   *  数据层拼装、组件零 URL，IRON-06） */
  ensureServerUrl: () => Promise<string>
}) {
  const busy = ref(false)
  const msg = ref('')
  /** 分组消息（2026-11-26 用户裁决：每个分组进度/提示单独——A-Roll 组与 AI 生成组
   *  各自显示自己的消息，不再共用一条全局 msg 互相串台） */
  const groupMsgs = ref<{ ai: string }>({ ai: '' })
  /** 停止旗标（2026-11-27 用户裁决：生成按钮旁加停止按钮）——置位后由轮询相就地
   *  收割：AI 镜逐个向 /tasks/batch_cancel 请求取消统一任务；A-Roll 向
   *  /scheduled/tasks/{id}/cancel 取消（探针 2026-11-27 实证两端点均部署），
   *  已落地产物保留。预置回写相（syncArollPerShot，300s 上限）不可中断，旗标在
   *  其返回后的下一相生效。 */
  const stopFlags = ref<{ ai: boolean }>({ ai: false })
  /** 正在跑批的分组（2026-11-27 用户裁决：停止按钮只出现在跑批组的生成按钮旁，
   *  AI/A-Roll 两支各管各的——busy 是全组共位，不用它判显隐归属） */
  const activeGroup = ref<'' | 'ai'>('')
  function stopBatch(kind: 'ai'): void {
    if (!busy.value || activeGroup.value !== kind) return
    stopFlags.value[kind] = true
    setGroupMsg(kind, '正在停止…（取消未完成任务，已落地产物保留）')
  }
  function setGroupMsg(kind: 'ai', text: string): void {
    groupMsgs.value[kind] = text
    msg.value = text // 全局状态行（分镜脚本信息行）仍镜像最新一条
  }
  /** 逐镜逐轨状态表（key=`${shotIdx}:${track}`；done/failed 终态保留供瓦片回显） */
  const states = ref<Record<string, ShotGenState>>({})

  const keyOf = (idx: number, track: ShotTrackKey): string => `${idx}:${track}`

  function setState(k: string, patch: Partial<ShotGenState>): void {
    const prev = states.value[k]
    states.value[k] = {
      phase: patch.phase ?? prev?.phase ?? 'submitting',
      progress: patch.progress ?? prev?.progress ?? -1,
      taskId: patch.taskId ?? prev?.taskId ?? '',
      msg: patch.msg ?? prev?.msg ?? '',
      startedAt: patch.startedAt ?? prev?.startedAt ?? Date.now(),
      elapsedSec: patch.elapsedSec ?? prev?.elapsedSec ?? 0,
    }
  }
  /** 该镜该轨是否有进行中任务（瓦片按钮/进度卡的唯一判据） */
  function active(idx: number, track: ShotTrackKey): boolean {
    const s = states.value[keyOf(idx, track)]
    return !!s && ACTIVE_PHASES.has(s.phase)
  }
  function stateOf(idx: number, track: ShotTrackKey): ShotGenState | undefined { return states.value[keyOf(idx, track)] }
  /** 进度口径对齐 pollPhaseText：≤1 视为小数 ×100；>1 直接当百分数；缺失=-1 */
  function progressOf(task: Record<string, unknown> | undefined): number {
    const p = Number(task?.progress)
    if (!Number.isFinite(p) || p < 0) return -1
    return Math.min(100, Math.round(p <= 1 ? p * 100 : p))
  }

  /** 轨道产物写入（slots 按轨覆盖；undefined=清除该轨） */
  function setSlot(idx: number, track: ShotTrackKey, data: ShotTrackSlots[ShotTrackKey] | undefined): void {
    const shot = deps.activeShots()[idx]
    if (!shot) return
    const slots: ShotTrackSlots = { ...(shot.slots || {}) }
    if (data === undefined) delete slots[track]
    else (slots as Record<string, unknown>)[track] = data
    shot.slots = slots
  }

  /** 服务端镜头命中 / 素材库镜头项 → 写指定镜 stock 轨（整条父源 serve URL + 裁切范围，
   *  不入素材库、不下载；弹窗按 [startS,endS] 播放）。直接 mutate 传入 shot（可跨 tab，
   *  不受 activeShots 限），保留该镜其它轨既有 slots。URL 经数据层 buildMediaServeUrl（IRON-06）。
   *  素材库整条素材无 startS/endS → 只写 parentId（整条预览，不裁切）。 */
  async function bindStockShotSlot(shot: StoryboardShot, ref: { parentId: number; startS?: number; endS?: number }): Promise<void> {
    const serverUrl = await deps.ensureServerUrl()
    const url = buildMediaServeUrl(serverUrl, ref.parentId)
    const slots: ShotTrackSlots = { ...(shot.slots || {}) }
    slots.stock = { url, local: '', parentId: ref.parentId, startS: ref.startS, endS: ref.endS }
    shot.slots = slots
  }

  /** 自动绑定逐镜进度（§B）：将激活 tab 内第 idx 镜的 stock 轨置为「匹配中」（searching）
   *  或清除（clear，绑定命中/无命中后回落到瓦片视频或占位）。仅对激活 tab 有意义（状态
   *  表 key=`${idx}:stock` 以激活 tab 内序号为键）；跨 tab 镜不入瓦片进度。 */
  function markStockSearch(idx: number, phase: 'searching' | 'clear'): void {
    const k = keyOf(idx, 'stock')
    if (phase === 'clear') { if (states.value[k]?.phase === 'searching') delete states.value[k]; return }
    setState(k, { phase: 'searching', progress: -1, msg: '匹配中…' })
  }

  /** 批量进度汇总（组进度行数据源）：total=标记数，done=已有轨产物或终态 done；
   *  markAI 对应 slots.gen 键（2026-11-28 A-Roll 退役按镜制，仅 AI 组） */
  function batchProgressOf(mode: 'ai'): { total: number; done: number; failed: number; active: number } {
    const slotKey = 'gen' as ShotTrackKey
    const marked = 'markAI'
    const shots = deps.activeShots()
    let total = 0, done = 0, failed = 0, activeN = 0
    shots.forEach((s, i) => {
      if (!s[marked]) return
      total += 1
      if (s.slots?.[slotKey]?.local) { done += 1; return }
      const st = states.value[keyOf(i, slotKey)]
      if (st?.phase === 'done') done += 1
      else if (st?.phase === 'failed') failed += 1
      else if (st && ACTIVE_PHASES.has(st.phase)) activeN += 1
    })
    return { total, done, failed, active: activeN }
  }

  /** 在线搜索命中 → 下载到缓存 → 写搜索轨占位（2026-11-26 轨道裁决：不再入绑定池）。 */
  async function addOnline(idx: number, item: OnlineItem): Promise<boolean> {
    const url = String(item.url || '')
    if (!url) { msg.value = '素材地址缺失'; return false }
    const k = keyOf(idx, 'stock')
    if (active(idx, 'stock')) return false
    busy.value = true; msg.value = ''; activeGroup.value = '' // 下载无停止语义（2026-11-27）
    setState(k, { phase: 'downloading', progress: -1, msg: '正在下载在线素材…' })
    try {
      const dir = joinPath(await readCacheDir(), 'montage_cache', deps.splitsJobId.value || 'session', 'stock')
      const ext = item.type === 'image' ? '.jpg' : '.mp4'
      const local = joinPath(dir, `${onlineSafeName(item)}${ext}`)
      const res = await window.tintin.server.downloadResult(url, local)
      if (res === null) throw new Error('下载通道不可达')
      if (res && typeof res === 'object' && 'error' in res) throw new Error(String((res as { error: unknown }).error || '下载失败'))
      // onlineId 落槽（2026-12-06 逐镜去重）：单镜在线搜索时按它剔除其它镜已绑定素材
      setSlot(idx, 'stock', { url, local, onlineId: onlineKey(item) })
      msg.value = `已下载到第 ${idx + 1} 镜搜索轨。`
      setState(k, { phase: 'done', msg: '已下载' })
      return true
    } catch (e) {
      msg.value = `在线素材下载失败：${errMsg(e)}`
      setState(k, { phase: 'failed', msg: `下载失败：${errMsg(e)}` })
      return false
    } finally { busy.value = false }
  }
  /** Remotion 动效产物绑定（2026-12-06 用户裁决「生成默认绑定后勾选」）：服务端 /mg 产物
   *  下载落缓存 → 写该镜 remotion 轨（url+local+templateId/taskId/durSec）+ markRemotion
   *  勾选——第五轨参与合成/导出（resolveShotTrack 勾选优先级最高）；不写 stock 轨（不冲掉
   *  已绑定素材）。 */
  async function bindRemotionShotMaterial(idx: number, p: { url: string; templateId: string; taskId: string; durSec: number }): Promise<boolean> {
    const url = String(p.url || '')
    if (!url) { msg.value = '动效产物地址缺失'; return false }
    const k = keyOf(idx, 'remotion')
    if (active(idx, 'remotion')) return false
    busy.value = true; msg.value = ''
    setState(k, { phase: 'downloading', progress: -1, msg: '正在下载动效产物…' })
    try {
      const dir = joinPath(await readCacheDir(), 'montage_cache', deps.splitsJobId.value || 'session', 'remotion')
      const local = joinPath(dir, `remotion_${p.taskId || `${Date.now()}`}.mp4`)
      const res = await window.tintin.server.downloadResult(url, local)
      if (res === null) throw new Error('下载通道不可达')
      if (res && typeof res === 'object' && 'error' in res) throw new Error(String((res as { error: unknown }).error || '下载失败'))
      setSlot(idx, 'remotion', { url, local, templateId: p.templateId, taskId: p.taskId, durSec: p.durSec })
      const shot = deps.activeShots()[idx]
      if (shot) shot.markRemotion = true
      msg.value = `动效已绑定第 ${idx + 1} 镜 Remotion 轨。`
      setState(k, { phase: 'done', msg: '已绑定' })
      return true
    } catch (e) {
      msg.value = `动效产物下载失败：${errMsg(e)}`
      setState(k, { phase: 'failed', msg: `下载失败：${errMsg(e)}` })
      return false
    } finally { busy.value = false }
  }
  /** AI 生成轨（2026-11-26 轨道裁决：产物写 slots.gen，不再入绑定池）：分析镜头画面 →
   *  服务端生成视频 → 统一任务轮询 → 下载 → 写轨。 */
  async function generate(idx: number, shot: StoryboardShot): Promise<boolean> {
    const visual = String(shot.visual || '').trim()
    if (!visual) { setGroupMsg('ai', '该镜头没有画面描述，无法生成'); return false }
    const k = keyOf(idx, 'gen')
    if (active(idx, 'gen')) return false // 同镜同轨防重入
    setGroupMsg('ai', '')
    stopFlags.value.ai = false // 新任务起跑重置停止旗标（批量入口亦然，2026-11-27）
    const startedAt = Date.now()
    setState(k, { phase: 'submitting', progress: -1, msg: '正在提交生成任务…', startedAt, elapsedSec: 0 })
    // 服务端任务跟踪（2026-11-27 用户裁决「不允许客户端已失败而服务端还在烧」）：taskId=已提交的任务号；
    // serverSettled=已观测到服务端终态（失败/完成）或已请求取消——此后客户端再失败无需、也不会重复取消
    let taskId = ''
    let serverSettled = false
    const cancelNow = async (): Promise<string> => { serverSettled = true; return cancelServerTask(taskId) }
    try {
      // 产品简介只取字符串字段（2026-11-26 报障：[brief,...].join 把对象整体字符串化
      // 成「[object Object]」混进 prompt——字段口径对齐 productBriefOf）
      const brief = (deps.productBrief.value && typeof deps.productBrief.value === 'object'
        ? deps.productBrief.value : {}) as Record<string, unknown>
      const product = [brief.brand, brief.product || brief.category, brief.model]
        .map((x) => String(x ?? '').trim()).filter(Boolean).join(' / ')
      const prompt = [visual, product].filter(Boolean).join('；').slice(0, 2000)
      const duration = Math.max(1, Math.round(Number(shot.duration) || 3))
      const aspect = deps.activeLayout.value === 'horizontal' ? '16:9' : deps.activeLayout.value === 'vertical' ? '9:16' : '9:16'
      const submitted = await window.tintin.server.post<Record<string, unknown>>(
        API_PATHS.generate.video,
        { prompt, aspect, resolution: '720p', duration },
        {}, 30_000,
      )
      if (!submitted) throw new Error('服务端不可达')
      if (submitted.error) throw new Error(String(submitted.error))
      taskId = String(submitted.task_id ?? submitted.id ?? '')
      if (!taskId) throw new Error('生成响应缺 task_id')
      setState(k, { phase: 'generating', taskId, msg: 'AI 生成中…' })
      setGroupMsg('ai', `第 ${idx + 1} 镜已提交生成（${taskId}），等待完成…`)

      /** 每镜窗口锚点（2026-11-27 用户再裁决：15 分钟按**各自开跑**起算）——queued
       *  阶段随 tick 后移不计时（排队不吃生成窗口，同 A-Roll 口径），running 起锚定；
       *  排队兜底帽 24h（QUEUE_WAIT_CAP）防队列僵死永挂。2026-11-27 实测补：服务端
       *  文生视全局在途闸 cap=1（成功任务日志实证闸前等 610s、真实生成仅 ~3min），
       *  闸前等待期 status 不在 queued 词表 → 排队被计入窗口 → 并发提交成批误判
       *  超时。双保险=①批量改逐镜流水线（见 batchGenerateAI）②统一任务 log 末条
       *  含「在途闸等待」视同排队，窗口同步后移。 */
      let clockStart = Date.now()
      let aiQueuedAt = 0
      let gateWaitedSec = 0
      let lastRawStatus = ''
      let output = ''
      let stopped = false
      let pollDelay = POLL_INTERVAL
      let pollFailStreak = 0
      while (Date.now() - clockStart < SHOT_TASK_TIMEOUT) {
        await new Promise((r) => setTimeout(r, pollDelay))
        if (stopFlags.value.ai) { stopped = true; break }
        let node: unknown
        try {
          node = await window.tintin.server.tasksUnifiedItem(taskId)
        } catch (e) {
          // 状态查询失败≠任务失败（口径同 useServerTask 2026-10-13 用户裁定，同 A-Roll 段执行器）：网络抖动/5xx
          // 按瞬态 1.5× 退避重试——服务端任务仍在跑，恢复即续上；15 分钟窗口照常计时，到点仍走下方超时取消。
          // 4xx=任务确实没了，直接判失败（随后的 catch 会补一次取消确认）
          const em = errMsg(e)
          if (/HTTP\s+4\d\d/.test(em)) throw new Error(`状态查询失败：${em}`)
          pollFailStreak += 1
          pollDelay = Math.min(Math.max(Math.round(pollDelay * 1.5), POLL_INTERVAL), POLL_BACKOFF_MAX_MS)
          setState(k, { phase: 'generating', progress: -1, elapsedSec: Math.round((Date.now() - startedAt) / 1000), msg: `状态查询失败，正在重试（连续 ${pollFailStreak} 次）…` })
          continue
        }
        pollFailStreak = 0
        pollDelay = POLL_INTERVAL
        // 2026-11-26 报障「生成失败：null」：统一任务视图恒带 error 键（未失败=null）——
        // 键存在≠失败，必须判空值；否则 String(null)='null' 在首轮轮询就误抛
        const nodeErr = (node && typeof node === 'object' ? (node as { error?: unknown }).error : undefined)
        if (nodeErr !== null && nodeErr !== undefined && nodeErr !== '') { serverSettled = true; throw new Error(String(nodeErr)) }
        const task = extractTaskObj(node)
        const rawStatus = String(task?.status ?? task?.state ?? '').toLowerCase()
        lastRawStatus = rawStatus
        const phase = mapTaskStatus(task?.status ?? task?.state, task).phase
        // queued 看原始 status（mapTaskStatus 无 queued 映射，同 A-Roll 口径）
        const isQueued = rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'waiting'
        // 在途闸等待视同排队（实测兜底：闸前 status 不进 queued 词表；log 契约=服务端
        // 成功任务日志实证「在途闸等待: 引擎在途 1 个 job（cap=1）」）
        const recLog = (node as { log?: unknown } | null)?.log
        const lastLog = Array.isArray(recLog) && recLog.length ? String(recLog[recLog.length - 1]) : ''
        const gateWaiting = !isQueued && phase === 'running' && lastLog.includes('在途闸等待')
        if (isQueued || gateWaiting) {
          clockStart = Date.now() // 排队中：窗口起点随 tick 后移
          if (!aiQueuedAt) aiQueuedAt = Date.now()
          else if (Date.now() - aiQueuedAt >= QUEUE_WAIT_CAP) throw new Error('排队超时（24 小时未开跑，请检查服务端队列）')
          gateWaitedSec = Math.round((Date.now() - aiQueuedAt) / 1000)
          setState(k, { phase: 'generating', progress: -1, elapsedSec: Math.round((Date.now() - startedAt) / 1000), msg: gateWaiting && !isQueued ? '已提交，服务端在途闸排队…' : '已提交，等待服务端队列…' })
          continue
        }
        if (aiQueuedAt) { gateWaitedSec = Math.round((Date.now() - aiQueuedAt) / 1000); aiQueuedAt = 0 }
        setState(k, {
          phase: 'generating',
          progress: progressOf(task),
          elapsedSec: Math.round((Date.now() - startedAt) / 1000),
          msg: 'AI 生成中…',
        })
        if (phase === 'failed') { serverSettled = true; throw new Error(String(task?.error_message ?? task?.error ?? task?.last_message ?? '生成失败')) }
        if (phase === 'done') {
          serverSettled = true
          const result = (task?.result ?? {}) as Record<string, unknown>
          output = String(result.output_url ?? result.output_path ?? result.url ?? '')
          if (!output) throw new Error('生成完成但缺产物地址')
          break
        }
      }
      if (stopped) {
        const note = await cancelNow()
        setGroupMsg('ai', `第 ${idx + 1} 镜已停止（${note}）。`)
        setState(k, { phase: 'failed', msg: `已停止（${note}）`, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
        return false
      }
      if (!output) {
        // 客户端判超时必须同时取消服务端统一任务（2026-11-27 用户裁决：不允许
        // 客户端已失败而服务端还在烧小时级）
        const note = await cancelNow()
        const gateNote = gateWaitedSec ? `｜闸前排队约 ${gateWaitedSec}s` : ''
        // 末尾一直在查询失败=任务实际状态未知（可能仍在服务端跑）——如实说明，不断言已停
        const blind = pollFailStreak > 0 ? `｜末 ${pollFailStreak} 次状态查询失败，任务实际状态未知` : ''
        throw new Error(`生成超时（15 分钟/镜）${gateNote}${blind}｜末次观测 status=${lastRawStatus || '无'}；${note}`)
      }

      setState(k, { phase: 'downloading', progress: -1, msg: '生成完成，正在下载产物…', elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      const dir = joinPath(await readCacheDir(), 'montage_cache', deps.splitsJobId.value || 'session', 'generated')
      const local = joinPath(dir, `${taskId}.mp4`)
      const res = await window.tintin.server.downloadResult(output, local)
      if (res === null) throw new Error('产物下载通道不可达')
      if (res && typeof res === 'object' && 'error' in res) throw new Error(String((res as { error: unknown }).error || '产物下载失败'))
      setSlot(idx, 'gen', { local, taskId })
      setGroupMsg('ai', `第 ${idx + 1} 镜 AI 生成完成。`)
      setState(k, { phase: 'done', progress: 100, msg: '已生成', elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      return true
    } catch (e) {
      // 未观测到服务端终态就失败/中断——状态查询 4xx、排队超时、未预期异常等——必须取消服务端任务并回显
      // （2026-11-27 用户裁决「不允许客户端已失败而服务端还在烧」；此前这些路径只判失败不取消，
      // 文生视全局在途闸 cap=1 下残留任务直接堵死后续队列）
      let msg = errMsg(e)
      if (taskId && !serverSettled) msg = `${msg}｜已取消服务端任务（${await cancelNow()}）`
      setGroupMsg('ai', `生成失败：${msg}`)
      setState(k, { phase: 'failed', msg: `生成失败：${msg}`, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      return false
    }
  }

  /** 批量 AI 生成（2026-11-26 用户裁决：勾选 AI 生成的分镜逐个提交、进度就地）。
   *  2026-11-27 实测改串行流水线（推翻同日并行口径）：服务端文生视全局在途闸
   *  cap=1（成功任务日志实证闸前等 610s、真实生成仅 ~3min），原 Promise.all
   *  并发提交时后位镜闸前排队被计入 15 分钟窗口→成批误判超时（7 镜实况=1 成
   *  5 超时 1 进行中）；cap=1 下并发不损吞吐（同 A-Roll §8 互斥实测口径），
   *  前一镜终态后再提交下一镜，闸前等待≈0；停止=当前镜取消+不再提交后续
   *  （真·「停止队列里下面的任务」）。 */
  async function batchGenerateAI(): Promise<void> {
    const shots = deps.activeShots()
    const idxs = markedShotIdxs(shots, 'ai')
    if (!idxs.length) { setGroupMsg('ai', '没有勾选「AI生成」的分镜（或勾选分镜已全部有产物）。'); return }
    busy.value = true
    activeGroup.value = 'ai' // 停止按钮归属本组（2026-11-27 用户裁决）
    try {
      let ok = 0
      let stoppedEarly = false
      /** 中途取消勾选而未提交的镜数（2026-11-30 用户裁决：取消勾选只取消还没提交的任务） */
      let skipped = 0
      for (const i of idxs) {
        if (stopFlags.value.ai) { stoppedEarly = true; break }
        // 2026-11-30 用户报障「取消选择后仍按第一次选择的 3 个任务生成」：批量队列原为启动时快照，
        // 中途取消勾选不生效。现每步按实时勾选复核——已提交的镜不受影响（其勾选框在生成中禁用），
        // 尚未提交的被取消即跳过，右侧计数（batchProgressOf 实时按勾选统计）同步变小。
        const liveMarked = new Set(markedShotIdxs(deps.activeShots(), 'ai'))
        if (!liveMarked.has(i)) { skipped += 1; continue }
        if (await generate(i, deps.activeShots()[i] ?? shots[i]!)) ok += 1
      }
      const skipNote = skipped ? `（${skipped} 镜已取消勾选，未提交）` : ''
      // 停止收割后的批量结尾报「已停止」而非「完成 0/N」（2026-11-27 停止裁决）
      setGroupMsg('ai', (stoppedEarly || stopFlags.value.ai)
        ? `AI 批量已停止：成功 ${ok}/${idxs.length}${skipNote}。`
        : `AI 批量生成完成：成功 ${ok}/${idxs.length}${skipNote}。`)
    } finally { busy.value = false }
  }



  // ── A-Roll 停顿段制·服务端契约对齐（2026-11-28 两轮：用户转交服务端修复清单三点 →
  //    服务端接口修正①②③；实测 10.118.47.54:8000 openapi + 探针）。最终形态：
  //    ① 预览  POST /digital-human/aroll/rhythm-preview {script_id}：干跑切分，只切分不生成
  //             不写库，返回与派发同一算法同一数据源的真实段窗口（arseq=windows[].index，
  //             0-based）；前置=服务端已有这条口播（脚本 voice_audio_id 或 aroll.audio_id），
  //             没有则回落整条模式一次；
  //    ② 派发  POST /digital-human/aroll 整条模式（人物图+整条口播+script_id）：切分派发主
  //             任务（秒级，段任务随之自动入队）——这份口播已派发过则跳过；
  //    ③ 逐段  POST /digital-human/aroll/segment {script_id, arseq}：独立逐段端点（互斥豁免、
  //             重复提交幂等）→ 202 {task_id,poll,seq,script_id,mode} → completed →
  //             result.material_id 即该段素材。派发后服务端已自动排队的段先接入在途跟踪
  //             （同段不重复提交），已回写产物的段直接取回。
  //    此前「从改到分镜外就没成功过」的三类失败同源：宿主发 stage='aroll'（走成主任务分支→
  //    §8 互斥 409）、宿主把 httpRequest 信封整包丢回渲染层（顶层无任务号键→「缺 task_id」）、
  //    arseq 按 1-based 发（实为 0-based）。客户端声学切分 computePauseSegments 仅留兜底。 ──

  interface ArollSegTask {
    /** arseq=服务端段序号（aroll.segments[].index，0-based=段任务参数） */
    arseq: number
    index: number
    startSec: number
    endSec: number
    durSec: number
    audioPath: string
    selected: boolean
    phase: 'pending' | 'submitting' | 'generating' | 'downloading' | 'done' | 'failed'
    msg: string
    taskId: string
    /** 已取回产物的引用（arollProductRefLogic：生成段=服务端相对路径 materialPath，1129 契约；
     *  旧已入库段=素材库 materialId） */
    materialId?: number
    materialPath?: string
    local?: string
    error?: string
    /** 服务端已回写的该段产物（脚本段清单 material_path / 旧 material_id）——有则直接取回，不再提交 */
    serverMaterialId?: number
    serverMaterialPath?: string
    /** 执行计时（2026-11-29 用户要求「任务列表显示执行时间」）：startedAt=首次观测到开跑的时刻（与
     *  25 分钟超时窗口同锚，排队不计时）；elapsedSec=完成/失败时定格的执行秒数。显示见 arollSegElapsedSec */
    startedAt?: number
    elapsedSec?: number
  }

  const AROLL_SEG_POLL = 3_000
  /** 切分派发主任务等待帽（契约称秒级；留排队余量） */
  const AROLL_SPLIT_CAP = 5 * 60_000

  /** 分段任务状态（arollFlow.segs 承载；整体路径共用 arollFlow 单任务形态时 segs=[]） */
  const arollSegs = ref<ArollSegTask[]>([])
  const arollSegsBusy = ref(false)
  const arollSegsStop = ref(false)
  const arollSegsMsg = ref('')
  /** 列表计时秒针（执行中每秒跳动；面板据 startedAt / elapsedSec 显示每段执行时间——2026-11-29 用户要求） */
  const arollSegClock = ref(0)
  /** 整轮执行起点（2026-11-30 用户裁决「红框里的是总时长」）：面板据它算总时长；
   *  单段用时仍按各段 startedAt（与 25 分钟超时同锚） */
  const arollSegRunStart = ref(0)
  let arollSegClockTimer: ReturnType<typeof setInterval> | null = null
  function startSegClock(): void {
    stopSegClock()
    arollSegClock.value = Date.now()
    arollSegRunStart.value = arollSegClock.value
    arollSegClockTimer = setInterval(() => { arollSegClock.value = Date.now() }, 1000)
  }
  function stopSegClock(): void {
    if (arollSegClockTimer !== null) { clearInterval(arollSegClockTimer); arollSegClockTimer = null }
  }

  interface ArollSegFlowState {
    phase: 'idle' | 'splitting' | 'ready' | 'running' | 'done' | 'failed'
    msg: string
    error: string
    elapsedSec: number
    curIdx: number
  }
  const arollSegFlow = ref<ArollSegFlowState>({ phase: 'idle', msg: '', error: '', elapsedSec: 0, curIdx: -1 })
  function arollSegSetFlow(patch: Partial<ArollSegFlowState>): void {
    arollSegFlow.value = { ...arollSegFlow.value, ...patch }
  }

  /** 「已为这份口播派发过」标记（script|wav）：同一份口播重复提交不再重传整条+重派发 */
  let arollDispatchedKey = ''

  /** 服务端段清单 → 任务列表（默认全选；服务端已回写产物的段记下产物引用，提交时直接取回）。
   *  产物=material_path（1129 契约：生成段不入素材库）或旧 material_id，二者皆无=待生成。 */
  function arollBuildSegs(segs: Array<{ arseq: number; startSec: number; endSec: number; materialId?: number; materialPath?: string; taskId?: string }>): void {
    arollSegs.value = segs.map((s, i) => {
      const ref = arollRefOf(s.materialId, s.materialPath)
      return {
        arseq: s.arseq, index: i, startSec: s.startSec, endSec: s.endSec, durSec: Math.max(0, s.endSec - s.startSec),
        audioPath: '', selected: true, phase: 'pending', msg: arollProductUrl(ref) ? '服务端已有产物' : '待生成', taskId: s.taskId || '',
        ...(ref.materialId > 0 ? { serverMaterialId: ref.materialId } : {}),
        ...(ref.materialPath ? { serverMaterialPath: ref.materialPath } : {}),
      }
    })
  }

  /** 脚本 A-Roll 现状（派发判定/产物回查用）：段清单 + aroll.audio_id + 脚本 voice_audio_id。
   *  查询失败=空（不阻断：退化为按本地标记判定）。 */
  async function arollServerState(scriptId: string): Promise<{ segs: Map<number, ServerArollSegment>; segCount: number; audioId: number; voiceAudioId: number }> {
    const empty = { segs: new Map<number, ServerArollSegment>(), segCount: 0, audioId: 0, voiceAudioId: 0 }
    try {
      const detail = await window.tintin.server.get(`/api/storyboard/scripts/${encodeURIComponent(scriptId)}`)
      if (!detail || typeof detail !== 'object' || 'error' in detail) return empty
      const raw = detail as Record<string, unknown>
      const segs = new Map<number, ServerArollSegment>()
      for (const s of arollSegmentsFromScriptDetail(detail)) segs.set(s.arseq, s)
      const aroll = (raw.aroll && typeof raw.aroll === 'object' ? raw.aroll : {}) as Record<string, unknown>
      return { segs, segCount: segs.size, audioId: Number(aroll.audio_id) || 0, voiceAudioId: Number(raw.voice_audio_id) || 0 }
    } catch { return empty }
  }

  /** 契约①：干跑切分预览（只切分不生成不写库）→ 真实段窗口 */
  async function arollPreview(scriptId: string): Promise<{ ok: boolean; windows: ReturnType<typeof arollPreviewWindows>; noAudio: boolean; error: string }> {
    let res: unknown = null
    try { res = await window.tintin.server.arollGenerate({ scriptId, mode: 'preview' }) } catch { res = null }
    if (!res) return { ok: false, windows: [], noAudio: false, error: '服务端不可达。' }
    const ce = arollChannelError(res)
    if (ce) return { ok: false, windows: [], noAudio: ce.noAudio, error: ce.detailText && !ce.error.includes(ce.detailText) ? `${ce.error} ${ce.detailText}` : ce.error }
    const windows = arollPreviewWindows(res)
    if (!windows.length) return { ok: false, windows: [], noAudio: false, error: '切分预览未产出任何段——请检查口播音频后重试。' }
    return { ok: true, windows, noAudio: false, error: '' }
  }

  /** 契约②：整条模式一次（人物图+整条口播+script_id）→ 切分派发主任务（秒级）。
   *  整条模式把口播入库并回填脚本 voice_audio_id（响应带 audio_id）——tab 随学，后续脚本
   *  同步才会把该引用带回（脚本保存=整份覆盖，缺省即被清零）。verb=失败文案里的动作名。 */
  async function arollDispatch(scriptId: string, wavPath: string, imagePath: string, verb: string): Promise<{ ok: boolean; error: string }> {
    const startedAt = Date.now()
    // 主任务跟踪（2026-11-27 裁决「客户端失败不允许服务端还在烧」；1129 用户再申诉「失败还不取消」）：未观测到
    // 终态就停止/超时/异常中断的，一律经 cancelServerTask 取消并回显
    let mainId = ''
    let settled = false
    const cancel = async (): Promise<string> => { settled = true; return cancelServerTask(mainId) }
    try {
      let res: unknown = null
      try { res = await window.tintin.server.arollGenerate({ imagePath, audioPath: wavPath, scriptId, mode: '' }) } catch { res = null }
      if (!res) return { ok: false, error: '服务端不可达（整条口播提交无响应）。' }
      const ce = arollChannelError(res)
      if (ce) {
        const em = ce.detailText && !ce.error.includes(ce.detailText) ? `${ce.error} ${ce.detailText}` : ce.error
        // 同脚本已有任务在飞（上轮段任务未结束）——服务端原文已写明任务号，原样透出可行动
        return { ok: false, error: /在飞|409/.test(em) ? `该脚本还有生成任务在跑，等它结束（或先点「停止」）再${verb}。${em}` : em }
      }
      mainId = taskIdOfSubmitResponse(res)
      if (!mainId) return { ok: false, error: '提交响应缺任务号。' }
      const audioId = Number((res as { audio_id?: unknown }).audio_id) || 0
      const liveTab = deps.activeTab()
      if (audioId > 0 && liveTab) liveTab.voiceAudioId = String(audioId)
      let pollDelay = AROLL_SEG_POLL
      for (;;) {
        await new Promise((r2) => setTimeout(r2, pollDelay))
        if (arollStopFlag.value) return { ok: false, error: `已停止（${await cancel()}切分派发任务）。` }
        if (Date.now() - startedAt > AROLL_SPLIT_CAP) return { ok: false, error: `切分派发超时（5 分钟未完成）——${await cancel()}，可重试。` }
        let node: unknown
        try {
          node = await window.tintin.server.tasksUnifiedItem(mainId)
        } catch (e) {
          // 状态查询瞬态失败≠任务失败（同段执行器口径）：退避重试，恢复即续上；4xx=任务确实没了，直接失败（catch 补取消）
          const em = errMsg(e)
          if (/HTTP\s+4\d\d/.test(em)) throw new Error(`状态查询失败：${em}`)
          pollDelay = Math.min(Math.max(Math.round(pollDelay * 1.5), AROLL_SEG_POLL), POLL_BACKOFF_MAX_MS)
          continue
        }
        pollDelay = AROLL_SEG_POLL
        if (node === null || node === undefined) continue // 通道抖动≠任务失败
        const task = extractTaskObj(node)
        const st = String(task?.status ?? task?.state ?? '').toLowerCase()
        if (['failed', 'error', 'cancelled'].includes(st)) {
          settled = true // 服务端已终态，无需取消
          const em = String(task?.error_message ?? task?.error_msg ?? task?.error ?? task?.last_message ?? (st === 'cancelled' ? '服务端任务被取消' : '切分失败'))
          return { ok: false, error: `切分派发失败：${em}` }
        }
        if (['completed', 'done', 'success', 'finished'].includes(st)) { settled = true; return { ok: true, error: '' } }
      }
    } catch (e) {
      const note = mainId && !settled ? `｜已取消服务端任务（${await cancel()}）` : ''
      return { ok: false, error: `${errMsg(e)}${note}` }
    }
  }

  /** 拆分声音（按自然停顿）=契约①干跑预览：只切分不生成，秒回真实段窗口（默认全选）。
   *  服务端还没有这条口播（克隆后的口播上传未完成）时回落整条模式一次——需人物图，派发后
   *  段任务随之自动排队。 */
  async function splitArollVoice(): Promise<boolean> {
    if (arollSegsBusy.value) return false
    const tab = deps.activeTab()
    const wavPath = String(tab?.voiceWav || '')
    let scriptId = String(tab?.scriptId || '')
    const imagePath = String(tab?.arollImage?.localPath || '')
    const startedAt = Date.now()
    const fail = (msg: string): boolean => {
      arollSegsMsg.value = msg
      arollSegSetFlow({ phase: 'failed', msg, error: msg, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      return false
    }
    if (!wavPath) return fail('先完成批量声音克隆，生成口播音频后才能拆分。')
    // 2026-11-29 步骤重排：声音克隆前移到第 1 步后，脚本标签通常还没分镜、也就还没在服务端建档
    // ——A-Roll 用到 scriptId 时按需建档（零镜脚本，服务端 ScriptIn 仅必填 topic），失败原文透出
    if (!scriptId) {
      try { scriptId = await deps.ensureScriptId(tab!) } catch (e) { return fail(`脚本建档失败：${errMsg(e)}`) }
    }
    arollSegsBusy.value = true
    arollStopFlag.value = false
    arollSegSetFlow({ phase: 'splitting', msg: '正在请求服务端切分预览（只切分不生成）…', error: '', curIdx: -1 })
    try {
      const pv = await arollPreview(scriptId)
      if (pv.ok) {
        arollBuildSegs(pv.windows)
        arollSegsMsg.value = `拆分完成：${arollSegs.value.length} 段（服务端切分预览，未生成 · 已全选）`
        arollSegSetFlow({ phase: 'ready', msg: arollSegsMsg.value, elapsedSec: Math.round((Date.now() - startedAt) / 1000), curIdx: -1 })
        return true
      }
      if (!pv.noAudio) return fail(`拆分失败：${pv.error}`)
      // 服务端还没有这条口播 → 回落整条模式一次（人物图必填）
      if (!imagePath) return fail('服务端还没有这条口播的音频（克隆后的口播上传未完成）。请先点击上方上传数字人形象，再点「拆分声音」：会把整条口播和人物图一起提交给服务端切分。')
      arollSegSetFlow({ msg: '服务端还没有这条口播：正在上传人物图与整条口播并切分派发…' })
      const d = await arollDispatch(scriptId, wavPath, imagePath, '拆分')
      if (!d.ok) return fail(`拆分失败：${d.error}`)
      arollDispatchedKey = `${scriptId}|${wavPath}`
      const segs = [...(await arollServerState(scriptId)).segs.values()].sort((a, b) => a.arseq - b.arseq)
      if (!segs.length) return fail('切分派发已完成，但读取段清单为空——请再点一次「拆分声音」。')
      arollBuildSegs(segs)
      arollSegsMsg.value = `拆分完成：${segs.length} 段（整条口播已提交并切分派发，服务端已自动排入全部段 · 已全选）`
      arollSegSetFlow({ phase: 'ready', msg: arollSegsMsg.value, elapsedSec: Math.round((Date.now() - startedAt) / 1000), curIdx: -1 })
      return true
    } catch (e) {
      return fail(`拆分失败：${errMsg(e)}`)
    } finally { arollSegsBusy.value = false }
  }

  /** 段产物取回（契约③：1129 起生成段=material_path → /aroll/file 取文件接口；旧已入库段=
   *  material_id → /material/serve；落本地 mp4）；成功=done。地址与文件名口径见 arollProductRefLogic */
  async function arollSegDownload(k: number, ref: ArollProductRef): Promise<boolean> {
    arollSegSet(k, { phase: 'downloading', materialId: ref.materialId, materialPath: ref.materialPath, msg: '正在下载该段产物…' })
    const dir = joinPath(await readCacheDir(), 'montage_cache', deps.splitsJobId.value || 'session', 'aroll_track')
    const local = joinPath(dir, arollLocalFileName(ref, '', `seg_${k + 1}_${ref.materialId}.mp4`))
    // 下载通道桥接层异常（宿主 502 等）同样只判该段失败，不逃逸打断执行器
    const dl = await window.tintin.server.downloadResult(arollProductUrl(ref), local).catch((e: unknown) => ({ error: errMsg(e) }))
    if (dl === null) { arollSegSet(k, { phase: 'failed', msg: '产物下载通道不可达', error: '下载通道不可达' }); return false }
    const dlErr = (dl as { error?: unknown }).error
    if (dlErr !== null && dlErr !== undefined && dlErr !== '') { arollSegSet(k, { phase: 'failed', msg: `产物下载失败：${String(dlErr)}`, error: String(dlErr) }); return false }
    arollSegSet(k, { phase: 'done', msg: '已生成', materialId: ref.materialId, materialPath: ref.materialPath, local })
    return true
  }

  /** 本脚本在途段任务（契约②的防重复面：整条模式主任务完成后服务端已自动排入全部段
   *  任务——探针实证同段再提交会生成第二份）。查询失败=空（退化为逐段提交，不阻断）。 */
  async function arollInflightSegTasks(scriptId: string): Promise<Map<number, string>> {
    const out = new Map<number, string>()
    for (const status of ['running', 'queued']) {
      try {
        inflightArollSegTasks(await window.tintin.server.get('/scheduled/tasks', { status, page: 1, size: 100 }), scriptId, out)
      } catch { /* 查询通道抖动：该状态视为无在途 */ }
    }
    return out
  }

  /** 逐段串行生成（所选段；完成段跳过=重试自动续跑）。契约②③：先整条模式切分派发一次
   *  （这份口播已派发过则跳过），再逐段 POST /digital-human/aroll/segment {script_id, arseq}
   *  （0-based）→ completed → result.material_id。派发后服务端已自动排队的段先接入在途
   *  跟踪（同段不重复提交）；已回写产物的段直接取回；都没有才真正提交。 */
  async function generateArollSegments(): Promise<boolean> {
    if (arollSegsBusy.value) return false
    const tab = deps.activeTab()
    let scriptId = String(tab?.scriptId || '')
    const wavPath = String(tab?.voiceWav || '')
    const imagePath = String(tab?.arollImage?.localPath || '')
    const startedAt = Date.now()
    // 忙态可能已置位（派发相失败）——失败路径统一复位，面板不卡「停止」态
    const fail = (msg: string): boolean => {
      arollSegsBusy.value = false
      arollSegsMsg.value = msg
      arollSegSetFlow({ phase: 'failed', msg, error: msg, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      return false
    }
    // 同 splitArollVoice：第 1 步场景下脚本可能尚未建档 → 按需建档（零镜脚本）
    if (!tab) return fail('缺少激活脚本标签。')
    if (!scriptId) {
      try { scriptId = await deps.ensureScriptId(tab) } catch (e) { return fail(`脚本建档失败：${errMsg(e)}`) }
    }

    if (!arollSegs.value.length) return fail('先「拆分声音」生成停顿段任务列表。')
    arollSegsBusy.value = true
    arollStopFlag.value = false
    arollSegSetFlow({ phase: 'running', msg: '正在准备逐段生成…', error: '' })
    // 在途段任务跟踪（外层兜底取消用）：段内循环的停止/超时/终态各自就地处理；未预期异常逃逸到外层时，
    // 该段任务可能仍在服务端跑——必须取消（2026-11-27 裁决「客户端失败不允许服务端还在烧」）
    let inflightSegTaskId = ''
    let inflightSegSettled = true
    startSegClock()
    try {
      // ② 切分派发（整条模式一次）。跳过条件：本次会话已为这份口播派发过；或服务端现状已是
      //    这份口播的派发结果（段清单在、aroll.audio_id=脚本 voice_audio_id、且与 tab 的口播引用
      //    一致——tab 无引用时不信服务端态，宁可重派发，避免沿用旧口播切出的段）
      const before = await arollServerState(scriptId)
      const dispatchKey = `${scriptId}|${wavPath}`
      const tabVoiceId = String(tab?.voiceAudioId || '').trim()
      const serverCurrent = before.segCount > 0 && before.audioId > 0 && before.audioId === before.voiceAudioId
        && tabVoiceId !== '' && tabVoiceId === String(before.voiceAudioId)
      if (arollDispatchedKey !== dispatchKey && !serverCurrent) {
        if (!imagePath || !wavPath) return fail('先上传上方数字人形象：首次提交要把整条口播与人物图一起交给服务端切分派发。')
        arollSegSetFlow({ msg: '正在提交整条口播与人物图，服务端切分派发…' })
        const d = await arollDispatch(scriptId, wavPath, imagePath, '提交')
        if (!d.ok) return fail(`切分派发失败：${d.error}`)
        arollDispatchedKey = dispatchKey
      }
      // 派发后以服务端段清单为准（预览与派发同算法同数据源，正常一致；份数不一致=以服务端为准重建）
      const server = await arollServerState(scriptId)
      const serverSegs = server.segs
      if (server.segCount > 0 && server.segCount !== arollSegs.value.length) {
        arollBuildSegs([...serverSegs.values()].sort((a, b) => a.arseq - b.arseq))
      } else {
        // 服务端已回写产物的段（上轮已完成）记下产物引用——提交时直接取回
        for (const seg of arollSegs.value) {
          const s = serverSegs.get(seg.arseq)
          if (!s) continue
          if (s.materialId > 0) seg.serverMaterialId = s.materialId
          if (s.materialPath) seg.serverMaterialPath = s.materialPath
          if ((s.materialId > 0 || s.materialPath) && !seg.taskId) seg.taskId = s.taskId
        }
      }
      const selected = arollSegs.value.filter((x) => x.selected && x.phase !== 'done')
      if (!selected.length) {
        arollSegsBusy.value = false
        arollSegsMsg.value = '所选停顿段均已完成，无需再提交。'
        arollSegSetFlow({ phase: 'done', msg: arollSegsMsg.value, elapsedSec: Math.round((Date.now() - startedAt) / 1000), curIdx: -1 })
        return true
      }
      arollSegSetFlow({ msg: `开始逐段生成：${selected.length} 段…` })
      const inflight = await arollInflightSegTasks(scriptId)
      let okCount = 0
      let stopped = false
      for (let pos = 0; pos < selected.length; pos++) {
        const seg = selected[pos]!
        if (arollStopFlag.value) { stopped = true; break }
        const k = seg.index
        const segFlowMsg = (tail: string): string => `逐段生成中：第 ${pos + 1}/${selected.length} 段（#${k + 1}）${tail}`
        arollSegSetFlow({ curIdx: k, msg: segFlowMsg('…') })
        // 服务端已回写产物（上轮已完成的段）——直接取回，不再提交
        const ss = serverSegs.get(seg.arseq)
        const serverRef = arollRefOf(Number(seg.serverMaterialId) || ss?.materialId, seg.serverMaterialPath || ss?.materialPath)
        if (arollProductUrl(serverRef) && !seg.local) {
          arollSegSet(k, { taskId: seg.taskId || ss?.taskId || '', error: '' })
          if (await arollSegDownload(k, serverRef)) okCount += 1
          continue
        }
        arollSegSet(k, { phase: 'submitting', msg: '正在提交…', error: '' })
        let taskId = inflight.get(seg.arseq) || ''
        if (taskId) {
          arollSegSet(k, { phase: 'generating', taskId, msg: '服务端已自动排队，接入跟踪…' })
        } else {
          const sub = await arollSegSubmit(scriptId, seg.arseq)
          if (sub.err || !sub.tid) {
            const msg = sub.notDispatched
              ? '服务端段清单缺失（脚本被其它端覆盖保存）——再点一次「提交生成任务」会重新切分派发。'
              : `提交失败：${sub.err || '未知'}`
            arollSegSet(k, { phase: 'failed', msg, error: sub.err || '未知' })
            continue
          }
          taskId = sub.tid
          arollSegSet(k, { phase: 'generating', taskId, msg: '数字人生成中…' })
        }
        inflightSegTaskId = taskId; inflightSegSettled = false // 该段任务在途，直至观测到终态或就地取消
        // 单段超时=固定 25 分钟（AROLL_SEG_WINDOW_MS），自任务开跑起算（queued 不计时）；窗口起点与列表
        // 显示的「执行时间」同锚=首次观测到非排队态的时刻 segStartedAt
        const cancelSeg = (): void => { void window.tintin.server.post('/tasks/batch_cancel', { task_ids: [taskId] }, {}, 30_000) }
        let segStartedAt = 0
        const segElapsed = (): number => (segStartedAt ? Math.round((Date.now() - segStartedAt) / 1000) : 0)
        let windowStart = Date.now()
        let pollDelay = AROLL_SEG_POLL
        let pollFailStreak = 0
        let segOk = false
        for (;;) {
          await new Promise((r) => setTimeout(r, pollDelay))
          if (arollStopFlag.value) {
            cancelSeg()
            arollSegSet(k, { phase: 'failed', msg: '已停止（已请求取消）', error: '已停止', elapsedSec: segElapsed() })
            stopped = true
            break
          }
          if (Date.now() - windowStart > AROLL_SEG_WINDOW_MS) {
            cancelSeg()
            // 末尾一直在查询失败=任务实际状态未知（可能仍在服务端跑）——如实说明，不断言已停
            const blind = pollFailStreak > 0 ? `｜末 ${pollFailStreak} 次状态查询失败，任务实际状态未知` : ''
            arollSegSet(k, { phase: 'failed', msg: `生成超时（25 分钟/段）${blind}——已请求取消`, error: '生成超时（25 分钟/段）', elapsedSec: segElapsed() })
            break
          }
          let node: unknown
          try {
            node = await window.tintin.server.tasksUnifiedItem(taskId)
          } catch (e) {
            // 状态查询失败≠任务失败（口径同 useServerTask，2026-10-13 用户裁定）：网络抖动/5xx 按瞬态
            // 退避重试——服务端任务仍在跑，恢复即续上；仅 4xx（任务确实没了）直接判该段失败。放弃线=
            // 上面的 25 分钟窗口。2026-11-29 事故：此处一次 ECONNRESET 曾把整个执行器打断
            const em = errMsg(e)
            if (/HTTP\s+4\d\d/.test(em)) {
              arollSegSet(k, { phase: 'failed', msg: `状态查询失败：${em}`, error: em, elapsedSec: segElapsed() })
              break
            }
            pollFailStreak += 1
            pollDelay = Math.min(Math.max(Math.round(pollDelay * 1.5), AROLL_SEG_POLL), POLL_BACKOFF_MAX_MS)
            clientError('copywriting-montage', `A-Roll 段 #${k + 1} 状态查询失败（连续第 ${pollFailStreak} 次）——${Math.round(pollDelay / 1000)}s 后重试`, e)
            arollSegSetFlow({ msg: segFlowMsg(`· 状态查询失败，正在重试（连续 ${pollFailStreak} 次）…`) })
            continue
          }
          pollFailStreak = 0
          pollDelay = AROLL_SEG_POLL
          const nodeErr = (node && typeof node === 'object' ? (node as { error?: unknown }).error : undefined)
          if (nodeErr !== null && nodeErr !== undefined && nodeErr !== '') {
            arollSegSet(k, { phase: 'failed', msg: `生成失败：${String(nodeErr)}`, error: String(nodeErr), elapsedSec: segElapsed() })
            break
          }
          const task = extractTaskObj(node)
          const rawStatus = String(task?.status ?? task?.state ?? '').toLowerCase()
          const isQueued = rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'waiting'
          if (isQueued) {
            // 排队不计时：窗口起点随 tick 后移，执行计时也尚未起锚
            windowStart = Date.now()
            arollSegSet(k, { phase: 'generating', msg: '已提交，等待服务端队列…', taskId })
            arollSegSetFlow({ msg: segFlowMsg('· 已提交，等待服务端队列…') })
            continue
          }
          if (!segStartedAt) {
            segStartedAt = Date.now()
            windowStart = segStartedAt
            arollSegSet(k, { startedAt: segStartedAt })
          }
          arollSegSetFlow({ msg: segFlowMsg('…') })
          arollSegSet(k, { phase: 'generating', msg: '数字人生成中…', taskId })
          if (['failed', 'error', 'cancelled'].includes(rawStatus)) {
            inflightSegSettled = true // 服务端已终态
            const em = String(task?.error_message ?? task?.error_msg ?? task?.error ?? task?.last_message ?? (rawStatus === 'cancelled' ? '服务端任务被取消' : '生成失败'))
            arollSegSet(k, { phase: 'failed', msg: `生成失败：${em}`, error: em, elapsedSec: segElapsed() })
            break
          }
          if (['completed', 'done', 'success', 'finished'].includes(rawStatus)) {
            inflightSegSettled = true // 服务端已完成，其后取回/下载失败无需取消
            const result = (task?.result ?? {}) as Record<string, unknown>
            const shotsArr = Array.isArray(result.shots) ? result.shots as Array<Record<string, unknown>> : []
            // 契约③（1129 服务端变更：生成的 A-roll 不入素材库）：completed → result.material_path
            // 即该段文件地址，result.material_id 恒 null（旧任务/已入库旧段仍回 material_id）；缺失时
            // 回查脚本段清单（aroll.segments[].material_path / material_id）——两处都没有才算缺产物
            const first = shotsArr[0] as Record<string, unknown> | undefined
            let ref = arollRefOf(result.material_id ?? first?.material_id, result.material_path ?? first?.material_path)
            if (!arollProductUrl(ref)) {
              const s = (await arollServerState(scriptId)).segs.get(seg.arseq)
              ref = arollRefOf(s?.materialId, s?.materialPath)
            }
            const refErr = arollProductError(ref)
            if (refErr) {
              arollSegSet(k, { phase: 'failed', msg: `生成完成但取不到产物：${refErr}`, error: '缺产物', elapsedSec: segElapsed() })
              break
            }
            if (await arollSegDownload(k, ref)) segOk = true
            arollSegSet(k, { elapsedSec: segElapsed() }) // 完成/失败皆定格执行耗时
            break
          }
        }
        inflightSegSettled = true // 段内循环已收口（终态 / 已就地取消 / 任务已不存在）
        if (segOk) okCount += 1
        if (stopped) break
      }
      // 产物写 tab.arollTrack.segments（导出叠层插播的客户端拼装数据源）
      const live = deps.activeTab()
      if (live) {
        const doneSegs = arollSegs.value.filter((x) => x.phase === 'done' && x.local)
        live.arollTrack = {
          ...(live.arollTrack || {}),
          segments: doneSegs.map((x) => ({ local: x.local!, materialId: x.materialId ?? 0, ...(x.materialPath ? { materialPath: x.materialPath } : {}), startSec: x.startSec, endSec: x.endSec })),
        }
      }
      const total = selected.length
      const doneAll = arollSegs.value.filter((x) => x.selected && x.phase === 'done').length
      arollSegSetFlow({ curIdx: -1 }) // 忙态由 finally 统一复位
      if (stopped) {
        arollSegsMsg.value = `已停止：完成 ${doneAll}/${total}，未启动段不再提交。`
        arollSegSetFlow({ phase: 'failed', msg: arollSegsMsg.value, error: '已停止', elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
        return false
      }
      const failedN = arollSegs.value.filter((x) => x.selected && x.phase === 'failed').length
      if (failedN) {
        arollSegsMsg.value = `分段生成完成：成功 ${doneAll}/${total}，失败 ${failedN} 段（重试=再点提交自动续跑）。`
        arollSegSetFlow({ phase: 'failed', msg: arollSegsMsg.value, error: `${failedN} 段失败`, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
        return false
      }
      arollSegsMsg.value = `A-Roll 分段全部生成完成：${doneAll}/${total} 段。`
      arollSegSetFlow({ phase: 'done', curIdx: -1, msg: arollSegsMsg.value, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      return true
    } catch (e) {
      // 2026-11-29 事故同类防御：任何未预期异常都不得让执行器停在忙态（异常逃逸=按钮永转、无报错、
      // 不再取任务结果）。落到流程失败态并给出可行动文案；已完成的段产物保留，再点提交即续跑。
      // 当前段任务尚未观测到终态（可能仍在服务端跑）→ 取消并回显（2026-11-27 裁决：客户端失败不允许服务端还在烧）
      const note = inflightSegTaskId && !inflightSegSettled ? `｜已取消服务端任务（${await cancelServerTask(inflightSegTaskId)}）` : ''
      const msg = `逐段生成中断：${errMsg(e)}${note}——可再点「提交生成任务」续跑。`
      arollSegsMsg.value = msg
      arollSegSetFlow({ phase: 'failed', msg, error: errMsg(e), elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      clientError('copywriting-montage', 'A-Roll 逐段生成中断', e)
      return false
    } finally {
      arollSegsBusy.value = false
      stopSegClock()
    }
  }

  function arollSegSet(idx: number, patch: Partial<ArollSegTask>): void {
    arollSegs.value = arollSegs.value.map((x) => (x.index === idx ? { ...x, ...patch } : x))
  }

  /** 段任务提交（契约③，独立逐段端点）：POST /digital-human/aroll/segment
   *  {script_id, arseq}——arseq=段序号 0-based；段任务互斥豁免、重复提交幂等；音频/人物图用
   *  整条模式预置的。响应键读 task_id（兼容 id / 宿主信封）。服务端回「未切分」=脚本 aroll
   *  块被清（其它端整份覆盖保存）——带上标记，调用方提示重新提交触发重派发。 */
  async function arollSegSubmit(scriptId: string, arseq: number): Promise<{ tid?: string; err?: string; notDispatched?: boolean }> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (arollStopFlag.value) return { err: '已停止' }
      let res: unknown = null
      try {
        res = await window.tintin.server.arollGenerate({ scriptId, mode: 'segment', arseq })
      } catch { res = null }
      if (!res) { if (attempt === 3) return { err: '服务端不可达' }; continue }
      const ce = arollChannelError(res)
      if (ce) {
        if (ce.notDispatched) { arollDispatchedKey = ''; return { err: ce.error, notDispatched: true } }
        if (/409|在飞|已有生成任务/.test(ce.error) && attempt < 3) continue
        return { err: ce.detailText && !ce.error.includes(ce.detailText) ? `${ce.error} ${ce.detailText}` : ce.error }
      }
      const got = taskIdOfSubmitResponse(res)
      return got ? { tid: got } : { err: '提交响应缺任务号（task_id）' }
    }
    return { err: '提交重试次数用尽' }
  }

  /** 停止分段串行（当前段取消+未启动段不再提交） */
  function stopArollSegments(): void {
    if (!arollSegsBusy.value) return
    arollStopFlag.value = true
    arollSegsMsg.value = '正在停止…（取消当前段，未启动段不再提交）'
  }

  // ── A-Roll 整体轨·服务端 rhythm 路径（2026-11-28 用户裁决「客户端无语义切分能力,
  //  就用服务端接口——服务端已更新」）──
  // 流程=①预置脚本根级 aroll 块（source=digital_human,探针 2045 实证 worker 校验）
  // ②arollGenerate multipart 一次上传（人物图+整段克隆口播+script_id,openapi 契约：
  // 服务端自动按自然停顿分段（段长≤20s）→ 逐段生成 → 拼接整条）③统一任务轮询
  // （202 {task_id,poll:tasks/unified/{id}}）。产物=result.material_id（整条）落
  // tab.arollTrack；result 分段清单若暴露则 tolerant 落 segments（草稿逐段装配）。
  // 防阻塞：全异步+防重入+提交 3 次退避（409 在飞）+queued 不计时（24h 帽）+动态
  // 总预算（旁白/20s 估段×8min+15min,封顶 120min）+停滞 15 分钟判死+停止（batch_cancel）
  // +失败原文透传可就地重试。

  interface ArollWholeState {
    phase: 'idle' | 'presetting' | 'submitting' | 'queued' | 'generating' | 'downloading' | 'done' | 'failed'
    taskId: string
    msg: string
    error: string
    elapsedSec: number
    /** 分段进度（统一任务日志宽容解析；解析不出=0/0 走整体文案） */
    segDone: number
    segTotal: number
    /** 统一任务日志尾行（就地显示，最多 6 条） */
    logTail: string[]
  }

  const AROLL_POLL = 3_000
  const AROLL_STALL_LIMIT = 15 * 60_000
  const AROLL_QUEUE_CAP = 24 * 60 * 60_000
  const arollBudgetMs = (voiceDurSec: number): number =>
    Math.min(120, 15 + Math.max(1, Math.ceil(voiceDurSec / 20)) * 8) * 60_000

  const arollFlow = ref<ArollWholeState>({
    phase: 'idle', taskId: '', msg: '', error: '', elapsedSec: 0, segDone: 0, segTotal: 0, logTail: [],
  })
  const arollStopFlag = ref(false)

  function arollSet(patch: Partial<ArollWholeState>): void {
    arollFlow.value = { ...arollFlow.value, ...patch }
  }
  const AROLL_ACTIVE: ReadonlySet<ArollWholeState['phase']> = new Set(['presetting', 'submitting', 'queued', 'generating', 'downloading'])
  const arollBusy = computed(() => AROLL_ACTIVE.has(arollFlow.value.phase))

  /** 停止：置旗标（预置相提交相轮询相各自就地收割；探针 2047 教训=预置相旗标不得被抹） */
  function stopArollWhole(): void {
    if (!arollBusy.value) return
    arollStopFlag.value = true
    arollSet({ msg: '正在停止…（请求取消任务）' })
  }

  /** 统一任务日志宽容解析：含「段」行取最后一个 n/m 计数；尾行剥时间戳前缀 */
  function arollParseLog(logRaw: unknown): { segDone: number; segTotal: number; tail: string[] } {
    const log = Array.isArray(logRaw) ? logRaw.map((l) => String(l)) : []
    let segDone = 0
    let segTotal = 0
    for (const line of log) {
      if (!/段/.test(line)) continue
      const m = /(\d+)\s*\/\s*(\d+)/.exec(line)
      if (m) { segDone = Number(m[1]); segTotal = Math.max(segTotal, Number(m[2])) }
    }
    return { segDone, segTotal, tail: log.slice(-6).map((l) => l.replace(/^\[[^\]]*\]\s*/, '')) }
  }

  /** 生成整条 A-Roll（服务端 rhythm）：预置→arollGenerate→统一轮询→下载整条落
   *  tab.arollTrack（result 分段清单若暴露则 tolerant 落 segments）。 */
  async function generateArollWhole(personImagePath: string): Promise<boolean> {
    if (arollBusy.value) return false // 防重入
    const tab = deps.activeTab()
    const scriptId = String(tab?.scriptId || '')
    const voiceAudioId = String(tab?.voiceAudioId || '')
    const voiceWav = String(tab?.voiceWav || '')
    const imagePath = String(personImagePath || '').trim()
    const startedAt = Date.now()
    const fail = (msg: string): boolean => {
      arollSet({ phase: 'failed', msg, error: msg, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
      return false
    }
    if (!scriptId || !voiceAudioId) return fail('先完成批量声音克隆（克隆完成会自动同步脚本并上传口播音频），才能生成 A-Roll。')
    if (!voiceWav) return fail('激活脚本缺本地口播 wav——重新克隆即可重建。')
    if (!imagePath) return fail('先上传数字人形象（所有停顿段共用）。')
    arollStopFlag.value = false // 旗标仅入口重置（探针 2047 教训：预置相停止不得被抹）
    // 任务跟踪（2026-11-27 裁决「客户端失败不允许服务端还在烧」）：taskId=已提交任务号；settled=已观测到服务端
    // 终态——异常中断（如状态查询抛错）时未到终态即取消。停止/超时/排队帽/停滞各路径已在原地取消
    let taskId = ''
    let settled = false
    arollSet({ phase: 'presetting', taskId: '', msg: '正在预置脚本 A-Roll 块（aroll.source=digital_human）…', error: '', segDone: 0, segTotal: 0, logTail: [] })
    try {
      try { await deps.syncArollPreset(imagePath) } catch (e) { return fail(`A-Roll 预置失败：${errMsg(e)}`) }
      if (arollStopFlag.value) return fail('已停止（预置后，未提交任务）。')
      arollSet({ phase: 'submitting', msg: '正在上传人物图与整段口播，提交 A-Roll 生成…' })
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (arollStopFlag.value) return fail('已停止（提交前，未产生任务）。')
        const res = await window.tintin.server.arollGenerate({ imagePath, audioPath: voiceWav, scriptId, mode: '' })
        if (!res) { if (attempt === 3) return fail('服务端不可达（arollGenerate 三次尝试）'); continue }
        if (res && typeof res === 'object' && 'error' in res) {
          const em = String((res as { error: unknown }).error || '提交失败')
          if (/409|在飞|已有生成任务/.test(em) && attempt < 3) continue
          return fail(`提交失败：${em}`)
        }
        const got = String((res as { task_id?: unknown }).task_id ?? '')
        if (!got) return fail('提交响应缺 task_id')
        taskId = got
        break
      }
      if (!taskId) return fail('提交重试次数用尽。')
      arollSet({ phase: 'queued', taskId, msg: '已提交，等待服务端队列…' })
      const voiceDur = Number(tab?.voiceDurSec) || 0
      const budgetMs = arollBudgetMs(voiceDur)
      let clockStart = Date.now()
      let queuedAt = 0
      let lastSig = ''
      let stallStart = 0
      let notReadyTicks = 0
      for (;;) {
        await new Promise((r) => setTimeout(r, AROLL_POLL))
        if (arollStopFlag.value) {
          void window.tintin.server.post('/tasks/batch_cancel', { task_ids: [taskId] }, {}, 30_000)
          return fail('已停止（已请求取消）——可就地重试。')
        }
        if (Date.now() - clockStart > budgetMs) {
          void window.tintin.server.post('/tasks/batch_cancel', { task_ids: [taskId] }, {}, 30_000)
          const estSegs = Math.max(1, Math.ceil(voiceDur / 20))
          return fail(`生成超时（预算 ${Math.round(budgetMs / 60_000)} 分钟；旁白 ${voiceDur} 秒估 ${estSegs} 段）——已请求取消，可就地重试。`)
        }
        const node = await window.tintin.server.tasksUnifiedItem(taskId)
        const nodeErr = (node && typeof node === 'object' ? (node as { error?: unknown }).error : undefined)
        if (nodeErr !== null && nodeErr !== undefined && nodeErr !== '') { settled = true; return fail(`生成失败：${String(nodeErr)}——可就地重试。`) }
        if (node === null || node === undefined) continue // 通道抖动≠任务失败
        const task = extractTaskObj(node)
        const rawStatus = String(task?.status ?? task?.state ?? '').toLowerCase()
        const isQueued = rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'waiting'
        const parsed = arollParseLog((node as { logs?: unknown }).logs ?? (node as { log?: unknown }).log)
        const progress = Number(task?.progress)
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000)
        if (isQueued) {
          clockStart = Date.now() // 排队不吃预算
          if (!queuedAt) queuedAt = Date.now()
          else if (Date.now() - queuedAt >= AROLL_QUEUE_CAP) {
            void window.tintin.server.post('/tasks/batch_cancel', { task_ids: [taskId] }, {}, 30_000)
            return fail('排队超时（24 小时未开跑，请检查服务端队列）——已请求取消。')
          }
          arollSet({ phase: 'queued', msg: '已提交，等待服务端队列…', elapsedSec, logTail: parsed.tail })
          continue
        }
        queuedAt = 0
        arollSet({ logTail: parsed.tail, elapsedSec, ...(parsed.segTotal > 0 ? { segDone: parsed.segDone, segTotal: parsed.segTotal } : {}) })
        if (rawStatus === 'failed' || rawStatus === 'error' || rawStatus === 'cancelled') {
          settled = true // 服务端已终态，无需取消
          const em = String(task?.error_message ?? task?.error_msg ?? task?.error ?? task?.last_message ?? (rawStatus === 'cancelled' ? '服务端任务被取消（可能因服务端重启中断）' : '生成失败'))
          return fail(`生成失败：${em}——可就地重试（服务端按段缓存，重跑只补未完成段）。`)
        }
        // 停滞检测（非排队态：日志尾+进度签名 15 分钟无变化）
        const progressSig = Number.isFinite(progress) ? String(progress) : ''
        const sig = `${parsed.tail.join('|')}|${progressSig}`
        if (sig === lastSig) {
          if (!stallStart) stallStart = Date.now()
          else if (Date.now() - stallStart >= AROLL_STALL_LIMIT) {
            void window.tintin.server.post('/tasks/batch_cancel', { task_ids: [taskId] }, {}, 30_000)
            return fail('生成停滞（15 分钟无日志/进度变化）——已请求取消；请检查服务端 ComfyUI 状态后重试。')
          }
        } else { stallStart = 0 }
        lastSig = sig
        const result = (task?.result ?? {}) as Record<string, unknown>
        const shotsArr = Array.isArray(result.shots) ? result.shots as Array<Record<string, unknown>> : []
        // 产物引用（1129 契约：result.material_path 相对路径，result.material_id 恒 null；
        // 旧任务=material_id 素材库引用）
        const wholeRef = arollRefOf(result.material_id ?? (shotsArr[0] as Record<string, unknown> | undefined)?.material_id, result.material_path)
        const wholeOk = arollProductUrl(wholeRef) !== ''
        const terminal = rawStatus === 'completed' || rawStatus === 'done' || rawStatus === 'success' || rawStatus === 'finished'
        if (terminal && !wholeOk) {
          notReadyTicks += 1
          arollSet({ phase: 'generating', msg: '任务已完成，等待服务端回写产物…' })
          if (notReadyTicks >= 10) return fail('任务已完成但服务端未回写 A-Roll 产物——可就地重试。')
          continue
        }
        if (terminal || wholeOk) {
          settled = true // 任务已完成（产物已在），其后下载失败无需取消
          const refErr = arollProductError(wholeRef)
          if (refErr) return fail(`生成完成但取不到产物：${refErr}——可就地重试。`)
          arollSet({ phase: 'downloading', msg: '整条 A-Roll 已生成，正在下载产物…' })
          const dir = joinPath(await readCacheDir(), 'montage_cache', deps.splitsJobId.value || 'session', 'aroll_track')
          const local = joinPath(dir, arollLocalFileName(wholeRef, 'aroll_', `aroll_${wholeRef.materialId}.mp4`))
          const dl = await window.tintin.server.downloadResult(arollProductUrl(wholeRef), local)
          if (dl === null) return fail('产物下载通道不可达')
          const dlErr = (dl as { error?: unknown }).error
          if (dlErr !== null && dlErr !== undefined && dlErr !== '') return fail(`产物下载失败：${String(dlErr)}`)
          const live = deps.activeTab()
          if (live) {
            // 分段清单 tolerant 解析（服务端若暴露 shots/segments 则落 segments 供草稿逐段装配）
            const segs = shotsArr.map((e) => {
              const sref = arollRefOf(e.material_id, e.material_path)
              const vs = Number(e.voice_start)
              const ve = Number(e.voice_end)
              return { materialId: sref.materialId, ...(sref.materialPath ? { materialPath: sref.materialPath } : {}), startSec: Number.isFinite(vs) ? vs : 0, endSec: Number.isFinite(ve) ? ve : 0, local: '' }
            }).filter((x) => x.materialId > 0 || !!x.materialPath)
            live.arollTrack = { local, taskId, materialId: wholeRef.materialId, ...(wholeRef.materialPath ? { materialPath: wholeRef.materialPath } : {}), ...(segs.length ? { segments: segs } : {}) }
          }
          arollSet({ phase: 'done', msg: 'A-Roll 整体轨已生成。', segDone: parsed.segTotal || parsed.segDone, segTotal: parsed.segTotal || parsed.segDone, elapsedSec })
          return true
        }
        arollSet({ phase: 'generating', msg: parsed.segTotal > 0 ? `分段生成中：${parsed.segDone}/${parsed.segTotal} 段…` : '服务端按停顿分段生成中…' })
      }
    } catch (e) {
      // 异常中断（如状态查询抛错）时任务可能仍在服务端跑——未观测到终态即取消并回显（2026-11-27 裁决）
      const note = taskId && !settled ? `｜已取消服务端任务（${await cancelServerTask(taskId)}）` : ''
      return fail(`生成失败：${errMsg(e)}${note}——可就地重试。`)
    }
  }

  return { busy, msg, groupMsgs, states, active, stateOf, batchProgressOf, activeGroup, addOnline, generate, batchGenerateAI, stopBatch, arollFlow, arollBusy, generateArollWhole, stopArollWhole, splitArollVoice, generateArollSegments, stopArollSegments, arollSegs, arollSegsBusy, arollSegsMsg, arollSegFlow, arollSegClock, arollSegRunStart, bindStockShotSlot, bindRemotionShotMaterial, markStockSearch }
}
