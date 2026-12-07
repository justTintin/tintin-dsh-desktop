// ═══════════════════════════════════════════════════════════════
// materialLibraryLogic.ts — 素材库（媒体工具卡）纯函数逻辑层
// （无 vue 依赖，可单测；铁律 8：纯逻辑下沉，编排壳可替换）
// 2026-09-29 用户裁决：原「音频生成」卡升级为「素材库」（三 tab 视频/图片/音频）。
// 图视域条目字段容错与「选择素材」弹窗（WbPickMaterialDialog）同口径——
// 两处消费同一 /material/list 自由格式响应；弹窗保持不动（选择语义=入会话池），
// 本模块先服务素材库页（选择语义=下载到本地），弹窗后续可就近收编。
// 镜头级（设计 §6.3/§8/§9）：/material/search/shots 命中 → 素材库镜头条目（时间
// 范围 + 镜头缩略图相对路径 + 取用走 slice）；复用 storyboardShotMatchLogic.mapShotHits
// 容错解析（同包，零 HTTP，IRON-06/07）。
// ═══════════════════════════════════════════════════════════════

import { API_PATHS } from '../types/server-api'
import { mapShotHits, type ShotHit } from './storyboardShotMatchLogic'

/** /material/list 条目（自由格式响应经 pickListItems 容错后的对象） */
export type MaterialGridItem = Record<string, unknown>

/** 素材键（material_id 优先、回落 id；弹窗 midOf 同口径；缩略图/预览/下载共用） */
export function materialGridKey(it: MaterialGridItem | null | undefined): string {
  return String(it?.material_id ?? it?.id ?? '').trim()
}

/** 使用次数：usage_count_total（原素材=源热度=自身+分割片段聚合）优先，
 *  回落 usage_count（分割片段=自身）；缺失/非正数 → 0（徽标不显示） */
export function usageCountOf(it: MaterialGridItem | null | undefined): number {
  const total = Number(it?.usage_count_total)
  if (Number.isFinite(total) && total > 0) return total
  return Number(it?.usage_count) || 0
}

/** 卡片主文案：filename || name || 键 || 「未命名素材」（弹窗 mainText 同口径） */
export function materialMainText(it: MaterialGridItem | null | undefined): string {
  return String(it?.filename || it?.name || materialGridKey(it) || '未命名素材')
}

/** 服务端下发真实地址（2026-12-07 服务端实测已下发，用户实测样本 ID 820990：
 *  path=share 内完整相对路径（苏宁视频/惠普/…/11-13(1)-封面.jpg）、
 *  network_path=http 网络地址（浏览器直接可开）；挂账「客户端侧」闭环：
 *  副行此前只画合成"分类/share"，没画服务端路径字段） */
export function materialRealPath(it: MaterialGridItem | null | undefined): string {
  return String(it?.network_path || '').trim() || String(it?.path || '').trim()
}

/** 卡片副文案/预览副行：服务端下发了真实地址（network_path 优先，回落 path）
 *  则原样显示（URL 过长由省略+悬浮 title 兜底）；无路径字段的条目回落旧口径
 *  品牌 / 型号 / 分类（素材条目无 category 字段实测，分类语义回落 share_name，
 *  弹窗 subText 同口径） */
export function materialSubText(it: MaterialGridItem | null | undefined): string {
  const real = materialRealPath(it)
  if (real) return real
  const seg = [
    String(it?.brand || ''),
    String(it?.model || ''),
    String(it?.category || it?.share_name || ''),
  ]
    .filter(Boolean)
    .join(' / ')
  return seg
}

/** 预览信息·素材 ID（id ?? material_id——注意与 materialGridKey 相反序，
 *  弹窗 metaId 同口径：/material/list 条目实测字段为 id） */
export function materialMetaId(it: MaterialGridItem | null | undefined): string {
  return String(it?.id ?? it?.material_id ?? '').trim()
}

