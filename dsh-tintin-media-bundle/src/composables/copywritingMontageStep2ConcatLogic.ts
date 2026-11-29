// ═══════════════════════════════════════════════════════════════
// copywritingMontageStep2ConcatLogic.ts — 智能混剪 Step2 镜头重组纯逻辑
// 自 copywritingMontageLogic.ts 拆分（铁律 10 / 2026-09-18，纯搬迁零行为改动，
// 拆分过程过 SKILL.md IRON-02 五项 checklist）。
// 对照原客户端 studio/gui：
//   · gui/video_montage_page.py _submit_concat_to_server L2663-2725
//     （转场安全映射 SERVER_TRANSITION_MAP / layout→width,height / options 白名单）
//   · gui/montage/workers/montage_concat_server_worker.py L57-143
//     （files / clip_urls 至少一项；clip_urls 为 JSON 字符串；result.video_url/url/output_url）
//   · _build_precompose_plans L5223-5344（预合成方案）
// 本文件不做任何 IPC / DOM 操作（IRON-06/07 分层）
// ═══════════════════════════════════════════════════════════════

import type { SplitSceneRow } from './copywritingMontageStep1SplitLogic'
import { applyShotLayoutOrder } from './copywritingMontageStep1SplitLogic'
import type { StoryboardShot } from './opsStoryboardLogic'

// ── Step2 镜头重组（/montage/concat）──────────────────────────

/** 服务端 xfade 转场安全映射，未知回退 fade（对照 _submit_concat_to_server L2692-2703） */
const SERVER_TRANSITION_MAP: Record<string, string> = {
  fade: 'fade',
  dissolve: 'dissolve',
  slideleft: 'wipeleft',
  slideright: 'wiperight',
  slideup: 'slideup',
  slidedown: 'slidedown',
  zoomin: 'circleopen',
  zoomout: 'radial',
  none: 'none',
}

export function mapTransition(transition: string): string {
  return SERVER_TRANSITION_MAP[transition] || 'fade'
}

