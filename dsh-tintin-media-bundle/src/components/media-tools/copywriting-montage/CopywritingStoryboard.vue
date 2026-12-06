<script setup lang="ts">
// ═════════════════════════════════════════════════════════════
// CopywritingStoryboard.vue — 文案混剪分镜脚本公共显示组件（四步共用，状态不同）
// 2026-09-21 用户裁决：生成脚本的界面与逻辑在第一步文案下方；生成后整个脚本
// 作为四步公共组件，每一步都有、只是状态不同：
//   edit（第一步）    = ✨AI 生成分镜 + 全字段可编辑（镜别/时长/画面/旁白/音效，增删镜）
//   voice（第二步）   = 只读（旁白已整体克隆为声音，按分镜时间轴对齐）
//   material（第三步）= 只读 + 智能匹配绑定的素材镜头列表（copywritingMontageAssignLogic 方案C）
//   fx（第四步）      = 只读（字幕/花字/文字模板挂接的旁白与画面依据）
// 数据源 = shell.s.copyShots（四步共享同一份分镜数据）；组件自注入 shell。
// ═════════════════════════════════════════════════════════════
import { computed, reactive, ref, inject, watch } from 'vue'
import TButton from '@/components/common/TButton.vue'
import SbCollapseToggle from '../SbCollapseToggle.vue'
import { storyboardShotsExpanded } from '@/composables/storyboardShotsState'
import { fmtDur } from '@/composables/copywritingMontageLogic'
import { toFileUrl } from '@/utils/fileUrl'
import type { StoryboardShot } from '@/composables/opsStoryboardLogic'
import { ratioToOrient } from '@/composables/opsStoryboardLogic'
import type { OnlineItem } from '@/composables/useOnlineStock'
import { collectOnlineIds } from '@/composables/useOnlineStock'
import { useHostDark } from '@/composables/hostTheme'
import { resolveShotTrack, type ShotTrack } from '@/composables/copywritingMontageTrackLogic'
import { clampToRange, formatRangeLabel, hasPlayableRange } from '@/composables/shotRangePlayback'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'
import OnlineStockPanel from './OnlineStockPanel.vue'
import MaterialLibPickPanel from './MaterialLibPickPanel.vue'
import RemotionStudioPanel from './RemotionStudioPanel.vue'
import type { LibPick } from '@/composables/materialLibPickLogic'
import TrackTile from './TrackTile.vue'
import TrackBatchBar from './TrackBatchBar.vue'
import { storyboardVoiceGate } from '@/composables/copywritingMontageStep3VoiceLogic'

const props = defineProps<{
  mode: 'edit' | 'voice' | 'material' | 'fx'
  sfxBusy?: boolean
  singleScript?: boolean
  /** 第三步左右分栏态（2026-11-26 用户裁决）：左=脚本内容，右=文案声音/A-Roll/
   *  素材库/AI生成四组（后两组由上层 #side 注入）；分割线可拖，默认 6:4 */
  sidePanel?: boolean
  /** 只渲染标签条/基本信息/文案与克隆声音（2026-11-29 用户裁决：第 1 步「文案口播」只
   *  负责文案+声音，分镜卡与生成按钮归属第 2 步「分镜脚本」） */
  tabsOnly?: boolean
}>()
const emit = defineEmits<{ (e: 'sfx-regen', shot: StoryboardShot): void; (e: 'sfx-remove', shot: StoryboardShot): void; (e: 'unbind-all'): void }>()
// 2026-11-28 用户裁决：第二步（voice 态）进入即默认展开分镜卡
// 2026-11-30 用户裁决：第②步「分镜脚本」（edit 全量态、非 tabsOnly）同样默认展开——生成/查看都在本步；
// tabsOnly（第①步）没有分镜卡，不参与。setup 时立即生效，用户手动收起后不再强制。
watch([() => props.mode, () => props.tabsOnly], ([m, tabsOnly]) => {
  if (m === 'voice' || (m === 'edit' && !tabsOnly)) storyboardShotsExpanded.value = true
}, { immediate: true })

const isDark = useHostDark() // 弹窗 teleport 到 body（App 根外），暗色类需显式绑定（2026-11-05 白弹窗同款）
const shell = inject(copywritingMontageShellKey)!
const {
  copyShots, copyShotsStale, genStoryboard, storyboardBusy, activeNarrative,
  scenes, shotClipGroup, removeShotClipAt, unbindShotMaterial, toAbsolute, shotBatchProgressOf,
  storyboards, activeStoryboardId, setActiveStoryboard, renameStoryboardTab, removeStoryboardTab, COPY_STORYBOARD_MAX,
  splitResolution,
  shotMatMsg, addOnlineShotMaterial,
  shotGenActiveOf, shotGenStateOf,
  bindStockShotSlot, bindRemotionShotMaterial,
} = shell.s

const shotOnlineIdx = ref(-1)
/** 单镜弹窗内 tab（自动绑定 §D）：在线搜索 / 素材库，默认在线搜索 */
/** 单镜选取弹窗默认 tab（2026-12-04 用户裁决：素材库为默认——语义镜头检索是主路径，
 *  在线搜索为辅） */
const shotOnlineTab = ref<'online' | 'lib'>('lib')
function openShotOnline(i: number): void { shotOnlineTab.value = 'lib'; shotOnlineIdx.value = i }

/** 单镜在线搜索的 exclude_ids（2026-12-06 逐镜去重）：收集全部分镜 stock 轨已绑定的
 *  在线素材 id（含当前镜旧绑定——重搜即换新素材），服务端整条剔除并跨源回落。 */
function shotExcludeIds(): string[] {
  return collectOnlineIds(copyShots.value.map((shot) => shot?.slots))
}

// ── Remotion 动效编辑（2026-12-04 用户裁决：占位瓦片点击进编辑器——场景推荐/模板/
//    参数/预览/生成；产物挂 slots.remotion 就地预览。不参与勾选/合成/导出，第五轨
//    接入单独批次）──
const remotionIdx = ref(-1)
function remotionSlotSrc(i: number): string {
  const r = copyShots.value[i]?.slots?.remotion
  return String(r?.local || r?.url || '')
}
function onRemotionTileClick(i: number): void {
  // 已绑定产物：TrackTile 内联播放自己处理，此处只负责「无产物占位 → 开编辑器」
  if (!remotionSlotSrc(i)) remotionIdx.value = i
}
function onRemotionBind(p: { url: string; templateId: string; taskId: string; durSec: number }): void {
  const idx = remotionIdx.value
  if (idx < 0) return
  // 2026-12-06 用户裁决修正（不再借道搜索轨——会冲掉该镜已绑定素材）：动效产物绑定
  // 到**独立 Remotion 第五轨**（下载落缓存 → slots.remotion{url,local,…}）+ markRemotion
  // 勾选——resolveShotTrack 勾选最优先，合成/导出经第五轨走自己的剪映轨「Remotion」。
  void bindRemotionShotMaterial(idx, p)
  remotionIdx.value = -1
}
function onShotOnlineAdd(items: OnlineItem[]): void {
  const i = shotOnlineIdx.value
  if (i < 0 || !items.length) return
  void addOnlineShotMaterial(i, items[0]) // 2026-11-26 四源四轨：产物写该镜搜索轨占位
  shotOnlineIdx.value = -1
}
/** 素材库手动选中项 → 写该镜 stock 轨（§D：面板已归一为 LibPick{parentId,startS?,endS?}，
 *  整条父源 serve；镜头项带裁切范围则按 startS/endS） */
function onShotLibAdd(pick: LibPick): void {
  const i = shotOnlineIdx.value
  const shot = copyShots.value[i]
  const parentId = Number(pick?.parentId)
  if (!shot || !Number.isFinite(parentId) || parentId <= 0) return
  const startS = Number(pick?.startS)
  const endS = Number(pick?.endS)
  void bindStockShotSlot(shot, {
    parentId,
    startS: Number.isFinite(startS) ? startS : undefined,
    endS: Number.isFinite(endS) ? endS : undefined,
  })
  shotOnlineIdx.value = -1
}

// ── 四源四轨（2026-11-26 用户裁决重申：三复选互不影响多选——1126 单选裁决仅指
//    在线搜索弹窗结果选择；产物各归各轨占位）──
// 第五轨（2026-12-06 用户裁决）：+remotion——states/进度/有货判据与 gen/stock 同构
const TRACK_KEYS = ['gen', 'stock', 'remotion'] as const
function setMark(shot: StoryboardShot, kind: 'material' | 'ai' | 'remotion', on: boolean): void {
  if (kind === 'material') shot.markMaterial = on || undefined
  else if (kind === 'remotion') shot.markRemotion = on || undefined
  else shot.markAI = on || undefined
}
function slotLocal(i: number, track: 'gen' | 'stock'): string {
  const local = copyShots.value[i]?.slots?.[track]?.local || ''
  return local ? toFileUrl(local) : ''
}

