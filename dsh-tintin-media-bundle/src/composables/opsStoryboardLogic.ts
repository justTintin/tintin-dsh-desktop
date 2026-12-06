// ═══════════════════════════════════════════════════════════════
// opsStoryboardLogic — 分镜脚本创作·纯函数层（无 vue / IPC 依赖）
// 对照原客户端 gui/storyboard_page.py：
//   · 生成 prompt（L2219-2230）：导演人设 + JSON 数组字段约定
//   · 解析（_fill_storyboard L2234-2254）：剥 ``` 包裹 / 失败回退单镜
//   · 镜头默认值（_make_shot_card / _render_shots L2130-2142）
//   · 服务端契约（_upload_storyboard_to_server L1564-1603）：
//     narration → audio；material_id int 化；saved_at 秒级 ISO；
//     product{brand,model,category,name} + 顶层同名四字段
//   · topic 清洗（L1496）：[\\/:*?"<>|\r\n\t] → '_'，截 40
// 服务端 Schema（API-GUIDE 已核实）：ScriptIn/Shot/ProductRef。
// ═══════════════════════════════════════════════════════════════

// 候选契约类型（仅类型引用，编译期擦除，无运行时依赖/循环；
// storyboardShotMatchLogic 不反向 import 本文件）
import type { StoryboardMaterialCandidate } from './storyboardShotMatchLogic'

/* ── 画幅 ───────────────────────────────────────────────────── */

export const RATIO_OPTIONS = ['9:16', '16:9', '1:1'] as const

/** tab.layout ↔ 服务端脚本 ratio 映射（2026-11-30 修复：同步/保存载荷曾写死 'vertical'，
 *  横屏脚本到服务端被记成竖屏）。服务端 ratio 口径 = RATIO_OPTIONS（9:16/16:9/1:1）；
 *  tab.layout 只有 vertical/horizontal（文案混剪生成时 1:1 不进本链）。 */
export function ratioOfLayout(layout: unknown): string {
  return String(layout ?? '') === 'horizontal' ? '16:9' : '9:16'
}
/** 服务端 ratio → tab.layout（应用脚本时回填，保证再次保存时口径一致） */
export function layoutOfRatio(ratio: unknown): string {
  return String(ratio ?? '') === '16:9' ? 'horizontal' : 'vertical'
}

export function ratioToOrient(ratio: string): string {
  return { '9:16': '竖屏', '16:9': '横屏', '1:1': '方形' }[ratio] ?? ratio
}

export function ratioToOrientFull(ratio: string): string {
  return { '9:16': '竖屏（9:16）', '16:9': '横屏（16:9）', '1:1': '方形（1:1）' }[ratio] ?? ratio
}

/* ── 生成 prompt（对齐 L2219-2230） ──────────────────────────── */

export function buildStoryboardPrompt(copyText: string, ratio: string): {
  systemPrompt: string
  userPrompt: string
} {
  const orient = ratioToOrientFull(ratio)
  return {
    systemPrompt:
      '你是专业短视频导演，把视频文案拆解为专业分镜脚本。'
      + '每个镜头需要包含镜别、画面描述、旁白台词、音效建议、建议时长（秒）。',
    userPrompt:
      `请把以下短视频文案拆解为分镜脚本（${orient}画幅），约 9 个镜头，`
      + '以 JSON 数组输出，每个元素含以下字段：\n'
      + '  "index"(整型镜头序号), "shot_type"(镜别，如特写/近景/中景/远景/全景/俯拍/仰拍/主观/空镜), '
      + '"visual"(画面描述，可作为即梦出图提示词), "audio"(旁白/台词), '
      + '"sfx"(音效建议，如无则留空字符串), "duration"(建议时长秒数，整型)。\n'
      + '严格只输出 JSON 数组，不要 ```json 包裹。\n\n文案：\n' + copyText,
  }
}

/* ── 解析（对齐 _fill_storyboard） ───────────────────────────── */