/** 输出画幅 → width/height；source 用探测值，无效回退 1080x1920（对照 L2707-2714） */
export function layoutSize(
  layout: string, probe?: { width?: number; height?: number } | null,
): { width: number; height: number } {
  if (layout === 'horizontal') return { width: 1920, height: 1080 }
  if (layout === 'source') {
    const w = Number(probe?.width) || 0
    const h = Number(probe?.height) || 0
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  return { width: 1080, height: 1920 }
}

/** Step2 输出帧率下拉选项（2026-09-11 用户裁决：帧率可控，默认「跟随原片」）。
 *  服务端 /montage/concat 契约 fps 为 integer（default 30），29.97/23.976 等
 *  小数帧率不可直传 → 档位一律取整。 */
export const FPS_OPTIONS: Array<{ label: string; value: number | 'source' }> = [
  { label: '跟随原片', value: 'source' },
  { label: '24 fps（影视）', value: 24 },
  { label: '25 fps（PAL/国内流）', value: 25 },
  { label: '30 fps（通用）', value: 30 },
  { label: '50 fps（流畅）', value: 50 },
  { label: '60 fps（高刷）', value: 60 },
]

/** 帧率选择 → 提交服务端的整数 fps。
 *  'source'（跟随原片）用 Step1 探测到的原片帧率；探测失败（0/无效）兑底 30
 *  ——与契约默认值一致，避免传 0 被服务端拒或出 0 帧产物。 */
export function resolveConcatFps(sel: number | 'source', probedFps: number): number {
  const n = sel === 'source' ? Number(probedFps) : Number(sel)
  if (!Number.isFinite(n) || n <= 0) return 30
  return Math.max(1, Math.round(n))
}

export interface ConcatPayload {
  /** 对照原版 L87 data["clip_urls"] = json.dumps(...)：multipart 表单里是 JSON 字符串 */
  clip_urls?: string
  files?: string[]
  transition: string
  transition_duration?: number
  width: number
  height: number
  fps?: number
  crf?: number
  preset?: string
  image_duration?: number
}

/**
 * 组装 /montage/concat 提交载荷（multipart）：
 * clip_urls 优先（服务端 split 片段地址，服务端内部流转免二次上传），
 * 否则本地片段 files；options 只包含契约 Body_montage_concat_montage_concat_post
 * 列出的字段（对照原注释 L2671-2672）。
 */
export function buildConcatPayload(opts: {
  clipUrls?: string[]
  files?: string[]
  transition?: string
  layout?: string
  probe?: { width?: number; height?: number } | null
  transitionDuration?: number
  fps?: number
  crf?: number
  preset?: string
  imageDuration?: number
}): ConcatPayload {
  const clipUrls = (opts.clipUrls || []).filter(Boolean)
  const files = (opts.files || []).filter(Boolean)
  if (!clipUrls.length && !files.length) {
    throw new Error('没有可合成的镜头（本地 files 或 clip_urls 至少一项）')
  }
  const { width, height } = layoutSize(opts.layout || 'vertical', opts.probe)
  const payload: ConcatPayload = {
    transition: mapTransition(opts.transition || 'fade'),
    width,
    height,
  }
  if (clipUrls.length) payload.clip_urls = JSON.stringify(clipUrls)
  if (files.length) payload.files = files
  if (opts.transitionDuration !== undefined) payload.transition_duration = Number(opts.transitionDuration)
  if (opts.fps !== undefined) payload.fps = Number(opts.fps)
  if (opts.crf !== undefined) payload.crf = Number(opts.crf)
  if (opts.preset) payload.preset = String(opts.preset)
  if (opts.imageDuration !== undefined) payload.image_duration = Number(opts.imageDuration)
  return payload
}

/** 拼接任务结果 URL 提取：video_url/url/output_url（对照 server worker L125-128） */
export function extractConcatResultUrl(result: unknown): string {
  if (!result || typeof result !== 'object') return ''
  const r = result as Record<string, unknown>
  return String(r.video_url || r.url || r.output_url || '')
}

/** 提交响应任务 ID 提取，缺失抛错（对照 server worker L103-105） */
export function extractSubmitTaskId(resp: unknown): string {
  if (!resp || typeof resp !== 'object') throw new Error('未返回任务 id')
  const r = resp as Record<string, unknown>
  const id = r.id ?? r.task_id ?? r.job_id
  if (id === undefined || id === null || id === '') throw new Error('未返回任务 id')
  return String(id)
}

// ── Step2 镜头重组·预合成方案（对照 video_montage_page.py _build_precompose_plans L5223-5344）──

/** 预合成方案（对照原版 plan dict：clips/deleted_flags/mode/confirmed/output_path） */
export interface PrecomposePlan {
  clips: SplitSceneRow[]
  deletedFlags: boolean[]
  mode: string
  confirmed: boolean
  /** 服务端成片 URL（确认合成后填充） */
  outputUrl: string
  /** 成片文件名（列表行展示） */
  outputName: string
  /** 本地成片路径（确认合成后下载落盘，供 Step4/口播配音使用） */
  outputPath: string
  /** 口播文案（生成口播文案后填充；原版同名 .txt 口径） */
  copy: string
  /** 成片实际时长（秒；确认合成后渲染层 ffmpeg:probeDuration 探测回写，0=探测中/失败） */
  durationSec?: number
  /** 镜分组（2026-09-22 用户裁决：一镜多片·按时长装填）——每镜一组片段与各自
   *  使用时长（useDur < 片段全长 → 本地裁剪到该值）；预合成提交按组渲染/拼接 */
  groups?: PlanShotGroup[]
  /** 来源分镜 tab id（2026-09-22 用户裁决：候选↔分镜按 tabId 精确解析——原
   *  getTabVoiceWavs 过滤未生成 tab 而 getTabNarratives 不过滤，口径不一致时
   *  候选按下标错位拿错声音/旁白） */
  tabId?: string
  /** 虚拟时间轴方案（2026-09-22 用户裁决：预合成 mp4 移除——方案=clipGroups+useDurs
   *  本身，导出直接消费；不再产出中间 mp4） */
  virtual?: boolean
}

/** 镜分组：一镜的有序片段 + 每片使用时长（秒，与 scenes 平行对齐） */
export interface PlanShotGroup {
  scenes: SplitSceneRow[]
  useDurs: number[]
}

/** 转场随机池（2026-09-22 用户裁决：转场动画=随机——每个视频内的镜间转场
 *  从这三种里随机：模糊 / 叠化 / 向左擦除；镜内片间硬切不在此列） */
export const RANDOM_TRANSITION_POOL = ['fade', 'dissolve', 'slideleft'] as const

/** 逐边界转场数组（虚拟时间轴导出用，段序与源裁剪段对齐）：
 *  shotFirst 且非首段 = 镜间 → mode（'random' 时从池随机）；镜内片间 = 'none' 硬切。
 *  modeOf（2026-09-23 用户裁决：视频设置按 tab 绑定）——传入时镜间转场逐段取该段
 *  所属分镜自己的 mode（缺省回退统一 mode），多分镜脚本各用各的转场。
 *  2026-09-29 修正（用户实测：单脚本 23 镜草稿 0 转场，手加镜间转场演示）：
 *  0924 裁决"同视频连续镜间不重样；镜内片间硬切"的"镜间"=**每个镜头之间**，
 *  边界判定应为 shotFirst（每镜首片，与音效挂载同源）；旧实现用 planFirst（分镜
 *  脚本首段）——"一镜一片"时代两者恒等，"一镜多片"装填引入后偏差显形：单脚本
 *  多镜工程（镜全在脚本内）被整体判成镜内硬切，导出 0 条转场。 */
export function buildBoundaryTransitions(
  segs: Array<{ planFirst?: boolean; shotFirst?: boolean; planKey?: string }>,
  mode: string,
  rnd: () => number = Math.random,
  modeOf?: (seg: { planFirst?: boolean; shotFirst?: boolean; planKey?: string }) => string,
): string[] {
  const pool = RANDOM_TRANSITION_POOL
  const out: string[] = []
  // 2026-09-24 用户裁决：每个合成视频包含三个不同的随机转场——按分镜轮转池内
  // 三种转场（起点随机），同视频连续镜间不重样；镜内片间仍为硬切。
  let planBoundary = 0
  let rotation = Math.floor(rnd() * pool.length)
  for (let j = 1; j < segs.length; j++) {
    const seg = segs[j]
    if (!seg || !seg.shotFirst) { out.push('none'); continue }
    const m = modeOf ? (modeOf(seg) || mode) : mode
    const randPick = pool[(rotation + planBoundary) % pool.length]
    if (m === 'random') {
      if (randPick !== undefined) out.push(randPick)
      planBoundary++
    } else {
      out.push(m)
      planBoundary++
    }
  }
  return out
}

/** 组内每片使用时长分配（装填口径复算）：顺序消耗镜标时长，末端片段裁到剩余量；
 *  镜标 ≤0 或组短于镜标 → 片段全长使用 */
export function groupUseDurs(group: SplitSceneRow[], targetSec: number): number[] {
  let remaining = targetSec > 0 ? targetSec : Infinity
  return group.map((s) => {
    const full = Math.max(0, Number(s.duration) || 0)
    const use = Math.min(full, remaining)
    remaining -= use
    return Math.round(use * 100) / 100
  })
}

/** 分组方案是否需要本地渲染（镜内多片拼接 或 有片段被裁剪）：
 *  全部组=单片段且全长 → 走服务端 clip_urls 快路径（零本地处理） */
export function planNeedsGroupRender(groups: PlanShotGroup[]): boolean {
  return groups.some((g) => g.scenes.length > 1 ||
    g.scenes.some((s, i) => {
      const use = Number(g.useDurs[i]) || 0
      const full = Math.max(0, Number(s.duration) || 0)
      return use > 0 && use < full - 0.05
    }))
}

/** 分组化预合成方案（2026-09-22 用户裁决：一镜多片——每个分镜脚本的镜序列
 *  按组保序进入方案；clips=摊平视图供既有展示/统计兼容） */
export function buildGroupedPrecomposePlan(
  sceneGroups: SplitSceneRow[][],
  shotTargets: number[],
  mode = 'grouped',
): PrecomposePlan {
  const groups: PlanShotGroup[] = sceneGroups.map((g, i) => ({
    scenes: g,
    useDurs: groupUseDurs(g, Number(shotTargets[i]) || 0),
  }))
  const clips = groups.flatMap((g) => g.scenes)
  const plan = newPrecomposePlan(clips, mode)
  plan.groups = groups
  return plan
}

/** 预合成行估计时长（秒）：未删除镜头时长之和（对照原版 sum(cut.end - cut.start) 口径；
 *  已合成行的实际时长走成片探测，不用此估计） */
export function planActiveDurationSec(p: PrecomposePlan): number {
  return (p.clips || []).reduce(
    (acc, c, i) => acc + (p.deletedFlags[i] ? 0 : Math.max(0, (c.endSec || 0) - (c.startSec || 0))), 0)
}

export function newPrecomposePlan(clips: SplitSceneRow[], mode = 'random'): PrecomposePlan {
  return {
    clips: [...clips],
    deletedFlags: clips.map(() => false),
    mode,
    confirmed: false,
    outputUrl: '',
    outputName: '',
    outputPath: '',
    copy: '',
  }
}

/**
 * 生成预合成方案：随机洗牌 + 时长预算 + 景别编排。
 * 对照原版 _build_precompose_plans L5223-5344：
 * - 去重后按 randomness 洗牌（low 不洗牌；medium/high 洗牌，high 每批重洗）
 * - 时长预算 max_total = duration_limit_sec × 1.1（0 = 无上限）；非首个片段放不下
 *   跳过继续找更短的（不整批中断）；候选扫描上限 max(deck×3, target×3, 1)
 * - cursor 跨批连续轮转（批间镜头错开）
 * - 跨成片镜头使用计数 usage_count：每批开始按使用次数升序稳定排序，
 *   未用过的镜头优先上场；无上限补足时也优先取使用次数最少的镜头
 * - 景别编排 apply_shot_layout_order：入场头/出场尾/其余居中
 * 架构差异（注明）：原版对镜头做感知 hash 相似去重 + 质量择优替换，
 * 本端片段在服务端无法本地计算 hash，去重退化为「同一镜头引用不重复入列」。
 */
export function buildPrecomposePlans(opts: {
  clips: SplitSceneRow[]
  batchCount: number
  durationLimitSec: number
  randomness: string
  positionOf?: (row: SplitSceneRow) => string
  randomFn?: () => number
}): PrecomposePlan[] {
  const rnd = opts.randomFn || Math.random
  // 去重（同一镜头引用只保留一份，对照原版 unique）
  const seen = new Set<number>()
  const unique: SplitSceneRow[] = []
  for (const c of opts.clips || []) {
    if (c && !seen.has(c.idx)) { seen.add(c.idx); unique.push(c) }
  }
  if (!unique.length) return []
  console.log(`[plans] 去重后 unique=${unique.length}, batchCount=${opts.batchCount}, durationLimit=${opts.durationLimitSec}s, maxTotal=${(opts.durationLimitSec > 0 ? opts.durationLimitSec * 1.1 : 0).toFixed(1)}s`)
  console.log(`[plans] 前 5 个 clip duration:`, unique.slice(0, 5).map(c => ({ idx: c.idx, dur: c.duration, name: c.name })))
  const deck = [...unique]
  if (opts.randomness !== 'low') {
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;{
        const a = deck[i]
        const b = deck[j]
        if (a !== undefined && b !== undefined) { deck[i] = b; deck[j] = a }
      }
    }
  }
  const maxTotal = opts.durationLimitSec > 0 ? opts.durationLimitSec * 1.1 : 0
  const target = unique.length
  const positionOf = opts.positionOf || ((r: SplitSceneRow) => r.position || '')
  const plans: PrecomposePlan[] = []
  let cursor = 0
  // 跨成片镜头使用计数（对照 usage_count L5786）：让全部镜头轮流上场，
  // 修复「不同成片用的镜头都一样」「出入场镜头大部分一样」的问题。
  const usageCount = new Map<number, number>()
  for (let b = 0; b < opts.batchCount; b++) {
    if (opts.randomness === 'high') {
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1))
        ;{
          const a = deck[i]
          const b = deck[j]
          if (a !== undefined && b !== undefined) { deck[i] = b; deck[j] = a }
        }
      }
    }
    // 均衡排序：按使用次数升序稳定排序（同频保持当前 deck 相对序），
    // 未用过的镜头自然排在最前被优先扫描；出入场镜头也随 seq 均衡轮换（L5820）
    deck.sort((a, b) => (usageCount.get(a.idx) || 0) - (usageCount.get(b.idx) || 0))
    const seq: SplitSceneRow[] = []
    let totalDur = 0
    let scanned = 0
    let ci = cursor
    const maxScan = Math.max(deck.length * 3, target * 3, 1)
    while (seq.length < target && scanned < maxScan) {
      if (maxTotal > 0 && totalDur >= maxTotal) break
      scanned++
      const clip = deck[ci % deck.length]
      ci++
      if (!clip) continue
      const clipDur = maxTotal > 0 ? Math.max(0, Number(clip.duration) || 0) : 0
      // 时长预算：非首个片段且放不下 → 继续试更短的（不 break 整批）
      if (maxTotal > 0 && seq.length && totalDur + clipDur > maxTotal) continue
      seq.push(clip)
      usageCount.set(clip.idx, (usageCount.get(clip.idx) || 0) + 1)
      totalDur += clipDur
    }
    cursor = ci % deck.length
    // 无时长上限时：补足到目标镜头数（优先用使用次数最少的镜头，保持均衡，L5877-5879；
    // key=(使用次数, 随机数) 字典序元组比较）
    if (maxTotal <= 0) {
      while (seq.length < target) {
        let pick = unique[0]
        if (!pick) break
        let pickCnt = usageCount.get(pick.idx) || 0
        let pickRnd = rnd()
        for (const c of unique) {
          const cnt = usageCount.get(c.idx) || 0
          const rr = rnd()
          if (cnt < pickCnt || (cnt === pickCnt && rr < pickRnd)) { pick = c; pickCnt = cnt; pickRnd = rr }
        }
        seq.push(pick)
        usageCount.set(pick.idx, pickCnt + 1)
      }
    }
    // 兑底：极端情况至少保证 1 个镜头
    if (!seq.length) {
      const first = unique[0]
      if (first) seq.push(first)
    }
    // 位置编排：入场头/出场尾/其余居中（有任何标注才生效，对照原版）
    let ordered = seq
    if (seq.some((c) => positionOf(c))) {
      ordered = applyShotLayoutOrder(seq, positionOf)
    }
    plans.push(newPrecomposePlan(ordered))
    console.log(`[plans] 方案 ${b + 1}: ${ordered.length} 个镜头, totalDur=${totalDur.toFixed(1)}s`)
  }
  return plans
}

