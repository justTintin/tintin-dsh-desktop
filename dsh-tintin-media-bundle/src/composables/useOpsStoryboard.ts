// ═══════════════════════════════════════════════════════════════
// useOpsStoryboard — 分镜脚本创作域 composable（媒体工具 · P1 实装）
// 对照原客户端 gui/storyboard_page.py：
//   · 挂载消费 appStore.pendingStoryboard（文案创作卡带来的草案，
//     对齐原 set_copywriting：文案 + 产品上下文）
//   · 生成分镜：llmChat → parseStoryboardShots（失败回退单镜提示）
//   · 镜头编辑：竖向镜头卡（镜别/时长/画面/旁白/音效），增删镜头
//   · 引用素材：POST /material/search 语义搜索 → 选中绑定
//     material_path/hash/id（对齐 _bind_materials 单素材口径）；
//     即梦/联网生成素材先占位（落地文档 §七）
//   · 保存：POST /api/storyboard/scripts（ScriptIn 契约，
//     同 topic 覆盖更新；保存后工作台「选择脚本」刷新即可见）
// 分层（IRON-06）：URL 拼装仅在本层；组件零 URL/IPC 调用。
// ═══════════════════════════════════════════════════════════════

import { ref, watch, onMounted, onUnmounted, onScopeDispose } from 'vue'
import { getTintin } from './useSettingsConfig'
import { onServerBaseInvalidated } from '../utils/serverBaseRefresh'
import { pendingStoryboard } from './pendingStoryboard'
import { API_PATHS } from '../types/server-api'
import {
  buildShotQuery,
  mapShotHits,
  toCandidate,
  parseShotsStatus,
  buildSliceBody,
  extractSliceFile,
  sliceUrlCacheEntry,
  type ShotHit,
  type ShotsStatus,
} from './storyboardShotMatchLogic'
import {
  buildAdjustCopyPrompt,
  buildScriptPayload,
  buildStoryboardPrompt,
  copyFromShots,
  defaultStoryboardTopic,
  extractScriptItems,
  normalizeShot,
  parseScriptDetail,
  parseStoryboardShots,
  ratioToOrient,
  toScriptOption,
  totalDuration,
  type ScriptSummary,
  type StoryboardShot,
} from './opsStoryboardLogic'
// 分镜 LLM 调用参数（2026-11-25 长文案截断修复，注释见常量出处）
import { STORYBOARD_LLM_MAX_TOKENS, STORYBOARD_LLM_TIMEOUT_MS } from './copywritingMontageStep2ConcatLogic'

/** /llm/chat/completions 响应 → 文本（choices[0].message.content，防御解析） */
function pickLlmText(res: unknown): string {
  const r = res as { choices?: Array<{ message?: { content?: unknown } }> } | null
  return String(r?.choices?.[0]?.message?.content ?? '').trim()
}

export interface MaterialHit {
  id: string
  name: string
  path: string
  hash: string
  score: number
  /** 镜头级字段（/material/search/shots 命中才有；整条素材回退时缺省） */
  parentId?: number
  shotId?: number | null
  startS?: number
  endS?: number
  thumbRel?: string
}

/** 展示辅助：命中项 → 可用于候选列表的镜头级结构（整条素材回退项不带时间范围） */
function shotHitToMaterialHit(h: ShotHit): MaterialHit {
  return {
    id: String(h.parentId),
    name: h.filename,
    path: `material://${h.parentId}`,
    hash: '',
    score: h.score,
    parentId: h.parentId,
    shotId: h.shotId,
    startS: h.startS,
    endS: h.endS,
    thumbRel: h.thumbUrl || (h.shotId != null ? API_PATHS.material.shotThumb(h.shotId) : ''),
  }
}

// shots/status 探测缓存（§接入前置核验④）：shots/status 属管理端点，非管理会话常
// 返 403 → probed=false；此时不据此判定索引坏，仅缓存一次尝试避免每次搜索重复请求。
let shotsStatusCache: ShotsStatus | null = null
async function probeShotsStatus(server: { get: (p: string) => Promise<unknown> }): Promise<ShotsStatus> {
  if (shotsStatusCache) return shotsStatusCache
  try {
    shotsStatusCache = parseShotsStatus(await server.get(API_PATHS.material.shotsStatus))
  } catch {
    shotsStatusCache = { enabled: false, totalShots: 0, probed: false }
  }
  return shotsStatusCache
}

