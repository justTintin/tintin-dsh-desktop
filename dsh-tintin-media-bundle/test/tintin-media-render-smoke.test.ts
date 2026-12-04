// test/tintin-media-render-smoke.test.ts — 媒体包组件·SSR 渲染冒烟（2026-11-05）
// 背景（报障排查纪律）：SFC 模板整块丢失/绑定解析错误是 typecheck/build/test 全部
// 静态门禁的盲区（1009 VsrFrameScrubber 事故），模板类改动必须过渲染面验证。
// 本文件用 vue 自带 server-renderer 做 SSR 冒烟（零新依赖、无需 DOM/浏览器），
// 首批钉住 1105 两批改动的渲染面：
//   ① 文案混剪 Step1（gen-block 提示/提示词输入框/AI 按钮移位 + 按钮改名）
//   ② 分镜脚本 tab 行收起/展开（默认收起只留 tab 行；空态引导不受收起影响）
//   ③ 写法挑选弹窗 multiple 多选形态（复选/计数确认钮；单选形态不受影响）
// fake shell 走注入键（与真 composable 返回同名字段），SSR 不执行 onMounted，
// 桥接调用全部不发生——模板不触 window.tintin。

import { describe, expect, it, beforeEach, vi } from 'vitest'

// Montage 链路 setup 期读 localStorage（bgmPath/画幅比例等记忆），node SSR 无——
// 空实现桩（tintin-montage-material-sequence.test.ts 同款口径）
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
  key: () => null, get length() { return 0 },
} as Storage
import { createSSRApp, ref, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import CopywritingStep1Panel from '../src/components/media-tools/copywriting-montage/CopywritingStep1Panel.vue'
import CopywritingMontage from '../src/components/media-tools/copywriting-montage/CopywritingMontage.vue'
import CopywritingStep2Panel from '../src/components/media-tools/copywriting-montage/CopywritingStep2Panel.vue'
import CopywritingStoryboardPanel from '../src/components/media-tools/copywriting-montage/CopywritingStoryboardPanel.vue'
import CopywritingStoryboard from '../src/components/media-tools/copywriting-montage/CopywritingStoryboard.vue'
import ArollPausePanel from '../src/components/media-tools/copywriting-montage/ArollPausePanel.vue'
import VoiceoverPickerDialog from '../src/components/media-tools/VoiceoverPickerDialog.vue'
import { copywritingMontageShellKey } from '../src/components/media-tools/copywriting-montage/copywritingMontageUiContext'
import { storyboardShotsExpanded } from '../src/composables/storyboardShotsState'
import { hasAnySplitShots } from '../src/composables/copywritingMontageTrackLogic'
import type { StoryboardShot } from '../src/composables/opsStoryboardLogic'

// 产品选择公共弹窗只留壳（SSR 不验证弹窗内部装载面板）
vi.mock('../src/components/workbench/WbPickProductDialog.vue', () => ({
  default: defineComponent({ name: 'WbPickProductDialogStub', render: () => null }),
}))

// Montage 链路的播放器壳依赖 plyr（import 期触 document，node SSR 无）——只留壳
vi.mock('../src/components/common/VideoPlayer.vue', () => ({
  default: defineComponent({ name: 'VideoPlayerStub', render: () => null }),
}))

const shot = (over: Partial<StoryboardShot> = {}): StoryboardShot => ({
  index: 1, shot_type: '特写', visual: '画面', audio: '旁白', sfx: '', duration: 3,
  material_path: '', material_type: '', material_hash: '', material_id: 0, ...over,
})
/** 分镜 tab 最小形态（组件只读 id/name；结构断言不做类型表演） */
const tab = (id: string, name: string, shots: StoryboardShot[] = [], over: Record<string, unknown> = {}) =>
  ({ id, name, shots, narrative: shots.length ? '旁白' : '文案稿', clipGroups: shots.map(() => []), ...over })

function fakeShell() {
  const storyboards = ref<Array<ReturnType<typeof tab>>>([])
  const activeStoryboardId = ref('')
  const shell = {
    step: ref(0),
    go: () => {},
    steps: ['1. 文案口播', '2. 分镜脚本', '3. 视频素材', '4. 包装交付'],
    s: {
      // Step1 面板消费
      sharedProductInfo: ref({ brand: '', product: '', model: '', extra: '', keywords: [] as string[] }),
      applyScriptProduct: () => {}, clearScriptProduct: () => {},
      copyPrompt: ref(''), manualCopy: ref(''), manualCopyBusy: ref(false),
      activeNarrative: ref(''),
      scriptPlatform: ref('抖音'), platformOptions: ref([{ name: '抖音' }]),
      loadPlatforms: async () => {},
      voiceoverCandidates: ref([]), voiceoverFailedFormulas: ref([]),
      voiceoverDlgOpen: ref(false), voiceoverSelectedIdxs: ref([] as number[]),
      closeVoiceoverDlg: () => {}, genVoiceoverCandidates: async () => {},
      confirmVoiceoverCandidates: () => {},
      // 分镜组件消费
      copyShots: ref<StoryboardShot[]>([]),
      copyShotsStale: ref(false),
      genStoryboard: async () => {}, storyboardBusy: ref(false),
      scenes: ref([]), shotClipGroup: ref<number[][]>([]),
      splitResolution: ref(''),
      bindShotMaterial: () => {}, removeShotClipAt: () => {}, unbindShotMaterial: () => {},
      // 逐镜逐轨生成状态（2026-11-26 四源四轨：fake shell 同步补成员）
      shotMatMsg: ref(''),
      shotGenStates: ref({}), shotGenActiveOf: () => false, shotGenStateOf: () => undefined,
      shotBatchAI: async () => {}, shotBatchProgressOf: () => ({ total: 0, done: 0, failed: 0, active: 0 }),
      toAbsolute: (p: string) => p,
      storyboards,
      activeStoryboardId,
      setActiveStoryboard: (id: string) => { activeStoryboardId.value = id },
      renameStoryboardTab: () => {}, removeStoryboardTab: () => {},
      COPY_STORYBOARD_MAX: 10,
    },
  }
  // Montage/Step2Panel 消费成员远多于上列表（2026-11-26 悬浮导航/左右分栏把冒烟面
  // 扩到容器级）：Proxy 兜底缺失键=缓存 ref([])（数组安全，真值性偏宽——冒烟不校验布尔态）
  const fallback = new Map<string, unknown>()
  shell.s = new Proxy(shell.s, {
    get(t, k) {
      if (typeof k !== 'string' || k in t) return (t as Record<string, unknown>)[k]
      if (!fallback.has(k)) fallback.set(k, ref([]))
      return fallback.get(k)
    },
  })
  return { shell, storyboards, activeStoryboardId }
}

async function renderWithShell(
  root: Parameters<typeof createSSRApp>[0],
  shell: object,
  props: Record<string, unknown> = {},
): Promise<string> {
  const app = createSSRApp(defineComponent(() => () => h(root as never, props as never)))
  // 测试脚手架：注入键为严格类型，最小 fake 整体断言（不做逐字段类型表演）
  app.provide(copywritingMontageShellKey, shell as never)
  // SSR 会原样保留 HTML 注释——模板注释文本会撞文本断言，统一剥除
  return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
}

beforeEach(() => { storyboardShotsExpanded.value = false })

describe('CopywritingStep1Panel 渲染冒烟（1105 批一改版）', () => {
  it('两方案显式呈现：方案一=选择产品（纯选择器）、方案二=提示词；平台在生成按钮前（2026-11-05 五改）', async () => {
    const { shell } = fakeShell()
    const html = await renderWithShell(CopywritingStep1Panel, shell)
    expect(html).toContain('方案一')
    expect(html).toContain('方案二')
    expect(html).toContain('>选择产品<')
    // 两方案同构：同款胶囊 + 提示行（方案一提示=选择产品来生成文案；方案二提示红色）
    expect(html).toContain('选择产品来生成文案')
    expect(html).toContain('没有产品？直接输入提示词生成文案')
    expect(html).toContain('scheme-hint--danger')
    // 平台=通用设置：位于生成按钮之前
    expect(html.indexOf('>平台<')).toBeLessThan(html.indexOf('AI生成口播文案'))
    // 占位=按平台动态的详细样本（2026-11-13 用户需求）：默认平台抖音 → 详细范例占位
    expect(html).toContain('的抖音信息流带货文案')
    expect(html).toContain('AI生成口播文案')
    // 输入框=四行（2026-11-13 用户裁决：默认预填按平台的详细提示词样本，rows 扩到 4）；
    // 顺序：样本内容与「平台样本」按钮都在 AI 按钮之前
    expect(html).toContain('gen-textarea')
    expect(html).toContain('rows="4"')
    expect(html).toContain('前 3 秒强钩子开场')
    expect(html).toContain('📝 平台样本')
    expect(html.indexOf('前 3 秒强钩子开场')).toBeLessThan(html.indexOf('AI生成口播文案'))
    // 产品与提示词皆空 → AI 按钮禁用（TButton 透传 disabled 属性）
    expect(html).toContain('disabled')
  })

  it('悬浮导航门控（2026-11-29 步骤重排）：第①步需文案+已克隆声音才可进「分镜脚本」；第②步需已生成分镜', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式')] // 纯文案 tab（无镜头、无声音）
    shell.s.activeStoryboardId.value = 't1'
    const html = await renderWithShell(CopywritingMontage, shell)
    // 悬浮导航渲染面：底栏胶囊 + 去序号步骤名（第①步无上一步）；第④步展示名已改包装交付
    expect(html).toContain('step-float-nav')
    expect(html).toContain('下一步：分镜脚本')
    expect(html).not.toContain('上一步：')
    // 第①步门控=文案+声音（分镜时长按克隆声音生成）
    expect(html).toContain('并为它克隆声音')
    expect(html).toMatch(/disabled/)
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    // 门禁解除相：Montage 自持真实 composable（注入 fake 不进入），渲染面只钉禁用相；
    // 解除相在逻辑层钉（helper=门控单一来源）
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    expect(hasAnySplitShots(shell.s.storyboards.value)).toBe(true)
    expect(hasAnySplitShots([tab('t2', '纯文案')])).toBe(false)
  })
  it('第三步左右分栏渲染面（2026-11-26 用户裁决）：口播文案及声音/视频素材：A-Roll（组件内）+ 素材库/AI生成（#side 注入），分割线在场，导航行已移除', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()], { narrative: '旁白稿' })]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    const html = await renderWithShell(CopywritingStep2Panel, shell)
    // 右栏组标题（次序=注入序：素材库 → AI生成；文案声音组组件内自持在前）。
    // 2026-11-28 A-Roll 退役按镜制：视频素材右栏不再有 A-Roll 组（迁口播配音右栏）
    expect(html).toContain('口播文案及声音')
    expect(html).not.toContain('视频素材：A-Roll')
    expect(html).toContain('视频素材：素材库')
    expect(html).toContain('视频素材：AI生成')
    expect(html.indexOf('口播文案及声音')).toBeLessThan(html.indexOf('视频素材：素材库'))
    expect(html.indexOf('视频素材：素材库')).toBeLessThan(html.indexOf('视频素材：AI生成'))
    // 分割线可拖（占位元素）+ 组内关键件（选择素材/生成剪辑方案/参数设置随脚本留左栏）
    expect(html).toContain('sb-div')
    expect(html).toContain('选择素材')
    expect(html).toContain('生成剪辑方案')
    expect(html).toContain('当前分镜')
    // 面板内导航行不再渲染（悬浮底栏接管）
    expect(html).not.toContain('上一步：口播配音')
    expect(html).not.toContain('下一步：特效包装')
  })

  it('已选产品时展示产品 chip 与清除钮', async () => {
    const { shell } = fakeShell()
    ;(shell.s as { sharedProductInfo: { value: { brand: string; product: string; model: string; extra: string } } })
      .sharedProductInfo.value = { brand: '罗技', product: '键盘', model: 'K828', extra: '卖点一\n卖点二' }
    const html = await renderWithShell(CopywritingStep1Panel, shell)
    expect(html).toContain('当前产品：罗技 / 键盘 / K828')
    expect(html).toContain('清除已选产品')
  })
})

