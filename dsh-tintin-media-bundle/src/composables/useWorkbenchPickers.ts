// ═══════════════════════════════════════════════════════════════
// useWorkbenchPickers — 工作台输入区·产品/素材/脚本选择弹窗搜索域
// 服务端契约（API-GUIDE 已核实，响应为自由格式 → pickListItems
// 容错解析 {items}|{data}|{results}|裸数组）：
//   · GET  /api/product-library/search?q=&limit=   产品（品类/品牌/型号）
//   · GET  /material/list?search=&brand=&model=&media_type=   图视网格（原版
//     素材检索口径；缩略图/预览走 /material/thumbnail、/material/serve）
//   · GET  /audio/library?keyword=&category=       音频库（播放走
//     /audio/library/{audio_id}/file；分类候选 GET /audio/categories）
//   · GET  /api/storyboard/scripts?topic=&page=    分镜脚本库（主题）
// HTTP 全部经主进程通用 server:get/post IPC（离线 null / 5xx 抛错），本层
// 只做调用编排与异常文案映射（searchErrorText），组件零 URL 拼装（IRON-06）。
// 异常分支（spec）：网络失败/5xx/空结果 均有提示。
// ═══════════════════════════════════════════════════════════════

import { ref } from 'vue'
import { getTintin } from './useSettingsConfig'
import { pickListItems, pickListTotal, pickDistinctValues, pickVisualTypes, searchErrorText } from './workbenchChatContext'
import { API_PATHS } from '../types/server-api'
import { mapShotEntries, gridItemToShotHit, type MaterialShotEntry } from './materialLibraryLogic'
import { toBatchShots, mapBatchShotHits, type ShotQueryInput } from './storyboardShotMatchLogic'
import {
  buildSliceBody,
  buildSliceTaskBody,
  extractTaskId,
  extractSliceFile,
  isTaskFinished,
  type ShotHit,
} from './storyboardShotMatchLogic'
import { mapServerShotsToPool, type ServerShotPoolItem } from './copywritingMontageAssignLogic'
import { mergeHybridById, hybridTotalOf } from './hybridSearchLogic'

export type PickerItem = Record<string, unknown>

/** 单次搜索调用的统一封装：离线/5xx/{error} → Error(用户可读文案)，返回原始 payload */
async function fetchJsonPayload(call: () => Promise<unknown>): Promise<unknown> {
  let data: unknown
  try {
    data = await call()
  } catch (e) {
    throw new Error(searchErrorText(e))
  }
  if (data === null || data === undefined) {
    throw new Error(searchErrorText(null)) // 离线静默 null
  }
  if (typeof data === 'object' && 'error' in (data as Record<string, unknown>)) {
    const msg = String((data as Record<string, unknown>).error || '')
    if (msg) throw new Error(searchErrorText(new Error(msg)))
  }
  return data
}

/** payload → 列表（pickListItems 容错解析 {items}|{data}|{results}|裸数组） */
async function fetchJsonList(call: () => Promise<unknown>): Promise<PickerItem[]> {
  return pickListItems(await fetchJsonPayload(call))
}

/* ── 三个弹窗的搜索 fetcher（组件只消费，不感知 URL） ───────── */

/** 产品详情：GET /api/product-library/items/{id}（全局作用域；详情内嵌 six_views/selling_points/features，
 *  仿视频选品与运营资料同源。search 列表 six_views 恒被投影裁剪——必须查详情） */
export async function fetchProductDetail(id: string): Promise<PickerItem> {
  const t = getTintin()
  if (!t?.server) throw new Error(searchErrorText(null))
  const data = await fetchJsonPayload(() => t.server.get(`/api/product-library/items/${encodeURIComponent(id)}`))
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  return (o.item ?? o) as PickerItem
}

/** 产品库全量平铺（产品资料同源 grouped 树 → 平铺，附 category/brand 字段；会话级缓存 5 分钟）。
 *  2026-10-17 实证兜底：服务端两个 search 端点对 brand/model 均不匹配（库内「千问」品牌 25 条
 *  型号搜「千问」返回 0——根因归服务端会话修），客户端以 grouped 本地过滤兜底立即可用。 */
