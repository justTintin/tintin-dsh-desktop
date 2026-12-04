// ═══════════════════════════════════════════════════════════════
// storyboardShotMatchLogic.ts — 分镜镜头级匹配纯函数逻辑层
// （素材管理与镜头匹配设计文档 §6.1/§8/§9.1；零 IPC/DOM，IRON-07）
// 数据流：buildShotQuery（raw visual 清洗）→ 数据层 POST /material/search/shots
// → mapShotHits（响应容错解析）→ toCandidate（material_candidates 扩展
// start_s/end_s）；选中后 buildSliceBody 组装 /material/slice 请求体（秒→毫秒）。
// 分层：本文件纯函数，HTTP/URL 全在数据层（useOpsStoryboard / picker data，IRON-06）。
// 契约来源：设计 §8 + 服务端 openapi 实测（SearchShotsBody/BatchSearchBody/SliceBody；
// 响应为自由格式 → mapShotHits 容错解析 {results}|{items}|{data}|裸数组）。
// ═══════════════════════════════════════════════════════════════

/** 镜头级候选命中（解析后的规整结构；秒为口径，slice 层再转毫秒） */
export interface ShotHit {
  /** material_shots.id（slice/缩略图首选，缺失 → null） */
  shotId: number | null
  /** 父源视频 id（parent_id；回退整条素材也以此定位） */
  parentId: number
  /** 候选自身的 material_id（essence 物理切片时可能直接给；无则 null） */
  materialId: number | null
  startS: number
  endS: number
  score: number
  /** 镜头缩略图相对 URL（/material/shot_thumb/{id}） */
  thumbUrl: string
  filename: string
  reason: string
  /** 命中引擎名（§8：逐条 engine，缺回退响应级 engine；无 → 空串/缺省） */
  engine?: string
  /** 服务端命中备注（§8 note；无 → 空串/缺省） */
  note?: string
}

/** 分镜扩展候选项（设计 §9.1：现有 source/type/provider/thumb/author/stock_id/rank
 *  全保留，追加 start_s/end_s——整条素材候选则不带时间范围） */
export interface StoryboardMaterialCandidate {
  source: string
  type: string
  provider: string
  match_score: number
  thumb: string
  rank: number
  start_s?: number
  end_s?: number
  filename?: string
  reason?: string
  author?: string
  stock_id?: string
}

/** buildShotQuery 输入（结构最小化，不绑死 StoryboardShot） */
export interface ShotQueryInput {
  visual?: string
  audio?: string
  name?: string
  /** 服务端结构化提示词（2026-12-04 实测 /api/storyboard/generate 产物字段；
   *  检索请求随 query 一起上传——服务端做内容增强 + 风格运镜降权融合
   *  （shot_match_style_weight），不传兼容但吃不到增强） */
  prompt_struct?: Record<string, unknown>
}

/**
 * 生成风格尾缀（设计 §6.1 步骤 2：去生成风格描述，保留主体/动作/场景/景别）。
 * 中英混排，大小写不敏感；词序按长度降序，避免「电影」抢先吞掉「电影感」。
 */
const STYLE_TAIL_WORDS = [
  '镜头语言', '电影感', '电影级', '超清', '高清', '画质', '光影', '构图', '景深',
  '运镜', '渲染', '细节丰富', '通透', '质感', '8K', '4K', '2K', '1080P', '720P',
  'ultra hd', 'photorealistic', 'cinematic', 'rendering',
]
const STYLE_TAIL_RE = new RegExp(
  STYLE_TAIL_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'gi',
)

/** ≤120 字（设计 §6.1 步骤 2；按码点截断，不劈开代理对） */
export const SHOT_QUERY_MAX_LEN = 120

/**
 * 构造镜头检索 query（设计 §6.1 v1，0 次 LLM）：
 * query = visual；空回退 audio，再空回退 name；去风格尾缀 + 压缩空白 + 截断 120 字。
 */
export function buildShotQuery(shot: ShotQueryInput | null | undefined): string {
  const raw = String(shot?.visual ?? '').trim()
    || String(shot?.audio ?? '').trim()
    || String(shot?.name ?? '').trim()
  if (!raw) return ''
  const cleaned = raw.replace(STYLE_TAIL_RE, ' ').replace(/\s+/g, ' ').trim()
  const chars = Array.from(cleaned)
  return chars.length > SHOT_QUERY_MAX_LEN ? chars.slice(0, SHOT_QUERY_MAX_LEN).join('') : cleaned
}