describe('CopywritingStoryboard 渲染冒烟（1105 收起/展开）', () => {
  it('edit 全量态默认展开（2026-11-30 用户裁决：第②步生成后/进入即展开）；tabsOnly（第①步）不渲染分镜卡', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '仿拍_1105', [shot(), shot({ index: 2 })])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = false // 组件 setup 即默认展开，不依赖外部置位
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html).toContain('仿拍_1105')
    expect(html).toContain('>收起分镜脚本<') // 已展开态
    expect(html).toContain('画面描述（视频生成提示词）')
    expect(html).toContain('＋ 添加镜头')
    // 第①步 tabsOnly：不渲染分镜卡（无生成按钮/无逐镜编辑面），tab 行仍在
    const tabsOnly = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit', tabsOnly: true })
    expect(tabsOnly).toContain('仿拍_1105')
    expect(tabsOnly).not.toContain('画面描述（视频生成提示词）')
    expect(tabsOnly).not.toContain('＋ 添加镜头')
    expect(tabsOnly).not.toContain('sb-actions')
  })

  it('展开态：渲染分镜卡全字段（镜别/时长/画面/旁白/音效）与加镜钮，钮面文字为「收起」', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '仿拍_1105', [shot(), shot({ index: 2 })])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = true
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html).toContain('>收起分镜脚本<')
    // 文案绑定脚本：2026-11-30 用户裁决——第②步文案移到基本信息下面、克隆声音上面，默认折叠
    expect(html).toContain('口播文案（可选）')
    expect(html).toContain('sb-copy-fold')
    expect(html).toContain('>展开文案<')
    expect(html).not.toContain('sb-copy-edit') // 第②步不再用顶部大文案框
    expect(html.indexOf('sb-copy-fold')).toBeGreaterThan(html.indexOf('sb-meta-big'))
    // 输出画幅在脚本基本信息行（2026-11-27 用户裁决：纯文字只读——生成后改画幅
    // 必然图文不符；画幅唯一修改入口=生成区「画幅比例」选择，在 AI 按钮前）
    expect(html).toContain('输出画幅')
    expect(html).not.toContain('sb-tab-aspect') // tab 胶囊还原纯名称
    expect(html).toContain('9:16（竖屏）') // 比例口径（1127 用户裁决：用比例不用分辨率）
    expect(html).toContain('画幅比例') // 生成区画幅选择（2026-11-27）
    // 按钮前（锚 sb-gen-btn：提示语文本里也含「AI 生成分镜脚本」字样，不能拿它定位）
    expect(html.indexOf('画幅比例')).toBeLessThan(html.indexOf('sb-gen-btn'))
    expect(html).not.toContain('>文案：旁白<') // sb-copy 只读行仅非编辑态
    expect(html).not.toContain('sb-voice-row') // 无克隆产物不显示声音行
    expect(html).toContain('画面描述（视频生成提示词）')
    expect(html).toContain('旁白（该镜覆盖的文案原文片段）')
    expect(html).toContain('＋ 添加镜头')
  })

  it('收起态两个 tab 名都渲染（tab 行常显）且切换钮在行内（sb-collapse）', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '价格冲击式'), tab('t2', '成分背书式')]
    shell.s.activeStoryboardId.value = 't1'
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html).toContain('价格冲击式')
    expect(html).toContain('成分背书式')
    expect(html).toContain('sb-collapse')
    // 收起/展开钮在基本信息行内（tab 行之后）；生成行 2026-11-30 移到脚本标签上方
    expect(html.indexOf('sb-actions')).toBeLessThan(html.indexOf('sb-tabs'))
    expect(html.indexOf('sb-tabs')).toBeLessThan(html.indexOf('sb-collapse'))
  })

  it('空态引导不受收起影响：无分镜时收起态仍渲染 EMPTY_HINT，且不显示切换钮', async () => {
    const { shell } = fakeShell()
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html).not.toContain('sb-collapse') // 无分镜不显示切换钮
    expect(html).not.toContain('视频文案（可选）') // 进默认无脚本：文案框不显示
    expect(html).toContain('还没有分镜')
    expect(html).toContain('✨ AI 生成分镜')
  })

  it('多稿装载态（仅文案 tab）：edit 全量态默认展开并提示批量补全入口；tabsOnly 不显示该提示', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '价格冲击式'), tab('t2', '成分背书式')]
    shell.s.activeStoryboardId.value = 't1'
    storyboardShotsExpanded.value = false
    const expanded = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(expanded).toContain('已装载 2 份文案')
    expect(expanded).toContain('将为每份文案各生成一套分镜')
    // 第①步 tabsOnly：生成按钮不在此步，提示改由空态指引承担
    const tabsOnly = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit', tabsOnly: true })
    expect(tabsOnly).not.toContain('已装载 2 份文案')
  })

  it('进入模块默认态（分镜存在但未激活）：展开后提示点标签查看，不再误导「还没有分镜」', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', 'A', [shot()])]
    shell.s.activeStoryboardId.value = ''
    storyboardShotsExpanded.value = true
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html).toContain('已加载 1 个分镜脚本')
    expect(html).not.toContain('还没有分镜')
  })

  it('非编辑态：material 分栏态文案在右栏组；fx（第④步）文案移到基本信息下方并默认折叠；voice 态无文案块', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    storyboardShotsExpanded.value = true
    const mat = await renderWithShell(CopywritingStoryboard, shell, { mode: 'material', sidePanel: true })
    expect(mat).toContain('文案：旁白') // 右栏「口播文案及声音」组
    expect(mat).not.toContain('sb-copy-fold') // 分栏态不重复渲染折叠块
    const fx = await renderWithShell(CopywritingStoryboard, shell, { mode: 'fx' })
    expect(fx).toContain('口播文案')
    expect(fx).toContain('>展开文案<') // 默认折叠
    expect(fx).not.toContain('文案：旁白') // 顶部只读行已移除
    expect(fx.indexOf('sb-copy-fold')).toBeGreaterThan(fx.indexOf('sb-meta-big')) // 基本信息下面
    const voice = await renderWithShell(CopywritingStoryboard, shell, { mode: 'voice' })
    expect(voice).not.toContain('sb-copy"') // voice 态不渲染文案行（面板口播文案框已上移）
    expect(voice).not.toContain('sb-copy-edit')
    expect(voice).not.toContain('sb-copy-fold')
  })

  it('输出画幅在基本信息行纯文字（1127 裁决）：全部形态只读回显当前值，不再可改', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()], { layout: 'horizontal' })]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = true // 基本信息行在展开态模板内
    const mat = await renderWithShell(CopywritingStoryboard, shell, { mode: 'material' })
    expect(mat).toContain('输出画幅：16:9（横屏）') // 纯文字回显当前值（比例口径）
    expect(mat).not.toContain('素材状态：按各镜时长自动分配已分割素材') // 1127 裁决：基本信息行此文案移除
    expect(mat).not.toContain('本脚本输出画幅') // 旧可改下拉已移除
    const fx = await renderWithShell(CopywritingStoryboard, shell, { mode: 'fx' })
    expect(fx).toContain('输出画幅：16:9（横屏）') // 只读显示当前值（比例口径）
    expect(fx).not.toContain('<select')
    const voice = await renderWithShell(CopywritingStoryboard, shell, { mode: 'voice' })
    expect(voice).toContain('输出画幅：16:9（横屏）') // 纯文字回显当前值（比例口径）
    expect(voice).not.toContain('本脚本输出画幅')
  })

  it('三轨瓦片：轨道瓦片 + 复选/搜索按钮（2026-11-26 四源四轨；2026-11-28 A-Roll 退役=三轨）', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = true
    const idle = await renderWithShell(CopywritingStoryboard, shell, { mode: 'material' })
    // 三轨瓦片 + 瓦片级控制（2026-11-28：素材/AI生成/在线搜索）
    expect(idle).toContain('seg-tracks')
    // 2026-11-26 用户裁决：右列复选/搜索钮退役——复选上瓦片右上（cell-check，仅
    // material 态）、在线搜索钮入搜索瓦片下半（cell-search）
    expect(idle).toContain('track-cell')
    expect(idle).toContain('cell-check')
    expect(idle).toContain('cell-search-btn')
    expect(idle).toContain('>在线搜索<')
    expect(idle).not.toContain('seg-ctl') // 右列控制列已删
    expect(idle).not.toContain('>在线搜索素材<') // 旧列钮文案随删（title 内文字不算）
    // 2026-11-28 A-Roll 退役按镜制：material 态不再渲染任何批量组（A-Roll 组迁口播
    // 配音右栏、AI 组在视频素材右栏注入），卡片瓦片=素材/AI生成/在线搜索三轨
    expect(idle).not.toContain('生成A-Roll')
    expect(idle).not.toContain('A-Roll 数字人')
    expect(idle).toContain('track-ph') // 未绑定占位图
    expect(idle).toContain('素材状态：未绑定素材') // 素材状态行单行口径（1126 用户裁决）
    expect(idle).not.toContain('上传人物图') // 2026-11-28：人物图随 A-Roll 组迁口播配音右栏
    // 2026-11-28 A-Roll 退役按镜制：material 态不再渲染批量组（AI 组停止钮随其迁
    // 视频素材右栏注入，停止口径回归在 shot-material-gen 用例），本页无停止钮
    expect(idle).not.toContain('停止等待')
    // 素材复选框（2026-11-26 用户裁决：默认全选；「选择素材（追加）」按钮删除——
    // 解绑全部移到素材状态行最右，无绑定镜不渲染）
    expect(idle).toContain('勾选后参与素材匹配/绑定（默认勾选；「解绑全部」清空该镜全部视频源）')
    expect(idle).not.toContain('选择素材（追加）')
    expect(idle).not.toContain('>解绑全部<') // 无绑定镜不渲染解绑钮（title 内文字不算）
    // 生成中：AI 轨瓦片就地进度卡（阶段/进度条/百分数/已用时）
    const states = { '0:gen': { phase: 'generating', progress: 45, taskId: 'j-1', msg: '', startedAt: 0, elapsedSec: 12 } }
    shell.s.shotGenStates = ref(states)
    shell.s.shotGenActiveOf = (i: number, track: string) => i === 0 && track === 'gen'
    shell.s.shotGenStateOf = (i: number, track: string) => (states as Record<string, never>)[`${i}:${track}`]
    const gen = await renderWithShell(CopywritingStoryboard, shell, { mode: 'material' })
    expect(gen).toContain('track-gen')
    expect(gen).toContain('iv-bar')
    expect(gen).toContain('45%')
    expect(gen).toContain('12s')
  })

  it('stock 轨带裁切范围（自动绑定 §C）：回退父源 url 预览 + 裁切角标', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot({
      slots: { stock: { url: 'http://srv/material/serve?id=5', local: '', parentId: 5, startS: 12, endS: 16.5 } },
    })])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = true
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'material' })
    // local 空→回退整条父源 serve url（track-media 渲染）+ 裁切角标
    expect(html).toContain('track-media')
    expect(html).toContain('track-range-badge')
    expect(html).toContain('裁切 12.0s–16.5s')
    // 未点击（clipPlayIdx<0）：裁切播放弹窗不渲染
    expect(html).not.toContain('clip-play-video')
  })

  it('克隆声音显示在每个 tab 的视频文案下面（2026-11-05 用户裁定，随标签/收起不控制）', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()], { voiceWav: 'D:/x/a.wav', voiceDurSec: 30.2 })]
    shell.s.activeStoryboardId.value = 't1'
    storyboardShotsExpanded.value = true
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'voice' })
    expect(html).toContain('克隆声音')
    expect(html).toContain('sb-voice-row')
    expect(html).toContain('0:30') // fmtDur 口径 m:ss
    // 收起态同显（文案区不受收起控制）
    storyboardShotsExpanded.value = false
    const collapsed = await renderWithShell(CopywritingStoryboard, shell, { mode: 'voice' })
    expect(collapsed).toContain('克隆声音')
  })

  it('「选择分镜脚本」按钮已删除（1105 批一裁决），AI 生成分镜脚本保留', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', 'A', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = true
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html).not.toContain('选择分镜脚本')
    expect(html).toContain('AI 生成分镜脚本')
  })

  it('文案标签在分镜脚本生成成功后显示对号（2026-11-28 用户裁决）：已有分镜的标签带 ✓，仅文案标签不带', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '价格冲击式'), tab('t2', '成分背书式'), tab('t3', '场景带入式')]
    shell.s.activeStoryboardId.value = 't2'
    const before = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(before).not.toContain('sb-tab-done') // 生成前三份都是仅文案标签：全无对号
    // 批量补全后（串行逐份写回 shots）：仅 t2 已生成分镜
    shell.s.storyboards.value = [tab('t1', '价格冲击式'), tab('t2', '成分背书式', [shot()]), tab('t3', '场景带入式')]
    shell.s.copyShots.value = shell.s.storyboards.value[1]!.shots
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    expect(html.match(/sb-tab-done/g)).toHaveLength(1)
    expect(html).toContain('>✓</span>') // 对号=绿字 ✓（口径同拆分完成标识）
    // 唯一对号落在「成分背书式」标签内、名称之前（前后标签均无）
    const doneAt = html.indexOf('sb-tab-done')
    // 用 lastIndexOf：声音门控提示行（在标签上方）也会列出这些标签名
    expect(doneAt).toBeGreaterThan(html.lastIndexOf('价格冲击式'))
    expect(doneAt).toBeLessThan(html.lastIndexOf('成分背书式'))
    expect(doneAt).toBeLessThan(html.lastIndexOf('场景带入式'))
    // 删除钮保留（对号是状态标识，不替代 ×）
    expect(html.match(/sb-tab-close/g)).toHaveLength(3)
    // 标签条四步共用：voice 态（左右分栏）同显对号
    const voice = await renderWithShell(CopywritingStoryboard, shell, { mode: 'voice', sidePanel: true })
    expect(voice.match(/sb-tab-done/g)).toHaveLength(1)
  })
})