let flatProductsCache: { at: number; flat: PickerItem[] } | null = null
async function fetchFlatProducts(t: NonNullable<ReturnType<typeof getTintin>>): Promise<PickerItem[]> {
  if (flatProductsCache && Date.now() - flatProductsCache.at < 5 * 60_000) return flatProductsCache.flat
  const mid = await t.env?.getMachineId?.()
  const machineId = mid?.ok ? String(mid.machineId || '') : ''
  if (!machineId) return []
  const g = (await t.server.get(`/api/product-library/clients/${encodeURIComponent(machineId)}/grouped`, {})) as
    | { tree?: Record<string, Record<string, unknown[]>> }
    | null
  const tree = (g && typeof g === 'object' && g.tree) || {}
  const flat: PickerItem[] = []
  for (const [category, brands] of Object.entries(tree)) {
    for (const [brand, items] of Object.entries(brands || {})) {
      for (const it of Array.isArray(items) ? items : []) {
        if (it && typeof it === 'object') flat.push({ ...(it as PickerItem), category, brand })
      }
    }
  }
  flatProductsCache = { at: Date.now(), flat }
  return flat
}

/** 产品搜索（2026-10-17 用户报障修死：@ 下拉数据比产品资料少且搜千问无结果）：
 *  ① 客户端作用域 search（产品资料同源）② 零命中 → grouped 本地过滤（brand/model/name/goods_no
 *  包含匹配；树只拉一次缓存）③ 机器码缺失/作用域异常 → 全局 search 保底。 */
export async function fetchProducts(kw: string): Promise<PickerItem[]> {
  const t = getTintin()
  if (!t?.server) throw new Error(searchErrorText(null))
  const q = kw.trim()
  let scoped: PickerItem[] = []
  try {
    const mid = await t.env?.getMachineId?.()
    const machineId = mid?.ok ? String(mid.machineId || '') : ''
    if (machineId) {
      scoped = await fetchJsonList(() => t.server.get(
        `/api/product-library/clients/${encodeURIComponent(machineId)}/search`, { q }))
    }
  } catch { /* 机器码缺失/客户端作用域失败 → 全局 search 保底 */ }
  if (scoped.length > 0) return scoped
  if (q) {
    const lower = q.toLowerCase()
    const local = (await fetchFlatProducts(t))
      .filter((it) => ['name', 'model', 'brand', 'goods_no', 'category']
        .some((k) => String((it as Record<string, unknown>)[k] ?? '').toLowerCase().includes(lower)))
      .slice(0, 30)
    if (local.length > 0) return local
  }
  if (scoped.length === 0 && !q) {
    const head = (await fetchFlatProducts(t)).slice(0, 50)
    if (head.length > 0) return head
  }
  return fetchJsonList(() => t.server.get('/api/product-library/search', { q: kw, limit: 200 }))
}

/** 图视网格检索：GET /material/list（品牌/型号/分类/类型过滤 + 分页，原版素材检索
 *  vector_search/page.py 口径；空媒体类型=全部）；返回 items + total
 *  （total 缺失 → -1，调用方退化为单页不分页）
 *  2026-12-03 用户裁决：hybrid=true 且 search 非空时并发 keyword+vector 两路，
 *  按 id 去重合并（关键词命中在前、向量补充）；缺省 false=原 keyword 单路口径不变 */