/* ── 响应容错解析（同 opsMaterialPickerData pickListItems 口径）──────── */

function pickList(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>
    const arr = d.results ?? d.items ?? d.data ?? []
    if (Array.isArray(arr)) return arr.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]
  }
  return []
}

function numOr(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** 单条原始命中 → ShotHit；缺 parent_id（无法定位源视频）→ null（丢弃）。
 *  engine 逐条优先，缺则用调用方传入的回退值（响应级/组级）；note 仅逐条。 */
function mapOne(it: Record<string, unknown>, fallbackEngine?: string): ShotHit | null {
  const parentIdRaw = it.parent_id ?? it.material_id ?? it.mid
  const parentId = Number(parentIdRaw)
  if (!Number.isFinite(parentId) || parentId <= 0) return null
  const startS = numOr(it.start_s ?? it.start, 0)
  const endS = numOr(it.end_s ?? it.end, startS)
  const shotIdRaw = it.shot_id ?? it.id
  const shotId = Number.isFinite(Number(shotIdRaw)) && Number(shotIdRaw) > 0 ? Math.trunc(Number(shotIdRaw)) : null
  const materialId = Number.isFinite(Number(it.material_id)) && Number(it.material_id) > 0 ? Math.trunc(Number(it.material_id)) : null
  const engine = String(it.engine ?? fallbackEngine ?? '')
  const note = String(it.note ?? '')
  return {
    shotId,
    parentId: Math.trunc(parentId),
    materialId,
    startS,
    endS,
    score: numOr(it.score ?? it.match_score, 0),
    thumbUrl: String(it.thumb_url ?? it.thumb ?? ''),
    filename: String(it.filename ?? it.name ?? it.title ?? ''),
    reason: String(it.reason ?? ''),
    engine,
    note,
  }
}

/** 顶层响应级 engine（自由格式容错：仅非数组对象且带 engine 时取，无 → 空串） */
function respEngine(data: unknown): string {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ''
  return String((data as Record<string, unknown>).engine ?? '')
}

/**
 * /material/search/shots[/batch] 响应 → ShotHit[]（空/非法一律 []，不抛）。
 * 无 end 的条目按 start 兜底；缺 parent_id 的条目丢弃（无法裁切定位）。
 */
export function mapShotHits(data: unknown): ShotHit[] {
  const fb = respEngine(data) || undefined
  const out: ShotHit[] = []
  for (const it of pickList(data)) {
    const hit = mapOne(it, fb)
    if (hit) out.push(hit)
  }
  return out
}

/**
 * /material/search/shots/batch 响应 → 扁平 ShotHit[]（§8 批量：逐 shot_index 分组）。
 * 兼容三种形态：① 分组形态（2026-12 服务端升级实测）——分组数组在顶层 `shots` 键
 * （{script_id, shots:[{shot_index, results:[…]}], engine}）；② 旧分组形态——分组数组在
 * results/items 键，命中缺 parent_id 时回落组级 parent_id/material_id；③ 裸列表/单响应
 * 形态——退化为 mapShotHits(data)。无 parent 的命中一律丢弃（无法定位源片）；空/非法 → []。
 */
export function mapBatchShotHits(data: unknown): ShotHit[] {
  const resp = respEngine(data)
  const raw = (data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {})
  const groups = Array.isArray(raw.shots)
    ? (raw.shots.filter((g) => g && typeof g === 'object') as Record<string, unknown>[])
    : pickList(data)
  const out: ShotHit[] = []
  let sawGroup = false
  for (const g of groups) {
    const inner = g.results ?? g.hits ?? g.items
    if (!Array.isArray(inner)) continue
    sawGroup = true
    const groupParent = g.parent_id ?? g.material_id
    const groupEngine = String(g.engine ?? '') || resp || undefined
    for (const it of inner) {
      if (!it || typeof it !== 'object') continue
      const raw = it as Record<string, unknown>
      const merged = (groupParent != null && raw.parent_id == null && raw.material_id == null)
        ? { ...raw, parent_id: groupParent }
        : raw
      const hit = mapOne(merged, groupEngine)
      if (hit) out.push(hit)
    }
  }
  return sawGroup ? out : mapShotHits(data)
}

/* ── 候选映射 / slice 请求体 ─────────────────────────────────────── */

/** 命中 → material_candidates[i]（设计 §9.1：source=material://{parent}，追加时间范围） */
export function toCandidate(hit: ShotHit, rank: number): StoryboardMaterialCandidate {
  const c: StoryboardMaterialCandidate = {
    source: `material://${hit.parentId}`,
    type: 'video',
    provider: 'local',
    match_score: hit.score,
    thumb: hit.thumbUrl,
    rank,
    start_s: hit.startS,
    end_s: hit.endS,
  }
  if (hit.filename) c.filename = hit.filename
  if (hit.reason) c.reason = hit.reason
  return c
}

export interface SliceBodyOptions {
  format?: string
  handleS?: number
  /** 预览低码率取件：紧裁剪（handle_s 默认 0，不额外留头尾）+ 容器默认 mp4（§B-28） */
  preview?: boolean
}

/**
 * 命中 → /material/slice 请求体（§7.1 SliceBody；秒→毫秒）。
 * 优先 shot_id（服务端直读 material_shots）；无 shot_id 回落 material_id（=parent）+ 毫秒。
 * preview 模式取最紧片段（handle_s 默认 0）以加快预览，不发明服务端未知参数。
 *
 * return_url 恒为 true（2026-12-05 契约对齐）：服务端 openapi SliceBody.return_url 默认 false
 * = 直接回 video/mp4 二进制流 + X-Slice-Meta 头（P2 落地起即如此，从未默认回 JSON）。渲染层桥
 * callServer 只回 JSON body（丢响应头，二进制序列化成字节数组过不了 IPC），经桥调用必须显式
 * 要 JSON {url, expires_at, expires_in, meta}——url 是签名短链（相对路径
 * /material/slice/file/{token}，实测有效期 ≈600s），调用方 toAbsolute 后须立即取件。
 */
export function buildSliceBody(hit: ShotHit, opts?: SliceBodyOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  const mid = hit.shotId != null ? hit.shotId : (hit.materialId ?? hit.parentId)
  if (hit.shotId != null) body.shot_id = hit.shotId
  else body.material_id = mid
  body.start_ms = Math.round(hit.startS * 1000)
  body.end_ms = Math.round(hit.endS * 1000)
  const handleS = opts?.handleS ?? (opts?.preview ? 0 : undefined)
  if (handleS != null) body.handle_s = handleS
  const format = opts?.format ?? (opts?.preview ? 'mp4' : undefined)
  if (format) body.format = format
  body.return_url = true
  return body
}

/** 可按字段读取的普通对象（排除 null/数组；字节数组、裸数组都不是取件响应） */
function isRecord(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x)
}