describe('ArollPausePanel 渲染冒烟（2026-11-28 拆分声音按钮整行占满）', () => {
  it('拆分声音钮挂在 aroll-row 行容器内，提交生成任务钮在其后（两钮同宽的结构前提）', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    const html = await renderWithShell(ArollPausePanel, shell)
    expect(html).toContain('A-Roll 数字人')
    expect(html).toContain('拆分声音（按自然停顿）')
    // 锚按钮标签全称（引导文案里也含「提交生成任务」字样，不能用短语定位）
    const submitAt = html.indexOf('提交生成任务（逐段串行）')
    expect(submitAt).toBeGreaterThan(-1)
    const rowAt = html.indexOf('class="aroll-row"')
    const splitAt = html.indexOf('aroll-split-btn')
    expect(rowAt).toBeGreaterThan(-1)
    expect(splitAt).toBeGreaterThan(rowAt)
    expect(splitAt).toBeLessThan(submitAt)
    expect(submitAt).toBeGreaterThan(html.indexOf('aroll-run-row'))
  })

  it('信息行只保留一行（2026-11-28 用户裁决「信息重复，只保留上面部分」）：流程消息 · 已选 · 失败合一，不再重复「勾选后提交逐段生成」', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.arollSegs = ref([
      { arseq: 0, index: 0, startSec: 0, endSec: 20, durSec: 20, audioPath: '', selected: true, phase: 'failed', msg: '提交失败：HTTP 409', taskId: '', error: 'HTTP 409' },
      { arseq: 1, index: 1, startSec: 20, endSec: 32, durSec: 12, audioPath: '', selected: true, phase: 'generating', msg: '数字人生成中…', taskId: '2064' },
    ])
    shell.s.arollSegsMsg = ref('拆分完成：2 段（已全选 · 点「提交生成任务」逐段跟踪并取回产物）')
    shell.s.arollSegFlow = ref({ phase: 'running', msg: '逐段生成中：第 2/2 段（#2）…', error: '', elapsedSec: 3, curIdx: 1 })
    shell.s.arollSegsBusy = ref(true)
    const html = await renderWithShell(ArollPausePanel, shell)
    // 一行=最新流程消息 + 实时计数
    expect(html).toContain('逐段生成中：第 2/2 段（#2）… · 已选 2/2 段 · 失败 1')
    expect((html.match(/aroll-split-info/g) || []).length).toBe(1)
    // 旧的第二条流程状态行并入；重复尾注删除
    expect((html.match(/class="aroll-status"/g) || []).length).toBe(0)
    expect(html).not.toContain('勾选后提交逐段生成')
    expect(html).not.toContain('拆分完成：2 段') // 运行中以流程消息为准，不与拆分消息叠显
  })

  it('拆分前置=已克隆口播（契约①干跑预览不需人物图）：无克隆口播时拆分钮禁用并说明；无段时引导为单行', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    const noVoice = await renderWithShell(ArollPausePanel, shell)
    expect(noVoice).toMatch(/<button[^>]*class="[^"]*aroll-split-btn[^"]*"[^>]*disabled/)
    expect(noVoice).toContain('先完成批量声音克隆')
    expect((noVoice.match(/class="aroll-hint"/g) || []).length).toBe(1)
    expect((noVoice.match(/class="aroll-status"/g) || []).length).toBe(0)
    // 引导口径=最终形态：先预览（只切分不生成），再传人物图提交
    expect(noVoice).toContain('预览服务端切分的真实段窗口')
    expect(noVoice).toContain('只切分不生成')
    // 已克隆口播但未选人物图：预览不需人物图 → 拆分钮可点（Proxy 兜底的 ref([]) 是真值，忙态须显式给布尔）
    shell.s.arollSegsBusy = ref(false)
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()], { voiceWav: 'D:/x/a.wav' })]
    const ready = await renderWithShell(ArollPausePanel, shell)
    expect(ready).not.toMatch(/<button[^>]*class="[^"]*aroll-split-btn[^"]*"[^>]*disabled/)
    expect(ready).toContain('服务端按自然停顿切分预览')
  })

  it('任务列表逐段显示执行时间（2026-11-29 用户要求「每个执行的任务列表里显示执行时间」）：执行中实时、完成/失败定格耗时、未开跑不显示；信息行带已执行/超时上限', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    const NOW = 1_764_400_000_000
    const row = (index: number, phase: string, extra: Record<string, unknown>) =>
      ({ arseq: index, index, startSec: 0, endSec: 6, durSec: 6, audioPath: '', selected: true, phase, msg: '', taskId: '', ...extra })
    shell.s.arollSegs = ref([
      row(0, 'done', { elapsedSec: 552, local: 'C:/cache/a.mp4' }),
      row(1, 'generating', { startedAt: NOW - 201_000, msg: '数字人生成中…' }),
      row(2, 'failed', { elapsedSec: 1500, msg: '生成超时（25 分钟/段）——已请求取消', error: '生成超时（25 分钟/段）' }),
      row(3, 'pending', {}),
    ])
    shell.s.arollSegFlow = ref({ phase: 'running', msg: '逐段生成中：第 2/4 段（#2）…', error: '', elapsedSec: 0, curIdx: 1 })
    shell.s.arollSegsBusy = ref(true)
    shell.s.arollSegClock = ref(NOW)
    shell.s.arollSegRunStart = ref(NOW - 201_000) // 整轮起点（总时长口径，2026-11-30）
    const html = await renderWithShell(ArollPausePanel, shell)
    // 状态标签后紧跟执行时间（scoped 样式会给 span 追加 data-v-* 属性、动态/静态 class 先后不定，断言只锚 class 名与文本）
    expect(html).toMatch(/已生成<\/span><span class="[^"]*\baroll-seg-clock\b[^"]*"[^>]*>9:12<\/span>/)
    expect(html).toMatch(/生成中<\/span><span class="[^"]*\bis-running\b[^"]*\baroll-seg-clock\b[^"]*"[^>]*>3:21<\/span>|生成中<\/span><span class="[^"]*\baroll-seg-clock\b[^"]*\bis-running\b[^"]*"[^>]*>3:21<\/span>/)
    expect(html).toMatch(/✗ 失败<\/span><span class="[^"]*\baroll-seg-clock\b[^"]*"[^>]*>25:00<\/span>/)
    // 未开跑（待生成）不显示执行时间：状态标签后直接收行
    expect(html).toMatch(/待生成<\/span>\s*<\/label>/)
    // 信息行：流程消息 · 计数 · 当前段已执行 / 超时上限（固定 25 分钟）
    expect(html).toContain('逐段生成中：第 2/4 段（#2）… · 已选 4/4 段 · 完成 1 · 失败 1 · 总时长 3:21（每段超时 25:00）')
    // 2026-11-30：成功对号钉在行最右端（状态列不再带 ✓）
    expect(html).toMatch(/aroll-seg-clock[^>]*>9:12<\/span><span class="[^"]*aroll-seg-check[^"]*"[^>]*>✓<\/span><\/label>/)
  })
})