// ── Step2 口播文案（2026-09-13 改调 POST /copywriting/voiceover：服务端自持 prompt，
//    按 duration_s 控字数（30s → budget 135 字）；客户端只组 payload + 解析响应）──

/**
 * 组 voiceover 请求体（契约 VoiceoverIn：product_desc 必填、duration_s (0,600]、hint 可选）：
 * 品牌/品类/型号 → product_desc（「，」连接），补充卖点 → hint；
 * 仅填了补充卖点时兜底进 product_desc（服务端 product_desc 缺失 400）。
 * duration_s 取成片实测总时长（四舍五入到 0.1s，夹 0.1-600），无有效时长回退 30s 默认值。
 */
export function buildVoiceoverPayload(opts: {
  brand?: string
  product?: string
  modelName?: string
  model?: string
  extra?: string
  totalDuration?: number
}): { product_desc: string; duration_s: number; hint?: string } {
  const s = (v: unknown) => String(v ?? '').trim()
  const parts = [s(opts.brand), s(opts.product), s(opts.modelName || opts.model)].filter(Boolean)
  const extra = s(opts.extra)
  const product_desc = parts.join('，') || extra
  if (!product_desc) throw new Error('产品描述为空：请至少填写品牌/产品/型号之一')
  let duration_s = Number(opts.totalDuration)
  if (!Number.isFinite(duration_s) || duration_s <= 0) duration_s = 30
  duration_s = Math.min(600, Math.max(0.1, Math.round(duration_s * 10) / 10))
  const payload: { product_desc: string; duration_s: number; hint?: string } = { product_desc, duration_s }
  if (extra && parts.length) payload.hint = extra
  return payload
}

