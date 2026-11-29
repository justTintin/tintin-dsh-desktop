// ═══════════════════════════════════════════════════════════════
// copywritingMontageStep3VoiceLogic.ts — 智能混剪 Step3 口播配音纯逻辑
// 自 copywritingMontageLogic.ts 拆分（铁律 10 / 2026-09-18，纯搬迁零行为改动，
// 拆分过程过 SKILL.md IRON-02 五项 checklist）。
// 对照原客户端 studio/gui：
//   · step3_voice_view.py 逐控件（花字样式/位置、行状态展示、时长模式）
//   · VoiceCloneWorker api 模式 / VideoDubbingWorker / BatchAITextRewriteWorker
//     （AI 改写四档指令 = script_workers.py L449-475 逐字）
// 本文件不做任何 IPC / DOM 操作（IRON-06/07 分层）
// ═══════════════════════════════════════════════════════════════

// ── Step3 口播配音（对照 step3_voice_view.py 逐控件 / VoiceCloneWorker api 模式 /
// VideoDubbingWorker / BatchAITextRewriteWorker；TTS 契约 POST /indextts/tts（2026-09-05 服务端
// 将删 /voxcpm/*，随声音克隆裁决统一切 IndexTTS）────

/** 配音行状态机（对照 _do_scan_voice_video_dir 行构建 + _start_synthesize_voice tasks 构建） */
export interface VoiceRow {
  path: string            // 视频绝对路径（行主键，原版 item Qt.UserRole 口径）
  name: string            // basename（行首列文件名）
  text: string            // 配音文案（行内编辑框）
  originalText: string    // 伴随 .txt 缓存（original_texts 口径，供对比/AI 改写）
  status: 'pending' | 'generating' | 'done'
  progress: number        // 0-100（row_progress 口径）
  wavPath: string         // 已生成 voices/voice_N.wav（generated_voice_paths 口径）
  lengthMode: 'video' | 'audio'   // 时长模式（voice_length_mode 口径）
  dubbedPath?: string     // 配音后视频（dubbed_video_paths 口径）
  durationSec: number     // 视频时长（VoiceRowDetailWidget video_duration_sec，黄字 m:ss）
  voiceDurSec: number     // 克隆音频时长（voice_audio_durations，绿字 m:ss；未生成为 0）
}

/** 行内时长展示（原版 f"{int(sec // 60)}:{int(sec % 60):02d}" 口径） */
export function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 花字样式 7 项（对照 step3_voice_view.py L249-255 addItem 顺序逐字） */
export const FANCY_STYLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'gold', label: '渐变金' },
  { value: 'red', label: '渐变红' },
  { value: 'blue', label: '渐变蓝' },
  { value: 'purple', label: '渐变紫' },
  { value: 'neon_green', label: '霓虹绿' },
  { value: 'white_outline', label: '白字黑描边' },
  { value: 'yellow_red', label: '黄字红描边' },
]

/** 花字样式 → CSS 近似色对（Step3 行3 效果预览用；对照主进程 FANCY_STYLES drawtext 片段：
 *  color=fontcolor stroke=bordercolor，borderw≈4→text-stroke 3px、5→4px） */
export const FANCY_STYLE_PREVIEW: Record<string, { color: string; stroke: string }> = {
  gold:          { color: '#F0C040', stroke: '#6B3000' },
  red:           { color: '#FF4040', stroke: '#800000' },
  blue:          { color: '#40A0FF', stroke: '#003080' },
  purple:        { color: '#C060FF', stroke: '#300060' },
  neon_green:    { color: '#40FF80', stroke: '#004020' },
  white_outline: { color: '#FFFFFF', stroke: '#000000' },
  yellow_red:    { color: '#FFFF00', stroke: '#CC0000' },
}

/** 花字 drawtext 样式串 → CSS 近似预览（模板行3 效果预览：服务端/本地模板 style 即
 *  ffmpeg drawtext 片段，解析 fontcolor/borderw/bordercolor 还原主色+描边；
 *  shadow 统一近似为 textShadow。解析失败返回 null，回退选中样式预设色板） */
export function fancyDrawtextToPreview(style: string): Record<string, string> | null {
  const s = String(style || '').trim()
  if (!s) return null
  const pick = (k: string): string => {
    const m = s.match(new RegExp(`${k}=([^:]*)`))
    return m?.[1] ?? ''
  }
  const hex = (v: string): string => {
    const t = v.trim().toLowerCase()
    if (!t) return ''
    if (t === 'white') return '#FFFFFF'
    if (t === 'black') return '#000000'
    const m = t.match(/^0x([0-9a-f]{6})/)
    return m?.[1] ? `#${m[1].toUpperCase()}` : ''
  }
  const color = hex(pick('fontcolor'))
  if (!color) return null
  const bw = parseInt(pick('borderw'), 10)
  const stroke = hex(pick('bordercolor'))
  const out: Record<string, string> = { color }
  if (bw > 0 && stroke) {
    out.webkitTextStroke = `${Math.min(5, Math.max(2, bw - 1))}px ${stroke}`
    out.paintOrder = 'stroke'
  }
  if (pick('shadowx') || pick('shadowy')) out.textShadow = '2px 2px 4px rgba(0,0,0,.6)'
  return out
}