/** 预览信息·文件 Hash（/material/list 条目实测字段 file_hash；缺失 → ''） */
export function materialMetaHash(it: MaterialGridItem | null | undefined): string {
  return String(it?.file_hash ?? '').trim()
}

/** 预览种类：media_type=image → image，否则一律按 video（弹窗 previewKind 同口径：
 *  类型字段缺失时不误伤视频预览） */
export function previewKindOf(it: MaterialGridItem | null | undefined): 'image' | 'video' {
  return String(it?.media_type || '').toLowerCase() === 'image' ? 'image' : 'video'
}

/** 分页总页数：total 缺失（-1，服务端未给分页字段）→ 单页 1 */
export function totalPagesOf(total: number, size: number): number {
  return total < 0 ? 1 : Math.max(1, Math.ceil(total / Math.max(1, size)))
}

/** 分页器可见性：总数不超一页时不显示（弹窗 hasPager 同口径） */
export function pagerVisible(total: number, size: number): boolean {
  return total > size
}

const ILLEGAL_NAME_RE = /[\\/:*?"<>|\r\n]+/g

/** 下载落盘文件名：filename 优先；缺失回退「素材{键}.{类型扩展名}」；
 *  键也缺失 →「未命名素材.{ext}」。非法文件名字符统一替换下划线（Windows 集内） */
export function downloadFileNameOf(it: MaterialGridItem | null | undefined): string {
  const ext = previewKindOf(it) === 'image' ? 'jpg' : 'mp4'
  const raw = String(it?.filename || '').trim()
  const base = raw || (materialGridKey(it) ? `素材${materialGridKey(it)}` : '未命名素材')
  const name = base.replace(ILLEGAL_NAME_RE, '_')
  return /\.[A-Za-z0-9]{1,8}$/.test(name) ? name : `${name}.${ext}`
}

/** 目录 + 文件名拼落盘路径（dialog.openDir 返回本机绝对路径；按系统主分隔符拼接，
 *  去重尾部分隔符。纯字符串拼接，不做 fs 校验——失败由下载层如实上报） */
export function joinDownloadPath(dir: string, name: string): string {
  const d = String(dir || '').trim()
  if (!d) return name
  const sep = d.includes('\\') ? '\\' : '/'
  return d.replace(/[\\/]+$/, '') + sep + String(name || '').trim()
}

/* ── 镜头级条目（/material/search/shots 命中 → 素材库展示/取用）──────── */

/** 素材库镜头条目：父源 + 镜头 + 时间范围（秒）+ score + 缩略图相对路径。
 *  thumbRel 为相对路径，绝对化（拼 serverUrl）在数据层，组件零 URL（IRON-06） */
export interface MaterialShotEntry {
  key: string
  parentId: number
  shotId: number | null
  startS: number
  endS: number
  score: number
  filename: string
  reason: string
  thumbRel: string
}

/** ShotHit → 素材库镜头条目（thumb 缺省回填 shot_thumb 相对路径；key 带父源+起始毫秒） */
export function shotHitToEntry(h: ShotHit): MaterialShotEntry {
  return {
    key: `material://${h.parentId}#${Math.round(h.startS * 1000)}`,
    parentId: h.parentId,
    shotId: h.shotId,
    startS: h.startS,
    endS: h.endS,
    score: h.score,
    filename: h.filename,
    reason: h.reason,
    thumbRel: h.thumbUrl || (h.shotId != null ? API_PATHS.material.shotThumb(h.shotId) : ''),
  }
}

/** /material/search/shots 响应 → 镜头条目列表（复用 mapShotHits 容错，空/非法 → []） */
export function mapShotEntries(data: unknown): MaterialShotEntry[] {
  return mapShotHits(data).map(shotHitToEntry)
}

/**
 * 网格/弹窗镜头命中项 → ShotHit（§C 取用走 slice：下载/取件前先转成切片入参）。
 * 仅镜头命中（is_shot 且有合法 start_s/end_s、end>start）可切片；否则 null
 * （调用方回退整条父源）。parentId 取 material_id/id；shotId 取 shot_id（缺→null→slice 回落）。
 */
export function gridItemToShotHit(it: MaterialGridItem | null | undefined): ShotHit | null {
  if (!it || typeof it !== 'object' || !it.is_shot) return null
  const parentId = Number(it.material_id ?? it.id)
  const startS = Number(it.start_s)
  const endS = Number(it.end_s)
  if (!Number.isFinite(parentId) || !Number.isFinite(startS) || !Number.isFinite(endS) || endS <= startS) return null
  const rawShot = it.shot_id
  const shotId = rawShot == null || rawShot === '' ? null : Number(rawShot)
  return {
    shotId: shotId != null && Number.isFinite(shotId) ? shotId : null,
    parentId,
    materialId: null,
    startS,
    endS,
    score: Number(it.score) || 0,
    thumbUrl: String(it.thumb_rel ?? ''),
    filename: String(it.filename ?? ''),
    reason: '',
  }
}

/** 时间范围副文案：12.0s–16.5s；end≤0 或 end<start 或非数 → '' */
export function shotRangeText(startS: number, endS: number): string {
  const s = Number(startS)
  const e = Number(endS)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= 0 || e < s) return ''
  return `${s.toFixed(1)}s–${e.toFixed(1)}s`
}