export async function fetchMaterialGrid(p: {
  search?: string
  brand?: string
  model?: string
  category?: string
  mediaType?: string
  page?: number
  size?: number
  /** 2026-10-09 服务端产品图模式（opt-in，/material/list 与 /material/search 同语义）：
   *  底型白名单 white/solid/transparent+强制 media_type=image+宽高比闸 0.4~2.6+
   *  白底→透明底→其余排序；缺省=不带，行为与旧版逐字节一致 */
  purpose?: string
  /** 2026-12-03 用户裁决：图片视觉分类过滤（/material/list?visual_type=，服务端
   *  读 material_ai_analysis.visual_type）；空=不带，与旧行为一致 */
  visualType?: string
  /** 2026-12-03 混合检索开关：并发 search_mode=keyword + vector 两路去重合并 */
  hybrid?: boolean
}): Promise<{ items: PickerItem[]; total: number }> {
  const t = getTintin()
  if (!t?.server) throw new Error(searchErrorText(null))
  const buildQuery = (searchMode?: string): Record<string, unknown> => {
    const q: Record<string, unknown> = {
      page: Math.max(1, Number(p.page) || 1),
      size: Math.max(1, Number(p.size) || 60),
    }
    if (String(p.search || '').trim()) q.search = String(p.search).trim()
    if (String(p.brand || '').trim()) q.brand = String(p.brand).trim()
    if (String(p.model || '').trim()) q.model = String(p.model).trim()
    if (String(p.category || '').trim()) q.category = String(p.category).trim()
    if (String(p.mediaType || '').trim()) q.media_type = String(p.mediaType).trim()
    if (String(p.purpose || '').trim()) q.purpose = String(p.purpose).trim()
    if (String(p.visualType || '').trim()) q.visual_type = String(p.visualType).trim()
    if (searchMode) q.search_mode = searchMode
    return q
  }
  const search = String(p.search || '').trim()
  // 非混合 或 无检索词 → 原单路口径（search_mode 服务端默认 keyword）
  if (!p.hybrid || !search) {
    const data = await fetchJsonPayload(() => t.server.get('/material/list', buildQuery()))
    return { items: pickListItems(data), total: pickListTotal(data) }
  }
  // 混合：并发 keyword + vector 两路（结构化过滤两路同带，仅 search_mode 不同）
  const [kwData, vecData] = await Promise.all([
    fetchJsonPayload(() => t.server.get('/material/list', buildQuery('keyword'))),
    fetchJsonPayload(() => t.server.get('/material/list', buildQuery('vector'))),
  ])
  const items = mergeHybridById(pickListItems(kwData), pickListItems(vecData))
  return { items, total: hybridTotalOf(pickListTotal(kwData), pickListTotal(vecData)) }
}

/** 图视素材批量删除：POST /material/delete {ids, delete_file}（服务端 2026-12-03
 *  升级：ids 批量优先，delete_file=true 连 NAS 源文件删，exists→delete→exists
 *  三段安全校验，删文件失败则保留记录并 500）；空 ids 直接返回 0；离线/报错抛可读文案 */
export async function deleteMaterials(ids: number[], deleteFile = true): Promise<number> {
  const t = getTintin()
  if (!t?.server?.post) throw new Error(searchErrorText(null))
  const clean = (Array.isArray(ids) ? ids : []).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
  if (!clean.length) return 0
  const data = await t.server.post('/material/delete', { ids: clean, delete_file: deleteFile })
  if (data === null || data === undefined) throw new Error(searchErrorText(null))
  if (typeof data === 'object' && 'error' in (data as Record<string, unknown>)) {
    throw new Error(String((data as Record<string, unknown>).error))
  }
  const deleted = Number((data as Record<string, unknown>)?.deleted)
  return Number.isFinite(deleted) ? deleted : clean.length
}

/** 镜头级语义检索（设计 §6.3/§8）：用户输入偏语义描述时走 POST /material/search/shots，
 *  命中附带 start_s/end_s 与镜头缩略图（mapShotEntries 容错解析）；结构化过滤仍走
 *  fetchMaterialGrid。空 query → []（不发请求）。离线/5xx → 抛 Error(可读文案)。 */
export async function fetchMaterialShots(p: {
  query: string
  minDurationS?: number
  topK?: number
  excludeParentIds?: Array<string | number>
  includeSources?: string[]
  /** 分镜结构化提示词（2026-12-04 服务端检索升级：内容增强+风格路融合；有则随请求上传） */
  promptStruct?: Record<string, unknown>
}): Promise<MaterialShotEntry[]> {
  const t = getTintin()
  if (!t?.server?.post) throw new Error(searchErrorText(null))
  const query = String(p.query || '').trim()
  if (!query) return []
  const body: Record<string, unknown> = { query, top_k: Math.max(1, Number(p.topK) || 20) }
  if (p.promptStruct && typeof p.promptStruct === 'object' && Object.keys(p.promptStruct).length) {
    body.prompt_struct = p.promptStruct
  }
  const dur = Number(p.minDurationS)
  if (Number.isFinite(dur) && dur > 0) body.min_duration_s = dur
  const excl = (p.excludeParentIds || []).map((x) => Number(x)).filter((n) => Number.isFinite(n))
  if (excl.length) body.exclude_parent_ids = excl
  const srcs = (p.includeSources || []).map((x) => String(x || '').trim()).filter(Boolean)
  if (srcs.length) body.include_sources = srcs
  const data = await fetchJsonPayload(() => t.server.post(API_PATHS.material.searchShots, body))
  return mapShotEntries(data)
}