describe('VoiceoverPickerDialog 渲染冒烟（1105 多选形态）', () => {
  const candidates = [
    { formula: '价格冲击式', text: '两百块出头…', chars: 217, durationS: 36.2 },
    { formula: '成分背书式', text: '键盘打字先串键盘…', chars: 166, durationS: 27.7 },
  ]
  /** 弹窗模板最外层是 teleport——SSR 下内容进 ctx.teleports.body */
  async function renderDlg(props: Record<string, unknown>): Promise<string> {
    const Host = defineComponent(() => () => h(VoiceoverPickerDialog, props as never))
    const ctx: Record<string, unknown> = {}
    await renderToString(createSSRApp(Host), ctx)
    return String((ctx.teleports as Record<string, string> | undefined)?.body ?? '')
  }

  it('multiple=true：卡片带复选样式、已勾选卡高亮、确认钮含勾选计数与多选提示行', async () => {
    const body = await renderDlg({ open: true, candidates, failedFormulas: [], selectedIdxs: [0, 1], multiple: true })
    expect(body).toContain('可勾选多种写法，确认后按勾选个数各装载一份文案')
    expect(body).toContain('voice-check')
    expect(body).toContain('is-selected')
    expect(body).toContain('确定采用选中文案（2）')
  })

  it('multiple 且 0 勾选：确认钮禁用且计数为 0', async () => {
    const body = await renderDlg({ open: true, candidates, failedFormulas: [], selectedIdxs: [], multiple: true })
    expect(body).toContain('确定采用选中文案（0）')
    expect(body).toContain('disabled')
  })

  it('单选形态（仿视频缺省）：无复选样式与计数，按钮维持原文案、圆形单选点保留', async () => {
    const body = await renderDlg({ open: true, candidates, failedFormulas: [], selectedIdx: 0 })
    expect(body).not.toContain('voice-check')
    expect(body).not.toContain('可勾选多种写法')
    expect(body).toContain('>确定采用选中文案<')
    expect(body).toContain('voice-radio')
    expect(body).toContain('is-selected') // 单选选中卡高亮沿用
  })
})