export function useOpsStoryboard() {

  /* ── 文案 / 画幅 / 主题 ── */
  const copyText = ref('')
  const ratio = ref<string>('9:16')
  const topic = ref('')
  const product = ref<Record<string, string>>({})

  /* ── 镜头 ── */
  const shots = ref<StoryboardShot[]>([])

  /* ── 状态 ── */
  const generating = ref(false)
  const saving = ref(false)
  const status = ref('')

  /* ── 已有脚本·继续创作（原 _reload_sb_scripts/_continue_from_script） ── */
  const scriptOptions = ref<ScriptSummary[]>([])
  const scriptsLoading = ref(false)
  const scriptsError = ref('')
  /** '' = 创建新脚本模式；否则为服务端脚本 id */
  const selectedScriptId = ref('')

  /** 拉取服务端已有分镜脚本摘要（GET /api/storyboard/scripts?page=1&page_size=100） */
  async function loadScripts(): Promise<void> {
    const t = getTintin()
    if (!t?.server) { scriptsError.value = '预览环境：无 IPC'; return }
    scriptsLoading.value = true
    scriptsError.value = ''
    try {
      const data = await t.server.get('/api/storyboard/scripts', { page: 1, page_size: 100 })
      if (data === null || data === undefined) throw new Error('无法连接服务端。')
      if (typeof data === 'object' && 'error' in (data as Record<string, unknown>)) {
        throw new Error(String((data as Record<string, unknown>).error || '加载失败'))
      }
      scriptOptions.value = extractScriptItems(data)
        .map(toScriptOption)
        .filter((s): s is ScriptSummary => s !== null)
    } catch (e) {
      scriptOptions.value = []
      scriptsError.value = `加载服务端脚本失败：${(e as Error)?.message || e}`
    } finally {
      scriptsLoading.value = false
    }
  }

  /** 继续创作：'' → 创建新脚本（清空）；有 id → 拉详情回填（_apply_server_script 口径） */
  async function continueScript(): Promise<void> {
    if (!selectedScriptId.value) {
      copyText.value = ''
      shots.value = []
      topic.value = defaultStoryboardTopic()
      status.value = '已切换到「创建新脚本」模式。'
      return
    }
    const t = getTintin()
    if (!t?.server) { status.value = '预览环境：无 IPC'; return }
    status.value = '正在加载脚本…'
    try {
      const data = await t.server.get(
        `/api/storyboard/scripts/${encodeURIComponent(selectedScriptId.value)}`, {})
      if (data === null || data === undefined) throw new Error('无法连接服务端。')
      if (typeof data === 'object' && 'error' in (data as Record<string, unknown>)) {
        throw new Error(String((data as Record<string, unknown>).error || '加载失败'))
      }
      const script = parseScriptDetail(data)
      if (!script) { status.value = '脚本响应为空或格式不符。'; return }
      // 文案 = 镜头旁白拼接（原 L1801-1802）
      copyText.value = copyFromShots(script.shots)
      // 画幅（原 L1804-1806：仅接受三合法值）
      if (['9:16', '16:9', '1:1'].includes(script.ratio)) ratio.value = script.ratio
      // 分镜镜头（归一化 index/默认值）
      shots.value = script.shots.map((s, i) => normalizeShot(s, i + 1))
      // 产品上下文（原 L1811-1819：product 优先，顶层同名四字段兑底）
      product.value = script.product
      topic.value = script.topic || defaultStoryboardTopic()
      status.value = `已载入脚本「${script.topic}」（${script.shots.length} 镜），可继续编辑并生成。`
    } catch (e) {
      status.value = `加载脚本失败：${(e as Error)?.message || e}`
    }
  }

  /* ── 大模型调整文案（原 _adjust_copy；风格化随知识库批次，本版仅附加提示词） ── */
  const extraPrompt = ref('')
  const adjusting = ref(false)

  async function adjustCopy(): Promise<void> {
    if (adjusting.value) return
    if (!copyText.value.trim()) { status.value = '文案为空，请先填写视频文案。'; return }
    const t = getTintin()
    if (!t?.server?.post) { status.value = '服务端 LLM 不可用，请检查服务端连接。'; return }
    adjusting.value = true
    status.value = 'AI 正在调整文案…'
    try {
      const { systemPrompt, userPrompt } = buildAdjustCopyPrompt({
        copyText: copyText.value.trim(),
        extraPrompt: extraPrompt.value,
      })
      const res = await t.server.post('/llm/chat/completions', {
        max_tokens: STORYBOARD_LLM_MAX_TOKENS,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }, undefined, STORYBOARD_LLM_TIMEOUT_MS)
      if (res && typeof res === 'object' && 'error' in (res as Record<string, unknown>)) {
        throw new Error(String((res as Record<string, unknown>).error || '调整失败'))
      }
      const text = pickLlmText(res)
      if (!text) throw new Error('模型未返回内容')
      copyText.value = text
      status.value = '文案调整完成，可继续生成分镜脚本。'
    } catch (e) {
      status.value = `调整失败：${(e as Error)?.message || e}`
    } finally {
      adjusting.value = false
    }
  }

  /* ── 素材引用（单个镜头的搜索弹层） ── */
  const matSearching = ref(false)
  const matHits = ref<MaterialHit[]>([])
  /** 当前正在引用素材的镜头下标（-1 = 弹层关闭） */
  const matTargetIndex = ref(-1)

  /* ── 服务端地址（缩略图/预览绝对 URL；单一地址源 env:serverPing，同 montage 口径）── */
  const serverUrl = ref('')
  async function ensureServerUrl(): Promise<string> {
    if (serverUrl.value) return serverUrl.value
    try {
      const ping = await getTintin()?.env?.serverPing?.()
      serverUrl.value = String(ping?.url || '')
    } catch (_) { /* 预览环境无 env 桥 → 空串，缩略图回退相对路径 */ }
    return serverUrl.value
  }
  /** 相对路径 → 绝对 URL（http 原样；无 serverUrl 保持相对） */
  function toAbsolute(url: string): string {
    const u = String(url || '')
    if (!u || /^https?:\/\//i.test(u)) return u
    return serverUrl.value ? serverUrl.value.replace(/\/$/, '') + u : u
  }
  /** 候选缩略图绝对 URL（镜头缩略图；缺 thumb/shotId 时回退整条素材缩略图） */
  function shotThumbAbs(hit: MaterialHit): string {
    if (hit.thumbRel) return toAbsolute(hit.thumbRel)
    if (hit.id) return toAbsolute(`${API_PATHS.material.thumbnail}?material_id=${encodeURIComponent(hit.id)}`)
    return ''
  }
  /** 候选整条素材预览（/material/serve?material_id=parent，设计 §9.1 material_id 可直用） */
  function serveAbsUrl(parentId: string | number): string {
    return parentId ? toAbsolute(`${API_PATHS.material.serve}?material_id=${encodeURIComponent(String(parentId))}`) : ''
  }

  // 预览切片缓存（命中 key → 绝对 URL + 过期时刻）。取件回的是签名短链（≈600s 有效，
  // 2026-12-05 契约对齐）：过期条目视为未命中、重新取件；剩余时长未知不缓存；失败缓存 ''
  // （不过期），避免同一候选重复 POST。
  const slicePreviewCache = new Map<string, { url: string; expiresAt: number }>()
  // 服务设置保存地址后广播失效（2026-12-01 裁决，本面此前漏登记）：清基址与预览切片
  // 缓存——缓存的是旧基址绝对 URL，留着会打旧服务器；下次预览重取址、重新取件。
  onScopeDispose(onServerBaseInvalidated(() => { serverUrl.value = ''; slicePreviewCache.clear() }), true)
  /**
   * 镜头候选 → 低码率预览绝对 URL（§B-28：POST /material/slice preview 紧裁剪）。
   * 非镜头项（无 parent/时间范围）/无 IPC/失败 → ''（调用方回退 serveAbsUrl 整条预览）。
   */
  async function requestSlicePreview(hit: MaterialHit): Promise<string> {
    if (hit.parentId == null || hit.startS == null || hit.endS == null) return ''
    const t = getTintin()
    if (!t?.server) return ''
    const key = `${hit.shotId ?? hit.parentId}#${hit.startS}-${hit.endS}`
    const cached = slicePreviewCache.get(key)
    if (cached && Date.now() < cached.expiresAt) return cached.url
    slicePreviewCache.delete(key)
    const cacheFail = (): string => {
      slicePreviewCache.set(key, { url: '', expiresAt: Number.POSITIVE_INFINITY })
      return ''
    }
    const shot: ShotHit = {
      shotId: hit.shotId ?? null, parentId: hit.parentId, materialId: null,
      startS: hit.startS, endS: hit.endS, score: hit.score,
      thumbUrl: hit.thumbRel || '', filename: hit.name, reason: '',
    }
    try {
      // 自身等待地址解析（不依赖此前是否检索过）：保证回的是绝对 URL
      await ensureServerUrl()
      const res = await t.server.post(API_PATHS.material.slice, buildSliceBody(shot, { preview: true }))
      const file = extractSliceFile(res)
      if (!file) return cacheFail()
      // 按服务端给的短链剩余时长缓存并留安全余量；时长未知 → 不缓存（每次重新取件）。
      // 缓存的是绝对 URL（与本函数契约一致：命中直接返回）
      const entry = sliceUrlCacheEntry(res)
      if (entry) slicePreviewCache.set(key, { url: toAbsolute(entry.url), expiresAt: entry.expiresAt })
      return toAbsolute(file)
    } catch (_) {
      return cacheFail()
    }
  }

  /** 挂载：消费文案创作卡带来的草案（原 set_copywriting 语义）+ 加载已有脚本 */
  /** 消费文案创作卡草案（原 set_copywriting 语义）。移植适配：KeepAlive 下组件
   *  只 mount 一次，改为 watch 草案引用——产品资料卡每次「前往分镜」都能送达。 */
  function consumeDraft(): void {
    const draft = pendingStoryboard.value
    if (!draft?.copyText) return
    copyText.value = draft.copyText
    product.value = draft.product || {}
    status.value = '已载入来自「产品资料」的文案，可直接生成分镜。'
    pendingStoryboard.value = null
  }
  watch(pendingStoryboard, consumeDraft)
  onMounted(() => {
    consumeDraft()
    if (!topic.value) topic.value = defaultStoryboardTopic()
    void loadScripts()
  })

  /* ── 生成分镜（对齐 _generate_storyboard + _fill_storyboard） ── */

  async function generate(): Promise<void> {
    if (generating.value) return
    if (!copyText.value.trim()) { status.value = '请先填写或生成视频文案。'; return }
    const t = getTintin()
    if (!t?.server?.post) { status.value = '服务端 LLM 不可用，请检查服务端连接。'; return }
    generating.value = true
    status.value = 'AI 正在拆解分镜…'
    try {
      const { systemPrompt, userPrompt } = buildStoryboardPrompt(copyText.value.trim(), ratio.value)
      // 显式 max_tokens + 放宽超时（2026-11-25 长文案截断修复，注释见常量出处）
      const res = await t.server.post('/llm/chat/completions', {
        max_tokens: STORYBOARD_LLM_MAX_TOKENS,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }, undefined, STORYBOARD_LLM_TIMEOUT_MS)
      if (res && typeof res === 'object' && 'error' in (res as Record<string, unknown>)) {
        throw new Error(String((res as Record<string, unknown>).error || '生成失败'))
      }
      const text = pickLlmText(res)
      if (!text) throw new Error('模型未返回内容')
      const finish = String((res as { choices?: Array<{ finish_reason?: unknown }> })?.choices?.[0]?.finish_reason ?? '')
      const parsed = parseStoryboardShots(text)
      shots.value = parsed.shots
      const total = Math.round(totalDuration(parsed.shots.map((s) => s.duration)))
      status.value = parsed.fallback
        ? `分镜解析失败（${finish === 'length' ? '模型输出被 max_tokens 截断' : '模型未返回 JSON 数组'}），已将原始结果放入第一格，可手动拆分编辑。`
        : `分镜已生成（${parsed.shots.length} 个镜头，约 ${total}s），可直接编辑各镜头字段，或点击「引用素材」关联素材。`
    } catch (e) {
      status.value = `生成失败：${(e as Error)?.message || e}`
    } finally {
      generating.value = false
    }
  }

  /* ── 镜头编辑 ── */

  function addShot(): void {
    shots.value.push(normalizeShot({}, shots.value.length + 1))
  }

  function removeShot(index: number): void {
    shots.value = shots.value
      .filter((_, i) => i !== index)
      .map((s, i) => ({ ...s, index: i + 1 }))
  }

  /** 重置（清空镜头，保留文案） */
  function clearShots(): void {
    shots.value = []
    status.value = ''
  }

  /* ── 引用素材（对齐 _bind_materials：单素材绑定 + 相似度展示） ── */

  function openMaterialPicker(index: number): void {
    matTargetIndex.value = index
    matHits.value = []
  }

  function closeMaterialPicker(): void {
    matTargetIndex.value = -1
    matHits.value = []
  }

  /** 语义搜索素材（主链：镜头级 /material/search/shots；回退：整条 /material/search） */
  async function searchMaterials(): Promise<void> {
    if (matTargetIndex.value < 0) return
    const t = getTintin()
    if (!t?.server) { status.value = '预览环境：无 IPC'; return }
    const shot = shots.value[matTargetIndex.value]
    const query = buildShotQuery({ visual: shot?.visual, audio: shot?.audio, name: shot?.material_name })
    if (!query) { status.value = '画面描述为空，无法检索素材。'; return }
    matSearching.value = true
    status.value = ''
    void ensureServerUrl()
    try {
      // 主链：镜头级检索（§6.3 硬约束：候选时长 ≥ 镜标时长；duration 取分镜字段秒）
      const body: Record<string, unknown> = { query, top_k: 20 }
      // 结构化提示词随检索上传（2026-12-04 服务端检索内容升级+风格路融合；缺省兼容）
      if (shot?.prompt_struct && typeof shot.prompt_struct === 'object' && Object.keys(shot.prompt_struct).length) {
        body.prompt_struct = shot.prompt_struct
      }
      const dur = Number(shot?.duration) || 0
      if (dur > 0) body.min_duration_s = dur
      const res = await t.server.post(API_PATHS.material.searchShots, body)
      matHits.value = mapShotHits(res).map(shotHitToMaterialHit)
      if (matHits.value.length) return
      // 主链空命中：先探测镜头索引状态（§接入前置核验④），据此区分「索引未就绪」与「有索引但无匹配」，
      // 再回退整条素材旧链路（/material/search 语义不变）。
      const st = await probeShotsStatus(t.server)
      const indexDown = st.probed && !st.enabled
      const legacy = await t.server.post(API_PATHS.material.search, { query, limit: 20 })
      const list = Array.isArray(legacy)
        ? legacy
        : ((legacy as Record<string, unknown>)?.results ?? (legacy as Record<string, unknown>)?.items ?? [])
      matHits.value = (list as Record<string, unknown>[]).map((m) => ({
        id: String(m.id ?? m.mid ?? ''),
        name: String(m.name ?? m.title ?? ''),
        path: String(m.path ?? ''),
        hash: String(m.hash ?? ''),
        score: Number(m.score ?? 0) || 0,
      }))
      if (!matHits.value.length) {
        status.value = indexDown
          ? '镜头索引未就绪或为空，整条素材亦无匹配：请确认服务端 /material/index/shots 已灌入，或换描述重试。'
          : '无匹配素材：可换描述重试，或改用即梦/在线生成。'
      } else if (indexDown) {
        status.value = '镜头索引未就绪，已回退整条素材检索。'
      }
    } catch (e) {
      status.value = `素材检索失败：${(e as Error)?.message || e}`
    } finally {
      matSearching.value = false
    }
  }

  /** 选中素材绑定到镜头：镜头级写 material_id(=parent)+material_slice+候选；整条素材 slice=null */
  function bindMaterial(hit: MaterialHit): void {
    const i = matTargetIndex.value
    if (i < 0 || !shots.value[i]) return
    const isShot = hit.parentId != null && hit.startS != null && hit.endS != null
    shots.value[i] = {
      ...shots.value[i],
      material_path: hit.path,
      material_type: 'local',
      material_hash: hit.hash,
      material_id: Number.isFinite(Number(hit.id)) ? Math.trunc(Number(hit.id)) : 0,
      material_name: hit.name,
      material_slice: isShot ? { start_s: hit.startS as number, end_s: hit.endS as number } : null,
      material_candidates: isShot
        ? [toCandidate({
            shotId: hit.shotId ?? null,
            parentId: hit.parentId as number,
            materialId: null,
            startS: hit.startS as number,
            endS: hit.endS as number,
            score: hit.score,
            thumbUrl: hit.thumbRel || '',
            filename: hit.name,
            reason: '',
          }, 1)]
        : undefined,
    }
    const range = isShot ? `（${(hit.startS as number).toFixed(1)}s–${(hit.endS as number).toFixed(1)}s）` : ''
    status.value = `镜头 ${shots.value[i].index} 已绑定素材：${hit.name || hit.path}${range}`
    closeMaterialPicker()
  }

  /** 解绑镜头素材 */
  function unbindMaterial(index: number): void {
    if (!shots.value[index]) return
    shots.value[index] = {
      ...shots.value[index],
      material_path: '', material_type: '', material_hash: '', material_id: 0, material_name: undefined,
      material_slice: null, material_candidates: undefined,
    }
  }

  /* ── 保存（POST /api/storyboard/scripts，同 topic 覆盖更新） ── */

  async function save(): Promise<void> {
    if (saving.value) return
    if (!shots.value.length) { status.value = '当前没有分镜内容，请先生成分镜脚本。'; return }
    const t = getTintin()
    if (!t?.server) { status.value = '预览环境：无 IPC'; return }
    saving.value = true
    status.value = '正在同步到服务端…'
    try {
      const payload = buildScriptPayload({
        topic: topic.value.trim() || defaultStoryboardTopic(),
        ratio: ratio.value,
        shots: shots.value,
        product: product.value,
      })
      const res = await t.server.post('/api/storyboard/scripts', payload)
      if (res === null || res === undefined) throw new Error('无法连接服务端。')
      if (typeof res === 'object' && 'error' in (res as Record<string, unknown>)) {
        throw new Error(String((res as Record<string, unknown>).error || '保存失败'))
      }
      const total = Math.round(Number(payload.total_duration) || 0)
      status.value = `已保存（${ratioToOrient(ratio.value)} · ${payload.shot_count} 镜 · ${total}s · 选题：${payload.topic}），工作台「选择脚本」刷新后可选。`
    } catch (e) {
      status.value = `保存失败：${(e as Error)?.message || e}`
    } finally {
      saving.value = false
    }
  }

  onUnmounted(() => { /* 无轮询定时器；弹层状态随组件销毁 */ })

  return {
    // 输入
    copyText, ratio, topic, product,
    // 已有脚本·继续创作 + 调整文案
    scriptOptions, scriptsLoading, scriptsError, selectedScriptId,
    loadScripts, continueScript, extraPrompt, adjusting, adjustCopy,
    // 镜头
    shots, addShot, removeShot, clearShots,
    // 动作
    generating, saving, status, generate, save,
    // 素材引用
    matSearching, matHits, matTargetIndex, openMaterialPicker, closeMaterialPicker,
    searchMaterials, bindMaterial, unbindMaterial,
    // 镜头级预览辅助（缩略图/整条预览绝对 URL，URL 只在本数据层拼装）
    shotThumbAbs, serveAbsUrl, requestSlicePreview,
  }
}

export type OpsStoryboard = ReturnType<typeof useOpsStoryboard>