/** 克隆进度「进行到哪个」标签（2026-11-05 用户裁定：按文案个数+当前项；
 *  顺序执行语义——进行中下标=已完成数） */
export function cloneProgressLabelOf(names: string[], done: number, total: number): string {
  if (!total || !names.length) return ''
  const i = Math.min(done, names.length - 1)
  return `第 ${i + 1}/${names.length} 个「${names[i] || ''}」`
}

/** 克隆整体进度显示值（2026-11-06 用户报障「开始的时候没有进度条」）：轮询按产物
 *  wav 出现计完成数，进行中那条合成期间（十几~几十秒）无任何可观测信号，进度条
 *  长时间空置。显示值=真实完成率与「时间爬升」取大——爬升每轮 +1、封顶在进行中
 *  那条的 90% 位（下一条真实完成值以下），真实完成一到即被真实值覆盖，不虚报。 */
export function cloneDisplayProgress(prevDisplay: number, done: number, total: number): number {
  const safeTotal = Math.max(1, total)
  const real = Math.min(100, Math.round((done / safeTotal) * 100))
  const cap = Math.min(100, Math.round(((done + 0.9) / safeTotal) * 100))
  return Math.max(real, Math.min(cap, prevDisplay + 1))
}

/** 克隆状态行文案（2026-11-29 用户报障「声音克隆已经完成了，但按钮上的进度还在处理」）。
 *  轮询按产物 wav 出现计完成数，但主进程写盘后还要做字幕对齐（silencedetect + whisperx，
 *  单次 300s 超时、最多 3 次尝试）——1129 实测：wav 13:46:05 落盘、.aligned.srt 13:47:11
 *  才回。全部 wav 已落盘而批次调用未返回期间，原样显示「正在克隆声音 n/n（100%）」与
 *  事实不符：postProcessing=true 时改述为对齐阶段，点名正在对齐的那一条（=末条落盘的）。
 *  调用口径：done=已落盘数、postProcessing=轮询判定全部落盘。 */
export function cloneStatusLineOf(names: string[], done: number, total: number, progress: number, postProcessing: boolean): string {
  if (!total || !names.length) return ''
  if (postProcessing) return `声音已生成 ${done}/${total}，正在对齐字幕：${cloneProgressLabelOf(names, Math.max(0, done - 1), total)}…`
  return `正在克隆声音 ${done}/${total}：${cloneProgressLabelOf(names, done, total)}（${progress}%）`
}

/** 花字自定义样式效果预览样式（2026-11-05 自三处面板 computed 去重迁入，铁律 10）：
 *  模板 style 解析（fancyDrawtextToPreview）优先；自定义（无模板/解析失败）时用
 *  选中样式预设的 CSS 近似（对照主进程 FANCY_STYLES） */
export function fancyPreviewStyleOf(tplStyle: string, styleKey: string): Record<string, string> {
  const parsed = fancyDrawtextToPreview(tplStyle)
  if (parsed) return parsed
  const p = FANCY_STYLE_PREVIEW[styleKey] || FANCY_STYLE_PREVIEW.white_outline
  return {
    color: p.color,
    webkitTextStroke: `3px ${p.stroke}`,
    paintOrder: 'stroke',
    textShadow: '2px 2px 4px rgba(0,0,0,.6)',
  }
}

// ── AI 改写（对照 BatchAITextRewriteWorker / script_workers.py L449-493）────

/** AI 改写自由度说明（对照 _show_ai_rewrite_settings desc QLabel 逐字） */
export const AI_REWRITE_DESC =
  '控制AI改写文案时的创造性程度：\n' +
  '80-100% = 最小润色，保持原文字词句式不变\n' +
  '50-79% = 较大幅度改写，使用不同表达方式，更有网感\n' +
  '20-49% = 大幅重构，显著改变句式词汇\n' +
  '0-19% = 彻底重写，完全不同的词句，最大化爆款潜力'

/** 自由度 → temperature（对照 _show_ai_rewrite_settings L3405） */
export function rewriteTemperature(pct: number): number {
  return 1.0 - pct / 100.0
}

/** 改写 system prompt 四档指令（逐字对照 script_workers.py L449-475；
 *  主进程 main/voice-tts-logic.js 有同源实现，双份由单测锁定） */