// ── 源码契约（2026-11-27 用户裁决：第三步/包装交付进面板即展开分镜卡——
//    第三步展开曾在连锁改判中被退掉，读源码钉死防再退） ──
import { readFileSync } from 'node:fs'
const step2PanelSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/CopywritingStep2Panel.vue', import.meta.url), 'utf8')
const step4PanelSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/CopywritingStep4Panel.vue', import.meta.url), 'utf8')
describe('分镜卡展开契约（进面板自动展开）', () => {
  it('第三步（视频素材）面板挂载即置 storyboardShotsExpanded=true', () => {
    expect(step2PanelSrc).toContain("onMounted(() => { storyboardShotsExpanded.value = true })")
  })
  it('第四步（包装交付）面板挂载即置 storyboardShotsExpanded=true（既有先例钉住）', () => {
    expect(step4PanelSrc).toContain("onMounted(() => { storyboardShotsExpanded.value = true })")
  })
})

// ── 源码契约（客户端镜头级素材检索接入·自动绑定 §B/§C/§D）：门控放开 + 自动绑定
//    编排 + 裁切播放弹窗 + 单镜素材库 tab（弹窗/tab 藏在内部状态后，SSR 不渲染，读源码钉死）──
const storyboardSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/CopywritingStoryboard.vue', import.meta.url), 'utf8')
const trackTileSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/TrackTile.vue', import.meta.url), 'utf8')
describe('分镜自动绑定在线搜索轨契约（§B/§C/§D）', () => {
  it('第三步面板：放开 SERVER_SHOT_POOL + clipGroups 不受影响的子门控', () => {
    expect(step2PanelSrc).toContain('const SERVER_SHOT_POOL: boolean = true')
    expect(step2PanelSrc).toContain('const MERGE_SERVER_POOL_TO_CLIPGROUPS: boolean = false')
    // 并入 clipGroups 的分支受子门控约束（放开主门控不改手动智能匹配结果）
    expect(step2PanelSrc).toContain('if (SERVER_SHOT_POOL && MERGE_SERVER_POOL_TO_CLIPGROUPS)')
  })
  it('第三步面板：自动绑定逐镜编排 + watch 首次有镜脚本触发（修挂载时机）+ 全局进度', () => {
    expect(step2PanelSrc).toContain('async function runAutoBindOnlineTrack()')
    expect(step2PanelSrc).toContain('void runAutoBindOnlineTrack()')
    // 触发改为 watch 首次就绪 + 立即尝试（不用 immediate watch，避免回调命中 unwatch TDZ）
    expect(step2PanelSrc).toContain('function maybeStartAutoBind()')
    expect(step2PanelSrc).toContain('autoBindUnwatch = watch(')
    expect(step2PanelSrc).toContain('maybeStartAutoBind()')
    expect(step2PanelSrc).toContain('markStockSearch')
    expect(step2PanelSrc).toContain('autoBindBusy')
    expect(step2PanelSrc).toContain('planAutoBind')
    expect(step2PanelSrc).toContain('bindStockShotSlot')
  })
  it('分镜卡：带裁切范围 stock 瓦片点击开弹窗 + 素材库 tab', () => {
    expect(storyboardSrc).toContain('openClipPlay')
    expect(storyboardSrc).toContain('clampToRange')
    expect(storyboardSrc).toContain('MaterialLibPickPanel')
    expect(storyboardSrc).toContain('>素材库<')
    expect(storyboardSrc).toContain('onShotLibAdd')
  })
  it('TrackTile：hasRange 点击 emit open + 裁切角标（无 range 保持内联播放）', () => {
    expect(trackTileSrc).toContain("emit('open')")
    expect(trackTileSrc).toContain('track-range-badge')
    expect(trackTileSrc).toContain('hasRange')
  })
})

