// test/tintin-shot-material-gen.test.ts — 分镜轨道生产（在线搜索/AI生成）逐镜逐轨回归
// （2026-11-25 用户报障：原全局单 busy/msg——看不出哪个镜在生成、无进度、导致重复
//  点击。2026-11-26 四源四轨裁决：产物写 shot.slots 各轨占位、状态按 `${idx}:${track}`
//  隔离、批量按 markAI 复选过滤。2026-11-28 用户裁决：A-Roll 退役按镜制改整体停顿
//  段制——本文件的 A-Roll 生成与按镜拆分回归随之移除（生产机械移出，ArollPausePanel
//  停顿段串行执行器待服务端契约落地后另建回归）。）
//  测试坑（沿用）：假定时器相位二象性——推进一律有界循环到目标态，不钉 advance 次数；
//  测试间模块态泄漏——共享变量在每个用例头重置。）
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest'
import { ref } from 'vue'
import { useShotMaterialGen, arollSegElapsedSec, AROLL_SEG_WINDOW_MS } from '../src/composables/useShotMaterialGen'
import type { StoryboardShot } from '../src/composables/opsStoryboardLogic'

const shot = (visual = '实验室走廊，服务器机柜蓝绿灯闪烁'): StoryboardShot =>
  ({ index: 1, shot_type: '中景', visual, audio: '', sfx: '', duration: 3 }) as unknown as StoryboardShot

let postResult: unknown = { task_id: 't-A' }        // /generate/video
let genVideoBody: Record<string, unknown> | null = null // /generate/video 请求体（prompt 契约钉定）
let taskNode: () => unknown = () => ({ status: 'done', result: { output_url: 'http://srv/v.mp4' } })
let arollPresetBody: Record<string, unknown> | null = null // /api/storyboard/scripts 预置体（aroll 块钉定）
const arollGenBodies: Array<Record<string, unknown>> = []
const arollTasks = new Map<string, () => unknown>() // taskId → 统一任务节点（分段轮询按 id 取）
const arollCancels: string[] = [] // /tasks/batch_cancel（分段停止）
let cancelPostBody: Record<string, unknown> | null = null // /tasks/batch_cancel 请求体（task_ids 契约钉定，2026-11-27 探针）
let downloadOk = true
let downloadThrow: Error | null = null // downloadResult 桥接层抛错开关（非 null=抛，模拟宿主 502）
let postThrowOnce: Error | null = null // post 同步抛错一次性开关（见 beforeAll 桩注释）
const downloads: string[] = []
const downloadUrls: string[] = [] // downloadResult 取回地址（1129 契约：生成段走 material_path，不再拼 /material/serve）
const posts: string[] = []
// ── A-Roll 停顿段制（2026-11-28 服务端契约对齐）桩：段任务提交 / 脚本详情 / 在途任务列表 / 声学切分调用计数
const arollSegSubmits: Array<Record<string, unknown>> = [] // arollGenerate({mode:'segment',arseq}) 渲染层提交体
let arollSegSubmitResult: unknown = null // 独立逐段端点响应（契约实测键 task_id；可为函数按提交体返回）
const arollPreviewCalls: Array<Record<string, unknown>> = [] // arollGenerate({mode:'preview'}) 调用
let arollPreviewResult: unknown = null // 干跑切分预览响应（探针形态；错误对象=服务端 400 {error,status,detail}）
let wholeSubmitResult: unknown = null // 整条模式 POST /digital-human/aroll 响应覆写（null=默认成功形态）
let scriptDetailResult: unknown = null // GET /api/storyboard/scripts/{id}
let inflightRunning: unknown[] = [] // GET /scheduled/tasks?status=running
let inflightQueued: unknown[] = [] // GET /scheduled/tasks?status=queued
let ffmpegSplitCalls = 0 // 客户端声学切分调用次数（新契约下应为 0）

beforeAll(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as { window: unknown }).window = {
    tintin: {
      server: {
        // postThrowOnce：桥接层「同步抛错」一次性开关（仅 /tasks/batch_cancel）——模拟 post 在进入 async 前就抛，
        // 用于验证执行器外层兜底（内层取消请求自身抛错逃逸时，外层仍取消在途任务并复位忙态）
        post: (path: string, body?: Record<string, unknown>) => {
          if (postThrowOnce && path === '/tasks/batch_cancel') { const e = postThrowOnce; postThrowOnce = null; throw e }
          return (async () => {
            posts.push(path)
            if (path === '/generate/video') {
              genVideoBody = (body ?? null) as Record<string, unknown> | null
              return postResult
            }
            if (path === '/api/storyboard/scripts') {
              arollPresetBody = (body ?? null) as Record<string, unknown> | null
              return { id: 'script_x' }
            }
            if (path === '/tasks/batch_cancel') {
              cancelPostBody = (body ?? null) as Record<string, unknown> | null
              arollCancels.push(String((body as { task_ids?: string[] })?.task_ids?.[0] ?? ''))
              return { cancelled: 1, total: 1 }
            }
            return postResult
          })()
        },
        get: async (path: string, params?: Record<string, unknown>) => {
          if (path === '/api/storyboard/scripts/script_x') return scriptDetailResult
          if (path === '/scheduled/tasks') return { items: params?.status === 'running' ? inflightRunning : inflightQueued }
          return null
        },
        put: async () => ({ ok: true }),
        tasksUnifiedItem: async (id: string) => (arollTasks.has(String(id)) ? arollTasks.get(String(id))!() : taskNode()),
        arollGenerate: async (payload?: Record<string, unknown>) => {
          if (payload && payload.mode === 'preview') {
            arollPreviewCalls.push(payload)
            return arollPreviewResult
          }
          if (payload && 'arseq' in payload) {
            arollSegSubmits.push(payload)
            return typeof arollSegSubmitResult === 'function' ? (arollSegSubmitResult as (p: Record<string, unknown>) => unknown)(payload) : arollSegSubmitResult
          }
          arollGenBodies.push(payload ?? {})
          if (wholeSubmitResult !== null) return wholeSubmitResult
          return { task_id: 'ar-' + arollGenBodies.length, audio_id: 5646 } // 整条模式 200 契约形态（探针 2063）
        },
        downloadResult: async (url: string, local: string) => {
          downloadUrls.push(String(url))
          downloads.push(String(local))
          if (downloadThrow) throw downloadThrow // 桥接层抛错（宿主 502）——渲染层 call reject
          return downloadOk ? { ok: true, local } : { error: '下载失败' }
        },
      },
      env: { cacheDir: async () => ({ dir: 'C:/cache' }) },
      ffmpeg: { voicePauseSplit: async () => { ffmpegSplitCalls += 1; return { segments: [] } } },
      shell: {},
    },
  }
})
afterAll(() => { vi.useRealTimers() })

/** 激活 tab（A-Roll rhythm 门控取 scriptId/voiceAudioId/voiceDurSec；产物写 arollTrack） */
const activeTab = ref<{ scriptId: string; voiceAudioId: string; voiceDurSec: number; voiceWav?: string; arollImage?: { serverPath: string; localPath: string }; arollTrack?: { local?: string; taskId?: string; materialId?: number; segments?: Array<{ local: string; materialId: number; startSec: number; endSec: number }> } }>({
  scriptId: 'script_x', voiceAudioId: 'audio_1', voiceDurSec: 40, voiceWav: 'C:/cache/voice.wav',
})

function makeGen(shots: StoryboardShot[]) {
  return useShotMaterialGen({
    imageDuration: ref(5), splitsJobId: ref('job1'),
    activeLayout: ref('vertical'), productBrief: ref({}),
    activeShots: () => shots,
    activeTab: () => activeTab.value as never,
    syncArollPreset: async (imagePath: string) => {
      posts.push('/api/storyboard/scripts')
      arollPresetBody = { aroll: { mode: 'rhythm', source: 'digital_human', audio_id: activeTab.value.voiceAudioId, image: imagePath } }
    },
    // 2026-11-29 步骤重排：声音/A-Roll 在第 1 步，脚本常常还没建档 → 用到 scriptId 时按需建档
    ensureScriptId: async (tab: { scriptId?: string }) => {
      posts.push('/api/storyboard/scripts')
      const sid = tab.scriptId || 'script_ensured'
      tab.scriptId = sid
      return sid
    },
  })
}