/** 文案智剪智能匹配的服务端镜头候选池（计划 §D）：逐分镜脚本 POST
 *  /material/search/shots/batch，命中映射为 AssignPoolItem 兼容项（mapServerShotsToPool）。
 *  与本地 /montage/split 分割池并存（调用方 buildAssignCandidateSet 传 serverPool）。
 *  空 shots → []（不发请求）；startIdx 保证 scene.idx 与本地池不冲突。离线/5xx → 抛错。 */
export async function fetchShotPool(
  shots: Array<ShotQueryInput & { duration?: number }>,
  opts?: { topK?: number; minDurationS?: number; excludeParentIds?: Array<string | number>; includeSources?: string[]; startIdx?: number },
): Promise<ServerShotPoolItem[]> {
  const t = getTintin()
  if (!t?.server?.post) throw new Error(searchErrorText(null))
  const list = (shots || []).filter(Boolean)
  if (!list.length) return []
  const body: Record<string, unknown> = { shots: toBatchShots(list), top_k: Math.max(1, Number(opts?.topK) || 8) }
  const dur = Number(opts?.minDurationS)
  if (Number.isFinite(dur) && dur > 0) body.min_duration_s = dur
  const excl = (opts?.excludeParentIds || []).map((x) => Number(x)).filter((n) => Number.isFinite(n))
  if (excl.length) body.exclude_parent_ids = excl
  const srcs = (opts?.includeSources || []).map((x) => String(x || '').trim()).filter(Boolean)
  if (srcs.length) body.include_sources = srcs
  const data = await fetchJsonPayload(() => t.server.post(API_PATHS.material.searchShotsBatch, body))
  return mapServerShotsToPool(mapBatchShotHits(data), opts?.startIdx ?? 1)
}

/** 切片取文件（计划 §D-landing）：主链 POST /material/slice 同步取件；未直接
 *  返回文件时回退 POST /material/slice/task（素材队列 m_ 任务）+ 轮询 GET /tasks/{id}。
 *  返回切片产物相对 URL/路径（供调用方 toAbsolute + downloadResult 落临时文件，不入素材库）。
 *  秒→毫秒口径由 buildSliceBody 统一（shot_id 优先）。无产物/超时 → 抛错。 */
export async function requestShotSlice(
  hit: ShotHit,
  opts?: { format?: string; pollMs?: number; timeoutMs?: number },
): Promise<string> {
  const t = getTintin()
  if (!t?.server?.post) throw new Error(searchErrorText(null))
  // 1) 同步切片
  const sync = await fetchJsonPayload(() => t.server.post(API_PATHS.material.slice, buildSliceBody(hit, { format: opts?.format })))
  let file = extractSliceFile(sync)
  if (file) return file
  // 2) 队列任务 + 轮询
  const submit = await fetchJsonPayload(() => t.server.post(API_PATHS.material.sliceTask, buildSliceTaskBody(hit, { format: opts?.format })))
  const taskId = extractTaskId(submit)
  if (!taskId) throw new Error(searchErrorText(null))
  const pollMs = Math.max(500, Number(opts?.pollMs) || 2000)
  const deadline = Date.now() + Math.max(pollMs, Number(opts?.timeoutMs) || 120_000)
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs))
    const st = await fetchJsonPayload(() => t.server.get(API_PATHS.tasks.item(taskId)))
    file = extractSliceFile(st)
    if (file) return file
    if (isTaskFinished(st) && !file) throw new Error('切片任务已完成但未返回产物地址')
  }
  throw new Error('切片任务等待超时')
}

/**
 * 素材库/弹窗镜头命中项 → 切片产物绝对 URL（§C 取用走 slice，临时文件不入库）。
 * gridItemToShotHit 转切片入参 → requestShotSlice 取件 → serverUrl 绝对化。
 * 非镜头项→抛错（调用方 catch 后回退整条父源）。URL 仅在本数据层拼装（IRON-06）。
 */