/** 解析 voiceover 响应为单稿正文：优先顶层 text（旧版/锁定写法单稿形态）；
 *  十稿全量形态（variants[]，2026-10-03 用户裁决）取第一种成功稿——Step2 逐条方案
 *  本就是自动填充，与旧版自动语义一致；十选一交互归 Step1 文案编写页。空文案报错 */
export function parseVoiceoverResponse(resp: unknown): string {
  const r = resp as { text?: unknown; variants?: unknown } | null | undefined
  const direct = String(r?.text ?? '').trim()
  if (direct) return direct
  if (r && Array.isArray(r.variants)) {
    for (const v of r.variants as Array<Record<string, unknown>>) {
      const text = String(v?.text ?? '').trim()
      if (text) return text
    }
  }
  throw new Error('服务端未返回口播文案')
}

// ── Step1 十稿全量（2026-10-03 用户裁决：服务端每次返回 10 种文案写法，客户端挑选
//    确认；同日裁决：场景选择与时长限制自 Step1 删除——写法维度由服务端 FORMULAS
//    承担、时长走服务端缺省预算；平台=结构化参数直传）────────────────────────
// 契约（server/api/copywriting_api.py 实读 2026-10-03）：POST /copywriting/voiceover
//   formula 缺省=十稿全量（每种写法一稿，单稿失败该稿带 error 不拖垮整体，全部失败 502）
//   formula 锁定=单稿（客户端选定写法后重出）；GET /copywriting/formulas 查写法字典
// 兼容：活服务端未部署新版时响应为旧版单稿形态（顶层 text，无 variants 键）——双形态都认。