describe('useShotMaterialGen 逐镜逐轨状态（2026-11-25 报障修复 + 1126 轨道化）', () => {
  it('并行两镜 AI 轨独立推进：进度写各自状态、产物写 slots.gen（不入绑定池）', async () => {
    let taskStage: 'running' | 'done' = 'running'
    taskNode = () => (taskStage === 'running'
      ? { status: 'running', progress: 0.4 }
      : { status: 'done', result: { output_url: 'http://srv/v.mp4' } })
    postResult = { task_id: 't-par' }
    downloads.length = 0
    const shots = [shot(), shot('A-roll 数字人开场')]
    const gen = makeGen(shots)
    const p0 = gen.generate(0, shots[0]!)
    const p1 = gen.generate(1, shots[1]!)
    expect(gen.active(0, 'gen')).toBe(true)
    expect(gen.active(1, 'gen')).toBe(true) // 不同镜可并行（原全局 busy 会互相堵死）
    for (let k = 0; k < 6 && ((gen.stateOf(0, 'gen')?.progress ?? -1) < 0 || (gen.stateOf(1, 'gen')?.progress ?? -1) < 0); k++) {
      await vi.advanceTimersByTimeAsync(3000)
    }
    expect(gen.stateOf(0, 'gen')?.phase).toBe('generating')
    expect(gen.stateOf(0, 'gen')?.progress).toBe(40) // ≤1 小数 ×100 口径
    expect(gen.stateOf(1, 'gen')?.progress).toBe(40)
    expect(gen.stateOf(0, 'gen')?.taskId).toBe('t-par')
    taskStage = 'done'
    for (let k = 0; k < 8 && (gen.active(0, 'gen') || gen.active(1, 'gen')); k++) {
      await vi.advanceTimersByTimeAsync(3000)
    }
    const [r0, r1] = await Promise.all([p0, p1])
    expect(r0 && r1).toBe(true)
    expect(gen.stateOf(0, 'gen')?.phase).toBe('done')
    expect(gen.stateOf(1, 'gen')?.progress).toBe(100)
    // 轨道化核心断言：产物写 slots.gen 本地路径，不产生绑定
    expect(shots[0]!.slots?.gen?.local).toContain('t-par.mp4')
    expect(shots[1]!.slots?.gen?.local).toContain('t-par.mp4')
    expect(gen.active(0, 'gen')).toBe(false)
  })

  it('同镜同轨防重入：AI 轨进行中再次 generate 直接 false（其他镜/轨不拦）', async () => {
    const shots = [shot()]
    const gen = makeGen(shots)
    taskNode = () => ({ status: 'running', progress: 0.1 })
    postResult = { task_id: 't-hang' }
    const p = gen.generate(2, shots[0]!)
    expect(await gen.generate(2, shots[0]!)).toBe(false)
    taskNode = () => ({ status: 'done', result: { output_url: 'http://srv/v2.mp4' } })
    for (let k = 0; k < 8 && gen.active(2, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    await p
    expect(gen.stateOf(2, 'gen')?.phase).toBe('done')
  })

  it('提交失败：phase=failed + 错误文案就地可见，active 归 false', async () => {
    const shots = [shot()]
    const gen = makeGen(shots)
    postResult = { error: '模型资源不可用' }
    const ok = await gen.generate(4, shots[0]!)
    expect(ok).toBe(false)
    expect(gen.stateOf(4, 'gen')?.phase).toBe('failed')
    expect(gen.stateOf(4, 'gen')?.msg).toContain('模型资源不可用')
    expect(gen.active(4, 'gen')).toBe(false)
  })

  it('AI 生成 prompt 产品字段只取字符串（2026-11-26 报障：对象 join 成 [object Object] 混入）', async () => {
    const shots = [shot()]
    taskNode = () => ({ status: 'done', result: { output_url: 'http://srv/pp.mp4' } })
    postResult = { task_id: 't-pp' }
    downloadOk = true
    const gen = useShotMaterialGen({
      imageDuration: ref(5), splitsJobId: ref('job1'),
      activeLayout: ref('vertical'), productBrief: ref({ brand: '罗技', product: '鼠标', model: 'MX Master', extra: { nested: 1 } }),
      activeShots: () => shots,
    })
    const p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 8 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    await p
    const body = (genVideoBody ?? {}) as Record<string, unknown>
    const prompt = String(body.prompt ?? '')
    expect(prompt).toContain('实验室走廊') // 画面描述在前
    expect(prompt).toContain('罗技 / 鼠标 / MX Master') // 产品字段串接（productBriefOf 同口径）
    expect(prompt).not.toContain('[object Object]') // 对象不再整体字符串化
    expect(body.aspect).toBe('9:16')
    expect(body.resolution).toBe('720p')
    expect(body.duration).toBe(3)
  })

  it('在线素材下载：产物写 slots.stock（搜索轨），失败落 failed', async () => {
    const shots = [shot()]
    const gen = makeGen(shots)
    downloadOk = true
    const ok = await gen.addOnline(0, { id: 'x1', url: 'http://srv/a.mp4', type: 'video', provider: 'pexels' } as never)
    expect(ok).toBe(true)
    expect(shots[0]!.slots?.stock?.url).toBe('http://srv/a.mp4')
    expect(shots[0]!.slots?.stock?.local).toBeTruthy()
    expect(gen.stateOf(0, 'stock')?.phase).toBe('done')
    downloadOk = false
    const ok2 = await gen.addOnline(0, { id: 'x2', url: 'http://srv/b.mp4', type: 'video', provider: 'pexels' } as never)
    expect(ok2).toBe(false)
    expect(gen.stateOf(0, 'stock')?.phase).toBe('failed')
    expect(gen.stateOf(0, 'stock')?.msg).toContain('下载失败')
  })
})

describe('批量入口（2026-11-26 四源四轨裁决；2026-11-28 A-Roll 退役按镜制仅余 AI 组）', () => {
  it('batchGenerateAI：只跑勾选 AI生成 且无产物的镜；产物写 slots.gen', async () => {
    const shots = [shot('a'), shot('b'), shot('c')]
    shots[0]!.markAI = true
    shots[1]!.markAI = true
    shots[1]!.slots = { gen: { local: 'C:/cache/already.mp4', taskId: 'done-1' } } // 已有产物不重做
    const gen = makeGen(shots)
    downloadOk = true // 前面用例的失败下载残留会毒化本链（模块态泄漏防）
    posts.length = 0
    postResult = { task_id: 't-batch' }
    taskNode = () => ({ status: 'done', result: { output_url: 'http://srv/bb.mp4' } })
    const p = gen.batchGenerateAI()
    // 假定时器下必须持续推进（轮询 setTimeout 不自然触发）；有界次数兜底防挂
    for (let k = 0; k < 20; k++) await vi.advanceTimersByTimeAsync(3000)
    await p
    expect(posts.filter((p) => p === '/generate/video').length).toBe(1) // 只有镜 0 提交
    expect(shots[0]!.slots?.gen?.local).toContain('t-batch.mp4')
    expect(shots[1]!.slots?.gen?.local).toBe('C:/cache/already.mp4')
    expect(shots[2]!.slots?.gen).toBeUndefined()
  })
})

describe('每镜 15 分钟超时 + 停止按钮（2026-11-27 用户裁决）', () => {
  it('AI 生成单镜 15 分钟超时：queued 不动到点判失败，不再挂 30 分钟旧预算', async () => {
    const shots = [shot()]
    const gen = makeGen(shots)
    taskNode = () => ({ status: 'running', progress: 0.2 })
    postResult = { task_id: 't-slow' }
    downloadOk = true
    const p = gen.generate(0, shots[0]!)
    // 有界推进过 15 分钟（1 分钟步进×20；推进一律有界循环到目标态）
    for (let k = 0; k < 20 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(60_000)
    await p
    expect(gen.stateOf(0, 'gen')?.phase).toBe('failed')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('生成超时（15 分钟/镜）')
    expect(gen.active(0, 'gen')).toBe(false)
    // 判死同步收回服务端资源（2026-11-27 用户裁决：不允许客户端失败服务端还烧）
    expect(posts).toContain('/tasks/batch_cancel')
  })

  it('AI 生成停止（串行流水线）：旗标→当前镜 /tasks/batch_cancel 带 task_ids→后续镜不再提交', async () => {
    const shots = [shot('a'), shot('b')]
    shots[0]!.markAI = true
    shots[1]!.markAI = true
    const gen = makeGen(shots)
    taskNode = () => ({ status: 'running', progress: 0.3 })
    postResult = { task_id: 't-stop' }
    cancelPostBody = null
    posts.length = 0
    const p = gen.batchGenerateAI()
    // 串行流水线：同一时刻只有第一镜在飞（服务端 cap=1 实测口径，2026-11-27）
    for (let k = 0; k < 4 && !posts.includes('/generate/video'); k++) await vi.advanceTimersByTimeAsync(3000)
    gen.stopBatch('ai')
    for (let k = 0; k < 10 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    await p
    expect(cancelPostBody?.task_ids).toEqual(['t-stop'])
    // 真·停止队列里下面的任务：第二镜从未提交
    expect(posts.filter((x) => x === '/generate/video').length).toBe(1)
    expect(gen.stateOf(0, 'gen')?.msg).toContain('已停止')
    expect(gen.stateOf(1, 'gen')).toBeUndefined()
    expect(gen.groupMsgs.value.ai).toContain('已停止')
  })
})

describe('AI 生成串行流水线 + 闸前排队豁免（2026-11-27 实测：服务端文生视 cap=1，闸前等 610s 被计入窗口）', () => {
  it('batchGenerateAI 串行：前一镜终态后才提交下一镜，两镜各自完成落轨', async () => {
    const shots = [shot('a'), shot('b')]
    shots[0]!.markAI = true
    shots[1]!.markAI = true
    const gen = makeGen(shots)
    taskNode = () => ({ status: 'done', result: { output_url: 'http://srv/sx.mp4' } })
    postResult = { task_id: 't-sx' }
    downloadOk = true
    posts.length = 0; downloads.length = 0
    const p = gen.batchGenerateAI()
    for (let k = 0; k < 30 && (gen.active(0, 'gen') || gen.active(1, 'gen')); k++) await vi.advanceTimersByTimeAsync(3000)
    await p
    expect(posts.filter((x) => x === '/generate/video').length).toBe(2)
    expect(shots[0]!.slots?.gen?.local).toContain('t-sx.mp4')
    expect(shots[1]!.slots?.gen?.local).toContain('t-sx.mp4')
    expect(gen.groupMsgs.value.ai).toContain('成功 2/2')
  })

  it('批量进行中取消勾选：未提交的镜不再提交（2026-11-30 用户报障「仍按第一次选择的 3 个任务生成」）', async () => {
    const shots = [shot('a'), shot('b'), shot('c')]
    for (const sh of shots) sh.markAI = true
    const gen = makeGen(shots)
    taskNode = () => ({ status: 'done', result: { output_url: 'http://srv/cn.mp4' } })
    postResult = { task_id: 't-cn' }
    downloadOk = true
    posts.length = 0
    const p = gen.batchGenerateAI()
    // 第一镜跑起来后，用户取消第三镜的勾选（未提交 → 应被跳过；第二镜保持勾选）
    for (let k = 0; k < 6 && !gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    shots[2]!.markAI = undefined
    for (let k = 0; k < 30 && gen.busy.value; k++) await vi.advanceTimersByTimeAsync(3000)
    await p
    expect(posts.filter((x) => x === '/generate/video').length).toBe(2) // 只提交了前两镜
    expect(shots[0]!.slots?.gen?.local).toBeTruthy()
    expect(shots[1]!.slots?.gen?.local).toBeTruthy()
    expect(shots[2]!.slots?.gen).toBeUndefined()
    expect(gen.groupMsgs.value.ai).toContain('1 镜已取消勾选，未提交')
  })

  it('闸前排队豁免：status=processing 但 log 末条=在途闸等待 → 不吃窗口（16 分钟排队不误判），转开跑后满 15 分钟才判超时且消息带闸候秒数', async () => {
    const shots = [shot()]
    const gen = makeGen(shots)
    let ticks = 0
    taskNode = () => {
      ticks += 1
      return ticks <= 320 // 320 tick×3s=16 分钟 > 15 分钟窗口：全程闸前不判超时
        ? { status: 'processing', progress: 0, log: ['任务开始', '在途闸等待: 引擎在途 1 个 job（cap=1），文生视频排队中（每 10s 探测）'] }
        : { status: 'processing', progress: 0.5, log: ['在途闸放行（等了 960s）', '生成 media job（video）'] }
    }
    postResult = { task_id: 't-gate' }
    const p = gen.generate(0, shots[0]!)
    // 推进 15 分钟（旧口径此处已判死）：窗口随闸前 tick 后移，仍在豁免期
    for (let k = 0; k < 15 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(60_000)
    expect(gen.stateOf(0, 'gen')?.phase).toBe('generating')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('在途闸排队')
    // 闸放行（≈16 分钟处转 running）后再推满 15 分钟窗口：判超时
    for (let k = 0; k < 20 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(60_000)
    await p
    expect(gen.stateOf(0, 'gen')?.phase).toBe('failed')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('生成超时（15 分钟/镜）')
    expect(gen.stateOf(0, 'gen')?.msg).toMatch(/闸前排队约 9\d+s/)
    expect(gen.stateOf(0, 'gen')?.msg).toContain('status=processing')
    expect(posts).toContain('/tasks/batch_cancel')
  })
})


describe('A-Roll 服务端 rhythm 整体路径（2026-11-28 用户裁决：客户端无语义切分，切分归服务端）', () => {
  it('预置先行（aroll 块钉定）→ arollGenerate 提交（整段口播+图+script_id）→ 轮询→整条落 tab.arollTrack', async () => {
    posts.length = 0; downloads.length = 0; arollPresetBody = null; arollGenBodies.length = 0
    arollTasks.clear()
    arollTasks.set('ar-1', () => ({
      status: 'running', progress: 40,
      logs: ['[t] 停顿分段: 3 段（段长≤20s）', '[t] 第 1/3 段生成完成'],
    }))
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generateArollWhole('/home/srv/person.png')
    for (let k = 0; k < 4 && gen.arollFlow.value.phase === 'running'; k++) await vi.advanceTimersByTimeAsync(3000)
    // 完成态：回写 material_id
    arollTasks.set('ar-1', () => ({ status: 'completed', progress: 100, logs: ['[t] 第 3/3 段生成完成'], result: { material_id: 811493, aroll_status: 'done' } }))
    for (let k = 0; k < 10 && gen.arollFlow.value.phase !== 'done' && gen.arollFlow.value.phase !== 'failed'; k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(true)
    // 预置先行：脚本根级 aroll 块（探针 2045 实证 worker 校验 source）
    expect(posts).toContain('/api/storyboard/scripts')
    const arollBlock = (arollPresetBody as { aroll?: Record<string, unknown> } | null)?.aroll as Record<string, unknown> | undefined
    expect(arollBlock?.mode).toBe('rhythm')
    expect(arollBlock?.source).toBe('digital_human')
    expect(arollBlock?.audio_id).toBe('audio_1')
    expect(arollBlock?.image).toBe('/home/srv/person.png')
    // 提交契约：multipart 整段口播+图+script_id（mode 缺省空串）
    expect(arollGenBodies.length).toBe(1)
    expect(arollGenBodies[0]?.audioPath).toBe('C:/cache/voice.wav')
    expect(arollGenBodies[0]?.imagePath).toBe('/home/srv/person.png')
    expect(arollGenBodies[0]?.scriptId).toBe('script_x')
    expect(arollGenBodies[0]?.mode).toBe('')
    // 分段进度从日志解析
    expect(gen.arollFlow.value.segTotal).toBe(3)
    expect(gen.arollFlow.value.segDone).toBe(3)
    // 整条产物落 tab.arollTrack
    expect(downloads.some((d) => d.includes('aroll_811493.mp4'))).toBe(true)
    expect(activeTab.value.arollTrack?.local).toContain('aroll_811493.mp4')
    expect(activeTab.value.arollTrack?.materialId).toBe(811493)
    expect(gen.arollFlow.value.phase).toBe('done')
  })

  it('worker 失败原文透传 + 门控（无克隆口播拒提交）', async () => {
    arollTasks.clear()
    arollGenBodies.length = 0 // 模块态泄漏防（id 递增按调用序）
    arollTasks.set('ar-1', () => ({ status: 'failed', error_msg: 'ComfyStalled: no progress for 609s at node 13' }))
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generateArollWhole('/home/srv/person.png')
    // 假定时器相位二象性（沿用）：轮询 sleep 必须推进——有界循环到失败终态
    for (let k = 0; k < 4 && gen.arollFlow.value.phase !== 'failed'; k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(false)
    expect(gen.arollFlow.value.phase).toBe('failed')
    expect(gen.arollFlow.value.error).toContain('ComfyStalled') // 失败原文逐字透出
    // 门控：克隆口播缺失直接拒，零提交
    const before = posts.filter((x) => x === '/api/storyboard/scripts').length
    activeTab.value = { scriptId: 'script_x', voiceAudioId: '', voiceDurSec: 40, voiceWav: 'C:/cache/voice.wav' }
    const ok2 = await gen.generateArollWhole('/home/srv/person.png')
    expect(ok2).toBe(false)
    expect(gen.arollFlow.value.error).toContain('批量声音克隆')
    expect(posts.filter((x) => x === '/api/storyboard/scripts').length).toBe(before)
    activeTab.value = { scriptId: 'script_x', voiceAudioId: 'audio_1', voiceDurSec: 40, voiceWav: 'C:/cache/voice.wav' }
  })

  it('停止：预置后旗标→aroll 任务 batch_cancel→已停止；未进入提交阶段无取消', async () => {
    arollTasks.clear()
    arollGenBodies.length = 0 // 模块态泄漏防（上一用例提交残留会让等待循环零推进误判）
    arollTasks.set('ar-1', () => ({ status: 'running', progress: 10, logs: ['[t] 第 1/3 段生成完成'] }))
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generateArollWhole('/home/srv/person.png')
    for (let k = 0; k < 3 && arollGenBodies.length === 0; k++) await vi.advanceTimersByTimeAsync(3000)
    gen.stopArollWhole()
    for (let k = 0; k < 4 && gen.arollFlow.value.phase !== 'failed'; k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(false)
    expect(gen.arollFlow.value.msg).toContain('已停止')
    await vi.advanceTimersByTimeAsync(3000) // void 取消微任务排空
    expect(posts).toContain('/tasks/batch_cancel')
  })
})

describe('A-Roll 停顿段制·服务端契约对齐（2026-11-28 服务端接口修正后最终形态：①干跑预览 → ②整条派发一次 → ③独立逐段端点；探针实测）', () => {
  type Gen = ReturnType<typeof makeGen>
  /** 契约①拆分前置：已克隆口播 + 脚本已同步（人物图不是预览的前置） */
  const tabReady = () => {
    activeTab.value = { scriptId: 'script_x', voiceAudioId: '', voiceDurSec: 40, voiceWav: 'C:/cache/voice.wav', arollImage: { serverPath: '/srv/p.png', localPath: 'C:/cache/p.png' } }
  }
  const seg = (index: number, start: number, end: number, extra: Record<string, unknown> = {}) => ({ index, start, end, status: 'pending', ...extra })
  const win = (index: number, start: number, end: number) => ({ index, start, end, duration: end - start })
  /** 预览响应（探针实测形态 script_54662d5ec44c） */
  const previewOf = (windows: ReturnType<typeof win>[]) => ({ script_id: 'script_x', audio_id: 5646, total: windows.length, max_seg: 20, windows, semantics: [] })
  function resetSegState() {
    posts.length = 0; downloads.length = 0; downloadUrls.length = 0; downloadThrow = null; postThrowOnce = null; arollGenBodies.length = 0; arollSegSubmits.length = 0; arollPreviewCalls.length = 0
    arollTasks.clear(); arollSegSubmitResult = null; wholeSubmitResult = null; arollPreviewResult = null; scriptDetailResult = null
    inflightRunning = []; inflightQueued = []; ffmpegSplitCalls = 0
  }
  /** 跑完拆分（干跑预览：无定时器，直接落定）并清掉拆分阶段的提交计数 */
  async function runSplit(gen: Gen, windows: ReturnType<typeof win>[]): Promise<void> {
    arollPreviewResult = previewOf(windows)
    expect(await gen.splitArollVoice()).toBe(true)
    arollSegSubmits.length = 0
  }
  /** 派发后的服务端态：脚本详情段清单 + 切分派发主任务即刻完成 */
  function dispatched(segments: ReturnType<typeof seg>[]) {
    scriptDetailResult = { id: 'script_x', voice_audio_id: 5646, aroll: { mode: 'rhythm', source: 'digital_human', status: 'dispatched', audio_id: 5646, segments, segment_count: segments.length } }
    arollTasks.set('ar-1', () => ({ status: 'completed', result: { mode: 'rhythm', stage: 'aroll', total: segments.length, submitted: segments.length, aroll_status: 'dispatched' } }))
  }
  /** 有界推进到目标态（假定时器相位二象性：不钉推进次数） */
  async function advTo(pred: () => boolean, maxTicks: number): Promise<void> {
    for (let k = 0; k < maxTicks && !pred(); k++) await vi.advanceTimersByTimeAsync(3000)
  }

  it('① 拆分=干跑切分预览：只发 preview、不上传不派发、不需人物图、不走客户端声学切分；段窗口=服务端 windows（arseq=index 0-based）', async () => {
    resetSegState(); tabReady()
    activeTab.value = { ...activeTab.value, arollImage: undefined } // 未选人物图
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14), win(2, 14, 20)])
    expect(arollPreviewCalls).toEqual([{ scriptId: 'script_x', mode: 'preview' }])
    expect(arollGenBodies).toHaveLength(0) // 无整条模式上传
    expect(posts).toHaveLength(0) // 不建任务、不轮询
    expect(ffmpegSplitCalls).toBe(0)
    expect(gen.arollSegs.value.map((s) => [s.arseq, s.index, s.startSec, s.endSec, s.durSec, s.selected, s.phase])).toEqual([
      [0, 0, 0, 6, 6, true, 'pending'], [1, 1, 6, 14, 8, true, 'pending'], [2, 2, 14, 20, 6, true, 'pending'],
    ])
    expect(gen.arollSegFlow.value.phase).toBe('ready')
    expect(gen.arollSegFlow.value.msg).toContain('未生成') // 预览不触发生成
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('① 服务端还没有这条口播（预览 400「缺口播音频」）→ 回落整条模式一次：上传人物图+整条口播 → 切分派发 → 读段清单', async () => {
    resetSegState(); tabReady()
    arollPreviewResult = { error: 'HTTP 400：{"detail":"缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置：POST /digital-human/aroll（image+audio+script_id）"}', status: 400, detail: '缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置：POST /digital-human/aroll（image+audio+script_id）' }
    dispatched([seg(0, 0, 6), seg(1, 6, 14)])
    const gen = makeGen([shot()])
    const p = gen.splitArollVoice()
    await advTo(() => gen.arollSegFlow.value.phase === 'ready' || gen.arollSegFlow.value.phase === 'failed', 6)
    expect(await p).toBe(true)
    expect(arollGenBodies).toHaveLength(1)
    expect(arollGenBodies[0]).toEqual({ imagePath: 'C:/cache/p.png', audioPath: 'C:/cache/voice.wav', scriptId: 'script_x', mode: '' })
    expect(gen.arollSegs.value.map((s) => s.arseq)).toEqual([0, 1])
    expect(activeTab.value.voiceAudioId).toBe('5646') // 整条模式回填的口播引用随响应回学
    expect(gen.arollSegFlow.value.msg).toContain('切分派发')
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('① 服务端没有这条口播且未选人物图 → 不上传，给出可行动指引', async () => {
    resetSegState(); tabReady()
    activeTab.value = { ...activeTab.value, arollImage: undefined }
    arollPreviewResult = { error: 'HTTP 400：{"detail":"缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置"}', status: 400, detail: '缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置' }
    const gen = makeGen([shot()])
    expect(await gen.splitArollVoice()).toBe(false)
    expect(arollGenBodies).toHaveLength(0)
    expect(gen.arollSegFlow.value.error).toContain('上传数字人形象')
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('① 门控：无克隆口播 → 拒拆分、零请求；脚本未建档 → 按需建档后继续（2026-11-29 步骤重排）；预览其它失败原文透传', async () => {
    resetSegState()
    const gen = makeGen([shot()])
    tabReady(); activeTab.value = { ...activeTab.value, voiceWav: '' }
    expect(await gen.splitArollVoice()).toBe(false)
    expect(gen.arollSegFlow.value.error).toContain('声音克隆')
    expect(arollPreviewCalls).toHaveLength(0)
    // 2026-11-29：声音/A-Roll 前移到第 1 步后，标签通常还没有分镜 → 脚本未建档时按需建档（零镜脚本）
    tabReady(); activeTab.value = { ...activeTab.value, scriptId: '' }
    await gen.splitArollVoice()
    expect(activeTab.value.scriptId).toBeTruthy()
    expect(posts).toContain('/api/storyboard/scripts')
    expect(arollPreviewCalls).toHaveLength(1)
    tabReady()
    arollPreviewResult = { error: 'HTTP 500：{"detail":"whisper worker down"}', status: 500, detail: 'whisper worker down' }
    expect(await gen.splitArollVoice()).toBe(false)
    expect(gen.arollSegFlow.value.error).toContain('whisper worker down')
  })

  it('②③ 首次提交：先整条模式切分派发一次（人物图+整条口播）→ 逐段经独立端点 {mode:segment, arseq 0-based} → 读 task_id → completed → result.material_id', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14)])
    dispatched([seg(0, 0, 6), seg(1, 6, 14)])
    // 独立逐段端点实测 202 形态（键 task_id）
    arollSegSubmitResult = (p: Record<string, unknown>) => ({ task_id: 'seg-' + (Number(p.arseq) + 1), poll: '/tasks/unified/x', seq: Number(p.arseq), script_id: 'script_x', mode: 'arseq' })
    arollTasks.set('seg-1', () => ({ status: 'running', progress: 0, logs: null })) // 探针形态：运行中无进度信号
    arollTasks.set('seg-2', () => ({ status: 'running', progress: 0, logs: null }))
    const p = gen.generateArollSegments()
    await advTo(() => gen.arollSegs.value[0]?.taskId === 'seg-1', 6)
    expect(arollGenBodies).toHaveLength(1) // 切分派发恰一次
    expect(arollGenBodies[0]).toEqual({ imagePath: 'C:/cache/p.png', audioPath: 'C:/cache/voice.wav', scriptId: 'script_x', mode: '' })
    expect(arollSegSubmits.map((x) => x)).toEqual([{ scriptId: 'script_x', mode: 'segment', arseq: 0 }]) // 第一段 arseq=0
    // 运行中 11 分钟无进度信号（progress=0、logs=null）——不得判停滞、不得取消
    await vi.advanceTimersByTimeAsync(11 * 60_000)
    expect(gen.arollSegs.value[0]?.phase).toBe('generating')
    expect(posts).not.toContain('/tasks/batch_cancel')
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: 811501, aroll_status: 'done' } }))
    await advTo(() => gen.arollSegs.value[1]?.taskId === 'seg-2', 6)
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'done', materialId: 811501, taskId: 'seg-1' })
    expect(downloads.some((d) => d.endsWith('seg_1_811501.mp4'))).toBe(true)
    expect(arollSegSubmits.map((x) => x.arseq)).toEqual([0, 1]) // 第二段 arseq=1
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { material_id: 811502 } }))
    await advTo(() => !gen.arollSegsBusy.value, 8)
    expect(await p).toBe(true)
    expect(activeTab.value.arollTrack?.segments).toEqual([
      { local: expect.stringContaining('seg_1_811501.mp4'), materialId: 811501, startSec: 0, endSec: 6 },
      { local: expect.stringContaining('seg_2_811502.mp4'), materialId: 811502, startSec: 6, endSec: 14 },
    ])
    expect(gen.arollSegFlow.value.phase).toBe('done')
  })

  it('② 同一份口播再次提交（重试/续跑）不重传整条、不再派发；服务端已是这份口播的派发结果（新会话）同样跳过', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14)])
    dispatched([seg(0, 0, 6), seg(1, 6, 14)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: 811501 } }))
    let p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 8)
    expect(await p).toBe(true)
    expect(arollGenBodies).toHaveLength(1)
    // 续跑：把第 2 段重置为待生成再提交 → 无新整条上传
    const s2 = gen.arollSegs.value[1]!
    gen.arollSegs.value[1] = { ...s2, phase: 'pending', selected: true, local: undefined, taskId: '', serverMaterialId: undefined }
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: 811509 } }))
    p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 8)
    expect(await p).toBe(true)
    expect(arollGenBodies).toHaveLength(1) // 未重传
    // 新会话（标记为空）但服务端现状=这份口播的派发结果且与 tab 口播引用一致 → 跳过派发
    resetSegState(); tabReady()
    activeTab.value = { ...activeTab.value, voiceAudioId: '5646' }
    dispatched([seg(0, 0, 6), { ...seg(1, 6, 14), status: 'done', material_id: 811502 }])
    const gen2 = makeGen([shot()])
    await runSplit(gen2, [win(0, 0, 6), win(1, 6, 14)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: 811501 } }))
    const p2 = gen2.generateArollSegments()
    await advTo(() => !gen2.arollSegsBusy.value, 8)
    expect(await p2).toBe(true)
    expect(arollGenBodies).toHaveLength(0)
    expect(gen2.arollSegs.value[1]).toMatchObject({ phase: 'done', materialId: 811502 }) // 已回写产物的段直接取回
  })

  it('② 首次提交缺人物图 / 派发被 §8 互斥挡（上轮段任务在飞）→ 明确指引且忙态复位', async () => {
    resetSegState(); tabReady()
    activeTab.value = { ...activeTab.value, arollImage: undefined }
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    expect(await gen.generateArollSegments()).toBe(false)
    expect(gen.arollSegFlow.value.error).toContain('数字人形象')
    expect(gen.arollSegsBusy.value).toBe(false)
    expect(arollGenBodies).toHaveLength(0)
    resetSegState(); tabReady()
    const gen2 = makeGen([shot()])
    await runSplit(gen2, [win(0, 0, 6)])
    wholeSubmitResult = { error: 'HTTP 502：{"detail":"触发 aroll 任务失败: 脚本 script_x 已有生成任务在飞（#2058 running），完成后或取消后再提交（§8 任务级互斥）"}' }
    expect(await gen2.generateArollSegments()).toBe(false)
    expect(gen2.arollSegFlow.value.msg).toContain('等它结束')
    expect(gen2.arollSegFlow.value.msg).toContain('#2058 running')
    expect(gen2.arollSegsBusy.value).toBe(false)
  })

  it('每段固定 25 分钟超时（2026-11-29 用户裁决「再明确，每个任务的超时是 25 分钟，取到后就是下一个任务」）：6s 段 16 分钟仍在生成（旧下限 15 分钟会误判），过 25 分钟判超时并取消，转下一段', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 12)])
    dispatched([seg(0, 0, 6), seg(1, 6, 12)])
    arollSegSubmitResult = (p: Record<string, unknown>) => ({ task_id: 'seg-' + (Number(p.arseq) + 1) })
    arollTasks.set('seg-1', () => ({ status: 'running', progress: 0, logs: null }))
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { seq: 1, material_id: null, material_path: pathOf(1) } }))
    const p = gen.generateArollSegments()
    await advTo(() => gen.arollSegs.value[0]?.taskId === 'seg-1', 6)
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    expect(gen.arollSegs.value[0]?.phase).toBe('generating')
    expect(gen.arollSegs.value[0]?.startedAt).toBeGreaterThan(0) // 开跑即起锚（列表执行时间与超时同锚）
    expect(posts).not.toContain('/tasks/batch_cancel')
    await advTo(() => !gen.arollSegsBusy.value, 220) // 过 25 分钟窗口到点
    expect(await p).toBe(false)
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'failed' })
    expect(gen.arollSegs.value[0]?.msg).toContain('生成超时（25 分钟/段）')
    expect(gen.arollSegs.value[0]?.msg).not.toContain('状态未知') // 全程查询正常，不叠「状态未知」尾注
    expect(gen.arollSegs.value[0]?.elapsedSec).toBeGreaterThanOrEqual(25 * 60)
    expect(posts).toContain('/tasks/batch_cancel')
    expect(gen.arollSegs.value[1]).toMatchObject({ phase: 'done' }) // 超时后转下一段
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  // ── 2026-11-29 事故回归：第 5 段第 9 次 GET /tasks/unified/2090 碰上 ECONNRESET（宿主日志 18:21:03），
  //    旧实现这一次 await 把整个执行器打断——异常逃逸、忙态永不复位、按钮永转、此后再不取任务结果 ──
  it('1129 事故：状态查询瞬态失败（ECONNRESET）不打断执行器——退避重试（3s→4.5s→6.75s→10.1s），恢复后照常取回；不取消、忙态复位', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    dispatched([seg(0, 0, 6)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    const pollAt: number[] = []
    let calls = 0
    arollTasks.set('seg-1', () => {
      pollAt.push(Date.now())
      calls += 1
      if (calls === 1) return { status: 'running', progress: 0, logs: null }
      // 宿主回 502 {error:"read ECONNRESET"} → 渲染层桥 call 抛出（与实机同形态）
      if (calls <= 4) throw new Error('read ECONNRESET')
      return { status: 'completed', result: { seq: 0, material_id: null, material_path: pathOf(0) } }
    })
    const p = gen.generateArollSegments()
    await advTo(() => calls >= 2, 6)
    // 查询失败期间：仍「生成中」，流程消息如实显示重试，不判失败、不取消
    expect(gen.arollSegs.value[0]?.phase).toBe('generating')
    expect(gen.arollSegFlow.value.msg).toContain('状态查询失败，正在重试（连续 1 次）')
    await advTo(() => !gen.arollSegsBusy.value, 30)
    expect(await p).toBe(true)
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'done' })
    expect(gen.arollSegs.value[0]?.startedAt).toBeGreaterThan(0)
    expect(gen.arollSegs.value[0]?.elapsedSec).toBeGreaterThanOrEqual(20) // 定格执行耗时（首个开跑观测→取回）
    expect(gen.arollSegs.value[0]?.msg).not.toContain('重试')
    expect(gen.arollSegFlow.value.phase).toBe('done')
    expect(gen.arollSegsBusy.value).toBe(false)
    expect(posts).not.toContain('/tasks/batch_cancel')
    // 退避节拍：正常 3s；失败后 1.5× 递增（4500→6750→10125），成功后回到 3s
    const gaps = pollAt.slice(1).map((t, i) => t - pollAt[i]!)
    expect(gaps.slice(0, 4)).toEqual([3000, 4500, 6750, 10125])
  })

  it('1129 事故：状态查询 4xx（任务确实没了）不重试——该段即时失败并透出原文，忙态复位', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    dispatched([seg(0, 0, 6)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    let calls = 0
    arollTasks.set('seg-1', () => { calls += 1; throw new Error('HTTP 404：{"detail":"任务不存在"}') })
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(false)
    expect(calls).toBe(1) // 不重试
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'failed' })
    expect(gen.arollSegs.value[0]?.msg).toContain('状态查询失败：HTTP 404')
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('1129 事故：查询一直失败到 25 分钟窗口——判超时并如实标注「任务实际状态未知」，仍请求取消、转下一段', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 12)])
    dispatched([seg(0, 0, 6), seg(1, 6, 12)])
    arollSegSubmitResult = (p: Record<string, unknown>) => ({ task_id: 'seg-' + (Number(p.arseq) + 1) })
    arollTasks.set('seg-1', () => { throw new Error('connect ETIMEDOUT 192.168.111.31:8000') })
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { seq: 1, material_id: null, material_path: pathOf(1) } }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 560)
    expect(await p).toBe(false)
    expect(gen.arollSegs.value[0]?.msg).toContain('生成超时（25 分钟/段）')
    expect(gen.arollSegs.value[0]?.msg).toContain('次状态查询失败，任务实际状态未知')
    expect(posts).toContain('/tasks/batch_cancel')
    expect(gen.arollSegs.value[1]).toMatchObject({ phase: 'done' })
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('1129 事故同类：非轮询环节的未预期异常（下载通道抛错）只判该段失败、执行器继续下一段；忙态必复位', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 12)])
    dispatched([seg(0, 0, 6), seg(1, 6, 12)])
    arollSegSubmitResult = (p: Record<string, unknown>) => ({ task_id: 'seg-' + (Number(p.arseq) + 1) })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: null, material_path: pathOf(0) } }))
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { material_id: null, material_path: pathOf(1) } }))
    downloadThrow = new Error('HTTP 502：{"error":"read ECONNRESET"}') // 首段下载桥接层抛错
    const p = gen.generateArollSegments()
    await advTo(() => gen.arollSegs.value[0]?.phase === 'failed', 10)
    downloadThrow = null
    await advTo(() => !gen.arollSegsBusy.value, 20)
    expect(await p).toBe(false) // 1 段失败=整轮按失败收口（重试=再点提交续跑）
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'failed' })
    expect(gen.arollSegs.value[0]?.msg).toContain('产物下载失败')
    expect(gen.arollSegs.value[1]).toMatchObject({ phase: 'done' }) // 未被打断，继续取回下一段
    expect(gen.arollSegsBusy.value).toBe(false)
    expect(gen.arollSegFlow.value.phase).toBe('failed')
  })

  it('排队不计时：服务端排队期间窗口后移、执行计时不起锚；开跑后才起锚', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    dispatched([seg(0, 0, 6)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    let calls = 0
    arollTasks.set('seg-1', () => { calls += 1; return calls <= 5 ? { status: 'queued', progress: 0, logs: null } : { status: 'running', progress: 0, logs: null } })
    const p = gen.generateArollSegments()
    await advTo(() => calls >= 5, 10)
    expect(gen.arollSegs.value[0]?.startedAt).toBeUndefined() // 排队中不显示执行时间
    expect(gen.arollSegFlow.value.msg).toContain('等待服务端队列')
    const queuedAt = Date.now()
    await advTo(() => calls >= 6, 4)
    expect(gen.arollSegs.value[0]?.startedAt).toBeGreaterThanOrEqual(queuedAt)
    gen.stopArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 6)
    expect(await p).toBe(false)
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('防重复与取回：派发后服务端已自动排队的段接入在途任务跟踪（不再提交）；已回写产物的段直接取回（不提交）', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14), win(2, 14, 20)])
    dispatched([seg(0, 0, 6), seg(1, 6, 14), seg(2, 14, 20, { status: 'done', material_id: 811503 })])
    inflightRunning = [{ id: 2064, status: 'running', params: { arseq: 0, stage: 'aroll_segment', script_id: 'script_x' } }]
    arollTasks.set('2064', () => ({ status: 'running', progress: 0, logs: null }))
    arollSegSubmitResult = () => ({ task_id: 'seg-2' })
    const p = gen.generateArollSegments()
    await advTo(() => gen.arollSegs.value[0]?.taskId === '2064', 6)
    expect(arollSegSubmits).toHaveLength(0) // 段 0 接入在途 2064，未重复提交（探针实证再提交=第二份）
    expect(gen.arollSegs.value[0]?.phase).toBe('generating')
    arollTasks.set('2064', () => ({ status: 'completed', result: { material_id: 811504 } }))
    await advTo(() => gen.arollSegs.value[1]?.taskId === 'seg-2', 6)
    expect(arollSegSubmits.map((x) => x.arseq)).toEqual([1]) // 段 1 无在途、无产物 → 真正提交
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { material_id: 811505 } }))
    await advTo(() => !gen.arollSegsBusy.value, 8)
    expect(await p).toBe(true)
    expect(gen.arollSegs.value[2]).toMatchObject({ phase: 'done', materialId: 811503 }) // 段 2 直接取回
    expect(downloads.some((d) => d.endsWith('seg_3_811503.mp4'))).toBe(true)
    expect(arollSegSubmits).toHaveLength(1)
  })

  it('派发后以服务端段清单为准：份数与预览不一致 → 按服务端重建任务列表', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14)]) // 预览 2 段
    dispatched([seg(0, 0, 10), seg(1, 10, 14), seg(2, 14, 20)]) // 派发实际 3 段
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: 811510 } }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(true)
    expect(gen.arollSegs.value.map((s) => [s.arseq, s.startSec, s.endSec])).toEqual([[0, 0, 10], [1, 10, 14], [2, 14, 20]])
    expect(arollSegSubmits.map((x) => x.arseq)).toEqual([0, 1, 2])
  })

  it('提交失败不传染：响应缺任务号 → 该段失败并继续下一段；服务端「未切分」→ 指引重新提交并清派发标记；其它原文透传', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14), win(2, 14, 20)])
    dispatched([seg(0, 0, 6), seg(1, 6, 14), seg(2, 14, 20)])
    arollSegSubmitResult = (p: Record<string, unknown>) => (Number(p.arseq) === 0
      ? { status: 'queued' } // 缺任务号
      : Number(p.arseq) === 1
        ? { error: 'HTTP 400：{"detail":"脚本 aroll 块未切分（mode≠rhythm）——先提交一次 stage=aroll（整条模式）切分派发"}', status: 400, detail: '脚本 aroll 块未切分（mode≠rhythm）——先提交一次 stage=aroll（整条模式）切分派发' }
        : { error: 'HTTP 404：{"detail":"脚本不存在: script_x"}', status: 404, detail: '脚本不存在: script_x' })
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 6)
    expect(await p).toBe(false)
    expect(gen.arollSegs.value.map((s) => s.phase)).toEqual(['failed', 'failed', 'failed'])
    expect(gen.arollSegs.value[0]?.msg).toContain('提交响应缺任务号')
    expect(gen.arollSegs.value[1]?.msg).toContain('再点一次「提交生成任务」')
    expect(gen.arollSegs.value[2]?.msg).toContain('脚本不存在')
    expect(gen.arollSegFlow.value.phase).toBe('failed')
    expect(gen.arollSegFlow.value.msg).toContain('失败 3 段')
  })

  // ── 2026-11-29 服务端契约：生成的 A-roll 不入素材库——material_id 恒 null，引用=material_path
  //    相对路径，取文件走 /api/storyboard/scripts/{sid}/aroll/file/{name}（样本=1129 只读探针
  //    script_cb7acac9e73a 段 0/1 + 段任务 2083/2084 result；上方旧 material_id 用例=旧已入库段兼容面）──
  const pathOf = (n: number) => `/api/storyboard/scripts/script_x/aroll/file/rhythm0${n}.mp4?v=${['9018eb0e', '30f94f4b'][n]}`
  const doneSeg = (index: number, start: number, end: number) =>
    ({ ...seg(index, start, end, { status: 'done', duration: end - start }), material_id: null, material_path: pathOf(index), file: `rhythm0${index}.mp4` })

  it('1129 契约：段任务 completed → result.material_path 取文件（material_id=null 不再报缺产物）；产物引用带 materialPath', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14)])
    dispatched([seg(0, 0, 6), seg(1, 6, 14)])
    arollSegSubmitResult = (p: Record<string, unknown>) => ({ task_id: 'seg-' + (Number(p.arseq) + 1), poll: '/tasks/unified/x', seq: Number(p.arseq), script_id: 'script_x', mode: 'arseq' })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { seq: 0, stage: 'aroll_segment', finalized: false, material_id: null, aroll_status: 'done', material_path: pathOf(0) } }))
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { seq: 1, stage: 'aroll_segment', finalized: false, material_id: null, aroll_status: 'done', material_path: pathOf(1) } }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(true)
    expect(gen.arollSegs.value.map((s) => s.phase)).toEqual(['done', 'done'])
    // 取回走 material_path 相对路径（宿主 httpRequest 拼服务地址），不再拼 /material/serve?material_id=
    expect(downloadUrls).toEqual([pathOf(0), pathOf(1)])
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'done', materialId: 0, materialPath: pathOf(0) })
    expect(activeTab.value.arollTrack?.segments).toEqual([
      { local: expect.stringContaining('rhythm00_9018eb0e.mp4'), materialId: 0, materialPath: pathOf(0), startSec: 0, endSec: 6 },
      { local: expect.stringContaining('rhythm01_30f94f4b.mp4'), materialId: 0, materialPath: pathOf(1), startSec: 6, endSec: 14 },
    ])
  })

  it('1129 契约：再次提交/新会话——服务端已回写的段（segments[].material_path、material_id=null）=「服务端已有产物」，直接取回不提交', async () => {
    resetSegState(); tabReady()
    activeTab.value = { ...activeTab.value, voiceAudioId: '5646' }
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6), win(1, 6, 14)])
    dispatched([doneSeg(0, 0, 6), seg(1, 6, 14)])
    arollSegSubmitResult = () => ({ task_id: 'seg-2' })
    arollTasks.set('seg-2', () => ({ status: 'completed', result: { seq: 1, material_id: null, material_path: pathOf(1) } }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(true)
    expect(arollGenBodies).toHaveLength(0) // 服务端现状=这份口播的派发结果 → 不重派发
    expect(arollSegSubmits.map((x) => x.arseq)).toEqual([1]) // 段 0 已有产物，未提交
    expect(gen.arollSegs.value[0]).toMatchObject({ phase: 'done', materialId: 0, materialPath: pathOf(0) })
    expect(downloadUrls).toEqual([pathOf(0), pathOf(1)])
  })

  it('1129 契约：拆分回落整条派发后读段清单——done 段按 material_path 标「服务端已有产物」（material_id=null 不再误判待生成）', async () => {
    resetSegState(); tabReady()
    arollPreviewResult = { error: 'HTTP 400：{"detail":"缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置"}', status: 400, detail: '缺口播音频（aroll.audio_id 或脚本 voice_audio_id）——先用整条模式预置' }
    dispatched([doneSeg(0, 0, 6), seg(1, 6, 14)])
    const gen = makeGen([shot()])
    const p = gen.splitArollVoice()
    await advTo(() => gen.arollSegFlow.value.phase === 'ready' || gen.arollSegFlow.value.phase === 'failed', 6)
    expect(await p).toBe(true)
    expect(gen.arollSegs.value.map((s) => [s.msg, s.serverMaterialPath ?? '', s.serverMaterialId ?? 0])).toEqual([['服务端已有产物', pathOf(0), 0], ['待生成', '', 0]])
  })

  it('1129 契约：completed 但 result 与脚本段清单都无产物地址 → 该段失败并说明原因（不静默兜底）', async () => {
    resetSegState(); tabReady()
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    dispatched([seg(0, 0, 6)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { material_id: null } }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(false)
    expect(gen.arollSegs.value[0]?.phase).toBe('failed')
    expect(gen.arollSegs.value[0]?.msg).toContain('生成完成但取不到产物')
  })

  it('1129 契约：整条产物 result.material_path（material_id=null）→ 取文件接口落 aroll_full_{hash}.mp4', async () => {
    resetSegState(); arollTasks.clear()
    // 整条流程门控=脚本 id + 口播引用 + 本地 wav（tabReady 的 voiceAudioId 为空会被门控拒，同上方整条用例口径）
    activeTab.value = { scriptId: 'script_x', voiceAudioId: 'audio_1', voiceDurSec: 40, voiceWav: 'C:/cache/voice.wav' }
    const FULL = '/api/storyboard/scripts/script_x/aroll/file/full.mp4?v=abcd1234'
    arollTasks.set('ar-1', () => ({ status: 'completed', progress: 100, result: { material_id: null, aroll_status: 'done', material_path: FULL } }))
    const gen = makeGen([shot()])
    const p = gen.generateArollWhole('/home/srv/person.png')
    await advTo(() => gen.arollFlow.value.phase === 'done' || gen.arollFlow.value.phase === 'failed', 10)
    expect(await p, gen.arollFlow.value.error).toBe(true)
    expect(downloadUrls).toEqual([FULL])
    expect(activeTab.value.arollTrack).toMatchObject({ materialId: 0, materialPath: FULL })
    expect(activeTab.value.arollTrack?.local).toContain('aroll_full_abcd1234.mp4')
  })

  // ── 客户端失败必取消服务端任务（2026-11-27 用户裁决「不允许客户端已失败而服务端还在烧」；2026-11-29 用户
  //    再申诉「失败还不取消不会造成阻塞吗」——文生视全局在途闸 cap=1、段任务串行，残留任务会堵死后续队列）──
  it('切分派发主任务：状态查询瞬态失败不中止整轮——退避重试，恢复后照常派发完成；不取消', async () => {
    resetSegState(); tabReady(); arollCancels.length = 0
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    let calls = 0
    arollTasks.set('ar-1', () => {
      calls += 1
      if (calls <= 2) throw new Error('read ECONNRESET')
      return { status: 'completed', result: { mode: 'rhythm', stage: 'aroll', total: 1, submitted: 1, aroll_status: 'dispatched' } }
    })
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    arollTasks.set('seg-1', () => ({ status: 'completed', result: { seq: 0, material_id: null, material_path: pathOf(0) } }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 20)
    expect(await p, gen.arollSegFlow.value.error).toBe(true)
    expect(calls).toBe(3) // 2 次失败后第 3 次成功
    expect(arollGenBodies).toHaveLength(1)
    expect(arollCancels).toEqual([])
  })

  it('切分派发主任务：状态查询 4xx——中止整轮并取消主任务，文案带取消结果；不再逐段提交', async () => {
    resetSegState(); tabReady(); arollCancels.length = 0
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    arollTasks.set('ar-1', () => { throw new Error('HTTP 404：{"detail":"任务不存在"}') })
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(false)
    expect(gen.arollSegFlow.value.error).toContain('切分派发失败：状态查询失败：HTTP 404')
    expect(gen.arollSegFlow.value.error).toContain('已取消服务端任务（已请求取消）')
    expect(arollCancels).toEqual(['ar-1'])
    expect(arollSegSubmits).toHaveLength(0)
    expect(gen.arollSegsBusy.value).toBe(false)
  })

  it('切分派发主任务：服务端已报失败=已终态——不取消（避免无谓请求），失败原文透传', async () => {
    resetSegState(); tabReady(); arollCancels.length = 0
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    arollTasks.set('ar-1', () => ({ status: 'failed', error_message: '切分 worker 崩溃' }))
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 10)
    expect(await p).toBe(false)
    expect(gen.arollSegFlow.value.error).toContain('切分派发失败：切分 worker 崩溃')
    expect(arollCancels).toEqual([])
  })

  it('整条流程：状态查询抛错中断——取消服务端任务并回显（此前只判失败不取消）', async () => {
    resetSegState(); arollTasks.clear(); arollCancels.length = 0
    activeTab.value = { scriptId: 'script_x', voiceAudioId: 'audio_1', voiceDurSec: 40, voiceWav: 'C:/cache/voice.wav' }
    arollTasks.set('ar-1', () => { throw new Error('read ECONNRESET') })
    const gen = makeGen([shot()])
    const p = gen.generateArollWhole('/home/srv/person.png')
    await advTo(() => gen.arollFlow.value.phase === 'failed', 6)
    expect(await p).toBe(false)
    expect(gen.arollFlow.value.error).toContain('read ECONNRESET')
    expect(gen.arollFlow.value.error).toContain('已取消服务端任务（已请求取消）')
    expect(arollCancels).toEqual(['ar-1'])
  })

  it('段执行器外层兜底：内层取消请求自身抛错逃逸——外层仍取消在途段任务、复位忙态、文案带回显', async () => {
    resetSegState(); tabReady(); arollCancels.length = 0
    const gen = makeGen([shot()])
    await runSplit(gen, [win(0, 0, 6)])
    dispatched([seg(0, 0, 6)])
    arollSegSubmitResult = () => ({ task_id: 'seg-1' })
    arollTasks.set('seg-1', () => ({ status: 'running', progress: 0, logs: null }))
    postThrowOnce = new Error('bridge exploded') // 超时路径的取消请求自身同步抛错 → 逃逸到外层 catch
    const p = gen.generateArollSegments()
    await advTo(() => !gen.arollSegsBusy.value, 560)
    expect(await p).toBe(false)
    expect(gen.arollSegsBusy.value).toBe(false)
    expect(gen.arollSegFlow.value.phase).toBe('failed')
    expect(gen.arollSegFlow.value.msg).toContain('逐段生成中断：bridge exploded')
    expect(gen.arollSegFlow.value.msg).toContain('已取消服务端任务（已请求取消）')
    expect(arollCancels).toEqual(['seg-1']) // 外层兜底发出的取消
  })
})