/** 切片响应 → 结果文件相对 URL/路径（容错：file_url/url/output/path/file，
 *  允许 result/data 包裹；无 → 空串）。仅取第一个非空字符串字段。
 *  return_url 响应取顶层 url（排在 path 前：meta.path 是服务端文件系统路径，客户端取不到）。 */
export function extractSliceFile(data: unknown): string {
  if (!isRecord(data)) return ''
  const scopes = [data, data.result, data.data].filter(isRecord)
  for (const s of scopes) {
    for (const k of ['file_url', 'url', 'output', 'path', 'file']) {
      const v = s[k]
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
  }
  return ''
}

/** return_url 响应 → 签名短链剩余有效时长（毫秒）。优先 expires_in（秒），回落
 *  expires_at（epoch 秒；>1e12 容错为毫秒口径）相对 nowMs。缺失/非法/已过期 → 0
 *  （调用方据此不缓存，下次重新取件）。纯函数（nowMs 注入，可单测）。 */
export function extractSliceUrlTtlMs(data: unknown, nowMs: number = Date.now()): number {
  if (!isRecord(data)) return 0
  const sec = Number(data.expires_in)
  if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000)
  const at = Number(data.expires_at)
  if (Number.isFinite(at) && at > 0) return Math.max(0, (at > 1e12 ? at : at * 1000) - nowMs)
  return 0
}