// ── 源码契约（2026-11-28 用户裁决：拆分声音按钮整行占满，与下方「提交生成任务」
//    同宽同高——此前四轮只在按钮上写 flex:1 1 100% 均不生效：父容器 .aroll-row 是
//    默认 block，非 flex 父级里子项 flex 是空操作；SSR 冒烟不带样式，读源码钉死
//    「行容器自身是 flex + 按钮宽 100%」防再退） ──
const arollPanelSrc = readFileSync(new URL('../src/components/media-tools/copywriting-montage/ArollPausePanel.vue', import.meta.url), 'utf8')
describe('拆分声音按钮整行占满契约', () => {
  it('.aroll-row 行容器自身是 flex 容器（按钮 flex 生效的前提；与 .aroll-run-row 同构）', () => {
    expect(arollPanelSrc).toMatch(/\.aroll-row\s*\{[^}]*display:\s*flex/)
  })
  it('拆分按钮宽 100%（行容器即使被改回 block 也照常占满）', () => {
    expect(arollPanelSrc).toMatch(/\.aroll-split-btn\s*\{[^}]*width:\s*100%/)
  })
})

// ── 源码契约（2026-11-28 探针实证：脚本保存=整份覆盖，载荷缺 aroll / voice_audio_id 即被
//    清空——「拆分声音」产出的 aroll.segments 会被客户端任意一次同步冲掉，逐段提交随即
//    失败。两条保存路径（自动同步 / 手动保存）都必须在 POST 前带回服务端现存块；纯函数
//    attachServerAroll 的行为回归在 tintin-montage-voice-ref.test.ts） ──
const step3VoiceSrc = readFileSync(new URL('../src/composables/copywritingMontage/useCopywritingMontageStep3Voice.ts', import.meta.url), 'utf8')
describe('脚本保存带回服务端 aroll 块契约', () => {
  const fnBody = (startMarker: string, endMarker: string): string => {
    const from = step3VoiceSrc.indexOf(startMarker)
    const to = step3VoiceSrc.indexOf(endMarker, from + 1)
    expect(from).toBeGreaterThan(-1)
    expect(to).toBeGreaterThan(from)
    return step3VoiceSrc.slice(from, to)
  }
  it('syncStoryboardsToServer：attachServerArollBlock 在 POST /api/storyboard/scripts 之前', () => {
    const body = fnBody('async function syncStoryboardsToServer', '/** A-Roll rhythm 预置')
    const attachAt = body.indexOf('await attachServerArollBlock(payload, tab)')
    expect(attachAt).toBeGreaterThan(-1)
    expect(attachAt).toBeLessThan(body.indexOf("window.tintin.server.post('/api/storyboard/scripts'"))
  })
  it('saveStoryboard：attachServerArollBlock 在 POST /api/storyboard/scripts 之前', () => {
    const body = fnBody('async function saveStoryboard', 'scriptSaving.value = false\n    }')
    const attachAt = body.indexOf('await attachServerArollBlock(payload, tab)')
    expect(attachAt).toBeGreaterThan(-1)
    expect(attachAt).toBeLessThan(body.indexOf("window.tintin.server.post('/api/storyboard/scripts'"))
  })
})