describe('A-Roll 段执行时间与超时常量（2026-11-29 用户裁决：每段固定 25 分钟；任务列表显示执行时间）', () => {
  it('窗口=固定 25 分钟（不随段时长缩放）', () => {
    expect(AROLL_SEG_WINDOW_MS).toBe(25 * 60_000)
  })
  it('执行中=now − startedAt 实时值；完成/失败=定格的 elapsedSec；未开跑/无耗时=0', () => {
    expect(arollSegElapsedSec({ phase: 'generating', startedAt: 1_000_000 }, 1_000_000 + 201_400)).toBe(201)
    expect(arollSegElapsedSec({ phase: 'downloading', startedAt: 1_000_000 }, 1_000_000 + 9_000)).toBe(9)
    expect(arollSegElapsedSec({ phase: 'done', startedAt: 1_000_000, elapsedSec: 552 }, 9_999_999_999)).toBe(552) // 完成后不再随 now 变
    expect(arollSegElapsedSec({ phase: 'failed', elapsedSec: 1500 }, 9_999_999_999)).toBe(1500)
    expect(arollSegElapsedSec({ phase: 'generating' }, 5_000_000)).toBe(0) // 排队/刚提交：未起锚
    expect(arollSegElapsedSec({ phase: 'pending' }, 5_000_000)).toBe(0)
    expect(arollSegElapsedSec({ phase: 'submitting', startedAt: 1_000 }, 5_000)).toBe(0) // 仅执行/下载两态走实时钟
    expect(arollSegElapsedSec({ phase: 'done' }, 5_000)).toBe(0) // 服务端已有产物直接取回：无执行耗时不显示
    expect(arollSegElapsedSec({ phase: 'generating', startedAt: 5_000 }, 4_000)).toBe(0) // 时钟回拨不显负数
    expect(arollSegElapsedSec({ phase: 'generating', startedAt: 1_000 }, Number.NaN)).toBe(0) // 秒针未就绪不炸
  })
})