export async function resolveShotPickSlice(it: Record<string, unknown>, serverUrl = ''): Promise<string> {
  const hit = gridItemToShotHit(it)
  if (!hit) throw new Error('非镜头命中项，无法切片取用')
  const rel = await requestShotSlice(hit, { format: 'mp4' })
  const u = String(rel || '')
  if (!u || /^https?:\/\//i.test(u)) return u
  return serverUrl ? serverUrl.replace(/\/$/, '') + u : u
}

/** 素材字段候选值：GET /material/distinct?field=brand|model|category（原版素材检索
 *  过滤下拉候选口径；失败回退空数组——候选缺失不阻塞弹窗，仍可手输过滤） */
export async function fetchMaterialDistinct(field: 'brand' | 'model' | 'category'): Promise<string[]> {
  const t = getTintin()
  if (!t?.server) return []
  try {
    return pickDistinctValues(await t.server.get('/material/distinct', { field }))
  } catch (_) {
    return []
  }
}

/** 图片视觉分类候选：GET /material/visual_types（AI 分析 + 路径特征精细分类，
 *  服务端已按 count 降序；失败回退空数组——候选缺失不阻塞，仍可看全部）
 *  2026-12-03 用户裁决：素材库图片 tab 下拉由硬编码「产品图/全部」改为动态枚举 */
export async function fetchMaterialVisualTypes(): Promise<Array<{ value: string; count: number }>> {
  const t = getTintin()
  if (!t?.server) return []
  try {
    return pickVisualTypes(await t.server.get('/material/visual_types'))
  } catch (_) {
    return []
  }
}

/** 音频库检索：GET /audio/library（keyword + category 过滤，契约已核实）
 *  2026-12-03 用户裁决：hybrid=true 且 keyword 非空时再并发语义
 *  GET /audio/library/search?q=（CLAP 向量），两路按 id 去重合并（关键词在前）；
 *  语义路失败不阻断关键词结果 */
export async function fetchAudioLibrary(p: { keyword?: string; category?: string; hybrid?: boolean }): Promise<PickerItem[]> {
  const t = getTintin()
  if (!t?.server) throw new Error(searchErrorText(null))
  const kw = String(p.keyword || '').trim()
  const cat = String(p.category || '').trim()
  const q: Record<string, unknown> = { page: 1, size: 60 }
  if (kw) q.keyword = kw
  if (cat) q.category = cat
  const kwItems = await fetchJsonList(() => t.server.get('/audio/library', q))
  if (!p.hybrid || !kw) return kwItems
  // 语义补充：/audio/library/search?q=（category 同带）；失败静默不阻断关键词结果
  try {
    const sq: Record<string, unknown> = { q: kw, limit: 60 }
    if (cat) sq.category = cat
    const vecItems = await fetchJsonList(() => t.server.get('/audio/library/search', sq))
    return mergeHybridById(kwItems, vecItems)
  } catch (_) {
    return kwItems
  }
}

/** 音频分类候选：GET /audio/categories（失败回退空 → 分类下拉仅「全部分类」） */
export async function fetchAudioCategories(): Promise<string[]> {
  const t = getTintin()
  if (!t?.server) return []
  try {
    const d = await t.server.get('/audio/categories')
    const arr = Array.isArray(d) ? d : ((d as any)?.categories ?? (d as any)?.items ?? [])
    return (Array.isArray(arr) ? arr : [])
      .map((x: unknown) =>
        typeof x === 'string' ? x : String((x as Record<string, unknown>)?.category ?? (x as Record<string, unknown>)?.name ?? '')
      )
      .filter(Boolean)
  } catch (_) {
    return []
  }
}

/** 脚本列表：GET /api/storyboard/scripts?topic=&page=1&page_size=100 */
export async function fetchScripts(kw: string): Promise<PickerItem[]> {
  const t = getTintin()
  if (!t?.server) throw new Error(searchErrorText(null))
  return fetchJsonList(() =>
    t.server.get('/api/storyboard/scripts', { topic: String(kw || '').trim(), page: 1, page_size: 100 })
  )
}

/* ── 搜索状态工厂（弹窗组件内消费；状态即 UI 三态数据） ─────── */

export function usePickerSearch(fetcher: (kw: string) => Promise<PickerItem[]>) {
  const kw = ref('')
  const items = ref<PickerItem[]>([])
  const loading = ref(false)
  const error = ref('')
  /** 是否已完成至少一次搜索（区分「未搜索」与「空结果」两种空态） */
  const searched = ref(false)

  async function run() {
    loading.value = true
    error.value = ''
    try {
      items.value = await fetcher(kw.value)
    } catch (e) {
      items.value = []
      error.value = (e as Error)?.message || String(e)
    } finally {
      loading.value = false
      searched.value = true
    }
  }

  /** 弹窗每次打开时重置（原版弹窗每次 exec 都重新加载） */
  function reset() {
    kw.value = ''
    items.value = []
    error.value = ''
    searched.value = false
  }

  return { kw, items, loading, error, searched, run, reset }
}