// ── 2026-11-29 用户裁决步骤重排：①文案口播（文案+标签+克隆/A-Roll）②分镜脚本（画幅+生成+分镜卡）──
describe('步骤重排渲染面（2026-11-29）', () => {
  it('第①步「文案口播」：有批量声音克隆与 A-Roll，但没有分镜卡与生成按钮（分镜归第②步）', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    const html = await renderWithShell(CopywritingStep1Panel, shell)
    expect(html).toContain('批量声音克隆')
    expect(html).toContain('A-Roll 数字人')
    expect(html).toContain('克隆声音')
    // tabsOnly：不渲染分镜卡与「✨ AI 生成分镜脚本」按钮
    expect(html).not.toContain('✨ AI 生成分镜脚本')
    expect(html).not.toContain('画面描述（视频生成提示词）')
    // 步骤名已是新序
    expect(html).toContain('1. 文案口播')
    expect(html).toContain('2. 分镜脚本')
  })

  it('第②步「分镜脚本」：画幅选择 + 生成按钮 + 分镜卡（可编辑）齐全，无克隆面板', async () => {
    const { shell } = fakeShell()
    shell.s.storyboards.value = [tab('t1', '痛点式', [shot()])]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = shell.s.storyboards.value[0]!.shots
    storyboardShotsExpanded.value = false // 2026-11-30：第②步进入即默认展开（不靠手动置位）
    const html = await renderWithShell(CopywritingStoryboardPanel, shell)
    expect(html).toContain('✨ AI 生成分镜脚本')
    expect(html).toContain('画幅比例')
    expect(html).toContain('画面描述（视频生成提示词）') // 默认展开即渲染逐镜编辑面
    expect(html).not.toContain('批量声音克隆')
    expect(html).toContain('2. 分镜脚本')
    // 生成分镜行在脚本标签上方（2026-11-30 用户裁决）
    expect(html.indexOf('sb-actions')).toBeGreaterThan(-1)
    expect(html.indexOf('sb-actions')).toBeLessThan(html.indexOf('sb-tabs'))
  })
})