/** 候选稿：一种文案写法一条 */
export interface VoiceoverCandidate {
  /** 文案写法名（痛点式/开箱实测式/测评对比式/反常识式/价格冲击式/成分背书式/清单盘点式/用户见证式/干货教程式/剧情植入式） */
  formula: string
  /** 文案正文 */
  text: string
  /** 实际字数（响应缺失时按正文长度兜底） */
  chars: number
  /** 预估口播时长（秒，服务端按 字数/6语速 估算一位小数（2026-10-07 统一口径已上线，
   *  探针 85/14.2 实证；客户端 VOICEOVER_CPS 同为 6）；缺失不显示） */
  durationS?: number
}

export interface VoiceoverCandidatesResult {
  /** 可选稿：≥2 时客户端弹窗挑选确认；=1 时可直接采用免弹窗 */
  candidates: VoiceoverCandidate[]
  /** 出错稿写法名（十稿全量下单稿失败不拖垮整体，服务端该稿带 error） */
  failedFormulas: string[]
  /** 响应为单稿形态（顶层 text，旧版服务端/锁定写法）——调用方可直接采用 */
  single: boolean
}

const posNumOrUndef = (v: unknown): number | undefined => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** 归一 voiceover 响应为候选稿列表：十稿全量（variants[]，error 稿滤除进 failedFormulas）
 *  与单稿（顶层 text）双形态都认；两者皆非 → 空结果（调用方按响应实得键名报错） */