/** 时长副文案：4.5s；end≤start 或非数 → '' */
export function shotDurationText(startS: number, endS: number): string {
  const s = Number(startS)
  const e = Number(endS)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return ''
  return `${(e - s).toFixed(1)}s`
}

/* ── 图片视觉分类场景聚合（2026-12-03 用户裁决方案 2：31 类 raw visual_type
   按删除/处理场景归入几个大类，下拉分组显示；纯函数下沉本层，UI 零判断 IRON-06） ── */

/** 场景大类元数据（固定展示顺序；emoji 前缀便于一眼分辨优先级） */
export const VISUAL_SCENARIO_GROUPS = [
  { key: 'usable', label: '✅ 可直接六视图 · 白底/透明/产品' },
  { key: 'ecommerce', label: '🛒 电商素材 · 主图/详情/场景/外观' },
  { key: 'reprocess', label: '⚠️ 需重处理 · 平台截图/带价格（低优先）' },
  { key: 'misc', label: '🗑️ 杂图 · 文字/对比/图表（多可删）' },
  { key: 'other', label: '❔ 其他未归类' },
] as const

export type VisualScenarioKey = (typeof VISUAL_SCENARIO_GROUPS)[number]['key']

/** 单 raw visual_type → 场景大类（关键字命中，优先级：需重处理 > 可用 >
 *  电商 > 杂图 > 其他）。复合类（如「产品/外观」「人物/文字」）按所含关键字
 *  归入首个命中大类，未命中落 other——保证任意新类都有归属、不丢项 */
export function visualScenarioOf(value: string): VisualScenarioKey {
  const v = String(value || '').trim()
  if (!v) return 'other'
  if (v.includes('平台截图') || v.includes('价格图')) return 'reprocess'
  if (v.includes('白底') || v.includes('透明') || v.includes('product_view') || v.includes('产品')) return 'usable'
  if (['电商', '详情', '实拍', '场景', '外观', '渲染', '人物', '动画', '动作'].some((k) => v.includes(k))) return 'ecommerce'
  if (['文字', '图表', '对比', '梗图', '其他'].some((k) => v.includes(k))) return 'misc'
  return 'other'
}

/** 场景大类聚合结果 */
export interface VisualTypeGroup {
  key: VisualScenarioKey
  label: string
  /** 组内 raw 类 count 之和 */
  total: number
  /** 组内成员（沿用服务端 count 降序原序） */
  items: Array<{ value: string; count: number }>
}

/** 把 /material/visual_types 解析结果按场景大类聚合：固定组序、剔除空组，
 *  组内保持入参顺序（服务端已按 count 降序）；空/非法入参 → []。不改入参 */
