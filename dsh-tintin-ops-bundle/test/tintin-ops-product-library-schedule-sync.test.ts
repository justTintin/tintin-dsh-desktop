// test/tintin-ops-product-library-schedule-sync.test.ts — 六视图兜底开关 ↔ 服务端定时配置双向同步
// 依据（铁律 12）：①2026-12-06 用户裁决（勾选框与服务端 schedule 持久配置同步，
// 此前勾选框是纯客户端单次参数，服务端定时任务/views feeder 两端互不知晓）；
// ③契约=api-contract.generated.ts ScheduleBody（PUT 权威字段名）+ ViewsAssembleIn
// 缺省口径（allow_web=false、allow_ai=true）。GET 响应 schema=unknown 且 2026-12-06
// spike 未实测 → 容错解析（顶层/config/schedule 嵌套），读不出=拒绝写不盲 PUT。
import { afterEach, describe, expect, it } from 'vitest'
import { useOpsProductLibrary } from '../src/composables/useOpsProductLibrary'
import {
  buildSchedulePutBody,
  extractScheduleConfig,
  scheduleBool,
  scheduleFallbackFlags,
} from '../src/composables/opsProductLibraryLogic'

/* ── 纯函数（无桥依赖） ─────────────────────────────────────────── */

describe('extractScheduleConfig（GET 响应形状未实测，容错提取）', () => {
  const full = { enabled: true, time: '12:00', views_allow_web: true, views_allow_ai: false }

  it('顶层含 ScheduleBody 字段 → 直接返回顶层', () => {
    expect(extractScheduleConfig(full)).toBe(full)
  })
  it('嵌套 {config:{…}} / {schedule:{…}} 形状 → 返回嵌套对象', () => {
    const nested = { config: full, last_sync: 'x' }
    expect(extractScheduleConfig(nested)).toBe(full)
    const nested2 = { schedule: full, status: 'y' }
    expect(extractScheduleConfig(nested2)).toBe(full)
  })
  it('无任何已知字段 / 非对象 / null → null（读不出=拒绝写）', () => {
    expect(extractScheduleConfig({ foo: 1 })).toBeNull()
    expect(extractScheduleConfig({ config: { foo: 1 } })).toBeNull()
    expect(extractScheduleConfig([1, 2])).toBeNull()
    expect(extractScheduleConfig(null)).toBeNull()
    expect(extractScheduleConfig('x')).toBeNull()
  })
})

describe('scheduleFallbackFlags（回显：上报字段用服务端值，未上报回落缺省口径）', () => {
  it('两字段均上报 → 服务端值 + synced=true', () => {
    expect(scheduleFallbackFlags({ views_allow_web: true, views_allow_ai: false }))
      .toEqual({ web: true, ai: false, synced: true })
  })
  it('均未上报 → 缺省口径 web=false、ai=true（ViewsAssembleIn 契约缺省）+ synced=false', () => {
    expect(scheduleFallbackFlags({ enabled: true })).toEqual({ web: false, ai: true, synced: false })
    expect(scheduleFallbackFlags(null)).toEqual({ web: false, ai: true, synced: false })
  })
  it('部分上报 → 上报的字段用服务端值，另一个回落缺省，synced=true', () => {
    expect(scheduleFallbackFlags({ views_allow_ai: false }))
      .toEqual({ web: false, ai: false, synced: true })
  })
  it('非 boolean 值（null/字符串）按未上报处理，不静默转义', () => {
    expect(scheduleBool(null)).toBeNull()
    expect(scheduleBool('true')).toBeNull()
  })
})

describe('buildSchedulePutBody（GET→合并→PUT：只回写读到的字段+受管开关）', () => {
  it('保留 GET 上报的 ScheduleBody 字段原值，受管两键取新值', () => {
    const cfg = { enabled: true, time: '09:30', sync: false, mine: true, views: true, views_feeder: false, views_allow_web: true, views_allow_ai: true }
    expect(buildSchedulePutBody(cfg, false, true)).toEqual({
      enabled: true, time: '09:30', sync: false, mine: true, views: true, views_feeder: false,
      views_allow_web: false, views_allow_ai: true,
    })
  })
  it('未知字段不带（契约外键不发，避免 422/静默丢弃歧义）；未上报键不带（全量替换语义未知，少发优于多发）', () => {
    expect(buildSchedulePutBody({ enabled: true, extra: 'x' }, true, true))
      .toEqual({ enabled: true, views_allow_web: true, views_allow_ai: true })
    expect(buildSchedulePutBody(null, true, false))
      .toEqual({ views_allow_web: true, views_allow_ai: false })
  })
})

/* ── composable HTTP 编排（桥桩记录调用） ───────────────────────── */

interface RecordedCall {
  kind: 'GET' | 'PUT'
  path: string
  body?: unknown
}

let calls: RecordedCall[] = []
let scheduleGet: unknown = {}
let getShouldFail = false
let putShouldFail = false