export interface StoryboardShot {
  index: number
  shot_type: string
  visual: string
  /** 服务端结构化提示词（2026-12-04 实测 POST /api/storyboard/generate 产物逐镜字段，
   *  extra=allow 存储；7/7 镜齐全）。prompt_zh/prompt_en=中英文结构化生成提示词
   *  （UI 默认折叠展示+可编辑）；其余四个是服务端增量重生成（detailed-prompts 按
   *  prompt_src_hash 判 skipped_unchanged）契约的一部分——客户端保存时必须原样透传，
   *  否则会把服务端提示词状态洗掉 */
  prompt_zh: string
  prompt_en: string
  prompt_full_en: string
  prompt_struct?: Record<string, unknown>
  prompt_src_hash: string
  prompt_error: string
  audio: string
  sfx: string
  duration: number
  /** 素材绑定（服务端 Shot 契约字段） */
  material_path: string
  material_type: string
  material_hash: string
  material_id: number
  /** 展示辅助（不上传）：素材名 */
  material_name?: string
  /** 镜头级选中时间范围（设计 §9.1；整条素材为 null）。顶层字段，选中回写；
   *  服务端 Shot 无此 schema，靠 extra=allow 透传往返（保存→读取需保留） */
  material_slice?: { start_s: number; end_s: number } | null
  /** 镜头级候选（设计 §9.1：现有契约扩展 start_s/end_s；整条素材候选可缺省时间范围） */
  material_candidates?: StoryboardMaterialCandidate[]
  /** AI 生成的音效（2026-09-22 用户裁决「音效包装」：按该镜音效提示词生成的音频地址
   *  与时长；客户端态字段——toServerShot 不上传，服务端 Shot 契约无此字段） */
  sfxWavUrl?: string
  sfxDurSec?: number
  /** 生成的音效本地落盘路径（音效包装时经 downloadResult 落 copy-montage/sfx/；
   *  导出器只吃本地文件，音效轨按此路径落段；落盘失败为空=导出时该镜跳过音效轨） */
  sfxWavLocal?: string
  /** 轨道视频源（2026-11-28 用户裁决：A-Roll 退役按镜制改整体停顿段制——分镜只留
   *  素材绑定轨(clipGroups 既有)/AI生成/在线搜索三轨产物挂 slots；同步走 attach/
   *  extract（clip_groups 同款，服务端原样透传），不入 toServerShot/normalizeShot 白名单 */
  slots?: ShotTrackSlots
  /** 右列复选标记（素材/AI生成 各自独立勾选；素材勾选=该镜开启按镜手动选择素材） */
  markMaterial?: boolean
  markAI?: boolean
  /** Remotion 复选（2026-12-06 用户裁决「生成默认绑定后勾选」：动效生成绑定即勾选，
   *  勾选且动效轨有产物 → 合成/导出最优先取该轨；与素材/AI 复选互不影响） */
  markRemotion?: boolean
}

/** 逐轨产物（local=本地落盘路径，合成/预览直接吃；url=远端地址）。
 *  stock 轨扩展（客户端镜头级素材检索接入·自动绑定）：服务端镜头命中/素材库镜头项
 *  写该轨时携带 parentId/startS/endS（整条父源 serve + 裁切时间范围，弹窗按范围播放）；
 *  在线免版权（Pexels/Pixabay）产物不带这三字段，行为不变。onlineId=在线素材 id
 *  （onlineKey，2026-12-06 逐镜去重 exclude_ids 用：单镜在线搜索剔除其它镜已绑定素材，
 *  客户端态字段不参与合成/导出）。 */
export interface ShotTrackSlots {
  stock?: { url: string; local: string; taskId?: string; parentId?: number; startS?: number; endS?: number; onlineId?: string }
  gen?: { local: string; taskId?: string }
  /** Remotion 动效轨（2026-12-04 用户裁决：占位瓦片点击进编辑器，服务端 /mg 渲染产物挂此；
   *  客户端态字段——不入 toServerShot/normalizeShot 白名单，不参与合成/导出（第五轨接入单独批次）） */
  remotion?: { url: string; local?: string; templateId?: string; taskId?: string; durSec?: number }
}