export function voiceoverCandidatesFromResponse(resp: unknown): VoiceoverCandidatesResult {
  const out: VoiceoverCandidatesResult = { candidates: [], failedFormulas: [], single: false }
  const r = resp as { variants?: unknown; text?: unknown; chars?: unknown; duration_s?: unknown; formula?: unknown } | null | undefined
  if (r && Array.isArray(r.variants)) {
    for (const v of r.variants as Array<Record<string, unknown>>) {
      const name = String(v?.formula ?? '').trim()
      const text = String(v?.text ?? '').trim()
      if (text) {
        const chars = Number(v?.chars)
        out.candidates.push({
          formula: name,
          text,
          chars: Number.isFinite(chars) && chars > 0 ? chars : text.length,
          durationS: posNumOrUndef(v?.duration_s),
        })
      } else {
        out.failedFormulas.push(name)
      }
    }
    return out
  }
  const text = String(r?.text ?? '').trim()
  if (text) {
    const chars = Number(r?.chars)
    out.single = true
    out.candidates.push({
      formula: String(r?.formula ?? '').trim(),
      text,
      chars: Number.isFinite(chars) && chars > 0 ? chars : text.length,
      durationS: posNumOrUndef(r?.duration_s),
    })
  }
  return out
}

/** 产品描述组包（Step1 生成入参 product_desc；与 buildVoiceoverPayload 同口径：
 *  品牌/产品/型号「，」连接，全空时回退补充卖点，再空返回 '' 由调用方校验报错） */
export function productDescFromInfo(info: { brand?: string; product?: string; modelName?: string; model?: string; extra?: string }): string {
  const s = (v: unknown) => String(v ?? '').trim()
  const parts = [s(info?.brand), s(info?.product), s(info?.modelName || info?.model)].filter(Boolean)
  return parts.join('，') || s(info?.extra)
}

/** 关键词提取固定系统提示（页面「系统提示」仅约束文案生成，关键词用内置口径） */
export const KEYWORDS_SYSTEM_PROMPT =
  '你是视频关键词提取助手。从用户给出的视频文案中提取适合作为视频文字模板/花字命中依据的关键词：' +
  '只保留在文案中原文出现的词语，8-15 个，按出现顺序用中文逗号「，」分隔返回，不要序号、不要解释、不要任何其他内容。'

// ── 分镜×素材自动分配池（2026-09-21 用户裁决：素材来源将来含本地上传/在线素材/
//    在线搜索/AI 生成——分配统一走本池，并按 hash 去重）──

/** 分配池条目：key=去重键（有 hash 用 hash；分割镜头退化为 源片|起点|终点 指纹） */
export interface AssignPoolItem {
  key: string
  scene: SplitSceneRow
}

/** 分割镜头 → 去重键：同源片同一起止 = 同一内容（重复分割/重复导入去重） */
export function sceneHashKey(row: SplitSceneRow): string {
  return [String(row.sourceName || '').trim(), Number(row.startSec) || 0, Number(row.endSec) || 0].join('|')
}

/** 构建去重后的分配池：按 key 去重保序（首个入池） */
export function buildAssignPool(rows: SplitSceneRow[]): AssignPoolItem[] {
  const seen = new Set<string>()
  const pool: AssignPoolItem[] = []
  for (const r of rows || []) {
    if (!r) continue
    const key = sceneHashKey(r)
    if (seen.has(key)) continue
    seen.add(key)
    pool.push({ key, scene: r })
  }
  return pool
}

/** 把素材池循环分配给各分镜脚本（跨脚本复用 + 降低重复度：
 *  全局镜头序 k 对池循环取用，各素材被使用次数均衡）。返回每 tab 的场景 idx 矩阵 */
export function assignClipsCyclically(shotCounts: number[], pool: AssignPoolItem[]): number[][] {
  const out: number[][] = []
  let k = 0
  for (const n of shotCounts || []) {
    const row: number[] = []
    for (let s = 0; s < n; s++) {
      const cyc = pool.length ? pool[k % pool.length] : undefined
      row.push(cyc ? cyc.scene.idx : -1)
      k++
    }
    out.push(row)
  }
  return out
}

// ── AI 分镜翻译（2026-09-21 用户裁决：口播文案=旁白（作为口播连续存在，本身不是分镜）；
//    分镜脚本由 AI 根据旁白单独生成梳理（镜头=画面层，旁白按时间轴覆盖到镜头上）。
//    prompt 融合 text-storyboard skill（画面工艺规则）+ Viral_Writer skill（口播节奏：
//    黄金3秒钩子/卖点递进/金句/行动号召 → 分镜节奏跟随）；JSON 契约对齐现有分镜脚本
//    规范 opsStoryboardLogic。skill 原文存 .zcode/skills/{text-storyboard,viral-writer}/ ──

/** 镜头旁白拼接（纯文案克隆的合成全文：逐镜 audio 去空白按序拼接） */
export function shotsNarrationText(shots: StoryboardShot[]): string {
  return shots.map((s) => String(s?.audio || '').trim()).filter(Boolean).join('\n')
}

// ── 分镜 × 素材自动分配（2026-09-21 用户裁决：上传素材分割后自动分配到分镜脚本）──

/** 单镜的素材分配结果 */
export interface CopyShotAssignment {
  shot: StoryboardShot
  /** 分配到该镜的分割素材（按分割顺序；贪心装填至累计时长 ≥ 该镜时长） */
  scenes: SplitSceneRow[]
  /** 已分配素材的累计时长（秒，一位小数） */
  coveredSec: number
}