/** 桥桩：window.tintin.server 只需 get/put（配置同步不触及其它面） */
function installBridge(): void {
  calls = []
  getShouldFail = false
  putShouldFail = false
  scheduleGet = {
    enabled: true, time: '12:00', sync: true, mine: true,
    views: true, views_feeder: false, views_allow_web: false, views_allow_ai: true,
  }
  ;(globalThis as unknown as { window: unknown }).window = {
    tintin: {
      server: {
        get: async (path: string) => {
          calls.push({ kind: 'GET', path })
          if (getShouldFail) throw new Error('无法连接服务端')
          return path === '/api/product-library/schedule' ? scheduleGet : {}
        },
        put: async (path: string, body?: unknown) => {
          calls.push({ kind: 'PUT', path, body })
          if (putShouldFail) throw new Error('保存失败')
          return {}
        },
      },
    },
  }
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('loadSixFallbackConfig（挂载回显）', () => {
  it('服务端上报兜底字段 → 回显服务端值 + synced + 状态行同步文案', async () => {
    installBridge()
    scheduleGet = { enabled: true, time: '12:00', views_allow_web: true, views_allow_ai: false }
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    expect(P.allowWeb.value).toBe(true)
    expect(P.allowAi.value).toBe(false)
    expect(P.sixCfgSynced.value).toBe(true)
    expect(P.sixCfgStatus.value).toContain('已同步服务端定时配置')
    expect(P.sixCfgStatus.value).toContain('网络搜图=开')
    expect(P.sixCfgStatus.value).toContain('AI 生成=关')
  })

  it('嵌套 {config:{…}} 形状同样可读（GET 形状未实测的容错）', async () => {
    installBridge()
    scheduleGet = { config: { views_allow_web: true, views_allow_ai: true }, last_sync: 'x' }
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    expect(P.allowWeb.value).toBe(true)
    expect(P.allowAi.value).toBe(true)
    expect(P.sixCfgSynced.value).toBe(true)
  })

  it('服务端未上报兜底字段 → 按缺省口径回显 + synced=false + 状态行明示（非静默兜底）', async () => {
    installBridge()
    scheduleGet = { enabled: true, time: '12:00' }
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    expect(P.allowWeb.value).toBe(false)
    expect(P.allowAi.value).toBe(true)
    expect(P.sixCfgSynced.value).toBe(false)
    expect(P.sixCfgStatus.value).toContain('未上报')
    expect(P.sixCfgStatus.value).toContain('缺省口径')
  })

  it('GET 失败 → 不改勾选框本地值，状态行报错', async () => {
    installBridge()
    getShouldFail = true
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    expect(P.allowWeb.value).toBe(false)
    expect(P.allowAi.value).toBe(true)
    expect(P.sixCfgStatus.value).toContain('读取失败')
    expect(P.sixCfgStatus.value).toContain('保持本地值')
  })
})

describe('saveSixFallbackConfig（勾选即保存：GET→合并→PUT）', () => {
  it('合并保存：PUT 体带 GET 读到的字段原值 + 两个受管开关新值', async () => {
    installBridge()
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    P.allowWeb.value = true // 用户勾上网络搜图兜底

    await P.saveSixFallbackConfig()

    const put = calls.find((c) => c.kind === 'PUT')
    expect(put?.path).toBe('/api/product-library/schedule')
    expect(put?.body).toEqual({
      enabled: true, time: '12:00', sync: true, mine: true, views: true, views_feeder: false,
      views_allow_web: true, views_allow_ai: true,
    })
    expect(P.sixCfgStatus.value).toContain('已保存到服务端定时配置')
    expect(P.sixCfgSaving.value).toBe(false)
  })

  it('保存前 GET 失败 → 不 PUT、勾选框回滚到最近确认值、状态行报错', async () => {
    installBridge()
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig() // lastGood = {web:false, ai:true}
    P.allowWeb.value = true
    getShouldFail = true

    await P.saveSixFallbackConfig()

    expect(calls.some((c) => c.kind === 'PUT')).toBe(false)
    expect(P.allowWeb.value).toBe(false) // 回滚
    expect(P.allowAi.value).toBe(true)
    expect(P.sixCfgStatus.value).toContain('保存失败')
    expect(P.sixCfgStatus.value).toContain('回滚')
  })

  it('GET 成功但形状读不出配置 → 拒绝盲写（不 PUT）、回滚（铁律 2：缺失即显式报错）', async () => {
    installBridge()
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    P.allowAi.value = false
    scheduleGet = { foo: 'unrecognized-shape' }

    await P.saveSixFallbackConfig()

    expect(calls.some((c) => c.kind === 'PUT')).toBe(false)
    expect(P.allowAi.value).toBe(true) // 回滚
    expect(P.sixCfgStatus.value).toContain('拒绝盲写')
  })

  it('PUT 失败 → 回滚勾选框、状态行报错', async () => {
    installBridge()
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    P.allowAi.value = false
    putShouldFail = true

    await P.saveSixFallbackConfig()

    expect(P.allowAi.value).toBe(true) // 回滚
    expect(P.allowWeb.value).toBe(false)
    expect(P.sixCfgStatus.value).toContain('保存失败')
  })

  it('保存中重复触发被守卫拦截', async () => {
    installBridge()
    const P = useOpsProductLibrary()
    await P.loadSixFallbackConfig()
    // 六配置保存无轮询，这里只验证重入守卫标志位生效路径
    expect(P.sixCfgSaving.value).toBe(false)
    P.allowWeb.value = true
    const first = P.saveSixFallbackConfig()
    const second = P.saveSixFallbackConfig()
    await Promise.all([first, second])
    expect(calls.filter((c) => c.kind === 'PUT').length).toBe(1)
  })
})