export function groupVisualTypes(
  list: Array<{ value: string; count: number }> | null | undefined,
): VisualTypeGroup[] {
  const arr = Array.isArray(list) ? list : []
  const buckets = new Map<VisualScenarioKey, Array<{ value: string; count: number }>>()
  for (const it of arr) {
    const value = String(it?.value || '').trim()
    if (!value) continue
    const key = visualScenarioOf(value)
    const bucket = buckets.get(key)
    if (bucket) bucket.push({ value, count: Number(it?.count) || 0 })
    else buckets.set(key, [{ value, count: Number(it?.count) || 0 }])
  }
  const out: VisualTypeGroup[] = []
  for (const meta of VISUAL_SCENARIO_GROUPS) {
    const items = buckets.get(meta.key)
    if (!items || !items.length) continue
    out.push({ key: meta.key, label: meta.label, total: items.reduce((n, x) => n + x.count, 0), items })
  }
  return out
}

/* ── 整组可选（2026-12-06 用户裁决：组头是原生 optgroup label 选不中，而
     /material/list 的 visual_type 只收单值、无数组参数，整组 OR 无法一个请求
     表达——故在「可直接六视图」组内加一条真实选项，映射服务端现成的
     purpose=product 口径：底型白名单 white/solid/transparent + 强制
     media_type=image + 宽高比闸 0.4~2.6 + 白底→透明底排序（2026-10-09 服务端
     产品图模式，六视图「从图库选择」弹窗同款），服务端过滤分页/total 保真。
     其余组无对应服务端口径，不加整组选项。计数口径差异如实标注：组头
     total=raw visual_type 求和，purpose=product 另有宽高比闸，实得 total 以
     服务端为准——整组选项不带计数，避免误导） ── */

/** 整组选项哨兵值：双下划线前缀不可能与 raw visual_type 撞名 */
export const VISUAL_GROUP_OPTION_VALUE = '__usable_group__'

export interface VisualSelectOption {
  value: string
  label: string
}

/** 整组选项（仅 usable 组有服务端等价口径；其余组返回 null 不加） */
export function visualGroupOptionOf(group: VisualTypeGroup): VisualSelectOption | null {
  return group.key === 'usable'
    ? { value: VISUAL_GROUP_OPTION_VALUE, label: '〔整组〕白底/透明/产品（产品图口径）' }
    : null
}

/** 组内可选项 = 整组选项（usable 组）+ raw 成员选项（label 带 count，同旧渲染） */
export function visualGroupSelectableOptions(group: VisualTypeGroup): VisualSelectOption[] {
  const head = visualGroupOptionOf(group)
  const rest = group.items.map((i) => ({ value: i.value, label: `${i.value}${i.count ? ` (${i.count})` : ''}` }))
  return head ? [head, ...rest] : rest
}

/** 选中值 → /material/list 过滤参数：哨兵 → purpose=product（不带 visual_type，
 *  两参互斥不叠加——口径不同时叠加会收窄成空集）；raw → visual_type；
 *  '' → 都不带（=全部）。 */
export function visualFilterParams(selected: string): { visualType: string; purpose: string } {
  const v = String(selected || '').trim()
  if (v === VISUAL_GROUP_OPTION_VALUE) return { visualType: '', purpose: 'product' }
  return { visualType: v, purpose: '' }
}

/** 从选中条目提取去重的数值型 material_id（供 /material/delete ids 批量）：
 *  material_id 优先回落 id（materialGridKey 同口径）；非正整数/非法跳过；保序去重。
 *  2026-12-03 用户裁决：图视多选底部删除（ids 批量 + delete_file） */
export function collectMaterialIds(
  items: Array<Record<string, unknown> | null | undefined> | null | undefined,
): number[] {
  const arr = Array.isArray(items) ? items : []
  const out: number[] = []
  for (const it of arr) {
    const n = Number(String(it?.material_id ?? it?.id ?? '').trim())
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n)
  }
  return out
}