/** 镜头默认值归一（对齐 _render_shots L2130-2142） */
export function normalizeShot(raw: unknown, fallbackIndex: number): StoryboardShot {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  let index = fallbackIndex
  const idxRaw = Number(s.index)
  if (Number.isFinite(idxRaw) && idxRaw > 0) index = Math.trunc(idxRaw)
  const durRaw = Number(s.duration)
  return {
    index,
    shot_type: String(s.shot_type ?? '') || '近景',
    visual: String(s.visual ?? ''),
    // 服务端结构化提示词（2026-12-04 实测字段，见 StoryboardShot 注释）
    prompt_zh: String(s.prompt_zh ?? ''),
    prompt_en: String(s.prompt_en ?? ''),
    prompt_full_en: String(s.prompt_full_en ?? ''),
    prompt_struct: (s.prompt_struct && typeof s.prompt_struct === 'object' && !Array.isArray(s.prompt_struct))
      ? (s.prompt_struct as Record<string, unknown>)
      : undefined,
    prompt_src_hash: String(s.prompt_src_hash ?? ''),
    prompt_error: String(s.prompt_error ?? ''),
    audio: String(s.audio ?? ''),
    sfx: String(s.sfx ?? ''),
    duration: Number.isFinite(durRaw) && durRaw > 0 ? durRaw : 5,
    material_path: String(s.material_path ?? ''),
    material_type: String(s.material_type ?? ''),
    material_hash: String(s.material_hash ?? ''),
    material_id: toMaterialId(s.material_id),
    material_slice: normalizeMaterialSlice(s.material_slice),
    material_candidates: Array.isArray(s.material_candidates)
      ? (s.material_candidates as StoryboardMaterialCandidate[])
      : undefined,
    /** 默认勾选素材（1126 续批：素材复选默认全选）——复选互不影响多选；
     *  恢复路径在其后按原始 shots 覆写。2026-11-28 A-Roll 退役按镜制：无 markARoll */
    markMaterial: true,
  }
}

function toMaterialId(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.trunc(n) : 0
}

/** material_slice 归一：合法对象 → {start_s,end_s}（number）；其余（含缺失/整条素材）→ null */
function normalizeMaterialSlice(v: unknown): { start_s: number; end_s: number } | null {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>
    const start = Number(o.start_s)
    const end = Number(o.end_s)
    if (Number.isFinite(start) && Number.isFinite(end)) return { start_s: start, end_s: end }
  }
  return null
}

export interface ParseStoryboardResult {
  shots: StoryboardShot[]
  /** 解析失败时的原始回退标记（对齐 L2247-2248：原始结果放入第一格） */
  fallback: boolean
}

/** LLM 输出 → 镜头数组：剥 ``` 包裹 → JSON 解析 → 失败回退单镜 */
export function parseStoryboardShots(content: string): ParseStoryboardResult {
  let text = (content || '').trim()
  if (text.startsWith('```')) {
    text = text.replace(/^`+/, '').replace(/`+$/, '')
    if (text.toLowerCase().startsWith('json')) text = text.slice(4)
    text = text.trim()
  }
  let arr: unknown
  try {
    arr = JSON.parse(text)
  } catch (_) {
    arr = null
  }
  if (!Array.isArray(arr)) {
    return {
      shots: [normalizeShot({ index: 1, visual: content, audio: '', sfx: '', duration: 5 }, 1)],
      fallback: true,
    }
  }
  return { shots: arr.map((s, i) => normalizeShot(s, i + 1)), fallback: false }
}

/** 镜头总时长（秒） */
export function totalDuration(durations: number[]): number {
  return durations.reduce((acc, d) => acc + (Number(d) || 0), 0)
}