// ── 裁切播放弹窗（自动绑定 §C）：点击带裁切范围的 stock 瓦片弹出，整条父源 serve
//    + HTML5 currentTime 限定 [startS,endS] 循环；不请求 slice。 ──
const clipPlayIdx = ref(-1)
function stockSlot(i: number) { return copyShots.value[i]?.slots?.stock }
/** 瓦片预览源：本地落盘优先；自动绑定/素材库命中 local 空时回退整条父源 serve url */
function slotVideoSrc(i: number, track: 'gen' | 'stock'): string {
  const local = slotLocal(i, track)
  if (local) return local
  return track === 'stock' ? (stockSlot(i)?.url || '') : ''
}
function stockHasRange(i: number): boolean { return stockSlot(i)?.parentId != null }
function stockRangeLabel(i: number): string { const s = stockSlot(i); return s ? formatRangeLabel(s.startS, s.endS) : '' }
function openClipPlay(i: number): void { clipPlayIdx.value = i }
function closeClipPlay(): void { clipPlayIdx.value = -1 }
function onClipLoadedMeta(e: Event): void {
  const v = e.target as HTMLVideoElement
  const s = stockSlot(clipPlayIdx.value)
  if (s && hasPlayableRange(s.startS, s.endS)) { try { v.currentTime = Number(s.startS) } catch (_) { /* seek 失败不阻断 */ } }
}
function onClipTimeUpdate(e: Event): void {
  const v = e.target as HTMLVideoElement
  const s = stockSlot(clipPlayIdx.value)
  if (!s) return
  const seek = clampToRange(v.currentTime, Number(s.startS), Number(s.endS))
  if (seek != null) { try { v.currentTime = seek } catch (_) { /* seek 失败不阻断 */ } }
}

// ── 第三步左右分栏（2026-11-26 用户裁决：默认 6:4，分割线拖拽调节，localStorage 记忆；
//    与智能混剪页 vd-split 同交互形态）──
const SB_SPLIT_KEY = 'copy-sb-split-pct'
const sbSplitPct = ref(Math.min(80, Math.max(35, Number((typeof localStorage !== 'undefined' && localStorage.getItem(SB_SPLIT_KEY)) || 0) || 70)))
const sbLeftStyle = computed(() => ({ flex: `0 0 calc(${sbSplitPct.value}% - 6px)` }))
function onSbDivDown(e: MouseEvent): void {
  e.preventDefault()
  const pane = (e.currentTarget as HTMLElement).parentElement
  if (!pane) return
  const rect = pane.getBoundingClientRect()
  const onMove = (ev: MouseEvent) => {
    sbSplitPct.value = Math.min(80, Math.max(35, Math.round(((ev.clientX - rect.left) / rect.width) * 100)))
  }
  const onUp = () => {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    localStorage.setItem(SB_SPLIT_KEY, String(sbSplitPct.value))
  }
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
}
// ── 素材状态行（2026-11-26 用户裁决：显示该镜生效源——A-Roll/AI生成/在线素材/
//    实拍素材/未绑定素材，单行不换行；与合成取用同一解析 resolveShotTrack）──
const TRACK_LABEL: Record<ShotTrack, string> = { gen: 'AI生成', stock: '在线素材', material: '实拍素材', remotion: 'Remotion' }
function trackStatus(i: number): { text: string; none: boolean; material: boolean } {
  const shot = copyShots.value[i]
  const resolved = shot ? resolveShotTrack(shot, boundClips(i).length > 0) : null
  if (!resolved) return { text: '未绑定素材', none: true, material: false }
  return { text: TRACK_LABEL[resolved.track] || resolved.track, none: false, material: resolved.track === 'material' }
}
/** 该镜是否有任一视频源绑定（解绑全部按钮的显隐判据：素材绑定组或两轨占位任一有货） */
function trackHasAnySource(i: number): boolean {
  const shot = copyShots.value[i]
  if (!shot) return false
  return boundClips(i).length > 0 || TRACK_KEYS.some((t) => !!shot.slots?.[t]?.local)
}
/** 解绑该镜全部视频源（2026-11-26 用户裁决：不只素材轨——素材绑定组 +
 *  AI生成/在线搜索/A-Roll 三轨占位一并解绑，供生成剪辑方案逐镜检查重新计量） */
function unbindAllSources(i: number): void {
  unbindShotMaterial(i)
  const shot = copyShots.value[i]
  if (shot) shot.slots = undefined
  // 2026-11-28 用户裁决：解绑全部后与右栏智能分配同步——通知宿主自动重新智能匹配
  // （防抖由宿主处理，连点多镜合并为一次重分配）
  emit('unbind-all')
}
/** 是否有任一镜任一轨在生成（顶部全局状态行的新旧样式判据） */
const shotGenAnyActive = computed(() => copyShots.value.some((_, i) =>
  TRACK_KEYS.some((t) => shotGenActiveOf(i, t))))
/** 轨道瓦片占位比例（2026-11-26 用户裁决：默认按分镜脚本输出画幅——竖屏 9:16 /
 *  横屏 16:9 /「与分割视频一致」按分割分辨率换算，解析失败回落竖屏） */
const tileAspect = computed(() => {
  const layout = activeMeta.value?.layout || 'vertical'
  if (layout === 'horizontal') return '16 / 9'
  if (layout === 'vertical') return '9 / 16'
  const m = /(\d+)\s*[x×]\s*(\d+)/.exec(splitResolution.value || '')
  return m ? `${m[1]} / ${m[2]}` : '9 / 16'
})
/** 横屏画幅时四瓦片 2×2（2026-11-26 用户裁决：两个在上两个在下；竖屏保持一排）——
 *  按 tileAspect 宽高比判定，覆盖 horizontal 与「与分割视频一致」的横版分辨率 */
const tracksGrid = computed(() => {
  const m = /(\d+)\s*\/\s*(\d+)/.exec(tileAspect.value)
  return !!m && Number(m[1]) > Number(m[2])
})
/** 输出画幅回显（2026-11-27 用户再裁决：用比例不用分辨率——与运营分镜
 *  RATIO_OPTIONS/ratioToOrient 同口径；source=与分割视频一致按分割分辨率换算，
 *  本身就是分辨率概念保留原样；未知值回落竖屏口径） */
const layoutFull = (v: unknown): string => {
  if (v === 'horizontal') return '16:9（横屏）'
  if (v === 'source') return splitResolution.value ? `与分割视频一致 (${splitResolution.value})` : '与分割视频一致'
  return '9:16（竖屏）'
}

const editable = computed(() => props.mode === 'edit')
/** 生成时画幅（2026-11-27 用户裁决：「AI 生成分镜脚本」按钮前选择，用比例；
 *  默认竖屏=2026-09-21 文案混剪输出口径；生成时经 GEN_RATIO_LAYOUT 写入
 *  tab.layout 贯穿各步，生成后脚本锁定。1:1 不进本链——layout 域无方形分支） */
const GEN_ASPECT_OPTIONS = ['9:16', '16:9'] as const
const GEN_RATIO_LAYOUT: Record<string, string> = { '9:16': 'vertical', '16:9': 'horizontal' }
const genAspect = ref<(typeof GEN_ASPECT_OPTIONS)[number]>('9:16')
/** 激活分镜 tab（脚本基本信息来源：topic/scriptId 均为服务端原值字段，2026-09-22
 *  用户裁决：显示与服务端返回字段定义对齐，不做截断/改名加工） */
const activeMeta = computed(() => storyboards.value.find((t) => t.id === activeStoryboardId.value) || null)
/** 第②步口播文案折叠态（2026-11-30 用户裁决：文案已绑定脚本、由第①步确认，第②步默认折叠） */
const copyExpanded = ref(false)
/** 镜头卡「提示词（中文/英文）」折叠态（2026-12-04 用户裁决：画面描述下方、默认折叠；
 *  展示服务端生成脚本自带的结构化双语提示词 prompt_zh/prompt_en（normalizeShot 解析），
 *  编辑步可就地改写、随保存链路 extra=allow 透传同步服务端，本端不改 LLM 请求；
 *  按镜头 index 记忆，重新生成分镜后回落默认折叠） */
const shotPromptOpen = ref<Record<number, boolean>>({})
const promptOpenOf = (shot: { index: number }): boolean => !!shotPromptOpen.value[shot.index]
const toggleShotPrompt = (shot: { index: number }): void => {
  shotPromptOpen.value[shot.index] = !shotPromptOpen.value[shot.index]
}
/** 分镜预计总时长（各镜 duration 求和） */
const shotsTotalSec = computed(() => copyShots.value.reduce((s, x) => s + (Number(x.duration) || 0), 0))
/** 多稿装载待补全数（2026-11-05 用户裁决：仅文案 tab，shots 为空，待 AI 生成分镜批量补全） */
const pendingCopyCount = computed(() =>
  storyboards.value.filter((t) => t.narrative.trim() && !t.shots.length).length)
/** 可生成分镜的候选（有旁白的脚本）——2026-11-30 用户裁决：上一步可能有多个脚本，
 *  生成前必须选择生成哪个/哪些 */
const copyTabs = computed(() => storyboards.value.filter((t) => t.narrative.trim()))
/** 声音门控（2026-11-29）：生成分镜前必须已克隆声音。按钮只在「没有任何脚本已克隆声音」时禁用；
 *  具体某一脚本缺声音由确认后的批量生成点名拦截（可取消勾选） */
const noVoicedScript = computed(() =>
  copyTabs.value.length > 0 && !copyTabs.value.some((t) => String(t.voiceWav || '').trim() && Number(t.voiceDurSec) > 0))
const voiceGateMsg = computed(() => (noVoicedScript.value ? storyboardVoiceGate(copyTabs.value) : ''))