export function buildRewriteSystemPrompt(temperature: number): string {
  const freedomPct = Math.round((1.0 - temperature) * 100)
  let rewriteInstruction: string
  if (freedomPct >= 80) {
    rewriteInstruction = '请对用户提供的文案进行最小幅度的润色，尽量保持原文字词和句式不变，只修正明显的语病或不通顺之处。'
  } else if (freedomPct >= 50) {
    rewriteInstruction = '请对用户提供的文案进行较大幅度的改写和润色，可以使用不同的表达方式和词汇，使其更朗朗上口、更生动、更有网感，但必须保留原有的核心意思。'
  } else if (freedomPct >= 20) {
    rewriteInstruction = '请对用户提供的文案进行大幅改写和重构，显著改变表达方式和句式结构，大胆使用新词汇，大幅提升感染力和传播力，只保留最核心的主题不变。'
  } else {
    rewriteInstruction = '请对用户提供的文案进行彻底的重写和创作，完全抛弃原文的用词和句式，用全新的、极具冲击力的方式表达核心意思，最大化网感和爆款潜力。'
  }
  return (
    '你是一个顶尖的短视频脚本与广告文案改写、润色与重构专家。\n'
    + rewriteInstruction + '\n'
    + '要求：\n'
    + '1. 如果用户提供了多行文案，请对每一行分别进行改写优化，并保持与原行一一对应的行数。\n'
    + '2. 每行改写后的文案控制在15-35字之间。\n'
    + '3. 请直接返回改写后的纯文本（保持多行格式，每行对应原输入的一行），千万不要返回任何多余的解释、问候、序号或包裹符号（不要有markdown的引文框）！'
  )
}

/** 改写结果清洗：剥 markdown 代码块 + 引号包裹（对照 L481-493 逐行） */
export function cleanRewriteContent(content: string): string {
  let c = String(content || '')
  if (c.startsWith('```')) {
    const lines = c.split('\n')
    const first = lines[0] ?? ''
    if (first.startsWith('```')) lines.shift()
    const last = lines[lines.length - 1]
    if (lines.length && last?.startsWith('```')) lines.pop()
    c = lines.join('\n').trim()
  }
  if ((c.startsWith('"') && c.endsWith('"')) || (c.startsWith("'") && c.endsWith("'"))) {
    c = c.slice(1, -1).trim()
  }
  if ((c.startsWith('“') && c.endsWith('”')) || (c.startsWith('‘') && c.endsWith('’'))) {
    c = c.slice(1, -1).trim()
  }
  return c
}

/** 花字输入解析：全角逗号归一后按半角逗号拆分（对照 _start_dubbing_videos L3726-3730） */
export function parseFancyWords(raw: string): string[] {
  const r = String(raw || '').trim()
  if (!r) return []
  return r.replace(/，/g, ',').split(',').map((w) => w.trim()).filter((w) => w)
}