/* ── topic 清洗 / 默认命名（对齐 L1496 + _default_storyboard_name） ── */

export function sanitizeTopic(topic: string): string {
  return (topic || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 40)
}

/** 默认 topic：分镜脚本_YYYYMMDD_HHMM（原版为文案标题+日期；新端无飞书选题，取时间戳） */
export function defaultStoryboardTopic(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const d = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`
  const t = `${p(now.getHours())}${p(now.getMinutes())}`
  return `分镜脚本_${d}_${t}`
}

/* ── 已有脚本·继续创作（对齐 _continue_from_script/_apply_server_script
      L1781-1822 + storyboard_client.py list/get 注释口径） ─────────── */

/** 脚本列表摘要项（GET /api/storyboard/scripts → [{id, topic, ratio, shot_count, saved_at}]） */
export interface ScriptSummary {
  id: string
  topic: string
  ratio: string
  shotCount: number
  savedAt: string
  /** 服务端组装的产品展示名（2026-09-22 契约更新：brand · model，可空） */
  displayName: string
}

/** {items}|{data}|{results}|裸数组 容错展开（同产品库域口径） */
export function extractScriptItems(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[]
  if (data && typeof data === 'object') {
    for (const key of ['items', 'data', 'results']) {
      const v = (data as Record<string, unknown>)[key]
      if (Array.isArray(v)) return v as Record<string, unknown>[]
    }
  }
  return []
}

/** 列表摘要项 → 下拉选项（label 对齐原版 L1769-1771：[选题] N镜 · 保存时间）；
 *  2026-09-22 契约更新：服务端新增 display_name（品牌 · 型号组装，原值透传） */
export function toScriptOption(it: Record<string, unknown>): ScriptSummary | null {
  const id = String(it.id ?? '').trim()
  if (!id) return null
  const saved = String(it.saved_at ?? '').trim()
  return {
    id,
    topic: String(it.topic ?? '').trim(),
    ratio: String(it.ratio ?? '').trim(),
    shotCount: Number(it.shot_count) || 0,
    savedAt: saved,
    displayName: String(it.display_name ?? '').trim(),
  }
}

export interface ScriptDetail {
  topic: string
  ratio: string
  shots: Record<string, unknown>[]
  product: Record<string, string>
}

/**
 * 脚本详情响应解析（GET /api/storyboard/scripts/{id} 响应为空 schema）。
 * 兼容 {script:{...}} 包裹 / 裸 dict；字段宽容取值；产品上下文对齐
 * _apply_server_script L1811-1819：script.product 优先，顶层同名四字段兑底。
 */
export function parseScriptDetail(data: unknown): ScriptDetail | null {
  if (!data || typeof data !== 'object') return null
  const raw = data as Record<string, unknown>
  const s = (raw.script && typeof raw.script === 'object' ? raw.script : raw) as Record<string, unknown>
  const prodRaw = s.product && typeof s.product === 'object' ? (s.product as Record<string, unknown>) : {}
  const pick = (k: string): string => String(prodRaw[k] ?? s[k] ?? '')
  const shots = Array.isArray(s.shots) ? (s.shots as Record<string, unknown>[]) : []
  return {
    topic: String(s.topic ?? '').trim(),
    ratio: String(s.ratio ?? '').trim(),
    shots,
    product: {
      brand: pick('brand'),
      model: pick('model'),
      category: pick('category'),
      name: pick('name'),
    },
  }
}

/** 视频文案 = 镜头旁白拼接（_apply_server_script L1801-1802 口径） */
export function copyFromShots(shots: Record<string, unknown>[]): string {
  const lines = shots
    .map((sh) => String((sh as Record<string, unknown>).audio ?? '').trim())
    .filter(Boolean)
  return lines.join('\n')
}

/* ── 大模型调整文案（对齐 _adjust_copy L1852-1871） ───────────── */

export function buildAdjustCopyPrompt(input: {
  copyText: string
  extraPrompt?: string
  styleText?: string
}): { systemPrompt: string; userPrompt: string } {
  const parts = [`原始视频文案：\n${input.copyText}`]
  if (input.styleText?.trim()) parts.push(`风格化要求（HOW to write）：\n${input.styleText.trim()}`)
  if (input.extraPrompt?.trim()) parts.push(`额外要求：\n${input.extraPrompt.trim()}`)
  parts.push('请根据以上要求重新输出优化后的视频文案，保持核心信息不变，只调整表达风格和措辞。')
  return {
    systemPrompt: '你是专业的短视频文案创作者，根据用户要求对视频文案进行优化和调整。',
    userPrompt: parts.join('\n\n'),
  }
}

/* ── 服务端保存契约（ScriptIn，对齐 L1564-1603） ─────────────── */

export interface ScriptProductRef {
  brand: string
  model: string
  category: string
  name: string
}

export interface ScriptSaveInput {
  topic: string
  ratio: string
  shots: StoryboardShot[]
  product?: Partial<ScriptProductRef> | null
  now?: Date
}

/** 渲染层镜头 → 服务端 Shot（narration→audio 已在字段层；material_id int 化） */
export function toServerShot(s: StoryboardShot): Record<string, unknown> {
  return {
    index: s.index,
    shot_type: s.shot_type,
    duration: s.duration,
    visual: s.visual,
    // 服务端结构化提示词（2026-12-04 实测）：非空才带，extra=allow 透传往返；
    // 读取侧 normalizeShot 回填——保存链路不得洗掉服务端 prompt 状态
    ...(String(s.prompt_zh ?? '').trim() ? { prompt_zh: String(s.prompt_zh) } : {}),
    ...(String(s.prompt_en ?? '').trim() ? { prompt_en: String(s.prompt_en) } : {}),
    ...(String(s.prompt_full_en ?? '').trim() ? { prompt_full_en: String(s.prompt_full_en) } : {}),
    ...(s.prompt_struct ? { prompt_struct: s.prompt_struct } : {}),
    ...(String(s.prompt_src_hash ?? '').trim() ? { prompt_src_hash: String(s.prompt_src_hash) } : {}),
    ...(String(s.prompt_error ?? '').trim() ? { prompt_error: String(s.prompt_error) } : {}),
    audio: s.audio,
    sfx: s.sfx,
    material_path: s.material_path,
    material_type: s.material_type,
    material_hash: s.material_hash,
    material_id: toMaterialId(s.material_id),
    // 镜头级：选中时间范围恒带（整条素材=null）；候选仅非空时带（服务端 extra=allow 透传）
    material_slice: s.material_slice ?? null,
    ...(s.material_candidates && s.material_candidates.length
      ? { material_candidates: s.material_candidates }
      : {}),
  }
}

export function buildScriptPayload(input: ScriptSaveInput): Record<string, unknown> {
  const shots = (input.shots || []).map(toServerShot)
  const prod = input.product || {}
  const now = input.now ?? new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const savedAt = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
    + `T${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`
  const brand = String(prod.brand ?? '')
  const model = String(prod.model ?? '')
  const category = String(prod.category ?? '')
  const name = String(prod.name ?? '')
  return {
    topic: sanitizeTopic(input.topic) || '未命名分镜脚本',
    ratio: input.ratio,
    total_duration: totalDuration(shots.map((s) => Number(s.duration))),
    shot_count: shots.length,
    shots,
    saved_at: savedAt,
    product: { brand, model, category, name },
    // 2026-09-22 契约更新：多产品绑定（ProductRef[]，字段与单 product 同构）——
    // 客户端当前单产品流程绑定一条；任一字段非空才带上
    products: [brand, model, category, name].some(Boolean) ? [{ brand, model, category, name }] : [],
    brand,
    model,
    category,
    name,
  }
}