// ── 生成脚本选择弹窗（2026-11-30 用户裁决：生成分镜前先选脚本，缺省勾当前脚本）──
const genPickDlg = ref<{ show: boolean; checked: Record<string, boolean> }>({ show: false, checked: {} })
const genCheckedIds = computed(() => copyTabs.value.filter((t) => genPickDlg.value.checked[t.id]).map((t) => t.id))
function openGenPick(): void {
  if (!copyTabs.value.length) {
    // 没有任何脚本：走原生成入口统一报「文案为空」
    void genStoryboard(GEN_RATIO_LAYOUT[genAspect.value])
    return
  }
  const checked: Record<string, boolean> = {}
  for (const t of copyTabs.value) checked[t.id] = t.id === activeStoryboardId.value
  // 没有当前标签时缺省勾第一份，避免打开即「一个都没选」
  if (!copyTabs.value.some((t) => checked[t.id])) {
    const first = copyTabs.value[0]
    if (first) checked[first.id] = true
  }
  genPickDlg.value = { show: true, checked }
}
function confirmGenPick(): void {
  const ids = genCheckedIds.value
  genPickDlg.value.show = false
  void genStoryboard(GEN_RATIO_LAYOUT[genAspect.value], { tabIds: ids })
}

// ── 分镜 tab 管理（多分镜：每 tab 一个脚本对应一个视频；上限 10；双击重命名；
//    删除=2026-09-22 用户裁决改弹窗确认——原「确认」挤在 × 图标上重叠）──
const renamingId = ref('')
const renameValue = ref('')
const delDlg = reactive({ show: false, id: '', name: '' })
function startRename(id: string, name: string): void {
  renamingId.value = id
  renameValue.value = name
}
function commitRename(id: string): void {
  if (renamingId.value !== id) return
  renameStoryboardTab(id, renameValue.value)
  renamingId.value = ''
}
function onTabClose(id: string): void {
  const sb = storyboards.value.find((s) => s.id === id)
  if (!sb) return
  delDlg.id = id
  delDlg.name = sb.name
  delDlg.show = true
}
/** 切换激活分镜 tab（2026-11-05 用户再裁：点 tab 只切换显示——分镜卡显隐仅由
 *  展开/收起钮控制，不再联动展开） */
function onTabActivate(id: string): void {
  setActiveStoryboard(id)
}
function confirmDelTab(): void {
  if (delDlg.id) removeStoryboardTab(delDlg.id)
  delDlg.show = false
  delDlg.id = ''
}

/** 第 i 镜绑定的分割素材组（2026-09-22 用户裁决：一镜多片——按序返回已解析片段行） */
function boundClips(i: number) {
  const g = shotClipGroup.value[i] || []
  return g
    .map((idx) => scenes.value.find((s) => s.idx === idx))
    .filter((s): s is NonNullable<typeof s> => !!s)
}
/** 第 i 镜装填覆盖时长（Σ片段全长；裁剪在预合成渲染时落地，此处按全长估算） */
function coveredSec(i: number): number {
  return boundClips(i).reduce((acc, s) => acc + (Number(s.duration) || 0), 0)
}
/** 装填达标徽标（2026-09-22 用户裁决 B2，方案文档 §六）：|Σ−标|/标 <15% 绿（超装
 *  无害——渲染时裁到镜标，同样计绿）；欠装按程度黄（≥50%）/红（<50%）；
 *  镜标未知/未绑定 → 无徽标 */
function fillBadge(i: number): { cls: string; text: string } | null {
  const target = Number(copyShots.value[i]?.duration) || 0
  if (target <= 0 || !boundClips(i).length) return null
  const ratio = coveredSec(i) / target
  if (ratio >= 0.85) return { cls: 'fill-ok', text: '达标' }
  if (ratio >= 0.5) return { cls: 'fill-warn', text: '欠装' }
  return { cls: 'fill-lack', text: '素材不足' }
}
/** 第 i 镜的视频预览地址 = 该镜首个绑定片段（相对路径拼服务端地址） */
function previewSrc(i: number): string {
  const first = boundClips(i)[0]
  return first ? toAbsolute(first.clipUrl || '') : ''
}

const MODE_STATUS: Record<string, string> = {
  voice: '口播状态：旁白整体克隆为声音，按分镜时间轴对齐',
  // material 条目已删（2026-11-27 用户裁决：基本信息行不再显示「按各镜时长自动
  // 分配已分割素材」——素材分配状态已由四轨分组计数与逐镜状态行承担）
  fx: '特效状态：字幕/花字/文字模板按旁白与画面挂接',
}
const EMPTY_HINT: Record<string, string> = {
  edit: '还没有分镜：点击「✨ AI 生成分镜」，AI 会把旁白按时间轴拆解成镜头，并补充镜别/画面描述/音效建议',
  voice: '尚未生成分镜：请回到「2. 分镜脚本」点击「✨ AI 生成分镜」',
  material: '尚未生成分镜：请回到「2. 分镜脚本」点击「✨ AI 生成分镜」，生成后此处按分镜自动分配素材',
  fx: '尚未生成分镜：请回到「2. 分镜脚本」点击「✨ AI 生成分镜」',
}
/** 第 1 步（tabsOnly）空态：这里不再有生成按钮，指引去写文案（2026-11-29 步骤重排） */
const TABS_ONLY_EMPTY_HINT = '还没有文案：先在上面生成或输入文案（每份文案一个脚本标签），再为它克隆声音'
</script>