/** 输出目录推导（逐行对照 _get_out_montage_dir L3969-3981，Windows 路径口径） */
export function resolveOutMontageDir(dirPath: string): string {
  const abs = String(dirPath || '').replace(/\//g, '\\').replace(/\\+$/, '')
  if (/\\outputs$/i.test(abs)) return abs
  const idx = (abs + '\\').toLowerCase().indexOf('\\outputs\\')
  if (idx >= 0) return abs.slice(0, idx) + '\\outputs'
  const parent = abs.slice(0, Math.max(abs.lastIndexOf('\\'), 0))
  return parent + '\\outputs'
}

/** 行状态展示（对照行复合控件：已生成 → wav 文件名绿色粗体；未生成 → 灰） */
export function voiceStatusText(row: Pick<VoiceRow, 'status' | 'wavPath'>): string {
  if (row.status === 'generating') return '合成中...'
  if (row.wavPath) return row.wavPath.slice(row.wavPath.lastIndexOf('\\') + 1)
  return '未生成'
}

export function voiceStatusClass(row: Pick<VoiceRow, 'status' | 'wavPath'>): string {
  if (row.status === 'generating') return 'st-running'
  if (row.wavPath) return 'st-done'
  return 'st-pending'
}

// ── Step3 读音/花字/字幕下拉选项（对照 step3_voice_view.py 逐字）────

/** 花字位置 8 项（对照 fancy_position_combo L335-339） */
export const FANCY_POSITION_OPTIONS = [
  { label: '中上 (默认)', value: 'upper_middle' },
  { label: '顶部居中', value: 'top' },
  { label: '画面正中', value: 'center' },
  { label: '底部居中', value: 'bottom' },
  { label: '左上角', value: 'top_left' },
  { label: '右上角', value: 'top_right' },
  { label: '左下角', value: 'bottom_left' },
  { label: '右下角', value: 'bottom_right' },
]

/* ── 分镜 tab 名·保存回学规则（2026-09-25 用户裁决）────────────────── */

/**
 * tab 默认名判定：与 nextStoryboardName 的自增正则同源
 * （useCopywritingMontageStep3Voice `/^脚本(\d+)$/`）。
 */
export function isAutoStoryboardName(name: string): boolean {
  // 2026-11-26 用户裁决：日期前缀改 YYYYMMDD——旧 YYYY-MM-DD 形态（历史 tab）仍命中
  return /^(?:(?:(?:\d{6}-\d{4})|(?:(?:\d{6}|\d{8}|\d{4}-\d{2}-\d{2}) \d{2}[-:]\d{2}))\s+)?脚本\d+$/.test(String(name || '').trim())
}

/** 文案名尾（2026-11-26 用户裁决：tab 名尾段=文案开头 5-10 字，替代「输入文案」
 *  这类来源标签）：全空白剥离，首个分句标点处即断（落在 5-10 字区间最自然），
 *  无标点才限 10 字截断（不加省略号——tab 名空间有限，头 10 字足以辨识）。 */
export function copyHeadName(narrative: string): string {
  const flat = String(narrative || '').replace(/\s+/g, '')
  // 首个分句标点处即断（「目前全球AI领域，封锁…」→「目前全球AI领域」）；
  // 无标点长句再限 10 字（2026-11-26 用户裁决：tab 名尾=文案开头 5-10 字）
  const cut = flat.search(/[，。！？、；：,.!?;:]/)
  // 分句标点处即断且整段保留（「2026年10月22日，…」→「2026年10月22日」11 字不裁）；
  // 无标点长句才限 10 字（测试钉定口径）
  return cut >= 0 ? flat.slice(0, cut) : flat.slice(0, 10)
}

/** 分镜脚本名默认日期前缀（YYMMDD-HHMM，2026-11-26 用户终裁：日期-时分用「-」
 *  相连、时分四位紧凑无分隔——Windows 文件名合法且紧凑）；已是日期开头或服务端
 *  「分镜脚本_YYYYMMDD」形态的不重复加。 */
export function storyboardDatePrefix(d = new Date()): string {
  const y = String(d.getFullYear() % 100).padStart(2, '0')
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${y}${m}${day}-${hh}${mm}`
}
export function datedStoryboardName(name: string, d = new Date()): string {
  const base = String(name || '').trim()
  if (!base) return base
  const prefix = storyboardDatePrefix(d)
  // 旧连字符/全日期形态（历史 tab）与新 YYMMDD 形态（异分钟）同样视为已有日期不重加
  if (base.startsWith(prefix) || /^\d{6}-\d{4} /.test(base) || /^(?:\d{6}|\d{8}|\d{4}-\d{2}-\d{2}) \d{2}[-:]\d{2} /.test(base) || /^分镜脚本_\d{8}/.test(base)) return base
  return `${prefix} ${base}`
}

/**
 * 保存成功后 tab 名回学：tab 名是本地标签（默认「脚本N」自增，可双击重命名），
 * 服务端身份（topic/scriptId）走信息行——保存后若名字仍是默认「脚本N」则回学
 * 本次选题，用户双击重命名过的名字保留不覆盖。选题为空/全空白维持原名。
 */
export function storyboardNameAfterSave(name: string, topic: string): string {
  const t = String(topic || '').trim()
  return isAutoStoryboardName(name) && t ? t : String(name || '')
}

/** 生成分镜前的声音门控（2026-11-29 用户裁决「生成分镜脚本前要先克隆声音，因为声音定了后分镜的
 *  时间才准」）：分镜时长按已克隆声音的实测时长生成，没有声音就没有可信的时间轴。
 *  返回空串=可生成；否则返回可直接展示/alert 的阻断文案（点名缺声音的文案）。
 *  判据=voiceWav 非空且 voiceDurSec>0（克隆产物落盘 + 时长已知）。 */
export function storyboardVoiceGate(targets: Array<{ name?: unknown; voiceWav?: unknown; voiceDurSec?: unknown }>): string {
  const list = Array.isArray(targets) ? targets : []
  const missing = list.filter((t) => !String(t?.voiceWav ?? '').trim() || !(Number(t?.voiceDurSec) > 0))
  if (!missing.length) return ''
  const names = missing.slice(0, 5).map((t, i) => String(t?.name ?? '').trim() || `文案${i + 1}`).join('、')
  const more = missing.length > 5 ? ` 等 ${missing.length} 份` : ''
  return `先生成声音克隆再生成分镜：分镜时长按已克隆声音的真实时长生成（缺声音：${names}${more}）。`
    + '请先回到「1. 文案口播」为这些文案克隆声音，再回来点「✨ AI 生成分镜脚本」。'
}
