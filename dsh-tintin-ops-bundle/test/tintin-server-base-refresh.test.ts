// test/tintin-server-base-refresh.test.ts — 服务端基址缓存失效广播回归（2026-12-01
// 用户裁决：保存服务设置后本面调用立即改用新地址）。运营包与媒体包同款模块字节副本，
// 本测试随副本各持一份（serverSettingsLogic 先例），语义保持一致。
import { describe, expect, it } from 'vitest'
import { invalidateServerBase, onServerBaseInvalidated } from '../src/utils/serverBaseRefresh'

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