describe('逐镜 AI 生成·客户端失败必取消服务端任务（2026-11-27 用户裁决「不允许客户端已失败而服务端还在烧」；2026-11-29 用户再申诉「失败还不取消不会造成阻塞吗」）', () => {
  function resetGen() {
    posts.length = 0; arollTasks.clear(); arollCancels.length = 0
    postThrowOnce = null; downloadThrow = null; downloadOk = true
  }
  it('状态查询瞬态失败（ECONNRESET）不判失败——退避重试（3s→4.5s→6.75s→10.1s），恢复后照常完成；不取消', async () => {
    resetGen()
    postResult = { task_id: 't-trans' }
    const pollAt: number[] = []
    let calls = 0
    arollTasks.set('t-trans', () => {
      pollAt.push(Date.now())
      calls += 1
      if (calls === 1) return { status: 'running', progress: 0.2 }
      if (calls <= 4) throw new Error('read ECONNRESET') // 宿主 502 → 渲染层桥 call 抛出（1129 实机同形态）
      return { status: 'done', result: { output_url: 'http://srv/v.mp4' } }
    })
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 10 && calls < 2; k++) await vi.advanceTimersByTimeAsync(3000)
    // 查询失败期间：仍「生成中」，状态文案如实显示重试，不判失败、不取消
    expect(gen.stateOf(0, 'gen')?.phase).toBe('generating')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('状态查询失败，正在重试（连续 1 次）')
    for (let k = 0; k < 40 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(true)
    expect(gen.stateOf(0, 'gen')?.phase).toBe('done')
    expect(arollCancels).toEqual([])
    expect(pollAt.slice(1).map((t, i) => t - pollAt[i]!)).toEqual([3000, 4500, 6750, 10125])
  })

  it('查询一直失败到 15 分钟窗口——判超时并取消服务端任务（恰一次，catch 不重复），文案如实标注任务状态未知', async () => {
    resetGen()
    postResult = { task_id: 't-blind' }
    arollTasks.set('t-blind', () => { throw new Error('connect ETIMEDOUT 192.168.111.31:8000') })
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 20 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(60_000)
    expect(await p).toBe(false)
    expect(gen.stateOf(0, 'gen')?.phase).toBe('failed')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('生成超时（15 分钟/镜）')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('次状态查询失败，任务实际状态未知')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('已请求取消')
    expect(arollCancels).toEqual(['t-blind'])
    expect(gen.active(0, 'gen')).toBe(false)
  })

  it('状态查询 4xx（任务确实没了）——即时判失败并补一次取消，文案带取消结果（此前该路径只判失败不取消）', async () => {
    resetGen()
    postResult = { task_id: 't-404' }
    arollTasks.set('t-404', () => { throw new Error('HTTP 404：{"detail":"任务不存在"}') })
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 6 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(false)
    expect(gen.stateOf(0, 'gen')?.msg).toContain('状态查询失败：HTTP 404')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('已取消服务端任务（已请求取消）')
    expect(arollCancels).toEqual(['t-404'])
  })

  it('排队超 24 小时判失败——同样取消服务端任务（此前该路径只判失败不取消，排队任务会一直占着队列）', async () => {
    resetGen()
    postResult = { task_id: 't-queue' }
    arollTasks.set('t-queue', () => ({ status: 'queued', progress: 0, logs: null }))
    const shots = [shot()]
    const gen = makeGen(shots)
    const p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 150 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(await p).toBe(false)
    expect(gen.stateOf(0, 'gen')?.msg).toContain('排队超时')
    expect(gen.stateOf(0, 'gen')?.msg).toContain('已取消服务端任务（已请求取消）')
    expect(arollCancels).toEqual(['t-queue'])
  })

  it('服务端已报失败=已终态——不取消（避免无谓请求）；提交失败无任务号——不取消', async () => {
    resetGen()
    postResult = { task_id: 't-fail' }
    arollTasks.set('t-fail', () => ({ status: 'failed', error_message: '模型资源不可用' }))
    const shots = [shot()]
    const gen = makeGen(shots)
    let p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 10 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(false)
    expect(gen.stateOf(0, 'gen')?.msg).toContain('生成失败：模型资源不可用')
    expect(arollCancels).toEqual([])
    postResult = { error: '服务端错误' }
    p = gen.generate(0, shots[0]!)
    for (let k = 0; k < 6 && gen.active(0, 'gen'); k++) await vi.advanceTimersByTimeAsync(3000)
    expect(await p).toBe(false)
    expect(arollCancels).toEqual([])
  })
})