/** 分割素材 → 分镜自动分配：素材按分割顺序贪心装填，累计时长达到该镜 duration
 *  即封镜、继续下一镜（每镜至少 1 个素材）；素材耗尽时剩余分镜为空（画面层待补）。
 *  纯展示层分配（不改动勾选状态与分镜数据） */
export function assignScenesToShots(shots: StoryboardShot[], scenes: SplitSceneRow[]): CopyShotAssignment[] {
  const ordered = [...scenes].sort((a, b) => a.idx - b.idx)
  let cursor = 0
  return shots.map((shot) => {
    const target = Number(shot.duration) > 0 ? Number(shot.duration) : 0
    const picked: SplitSceneRow[] = []
    let covered = 0
    while (cursor < ordered.length && (picked.length === 0 || (target > 0 && covered < target))) {
      const s = ordered[cursor++]
      if (!s) break
      picked.push(s)
      covered += Number(s.duration) || 0
    }
    return { shot, scenes: picked, coveredSec: Math.round(covered * 10) / 10 }
  })
}

/** 组分镜翻译 prompt（system=文字分镜 skill 画面规则 + Viral Writer 口播节奏 + 现有
 *  分镜脚本 JSON 契约；旁白规则：audio=原文片段、按序覆盖全文、一字不改不丢）。
 *  totalDurationSec（2026-11-29 用户裁决「声音定了后分镜的时间才准」）：已克隆声音的实测时长
 *  （秒）；>0 时把该时长写进 prompt，要求各镜 duration 之和等于它——仅靠 LLM 估算会与真实口播
 *  时长脱节（原分镜不准的根因）。调用方解析后仍以 fitShotDurationsToTotal 对齐。 */
export function buildCopywritingStoryboardPrompt(copyText: string, ratio = 'vertical', totalDurationSec = 0): {
  systemPrompt: string
  userPrompt: string
} {
  const orient = ratio === 'horizontal' ? '横屏（16:9）' : '竖屏（9:16）'
  const total = Number(totalDurationSec) > 0 ? Math.round(Number(totalDurationSec) * 10) / 10 : 0
  const durRule = total > 0
    ? `时长规则（硬性）：本条口播已有克隆声音，实测总时长 ${total} 秒。所有镜头的 duration 之和必须等于 ${total} 秒（允许 ±0.5 秒误差）；`
      + '按旁白语义把这段时间分配到各镜头，不要按经验另估总时长。\n'
    : ''
  return {
    systemPrompt:
      '你是专业短视频导演兼文字分镜师。用户给出的是一条完整的口播旁白（作为口播连续存在，不是分镜）；'
      + '你的任务是根据旁白梳理出分镜脚本：把旁白按时间轴切分到各个镜头上，并为每个镜头补充画面层信息。'
      + '画面描述遵守文字分镜规则：\n'
      + '1. 用具体的物理动作，不用抽象概念（不写"很惊讶"，写"瞳孔骤然收缩、手停在半空"）。\n'
      + '2. 用连续的动作链让画面动起来，动作有先后顺序，不孤立描述单个动作。\n'
      + '3. 镜头运动要有明确方向和起止（推/拉/摇/移/跟，从哪里到哪里）。\n'
      + '4. 光影具体到方向、色温（3200K暖光/5600K日光/冷白路灯光）、强度（柔和/强烈）。\n'
      + '5. 画面、人物动作、声音、镜头运动、光影融合成流畅叙述，不列清单。\n'
      + '节奏规则（爆款口播结构）：开场钩子用快切镜头（1-3 秒）抓住注意力；核心卖点用中近景展示细节；'
      + '金句处给特写定格；结尾行动号召回归产品特写。单镜时长 2-5 秒为基准，跟随旁白情绪快慢交替。\n'
      + durRule
      + '旁白切分规则：audio 必须是口播文案的原文片段，按顺序切分、一字不改不丢、完整覆盖全文；'
      + 'visual 要具体到可直接作为视频生成提示词。\n'
      + '以 JSON 数组输出，每个元素含以下字段：\n'
      + '"index"(整型镜头序号), "shot_type"(镜别：特写/近景/中景/远景/全景/俯拍/仰拍/主观/空镜), '
      + '"visual"(画面描述), "audio"(旁白/台词——该镜对应的文案原文片段), '
      + '"sfx"(音效建议，无则空字符串), "duration"(建议时长秒数，整型)。\n'
      + '严格只输出 JSON 数组，不要 ```json 包裹。',
    userPrompt: `请把以下口播文案（旁白）翻译成${orient}分镜脚本：\n${String(copyText || '').trim()}`
      + (total > 0 ? `\n（本条口播声音实测总时长 ${total} 秒：各镜 duration 之和须等于该值）` : ''),
  }
}