<template>
  <div class="sb-block">
    <!-- 第三步左右分栏（2026-11-26 用户裁决）：sidePanel 态文案/声音不顶置，移右栏
         「口播文案及声音」组；其余步骤（非 sidePanel）照旧顶置 -->
    <template v-if="!sidePanel">
    <!-- 2026-11-05 用户裁定：视频文案在分镜脚本顶部显示（有激活脚本才显示；进默认
         无脚本不显示）；文案与激活脚本一一对应——编辑即改该脚本旁白，克隆声音以此为准。
         文案框不受收起控制（收起/展开只控制下方分镜卡） -->
    <div v-if="mode === 'edit' && activeMeta && tabsOnly" class="sb-copy-edit">
      <label class="sb-copy-lbl">
        口播文案（可选）
        <span class="sb-copy-tip" title="该脚本绑定的口播文案（=激活分镜的旁白，克隆声音以此为准）；由方案一/二生成后随标签装载，也可就地编辑">ⓘ</span>
      </label>
      <textarea v-model="activeNarrative" class="input carry-textarea sb-copy-ta" rows="8"
        placeholder="该脚本的口播文案（由方案一/二生成后随标签装载，可就地编辑）"></textarea>
    </div>
    <!-- 2026-11-30 用户裁决：fx（第④步）文案同样移到基本信息下面并默认折叠（原顶部只读行删除）；
         material 分栏态仍由右栏「口播文案及声音」组承担 -->
    <!-- 克隆声音播放条 2026-11-30 用户裁决：移到脚本基本信息行下面（声音是脚本级数据，
         与「分镜脚本: 共 N 镜…」同块更直观）；原位置在 tab 条上方 -->
    </template><!-- /非 sidePanel 顶置文案声音 -->

    <!-- 左右分栏容器（仅 sidePanel 生效）：左=脚本内容（tab 条+分镜卡），右=文案声音/
         A-Roll/上层注入组；分割线夹中可拖 -->
    <div :class="{ 'sb-cols': sidePanel }">
      <div class="sb-col-main" :style="sidePanel ? sbLeftStyle : undefined">

    <!-- 生成分镜行（2026-11-30 用户裁决：移到脚本标签行上面一行——先选画幅再生成，动作在脚本之上；
         原位置在脚本内容最底部） -->
    <div v-if="mode === 'edit' && !tabsOnly" class="row sb-actions">
      <label class="sb-gen-aspect" title="本次 AI 生成分镜脚本的画幅比例：画面描述按此生成，写入脚本后贯穿各步（基本信息行只读回显）">
        <span class="sb-gen-aspect-lbl">画幅比例:</span>
        <select v-model="genAspect" class="input w150" :disabled="storyboardBusy">
          <option v-for="r in GEN_ASPECT_OPTIONS" :key="r" :value="r">{{ r }}（{{ ratioToOrient(r) }}）</option>
        </select>
      </label>
      <TButton class="sb-gen-btn" label="✨ AI 生成分镜脚本" :loading="storyboardBusy"
        :disabled="!!voiceGateMsg"
        :title="voiceGateMsg || '选择要生成分镜的脚本（缺省当前脚本），按已克隆声音的真实时长生成：各镜时长之和＝口播实测时长'"
        @click="openGenPick" />
    </div>
    <!-- 声音门控提示（2026-11-29 用户裁决）：缺克隆声音时说明为什么必须先克隆。
         第①步（tabsOnly）没有生成按钮，提示改由第①步的拷贝/克隆区承担 → 此处不渲染 -->
    <div v-if="mode === 'edit' && !tabsOnly && voiceGateMsg" class="sb-voice-gate">{{ voiceGateMsg }}</div>

    <!-- 分镜 tab 条（多分镜：每 tab 一个脚本对应一个视频；双击重命名，删除二次确认，上限 10。
         2026-11-05 用户裁定：行尾收起/展开钮（控制分镜卡显示，不控制视频文案）——加长样式。
         2026-11-28 用户裁决：标签在「AI 生成分镜脚本」成功后显示对号（=该份文案已有分镜） -->
    <div class="sb-tabs">
      <div v-for="sb in storyboards" :key="sb.id" class="sb-tab" :class="{ active: sb.id === activeStoryboardId }"
        @click="onTabActivate(sb.id)">
        <template v-if="renamingId === sb.id">
          <input v-model="renameValue" class="sb-rename" @click.stop
            @keyup.enter="commitRename(sb.id)" @keyup.esc="renamingId = ''" @blur="commitRename(sb.id)" />
        </template>
        <template v-else>
          <span v-if="sb.shots.length" class="sb-tab-done" title="分镜脚本已生成">✓</span>
          <span class="sb-tab-name" :title="`${sb.name}（双击重命名）`" @dblclick.stop="startRename(sb.id, sb.name)">{{ sb.name }}</span>
        </template>
        <button v-if="!singleScript" class="sb-tab-close" title="删除该分镜"
          @click.stop="onTabClose(sb.id)">×</button>
      </div>
      <!-- singleScript（仿视频=一个视频脚本）：多分镜添加提示/删除入口不适用 -->
      <!-- 2026-11-26 用户裁决：余量提示居中显示（绝对定位水平居中于标签行），
           不再跟在末尾标签后顶左——与标签数无关恒居中 -->
      <span v-if="!singleScript && !tabsOnly && storyboards.length < COPY_STORYBOARD_MAX" class="sb-info sb-add-hint" title="生成新的分镜：点击「✨ AI 生成分镜脚本」">{{ storyboards.length ? '' : '' }}可再添加 {{ COPY_STORYBOARD_MAX - storyboards.length }} 个分镜</span>
      <span v-else-if="!singleScript && !tabsOnly" class="sb-info sb-add-hint">已达分镜数量上限（{{ COPY_STORYBOARD_MAX }}）</span>
      <span class="sb-flex"></span>
    </div>

    <!-- 分镜卡区（2026-11-05 用户裁决：默认收起——收起时卡片/信息行不显示；
         无任何分镜时保持引导提示可见不受收起影响） -->
    <div class="row between">
      <!-- 2026-09-22 用户裁决：脚本头部显示服务端脚本基本信息（选题/脚本库 id）——
           取回分镜脚本后基本信息随 tab 保存，不再只显示镜数/时长 -->
      <span class="sb-info sb-meta-big">分镜脚本{{ copyShots.length ? `：共 ${copyShots.length} 镜 ｜ 总时长 ${shotsTotalSec} 秒` : '' }}<template v-if="activeMeta && copyShots.length"> ｜ 选题：{{ activeMeta.topic || '—' }}</template><template v-if="activeMeta?.scriptId"> ｜ 脚本 {{ activeMeta.scriptId }}</template>
      <!-- 输出画幅在脚本基本信息行（2026-11-27 用户裁决：改纯文字只读——画面描述
           按生成时画幅写死，生成后改画幅必然图文不符；画幅唯一修改入口=
           「AI 生成分镜脚本」按钮前的画幅选择，生成时定死贯穿各步） -->
      <template v-if="activeMeta"> ｜ 输出画幅：{{ layoutFull(activeMeta.layout) }}</template>
        <span v-if="copyShotsStale" class="sb-stale">⚠ 分镜基于旧版文案（文案已修改），克隆将使用当前旁白全文；请重新生成分镜</span>
      </span>
      <!-- 2026-11-28 用户裁决：收起/展开钮钉在基本信息行右端；口播状态独立成行。
           2026-11-29 步骤重排：第 1 步（tabsOnly）没有分镜卡，收起钮无意义 → 不渲染 -->
      <SbCollapseToggle v-if="storyboards.length && !tabsOnly" />
    </div>
    <!-- 口播文案（2026-11-30 用户裁决：文案在第①步确认后已绑定到脚本 → 显示在脚本基本信息下面、
         克隆声音上面；默认折叠，展开后可就地编辑） -->
    <div v-if="!sidePanel && activeMeta?.narrative && ((mode === 'edit' && !tabsOnly) || (mode !== 'edit' && mode !== 'voice'))" class="sb-copy-fold">
      <div class="row between sb-copy-fold-head">
        <span class="sb-copy-lbl">
          {{ mode === 'edit' ? '口播文案（可选）' : '口播文案' }}
          <span class="sb-copy-tip" :title="mode === 'edit' ? '该脚本绑定的口播文案（=激活分镜的旁白，克隆声音以此为准）；由第①步「文案口播」确认后随标签带入，展开可就地编辑' : '该脚本绑定的口播文案（=激活分镜的旁白）；展开查看全文'">ⓘ</span>
        </span>
        <TButton :label="copyExpanded ? '收起文案' : '展开文案'" variant="secondary" size="small" @click="copyExpanded = !copyExpanded" />
      </div>
      <textarea v-if="copyExpanded && mode === 'edit'" v-model="activeNarrative" class="input carry-textarea sb-copy-ta" rows="8"
        placeholder="该脚本的口播文案（由第①步确认后随标签带入，可就地编辑）"></textarea>
      <div v-else-if="copyExpanded" class="sb-copy-full">{{ activeMeta.narrative }}</div>
    </div>
    <!-- 克隆声音播放条（2026-11-30 用户裁决：声音是脚本级数据，紧贴脚本基本信息行；
         随标签切换；与基本信息同层，不受分镜卡收起控制） -->
    <div v-if="!sidePanel && activeMeta?.voiceWav" class="sb-voice-row">
      <span class="sb-voice-lbl">克隆声音</span>
      <audio
        :key="activeMeta.voiceWav"
        class="sb-voice-audio"
        controls
        preload="auto"
        :src="toFileUrl(activeMeta.voiceWav)"
        :title="`分镜「${activeMeta.name}」克隆声音（${activeMeta.voiceDurSec > 0 ? fmtDur(activeMeta.voiceDurSec) : '时长未知'}）`"
      />
      <span class="sb-voice-dur" :class="{ none: !activeMeta.voiceDurSec }">{{ activeMeta.voiceDurSec > 0 ? fmtDur(activeMeta.voiceDurSec) : '--:--' }}</span>
    </div>
    <div v-if="mode !== 'edit' && MODE_STATUS[mode]" class="sb-info sb-status-line">{{ MODE_STATUS[mode] }}</div>
    <div v-if="shotMatMsg" class="sb-info" :class="shotGenAnyActive ? '' : 'sb-stale'">{{ shotGenAnyActive ? '生成中… ' : '' }}{{ shotMatMsg }}</div>
    <template v-if="!tabsOnly && (!storyboards.length || storyboardShotsExpanded)">
    <template v-if="copyShots.length">
      <!-- 2026-11-26 用户裁决：分镜卡列表默认显示约 6 个分镜，更多的列表内滚动——
           页面不再被整条拉长（来回刷新要移动的太多了）。「＋ 添加镜头」在列表外仍常驻 -->
      <div class="seg-list">
      <div v-for="(shot, i) in copyShots" :key="i" class="seg-card seg-card--row">
          <div class="seg-main">
        <div class="seg-head">
          <span class="seg-no">#{{ i + 1 }}</span>
          <template v-if="editable">
            <label class="seg-field head-field"><span class="lbl">镜别</span>
              <input v-model="shot.shot_type" class="input w70" placeholder="特写/中景" />
            </label>
            <label class="seg-field head-field"><span class="lbl">时长(秒)</span>
              <input v-model.number="shot.duration" type="number" min="1" max="15" class="input w60" />
            </label>
            <span class="spacer"></span>
            <TButton label="删除" variant="secondary" size="small" @click="copyShots.splice(i, 1)" />
          </template>
          <template v-else>
            <span class="sb-info">{{ shot.shot_type || '未定镜别' }} ｜ {{ shot.duration }}s</span>
            <span class="spacer"></span>
          </template>
        </div>
        <label v-if="editable" class="seg-field"><span class="lbl">画面描述（视频生成提示词）</span>
          <textarea v-model="shot.visual" rows="2" class="input carry-textarea carry-textarea--visual" placeholder="具体的画面/动作链/镜头运动/光影（点「AI 生成分镜」自动填写，也可手写）"></textarea>
        </label>
        <div v-else-if="shot.visual" class="sb-line">画面：{{ shot.visual }}</div>

        <!-- 提示词（中文/英文）（2026-12-04 用户裁决：画面描述下方、默认折叠——
             展示服务端生成脚本自带的结构化双语提示词 prompt_zh/prompt_en
             （实测 POST /api/storyboard/generate 产物，本端不改 LLM 请求）；
             编辑步可就地改写，随保存链路 extra=allow 透传同步服务端；
             只读步仅脚本带提示词时显示） -->
        <div v-if="editable || String(shot.prompt_zh || '').trim() || String(shot.prompt_en || '').trim()" class="seg-field sb-prompt-block">
          <div class="sb-prompt-head">
            <span class="lbl">提示词（中文/英文）</span>
            <TButton
              :label="promptOpenOf(shot) ? '收起提示词' : '展开提示词'"
              variant="secondary" size="small"
              :title="promptOpenOf(shot) ? '收起该镜中/英文视频生成提示词' : '展开该镜中/英文视频生成提示词（修改随脚本保存同步服务端）'"
              @click="toggleShotPrompt(shot)"
            />
          </div>
          <template v-if="promptOpenOf(shot)">
            <label v-if="editable" class="seg-field"><span class="lbl">中文提示词</span>
              <textarea v-model="shot.prompt_zh" rows="3" class="input carry-textarea"
                        placeholder="服务端结构化提示词（生成分镜自带，可就地编辑；随脚本保存同步服务端）"></textarea>
            </label>
            <div v-else-if="shot.prompt_zh" class="sb-line">中文：{{ shot.prompt_zh }}</div>
            <label v-if="editable" class="seg-field"><span class="lbl">英文提示词（English prompt）</span>
              <textarea v-model="shot.prompt_en" rows="3" class="input carry-textarea"
                        placeholder="English structured prompt（生成分镜自带，可就地编辑；随脚本保存同步服务端）"></textarea>
            </label>
            <div v-else-if="shot.prompt_en" class="sb-line sb-prompt-en">English: {{ shot.prompt_en }}</div>
          </template>
        </div>

        <label v-if="editable" class="seg-field"><span class="lbl">旁白（该镜覆盖的文案原文片段）</span>
          <textarea v-model="shot.audio" rows="1" class="input carry-textarea carry-textarea--sm" placeholder="该镜对应的旁白"></textarea>
        </label>
        <div v-else-if="shot.audio" class="sb-line sb-audio">旁白：{{ shot.audio }}</div>

        <label v-if="editable" class="seg-field"><span class="lbl">音效建议</span>
          <input v-model="shot.sfx" class="input" placeholder="可选：如 按键声 / 轻快 BGM 起拍" />
        </label>
        <div v-else-if="shot.sfx" class="sb-line">音效：{{ shot.sfx }}</div>
        <!-- 音效包装产物（2026-09-22 用户裁决：AI 按音效提示词生成的音效挂在对应镜，就地试听；
             2026-09-22 二次裁决：行尾右对齐「重新生成音效」按钮——单镜重生成，与批量共享忙态） -->
        <div v-if="mode === 'fx' && shot.sfxWavUrl" class="sfx-row">
          <audio
            class="sfx-audio"
            controls
            preload="none"
            :src="toAbsolute(shot.sfxWavUrl)"
            :title="`AI 生成音效（${shot.sfx}）`"
          />
          <TButton
            label="删除音效"
            variant="secondary"
            size="small"
            class="sfx-del"
            :disabled="!!sfxBusy"
            title="移除该镜已绑定的音效（音效建议文字保留，可重新匹配/生成）"
            @click="emit('sfx-remove', shot)"
          />
          <TButton
            label="重新生成音效"
            variant="secondary"
            size="small"
            class="sfx-regen"
            :disabled="!!sfxBusy"
            :title="sfxBusy ? '音效生成进行中' : '按该镜音效提示词重新生成音效'"
            @click="emit('sfx-regen', shot)"
          />
        </div>

        <!-- 素材状态行（2026-11-26 用户裁决：四轨制下显示该镜生效源——A-Roll/AI生成/
             在线素材/实拍素材，无则「未绑定素材」；单行不换行。实拍素材=素材绑定轨时
             保留片数/Σ/达标徽标与逐片管理。2026-11-26 用户裁决：「解绑全部」移到本行
             最右——清空该镜全部视频源绑定（素材绑定+AI/搜索/A-Roll 四轨全清）；
             「选择素材（追加）」按钮删除） -->
        <template v-if="mode === 'material' || mode === 'fx'">
          <div class="seg-field">
            <div class="sb-line track-status" :class="{ 'track-status--none': trackStatus(i).none }">
              <span class="track-status-text">素材状态：{{ trackStatus(i).text }}<template v-if="trackStatus(i).material && boundClips(i).length"> · 共 {{ boundClips(i).length }} 片 · Σ {{ coveredSec(i).toFixed(1) }}s / 标 {{ shot.duration }}s</template><span v-if="trackStatus(i).material && fillBadge(i)" class="fill-badge" :class="fillBadge(i)!.cls"
                title="Σ片段全长 vs 镜标：差值<15% 达标；欠装时预合成按现有片段合成（末端裁剪照常）">{{ fillBadge(i)!.text }}</span></span>
              <span class="spacer"></span>
              <TButton v-if="mode === 'material' && trackHasAnySource(i)" label="解绑全部" variant="secondary" size="small"
                title="清空该镜全部视频源绑定：素材绑定组 + AI生成/在线搜索 两轨占位一并解绑" @click="unbindAllSources(i)" />
            </div>
            <div v-if="trackStatus(i).material && boundClips(i).length" class="sb-line track-status">
              <span v-for="(s, j) in boundClips(i)" :key="s.idx" class="bound-clip">
                {{ j + 1 }}. {{ s.name }}（{{ s.duration > 0 ? s.duration.toFixed(1) + 's' : '—' }}）
                <button v-if="mode === 'material'" class="unbind-btn" title="移除该片段" @click="removeShotClipAt(i, j)">×</button>
              </span>
            </div>
          </div>
        </template>
          </div><!-- /seg-main -->
          <!-- 四轨占位瓦片（TrackTile 三态，比例随脚本画幅；2026-11-26 用户裁决大改：
               右列复选/搜索钮退役——复选上瓦片右上角（大面积热点，仅第三步显示），
               视频中央半透明大图标点击播放/暂停（与右上复选热点不重叠），在线搜索钮
               移入搜索瓦片下半；逻辑不变=点击瓦片上的复选即选择。横屏 2×2 竖屏一排） -->
          <div class="seg-right">
            <!-- 2026-11-28 用户裁决：A-Roll 瓦片退役（按镜制→整体停顿段制，A-Roll 组
                 迁口播配音右栏）；三轨顺序=素材→AI生成→在线搜索，共享组件一处改生效 -->
            <div class="seg-tracks" :class="{ 'seg-tracks--grid': tracksGrid }">
              <div class="track-cell">
                <TrackTile label="素材" :aspect="tileAspect" :video-src="previewSrc(i)" fallback="未绑定素材" />
                <button v-if="mode === 'material'" type="button" class="cell-check" :class="{ on: !!copyShots[i]?.markMaterial }"
                  title="勾选后参与素材匹配/绑定（默认勾选；「解绑全部」清空该镜全部视频源）"
                  @click.stop="setMark(copyShots[i]!, 'material', !copyShots[i]?.markMaterial)">
                  <span class="cell-check-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5 11-11" /></svg></span>
                </button>
              </div>
              <div class="track-cell">
                <TrackTile label="AI" :aspect="tileAspect" :video-src="slotLocal(i, 'gen')" :state="shotGenStateOf(i, 'gen')" fallback="AI 生成" />
                <!-- 2026-11-30 用户裁决：生成中的镜不能取消勾选（只能取消还没提交的任务） -->
                <button v-if="mode === 'material'" type="button" class="cell-check" :class="{ on: !!copyShots[i]?.markAI }"
                  :disabled="shotGenActiveOf(i, 'gen')"
                  :title="shotGenActiveOf(i, 'gen') ? '该镜正在生成，不能取消勾选（可等完成或点停止）' : '勾选后由「AI生成」组批量生成视频（与其他勾选互不影响）'"
                  @click.stop="setMark(copyShots[i]!, 'ai', !copyShots[i]?.markAI)">
                  <span class="cell-check-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5 11-11" /></svg></span>
                </button>
              </div>
              <div class="track-cell">
                <TrackTile label="搜索" :aspect="tileAspect" :video-src="slotVideoSrc(i, 'stock')" :state="shotGenStateOf(i, 'stock')" fallback="" :has-range="stockHasRange(i)" :range-label="stockRangeLabel(i)" @open="openClipPlay(i)" /><!-- 1126：占位文字不显示，避免与下半「在线搜索」钮重叠；§C 带裁切范围项点击开弹窗 -->
                <button v-if="mode === 'material'" type="button" class="cell-search" :disabled="shotGenActiveOf(i, 'stock')"
                  title="为该行在线搜索/素材库选取素材到该镜搜索轨" @click.stop="openShotOnline(i)">
                  <span class="cell-search-btn">在线搜索</span>
                </button>
              </div>
              <!-- Remotion 第四轨瓦片（2026-12-04 用户裁决：无产物=点击进 Remotion 编辑器
                   ——场景推荐/模板/参数/预览/生成；有产物=内联播放。产物挂 slots.remotion，
                   不参与勾选/合成/导出，第五轨接入单独批次） -->
              <div class="track-cell">
                <TrackTile label="Remotion" :aspect="tileAspect" :video-src="remotionSlotSrc(i)"
                  :class="{ 'rs-tile-open': !remotionSlotSrc(i) }"
                  fallback="点击编辑动效"
                  @click="onRemotionTileClick(i)" />
                <button v-if="mode === 'material' && !!remotionSlotSrc(i)" type="button" class="cell-check" :class="{ on: !!copyShots[i]?.markRemotion }"
                  title="Remotion 动效轨：勾选且动效有产物 → 合成/导出最优先取本轨（生成动效后自动勾选）"
                  @click.stop="setMark(copyShots[i]!, 'remotion', !copyShots[i]?.markRemotion)">
                  <span class="cell-check-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5 11-11" /></svg></span>
                </button>
              </div>
            </div>
          </div>
      </div>
      </div><!-- /seg-list 分镜卡内滚列表 -->

      <!-- 2026-09-29 用户裁决：「保存脚本」按钮删除——脚本随批量克隆完成/生成剪辑
           方案/导出草稿三个里程碑自动同步，不再需要手动保存（原 0925 右对齐布局随
           按钮移除；「＋ 添加镜头」保留） -->
      <div v-if="editable" class="row">
        <TButton label="＋ 添加镜头" variant="secondary" size="small" @click="copyShots.splice(copyShots.length, 0, {
          index: copyShots.length + 1, shot_type: '', visual: '', prompt_zh: '', prompt_en: '', prompt_full_en: '', prompt_src_hash: '', prompt_error: '', audio: '', sfx: '', duration: 3,
          material_path: '', material_type: '', material_hash: '', material_id: 0,
          markMaterial: true,
        })" />
      </div>
    </template>
    <div v-else class="muted">
      <!-- 2026-11-05 用户裁决：进入模块不激活任何分镜（文案框默认空）——有分镜未激活时提示点标签 -->
      <template v-if="storyboards.length && !activeStoryboardId">已加载 {{ storyboards.length }} 个分镜脚本，点击上方标签查看或编辑</template>
      <!-- 2026-11-05 用户裁决：多稿装载态（仅文案 tab）提示批量补全入口 -->
      <template v-else-if="editable && pendingCopyCount && !tabsOnly">已装载 {{ pendingCopyCount }} 份文案（每份一个标签）：点击「✨ AI 生成分镜脚本」将为每份文案各生成一套分镜</template>
      <template v-else>{{ tabsOnly ? TABS_ONLY_EMPTY_HINT : EMPTY_HINT[mode] }}</template>
    </div>
    </template><!-- /分镜脚本卡（收起/展开） -->

      </div><!-- /sb-col-main 脚本内容 -->

      <!-- 右栏（2026-11-26 用户裁决）：口播文案及声音 / 视频素材：A-Roll 两组组件内
           自持，「视频素材：素材库」「视频素材：AI生成」由上层 #side 注入（次序=注入序） -->
      <template v-if="sidePanel">
        <div class="sb-div" title="拖拽调节左右比例" @mousedown="onSbDivDown"></div>
        <div class="sb-col-side">
          <section v-if="mode === 'material'" class="sb-side-g">
            <div class="sb-side-title">口播文案及声音</div>
            <div v-if="activeMeta?.narrative" class="sb-copy" :title="activeMeta.narrative">文案：{{ activeMeta.narrative }}</div>
            <div v-if="activeMeta?.voiceWav" class="sb-voice-row">
              <span class="sb-voice-lbl">克隆声音</span>
              <audio
                :key="activeMeta.voiceWav"
                class="sb-voice-audio"
                controls
                preload="auto"
                :src="toFileUrl(activeMeta.voiceWav)"
                :title="`分镜「${activeMeta.name}」克隆声音（${activeMeta.voiceDurSec > 0 ? fmtDur(activeMeta.voiceDurSec) : '时长未知'}）`"
              />
              <span class="sb-voice-dur" :class="{ none: !activeMeta.voiceDurSec }">{{ activeMeta.voiceDurSec > 0 ? fmtDur(activeMeta.voiceDurSec) : '--:--' }}</span>
            </div>
          </section>
          <slot name="side" />
        </div>
      </template>
    </div><!-- /sb-cols -->

    <!-- 单镜在线搜索弹窗（2026-11-26 四源四轨：产物进该镜搜索轨占位） -->
    <teleport to="body"><div class="tintin-media-scope tintin-modal-layer" :class="{ dark: isDark }">
      <div v-if="shotOnlineIdx >= 0" class="modal-mask" @click.self="shotOnlineIdx = -1">
        <div class="modal" style="width:min(1400px,96vw);height:min(86vh,900px)">
          <div class="modal-head">
            <span class="modal-title">为分镜 #{{ shotOnlineIdx + 1 }} 选取素材（按画面描述匹配）</span>
            <div class="shot-lib-tabs">
              <button type="button" class="shot-lib-tab" :class="{ on: shotOnlineTab === 'lib' }" @click="shotOnlineTab = 'lib'">素材库</button>
              <button type="button" class="shot-lib-tab" :class="{ on: shotOnlineTab === 'online' }" @click="shotOnlineTab = 'online'">在线搜索</button>
            </div>
            <button type="button" class="modal-x" title="关闭" @click="shotOnlineIdx = -1">×</button>
          </div>
          <OnlineStockPanel v-if="shotOnlineTab === 'online'" :initial-query="copyShots[shotOnlineIdx]?.visual || ''" :single="true" :exclude-ids="shotExcludeIds" @add="onShotOnlineAdd" />
          <MaterialLibPickPanel v-else :initial-query="copyShots[shotOnlineIdx]?.visual || ''" :prompt-struct="copyShots[shotOnlineIdx]?.prompt_struct" :product-brief="activeMeta?.productBrief || ''" :prompt-zh="copyShots[shotOnlineIdx]?.prompt_zh || ''" @add="onShotLibAdd" />
        </div>
      </div>
    </div></teleport>

    <!-- Remotion 动效编辑弹窗（2026-12-04 用户裁决：占位瓦片点击进入——场景推荐/
         模板/参数/单帧预览/生成绑定；渲染走服务端 /mg Remotion 链路） -->
    <teleport to="body"><div class="tintin-media-scope tintin-modal-layer" :class="{ dark: isDark }">
      <div v-if="remotionIdx >= 0" class="modal-mask" @click.self="remotionIdx = -1">
        <div class="modal" style="width:min(1200px,96vw);height:min(86vh,860px)">
          <div class="modal-head">
            <span class="modal-title">Remotion 动效编辑 · 分镜 #{{ remotionIdx + 1 }}</span>
            <button type="button" class="modal-x" title="关闭" @click="remotionIdx = -1">×</button>
          </div>
          <RemotionStudioPanel
            :visual="copyShots[remotionIdx]?.visual || ''"
            :audio="copyShots[remotionIdx]?.audio || ''"
            :shot-type="copyShots[remotionIdx]?.shot_type || ''"
            :duration-sec="Number(copyShots[remotionIdx]?.duration) || 3"
            :layout="activeMeta?.layout || 'vertical'"
            :prompt-zh="copyShots[remotionIdx]?.prompt_zh || ''"
            :bound-url="remotionSlotSrc(remotionIdx)"
            @bind="onRemotionBind"
          />
        </div>
      </div>
    </div></teleport>

    <!-- 裁切播放弹窗（自动绑定 §C）：整条父源 serve + currentTime 限定 [startS,endS] 循环 -->
    <teleport to="body"><div class="tintin-media-scope tintin-modal-layer" :class="{ dark: isDark }">
      <div v-if="clipPlayIdx >= 0" class="modal-mask" @click.self="closeClipPlay">
        <div class="modal" style="width:min(760px,94vw)">
          <div class="modal-head">
            <span class="modal-title">分镜 #{{ clipPlayIdx + 1 }}<template v-if="stockRangeLabel(clipPlayIdx)"> · 裁切 {{ stockRangeLabel(clipPlayIdx) }}</template></span>
            <button type="button" class="modal-x" title="关闭" @click="closeClipPlay">×</button>
          </div>
          <div class="clip-play-body">
            <video class="clip-play-video" controls preload="metadata"
              :src="slotVideoSrc(clipPlayIdx, 'stock')"
              @loadedmetadata="onClipLoadedMeta" @timeupdate="onClipTimeUpdate" />
            <div v-if="stockRangeLabel(clipPlayIdx)" class="clip-play-hint">仅播放裁切范围 {{ stockRangeLabel(clipPlayIdx) }} 内片段（循环）</div>
          </div>
        </div>
      </div>
    </div></teleport>

    <!-- 删除分镜确认弹窗（2026-09-22 用户裁决：删除确认改大弹窗——原「确认」挤在
         × 图标上重叠不可读；分镜内容已同步服务端脚本库的仍保留在库中） -->
    <teleport to="body"><div class="tintin-media-scope tintin-modal-layer" :class="{ dark: isDark }">
      <div v-if="delDlg.show" class="modal-mask" @click.self="delDlg.show = false">
        <div class="modal">
          <span class="modal-title">删除分镜脚本</span>
          <div class="del-body">
            确定删除分镜「<b>{{ delDlg.name }}</b>」？
            <span class="del-hint">该分镜的镜头编排与绑定将一并移除；已同步到服务端脚本库的内容仍保留在库中。</span>
          </div>
          <div class="modal-actions">
            <TButton label="取消" plain @click="delDlg.show = false" />
            <TButton label="删除" @click="confirmDelTab" />
          </div>
        </div>
      </div>
    </div></teleport>

    <!-- 生成脚本选择弹窗（2026-11-30 用户裁决：生成分镜前先选脚本——上一步可能有多个脚本；
         缺省勾当前脚本，可多选=每份各生成一套分镜） -->
    <div v-if="genPickDlg.show" class="modal-mask" @click.self="genPickDlg.show = false">
      <div class="modal gen-pick-modal">
        <span class="modal-title">选择要生成分镜的脚本</span>
        <span class="hint">勾选要生成分镜的脚本（缺省勾选当前脚本）；每份脚本按自己的已克隆声音时长各生成一套分镜，已有分镜的脚本会就地重新生成。</span>
        <div class="gen-pick-list">
          <label v-for="t in copyTabs" :key="t.id" class="gen-pick-row">
            <input v-model="genPickDlg.checked[t.id]" type="checkbox" />
            <span class="gen-pick-name" :title="t.name">{{ t.name }}</span>
            <span class="gen-pick-info">{{ t.narrative.length }} 字<template v-if="t.shots.length"> · 已有分镜</template><template v-if="t.id === activeStoryboardId"> · 当前</template><template v-if="!String(t.voiceWav || '').trim() || !(Number(t.voiceDurSec) > 0)"> · <span class="gen-pick-warn">缺声音</span></template></span>
          </label>
        </div>
        <div class="row between gen-pick-actions">
          <span class="muted">已选 {{ genCheckedIds.length }}/{{ copyTabs.length }} 个脚本</span>
          <div class="row">
            <TButton label="取消" plain @click="genPickDlg.show = false" />
            <TButton label="开始生成" :loading="storyboardBusy" :disabled="!genCheckedIds.length" @click="confirmGenPick" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
