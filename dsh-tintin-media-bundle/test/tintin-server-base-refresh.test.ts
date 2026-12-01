// test/tintin-server-base-refresh.test.ts — 服务端基址缓存失效广播回归（2026-12-01
// 用户裁决：保存服务设置后本面调用立即改用新地址——广播让页面内缓存的基址清零，
// 下次使用重新经 env:serverPing 分面取址）。
// 覆盖：订阅/退订/异常隔离 + 文案智剪共享运行时（createMontageSharedRuntime）缓存
// 命中与广播后重取。
import { afterEach, describe, expect, it } from 'vitest'
import { invalidateServerBase, onServerBaseInvalidated } from '../src/utils/serverBaseRefresh'
import { createMontageSharedRuntime } from '../src/composables/copywritingMontage/context'

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

describe('serverBaseRefresh 广播语义', () => {
  it('订阅者收到广播；退订后不再收到', () => {
    let hits = 0
    const off = onServerBaseInvalidated(() => { hits++ })
    invalidateServerBase()
    expect(hits).toBe(1)
    off()
    invalidateServerBase()
    expect(hits).toBe(1)
  })

  it('单个订阅抛错不阻断其余订阅', () => {
    let hits = 0
    const off1 = onServerBaseInvalidated(() => { throw new Error('boom') })
    const off2 = onServerBaseInvalidated(() => { hits++ })
    invalidateServerBase()
    expect(hits).toBe(1)
    off1()
    off2()
  })
})

describe('createMontageSharedRuntime：基址缓存随广播失效', () => {
  it('首次取址后命中缓存；广播后重新 serverPing 取新地址', async () => {
    let base = 'http://192.168.111.31:8000'
    ;(globalThis as { window?: unknown }).window = {
      tintin: { env: { serverPing: async () => ({ url: base }) } },
    }
    const runtime = createMontageSharedRuntime()
    expect(await runtime.ensureServerUrl()).toBe('http://192.168.111.31:8000')
    base = 'http://192.168.111.32:8000'
    expect(await runtime.ensureServerUrl()).toBe('http://192.168.111.31:8000') // 命中缓存
    invalidateServerBase()
    expect(await runtime.ensureServerUrl()).toBe('http://192.168.111.32:8000') // 广播后重取
    expect(runtime.toAbsolute('/output/a.mp4')).toBe('http://192.168.111.32:8000/output/a.mp4')
  })
})