// ── 2026-11-30 用户裁决：克隆声音播放条移到脚本基本信息行下面（声音是脚本级数据）──
describe('克隆声音播放条位置', () => {
  it('渲染在「分镜脚本…基本信息」之后、且在 tab 条之后（不再顶在文案/tab 上方）', async () => {
    const { shell } = fakeShell()
    const t = tab('t1', '痛点式', [shot()], { voiceWav: 'D:/cache/v.wav', voiceDurSec: 62 })
    shell.s.storyboards.value = [t]
    shell.s.activeStoryboardId.value = 't1'
    shell.s.copyShots.value = t.shots
    const html = await renderWithShell(CopywritingStoryboard, shell, { mode: 'edit' })
    // 用结构类锚定（「克隆声音」字样也出现在文案框 tip 里，不能按文本定序）
    const tabAt = html.indexOf('class="sb-tabs"')
    const metaAt = html.indexOf('sb-meta-big')
    const voiceAt = html.indexOf('class="sb-voice-row"')
    expect(tabAt).toBeGreaterThan(-1)
    expect(metaAt).toBeGreaterThan(tabAt)
    expect(voiceAt).toBeGreaterThan(metaAt) // 播放条在基本信息行之后
    // 2026-11-30：口播文案折叠块夹在基本信息与克隆声音之间
    const foldAt = html.indexOf('sb-copy-fold')
    expect(foldAt).toBeGreaterThan(metaAt)
    expect(foldAt).toBeLessThan(voiceAt)
    expect(html).toMatch(/sb-voice-lbl[^>]*>克隆声音/) // scoped 属性夹在 class 与文本之间
  })
})