/* ── 布局与通用 ── */
.sb-block { display: flex; flex-direction: column; gap: 6px; }
/* 第三步左右分栏（2026-11-26 用户裁决：左=脚本内容 6，右=文案声音/A-Roll/素材库/AI生成 4，
   分割线拖拽可调；sb-side-g 同时被上层 #side 槽复用，槽内容样式由上层同款定义） */
.sb-cols { display: flex; align-items: flex-start; gap: 6px; }
.sb-col-main { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.sb-col-side { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.sb-div { flex: 0 0 6px; align-self: stretch; min-height: 260px; border-radius: 3px; background: var(--border); cursor: col-resize; }
.sb-div:hover { background: var(--primary); opacity: 0.35; }
.sb-side-g { display: flex; flex-direction: column; gap: 8px; padding: var(--space-5); background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.sb-side-title { font-size: 13px; font-weight: 600; color: var(--foreground); }
.sb-info { font-size: 12px; color: var(--muted-foreground); }
.sb-actions { display: flex; align-items: center; gap: var(--space-3, 12px); }
/* 声音门控提示（2026-11-29 用户裁决：先生成声音克隆再生成分镜） */
.sb-voice-gate { font-size: 11px; color: var(--warning, #d97706); line-height: 1.5; }
/* 第②④步折叠文案块（2026-11-30） */
.sb-copy-full { white-space: pre-wrap; font-size: 12px; line-height: 1.6; color: var(--foreground); max-height: 260px; overflow-y: auto; padding: 6px 8px; background: var(--surface-container); border-radius: var(--radius-md, 6px); }
.sb-copy-fold { display: flex; flex-direction: column; gap: 6px; }
.sb-copy-fold-head { gap: var(--space-3, 12px); }
/* 生成脚本选择弹窗（2026-11-30） */
.modal-mask { position: fixed; inset: 0; z-index: 1002; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.7); }
.modal { display: flex; flex-direction: column; gap: 12px; width: 440px; max-width: 90vw; max-height: 80vh; padding: 20px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.modal-title { font-size: 15px; font-weight: 600; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
.hint { color: var(--muted-foreground); font-size: 12px; }
.muted { color: var(--muted-foreground); font-size: 12px; }
.row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.row.between { justify-content: space-between; }
.gen-pick-modal { width: 480px; }
.gen-pick-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; padding: 6px 8px; background: var(--surface-container); border-radius: var(--radius-md, 6px); }
.gen-pick-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--foreground); cursor: pointer; min-width: 0; padding: 4px; border-radius: 4px; }
.gen-pick-row:hover { background: color-mix(in srgb, var(--primary) 8%, transparent); }
.gen-pick-name { flex: none; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.gen-pick-info { flex: 1 1 auto; min-width: 0; text-align: right; color: var(--muted-foreground); font-size: 11px; }
.gen-pick-warn { color: var(--warning, #d97706); }
.gen-pick-actions { margin-top: 4px; }
/* 画幅比例在 AI 生成按钮前（2026-11-27 用户裁决）；按钮仍占余宽 */
.sb-gen-aspect { display: flex; align-items: center; gap: 6px; flex: none; }
.sb-gen-aspect-lbl { font-size: 12px; color: var(--foreground); white-space: nowrap; }
.sb-actions :deep(.sb-gen-btn.t-button), .sb-actions :deep(.t-button) { flex: 1 1 0; }
.sb-line { font-size: 12px; color: var(--foreground); line-height: 1.5; }
/* 脚本头部文案行（2026-11-05 用户裁定：每个分镜脚本头部显示其绑定的文案，超两行截断、悬停看全文） */
.sb-copy {
  font-size: 12px; color: var(--foreground); line-height: 1.6;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
/* 侧栏口播文案（2026-11-26 用户裁决再调：默认显示 20 行，多的滚动） */
.sb-side .sb-copy, .sb-col-side .sb-copy {
  display: block; -webkit-line-clamp: unset;
  max-height: calc(20 * 1.6 * 12px + 2px); overflow-y: auto;
}
/* 克隆声音播放行（2026-11-05 用户裁定：随文案框显示在每个 tab 的视频文案下面） */
.sb-voice-row { display: flex; align-items: center; gap: 8px; }
.sb-voice-lbl { font-size: 12px; color: var(--muted-foreground); flex: none; }
.sb-voice-audio { flex: 1 1 auto; height: 28px; min-width: 0; }
.sb-voice-dur { font-size: 12px; color: var(--muted-foreground); flex: none; }
.sb-voice-dur.none { color: var(--border); }

/* 视频文案编辑框（edit 态分镜脚本顶部；2026-11-05 用户裁定随脚本显示） */
.sb-copy-edit { display: flex; flex-direction: column; gap: 6px; }
.sb-copy-lbl { font-size: 13px; color: var(--foreground); display: inline-flex; align-items: center; gap: 4px; }
.sb-copy-tip { color: var(--muted-foreground); font-size: 12px; cursor: help; }
.sb-copy-ta { min-height: 160px; }
.sb-audio { color: var(--primary); }
/* 提示词（中文/英文）折叠块（2026-12-04 用户裁决：画面描述下方、默认折叠） */
.sb-prompt-block { gap: 6px; flex: none; }
.sb-prompt-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sb-prompt-en { color: var(--muted-foreground); word-break: break-word; }
/* Remotion 占位瓦片：点击进编辑器（有产物时 TrackTile 内联播放） */
.rs-tile-open { cursor: pointer; }
.sb-stale { color: var(--warning, #f1c40f); font-weight: 600; margin-left: 8px; }
/* 口播状态独立行（2026-11-28 用户裁决：不与基本信息/收起钮挤同一行） */
.sb-status-line { line-height: 1.6; }
.muted { color: var(--muted-foreground); font-size: 12px; }
.row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.row.between { justify-content: space-between; }
.spacer { flex: 1; }

/* ── 分镜 tab 条（多分镜：切换/双击重命名/删除二次确认，上限 10） ── */
/* 脚本名行：按上限 10 个等分占用，单行不换行；每个名称在自己份额内尽量完整显示 */
.sb-tabs { position: relative; display: flex; align-items: stretch; gap: 4px; flex-wrap: nowrap; }
/* 余量提示居中（2026-11-26 用户裁决）：绝对定位水平垂直居中于标签行，不占 flex 流 */
.sb-add-hint { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); white-space: nowrap; pointer-events: auto; }
/* 行尾弹性占位（收起/展开钮推到最右——2026-11-05 用户裁定） */
.sb-flex { flex: 1 1 auto; min-width: 0; }
.sb-tab {
  display: inline-flex; align-items: center; gap: 6px; flex: 0 1 calc(10% - 4px); max-width: calc(10% - 4px); min-width: 0;
  min-height: 30px; height: auto; padding: 4px 10px;
  background: var(--surface-container); border: 1px solid var(--border); border-radius: var(--radius-md);
  cursor: pointer; font-size: 12px; color: var(--muted-foreground);
}
.sb-tab.active { color: var(--primary); font-weight: 600; border-color: var(--primary); background: color-mix(in srgb, var(--primary) 8%, var(--surface-container)); }
.sb-tab-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 脚本已生成对号（2026-11-28 用户裁决：文案标签在「AI 生成分镜脚本」成功后显示对号；
   绿字口径同达标徽标/拆分完成标识） */
.sb-tab-done { flex: none; color: var(--success, #2e9e5b); font-weight: 700; line-height: 1; }
/* 第三步改画幅警示行（2026-11-26 用户裁决：修改画幅会导致视频可能出现裁切） */
.sb-aspect-warn { font-size: 12px; color: var(--warning, #f59e0b); }
.sb-rename { width: 90px; max-width: 100%; box-sizing: border-box; height: 22px; padding: 0 6px; font-size: 12px; }
.sb-tab-close {
  width: 18px; height: 18px; padding: 0; line-height: 1; font-size: 12px; flex: none;
  background: transparent; color: var(--muted-foreground); border: none; border-radius: 50%; cursor: pointer;
}
.sb-tab-close:hover { color: var(--danger, #e74c3c); }
.sb-tab-close.warn { color: #fff; background: var(--danger, #e74c3c); }

/* ── 镜头卡 ── */
/* 分镜卡列表内滚（2026-11-26 用户裁决：默认约 5 卡，更多内滚；卡间距与页一致） */
.seg-list { display: flex; flex-direction: column; gap: 10px; overflow-y: auto; max-height: 1380px; scrollbar-width: thin; }
.seg-card {
  display: flex; flex-direction: column; gap: 6px; padding: 10px 12px;
  background: var(--surface-container); border: 1px solid var(--border); border-radius: var(--radius-md);
}
.seg-card--row { flex-direction: row; align-items: stretch; }
.seg-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.seg-head { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.seg-no { font-weight: 700; color: var(--primary); }
.seg-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 auto; }
.seg-field.head-field { flex: 0 0 auto; flex-direction: row; align-items: center; gap: 6px; }
.seg-field .lbl { font-size: 12px; color: var(--muted-foreground); flex: none; }
.seg-field .input { width: 100%; }
.seg-field.head-field .input { width: auto; }
.w70 { width: 90px; } .w150 { width: 150px; }
.w60 { width: 64px; }

.input { height: 32px; padding: 0 10px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--foreground); outline: none; font-size: 13px; }
.input:focus { border-color: var(--primary); }
/* 源序在 .input 之后（覆盖其 height:32px / padding:0 10px） */
.carry-textarea { height: auto; min-height: 72px; padding: 8px 10px; line-height: 1.6; font-family: inherit; resize: vertical; }
.carry-textarea--sm { min-height: 48px; }
/* 画面描述默认两行（2026-12-04 用户裁决）：carry-textarea 默认 72px≈3 行，压到 2 行
   （2 行 × 行高 1.6em + 上下 padding 16px；仍可向下拖高） */
.carry-textarea--visual { min-height: calc(3.2em + 16px); }

.sb-stale { }

/* ── 每镜视频预览（material/fx 态：右侧预览该镜绑定的素材视频；
     2026-09-21 用户裁决：宽 100px、顶部对齐不随卡片拉伸） ── */
.seg-video {
  flex: 0 0 100px; align-self: flex-start; display: flex; align-items: center; justify-content: center;
  background: #101010; border-radius: var(--radius-md); overflow: hidden;
}
.seg-video video { width: 100%; height: auto; object-fit: contain; display: block; }
.seg-video-empty { padding: 12px; text-align: center; }
/* 拆分口播绑定回显（2026-11-26：A-Roll 组拆分后逐镜绑定；未绑定时灰显） */
.sb-split { font-size: 12px; color: var(--primary); }
.sb-split--none { color: var(--muted-foreground); }
/* 声音拆分完成标识（2026-11-26 用户裁决：已拆分=绿字对号，口径同达标徽标） */
.sb-split--done { color: var(--success); font-weight: 600; }
/* 侧栏分组标题尾计数（2026-11-26 用户裁决：右行弱化展示） */
.sb-side-title { display: flex; align-items: center; gap: 8px; }
.sb-side-info { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--muted-foreground); white-space: nowrap; }
/* 素材状态行（2026-11-26 用户裁决：单行不换行；无源灰显） */
/* 素材状态行改 flex（2026-11-26 用户裁决：解绑全部钉行最右）；文本段保持单行省略 */
.track-status { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--foreground); }
.track-status-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.track-status .spacer { flex: 1 1 auto; }
/* 脚本基本信息行（2026-11-26 用户裁决：大字体醒目色，所有步骤统一） */
.sb-meta-big { font-size: 14px; font-weight: 600; color: var(--primary); }
.track-status--none { color: var(--muted-foreground); }
/* ── 四源四轨（2026-11-26 用户裁决）：material 态右列=四轨占位瓦片（TrackTile 自带
   三态样式，垂直居中不靠上）+ 最右控制列（两复选框互不排斥 + 在线搜索素材按钮，
   均布到分镜卡全高） ── */
.seg-right { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; align-self: stretch; }
.seg-tracks { display: flex; gap: 6px; }
/* 横屏画幅 2×2（2026-11-26 用户裁决：两个在上两个在下；竖屏不变） */
/* flex 用固定 basis + min-width:0——视频元素未加载元数据时的 intrinsic 宽度会把
   首个瓦片顶成独占一行（1+3），钉死 basis 才稳 2×2 */
/* 瓦片必须定宽：seg-right 是内容自适应宽（flex:0 0 auto），百分比基宽对自动宽容器
   是循环解析——素材匹配后有真实视频（intrinsic ~960px）时容器被内容撑爆、左列文案
   被挤没（1126 报障实锤）。定宽 176px 与竖屏 104px 同一模式，2×2=358px 稳定 */
.seg-tracks--grid { flex-wrap: wrap; }
.seg-tracks--grid .track-cell { flex: 0 0 176px; width: 176px; }
.seg-tracks--grid .track-cell :deep(.track-tile) { flex: 1 1 auto; width: 100%; min-width: 0; }
/* 瓦片内嵌控件（2026-11-26 用户裁决：右列复选/搜索钮退役——控件上瓦片）。
   cell 收缩包住瓦片，覆盖层锚定 cell=与瓦片对齐 */
.track-cell { position: relative; display: flex; flex-direction: column; align-items: stretch; width: fit-content; flex: none; }
/* 复选热点=右上角大面积（60%×42%），勾选框视觉钉角上；z 高于瓦片、低于弹窗 */
.cell-check {
  position: absolute; top: 0; right: 0; width: 60%; height: 42%;
  display: flex; align-items: flex-start; justify-content: flex-end; padding: 5px;
  border: 0; background: transparent; cursor: pointer; z-index: 3;
}
.cell-check-box {
  width: 20px; height: 20px; border-radius: 5px; display: flex; align-items: center; justify-content: center;
  border: 1.5px solid rgba(255, 255, 255, 0.7); background: rgba(0, 0, 0, 0.35); color: transparent;
}
.cell-check.on .cell-check-box { background: var(--primary); border-color: var(--primary); color: #fff; }
.cell-check-box svg { width: 13px; height: 13px; }
/* 在线搜索钮（2026-12-04 用户裁决：搜索只经此按钮触发）——热点收缩为可见胶囊本身，
   瓦片其余区域点击=播放/裁切弹窗，不再吞播放点击 */
.cell-search {
  position: absolute; left: 6px; right: 6px; bottom: 6px; height: auto; padding: 0;
  display: flex;
  border: 0; background: transparent; cursor: pointer; z-index: 2;
}
.cell-search-btn {
  width: 100%; padding: 5px 0; font-size: 11px; text-align: center; white-space: nowrap;
  color: rgba(255, 255, 255, 0.85); background: rgba(0, 0, 0, 0.45);
  border: 1px solid rgba(255, 255, 255, 0.35); border-radius: var(--radius-sm);
}
.cell-search:disabled { cursor: not-allowed; }
.cell-search:disabled .cell-search-btn { opacity: 0.5; }

/* ── 弹窗通用 ── */
.modal-mask {
  position: fixed; inset: 0; z-index: 1002; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,.7);
}
.modal {
  display: flex; flex-direction: column; gap: 12px; width: 520px; max-width: 90vw; max-height: 80vh;
  padding: 20px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg);
}
.modal-title { font-size: 15px; font-weight: 600; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
/* 弹窗标题行（标题左 + 右上角标准 × 关闭钮——2026-11-26 用户裁决：在线搜索弹窗
   去掉底部「关闭」，确认即确定，右上角 × 兜底关闭） */
.modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.modal-x {
  width: 26px; height: 26px; padding: 0; line-height: 1; font-size: 15px; flex: none;
  background: transparent; border: none; color: var(--muted-foreground); cursor: pointer;
  border-radius: var(--radius-sm);
}
.modal-x:hover { color: var(--foreground); background: var(--surface-container-high); }
.script-list { display: flex; flex-direction: column; gap: 6px; max-height: 50vh; overflow-y: auto; }
.script-row { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--border);
  border-radius: var(--radius-md); background: var(--surface-container); cursor: pointer; text-align: left; }
.script-row:hover { border-color: var(--primary); }
.script-topic { font-size: 12px; color: var(--foreground); flex: none; }
.script-meta { color: var(--muted-foreground); font-size: 12px; }
.script-empty { padding: 12px; text-align: center; }

/* 弹窗内列表行（单镜选素材弹窗复用；原选择脚本弹窗已随按钮删除退役） */
.script-list { flex: 1 1 auto; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
.script-row {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px; text-align: left;
  background: var(--surface-container); border: 1px solid var(--border);
  border-radius: var(--radius-md); cursor: pointer; color: var(--foreground); font-size: 13px;
}
.script-row:hover { border-color: var(--primary); }
.script-topic { font-weight: 600; }
.script-meta { color: var(--muted-foreground); font-size: 12px; }
.script-empty { padding: 12px; text-align: center; }

/* 一镜多片绑定（2026-09-22 用户裁决：逐片列表 + 移除） */
.bound-clip {
  display: inline-flex; align-items: center; gap: 2px; margin-right: 8px;
  padding: 1px 6px; background: var(--surface-container); border: 1px solid var(--border);
  border-radius: var(--radius-sm); font-size: 12px; color: var(--foreground);
}
/* 音效包装播放条（fx 态音效信息行内嵌，2026-09-22 用户裁决） */
.sfx-audio { width: 240px; height: 28px; margin-top: 2px; }
/* 音效行：播放条 + 右对齐重生成按钮（2026-09-22 二次裁决） */
.sfx-row { display: flex; align-items: center; gap: 8px; }
.sfx-row .sfx-del { margin-left: auto; }
.sfx-row .sfx-regen { margin-left: 0; }
/* 装填达标徽标（2026-09-22 用户裁决 B2，方案文档 §六：差值<15% 绿、欠装黄/红） */
.fill-badge { padding: 1px 6px; border-radius: var(--radius-sm); font-size: 11px; font-weight: 600; }
.fill-badge.fill-ok { color: #2ecc71; background: rgba(46, 204, 113, 0.12); }
.fill-badge.fill-warn { color: #f39c12; background: rgba(243, 156, 18, 0.12); }
.fill-badge.fill-lack { color: #e74c3c; background: rgba(231, 76, 60, 0.12); }
/* 删除分镜确认弹窗（2026-09-22 用户裁决：大弹窗替代图标上内联确认） */
.del-body { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--foreground); }
.del-hint { font-size: 12px; color: var(--muted-foreground); }
/* 单镜弹窗内 在线搜索/素材库 tab 分段（§D） */
.shot-lib-tabs { display: flex; gap: 4px; margin-left: 12px; }
.shot-lib-tab { padding: 3px 12px; font-size: 12px; border: 1px solid var(--border); border-radius: 999px;
  background: transparent; color: var(--muted-foreground); cursor: pointer; }
.shot-lib-tab.on { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
/* 裁切播放弹窗（自动绑定 §C） */
.clip-play-body { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
.clip-play-video { width: 100%; max-height: 62vh; background: #000; border-radius: var(--radius-sm); object-fit: contain; }
.clip-play-hint { font-size: 12px; color: var(--muted-foreground); text-align: center; }
</style>