/** 取件短链缓存的安全余量：剩余时长不超过它则不缓存（避免缓存后转眼过期，如预览视频 404） */
export const SLICE_URL_CACHE_SAFETY_MS = 30_000

/** 取件响应 → 可缓存的短链条目 {url, expiresAt}（过期时刻=now+剩余时长−安全余量）。
 *  无 url / 剩余时长未知或不足安全余量 → null（不缓存，下次重新取件）。纯函数。 */
export function sliceUrlCacheEntry(data: unknown, nowMs: number = Date.now()): { url: string; expiresAt: number } | null {
  const url = extractSliceFile(data)
  const ttl = extractSliceUrlTtlMs(data, nowMs)
  if (!url || ttl <= SLICE_URL_CACHE_SAFETY_MS) return null
  return { url, expiresAt: nowMs + ttl - SLICE_URL_CACHE_SAFETY_MS }
}

/** 切片临时文件名（与素材库目录隔离）：`slice_{idx}_{sanitize}.mp4`；扩展名固定 mp4 */
export function sliceTempName(idx: number, name: string): string {
  const base = String(name || '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\.[a-zA-Z0-9]+$/, '').trim() || 'clip'
  return `slice_${Math.max(0, Math.floor(Number(idx) || 0))}_${base}.mp4`
}

/**
 * 分镜镜头数组 → /material/search/shots/batch 的 shots 入参（§14-15）。
 * shot_index 用数组下标（0-based，服务端按此回填），duration 取分镜字段（秒）。
 */
export function toBatchShots(shots: Array<ShotQueryInput & { duration?: number }>): Record<string, unknown>[] {
  return (shots || []).map((s, i) => ({
    shot_index: i,
    visual: buildShotQuery(s),
    audio: String(s.audio ?? '').trim(),
    duration: numOr(s.duration, 0),
    // 结构化提示词随镜上传（2026-12-04 服务端检索内容升级）：仅非空对象才带，
    // 不带 query_source（可选字段，服务端缺省自动口径）
    ...((s.prompt_struct && typeof s.prompt_struct === 'object' && Object.keys(s.prompt_struct).length)
      ? { prompt_struct: s.prompt_struct }
      : {}),
  }))
}

/* ── §C 接入前置核验④：镜头索引未灌满会使主链路空结果 → shots/status 探测 ── */

export interface ShotsStatus {
  /** 索引是否可用（enabled 优先，缺省用 total_shots>0 推断） */
  enabled: boolean
  totalShots: number
  /** 是否真正拿到可读状态：403/error/非法 → false（不可得，不据此判定索引坏） */
  probed: boolean
}

/**
 * GET /material/shots/status 响应 → 规整状态（纯函数，容错）。
 * shots/status 属管理端点（require_lan_admin），非管理会话常返 403：
 * 此时 probed=false，调用方不得据此阻断主链，仅在有明确 enabled/total_shots=0
 * 时才提示「索引未就绪」（设计 §接入前置核验④）。
 */
export function parseShotsStatus(data: unknown): ShotsStatus {
  if (!data || typeof data !== 'object') return { enabled: false, totalShots: 0, probed: false }
  const d = data as Record<string, unknown>
  const detail = typeof d.detail === 'string' ? d.detail : ''
  if (d.error != null || /403|forbidden|unauthoriz|admin/i.test(detail)) {
    return { enabled: false, totalShots: 0, probed: false }
  }
  const scope = (d.data && typeof d.data === 'object' ? d.data : d) as Record<string, unknown>
  const rawTotal = scope.total_shots ?? scope.indexed ?? d.total_shots
  const totalShots = Math.max(0, Math.floor(Number(rawTotal) || 0))
  const enabledFlag = typeof scope.enabled === 'boolean' ? scope.enabled : totalShots > 0
  // 空索引（total_shots=0）即便服务端报 enabled=true 也视为不可用（主链会空结果）
  const enabled = enabledFlag && totalShots > 0
  const probed = scope.enabled != null || scope.total_shots != null || scope.indexed != null
  return { enabled: probed ? enabled : false, totalShots, probed }
}