/** 镜头时长对齐已克隆声音（2026-11-29 用户裁决）：把各镜 duration 按原比例缩放到总和=totalSec，
 *  每镜保底 0.5 秒（过短镜无意义），舍入漂移补到末镜——分镜时间轴与真实口播时长一致。
 *  totalSec<=0 / 空数组 → 原样返回（未克隆声音的老流程不变）。纯函数，不修改入参。 */
export function fitShotDurationsToTotal<T extends { duration?: unknown }>(shots: T[], totalSec: number): T[] {
  const total = Number(totalSec)
  if (!Array.isArray(shots) || !shots.length) return shots
  if (!Number.isFinite(total) || total <= 0) return shots
  const raw = shots.map((s) => Math.max(0, Number(s?.duration) || 0))
  const sum = raw.reduce((a, b) => a + b, 0)
  const proportional = sum > 0 ? raw.map((d) => (d / sum) * total) : raw.map(() => total / raw.length)
  const minSec = Math.min(0.5, total / raw.length) // 总时长过短时不强行保底
  const rounded = proportional.map((d) => Math.round(Math.max(minSec, d) * 10) / 10)
  const drift = Math.round((total - rounded.reduce((a, b) => a + b, 0)) * 10) / 10
  if (drift !== 0) {
    for (let i = rounded.length - 1; i >= 0; i--) {
      const next = Math.round((rounded[i]! + drift) * 10) / 10
      if (next >= minSec) { rounded[i] = next; break }
    }
  }
  return shots.map((s, i) => ({ ...s, duration: rounded[i]! }))
}

/** 分镜生成 LLM 调用参数（2026-11-25 长文案截断修复，探针实锤）：服务端
 *  /llm/chat/completions 在客户端未传 max_tokens 时默认 4096——长口播文案的分镜
 *  JSON 输出（约 10 倍文案字数）超帽被硬截断（finish_reason=length，响应体恒
 *  ≈16.9KB，实机两次失败 16975B/16601B 同量级），客户端 parseStoryboardShots
 *  报「模型未返回 JSON 数组」。显式放大上限（deepseek-v4-flash 实测传 30000 可用）
 *  并放宽超时（生成 ≈160 token/s，16384 帽最坏 ≈106s，桥默认 30s 同样掐长文案）。 */
export const STORYBOARD_LLM_MAX_TOKENS = 16384
export const STORYBOARD_LLM_TIMEOUT_MS = 300_000

/** 关键词响应 → 展示文本：剥 markdown 代码块/序号/引号，分隔符统一为「，」单行。
 *  序号形态「1. kw1，2、kw2」须在切分前剥（序号自带分隔符，切分后再剥会残留裸数字） */
export function parseKeywordsText(raw: unknown): string[] {
  const rawStr = String(raw ?? '').trim()
  // 伪 JSON 数组容错（LLM 偶发返回 ["a","b"] 形态）
  if (/^\[[\s\S]*\]$/.test(rawStr)) {
    try {
      const arr = JSON.parse(rawStr) as unknown
      if (Array.isArray(arr)) {
        return [...new Set(arr
          .map((k) => String(k).replace(/^["'「『]+|["'」』]+$/g, '').trim())
          .filter(Boolean))]
      }
    } catch { /* 非 JSON 数组 → 落回文本路径 */ }
  }
  let t = rawStr
  // ```...``` 代码块围栏
  t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim()
  // 剥「1. / 2、 / 3)」类序号：分隔符后/行首的直接剥；空格分隔的序号换成中文逗号当分隔符
  t = t
    .replace(/(^|[，,、;；\n])[ \t]*\d{1,2}[.、)）][ \t]*/g, '$1')
    .replace(/[^，,、;；\n\d][ \t]+\d{1,2}[.、)）][ \t]*/g, '$1，')
  const parts = t
    .split(/[，,、;；\n]+/)
    .map((k) => k.replace(/^["'「『]+|["'」』]+$/g, '').trim())
    .filter(Boolean)
  // 去重保序
  return [...new Set(parts)]
}

// ── Step2 预合成列表行文案（对照 _add_assembled_row L5383-5410）────────

/** 文案预览：前 30 字，未生成返回占位（对照 _assembled_copy_preview） */
export function copyPreviewText(copy: string): string {
  const c = String(copy || '').trim().replace(/\n/g, ' ')
  if (!c) return '未生成口播文案'
  return c.slice(0, 30) + (c.length > 30 ? '…' : '')
}

/** 预合成列表行文案：`[n] 文件名/镜头数  状态  文案预览` */
export function assembledRowText(opts: {
  index: number
  clipCount: number
  outputName: string
  confirmed: boolean
  copyPreview: string
}): string {
  const fileText = opts.outputName || `${opts.clipCount} 个镜头`
  const statusTxt = opts.confirmed && opts.outputName ? '已合成' : '待确认'
  const copyMark = opts.copyPreview ? `  ${opts.copyPreview}` : ''
  return `[${opts.index + 1}] ${fileText}  ${statusTxt}${copyMark}`
}
