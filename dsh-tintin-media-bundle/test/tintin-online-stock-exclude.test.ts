// test/tintin-online-stock-exclude.test.ts — 逐镜在线素材去重 exclude_ids 回归
// （2026-12-06 用户报障「一个视频里同一素材+同时间范围多次使用」+ 服务端 347 契约：
//  stock_search 增 exclude_ids（≤200，命中整条剔除、全源剔光 502「无可用在线源」）、
//  query maxLength=100（超长 422）。本文件钉死客户端三处适配：
//  ①query 截断 ②exclude_ids 透传（去重+上限）③候选耗尽=业务态而非抛错。）
import { afterEach, describe, expect, it } from 'vitest'
import { collectOnlineIds, ONLINE_STOCK_EXCLUDE_MAX, ONLINE_STOCK_QUERY_MAX, searchOnlineStock } from '../src/composables/useOnlineStock'
import { useOnlineStockPicker } from '../src/composables/useOnlineStockPicker'

const g = globalThis as unknown as { window?: unknown }
afterEach(() => { delete g.window })

interface Posted { path: string; body: Record<string, unknown> }

function mount(post: (path: string, body: Record<string, unknown>) => unknown): { posted: Posted[] } {
  const posted: Posted[] = []
  g.window = {
    tintin: {
      server: {
        post: async (path: string, body?: Record<string, unknown>) => {
          posted.push({ path, body: body ?? {} })
          return post(path, body ?? {})
        },
      },
    },
  }
  return { posted }
}

describe('searchOnlineStock 服务端契约收口', () => {
  it('query 超长截断到 100（服务端 maxLength=100，超长 422）', async () => {
    const { posted } = mount(() => ({ items: [], page: 1 }))
    const longQuery = '画面'.repeat(200) // 400 字
    await searchOnlineStock(longQuery, 'video', 1)
    expect(posted[0]?.body.query).toHaveLength(ONLINE_STOCK_QUERY_MAX)
    expect(String(posted[0]?.body.query)).toBe(longQuery.slice(0, ONLINE_STOCK_QUERY_MAX))
  })

  it('exclude_ids 透传、去重并按服务端上限 200 截断', async () => {
    const { posted } = mount(() => ({ items: [], page: 1 }))
    const ids = ['px_1', 'px_1', 'px_2', ...Array.from({ length: ONLINE_STOCK_EXCLUDE_MAX + 20 }, (_, i) => `px_${i}`)]
    await searchOnlineStock('红色蓝牙音箱', 'video', 1, undefined, ids)
    const sent = posted[0]?.body.exclude_ids as string[]
    expect(posted[0]?.body.exclude_ids).toBeDefined()
    expect(sent).toHaveLength(ONLINE_STOCK_EXCLUDE_MAX)
    expect(sent[0]).toBe('px_1')
    expect(sent[1]).toBe('px_2')
    expect(new Set(sent).size).toBe(sent.length)
  })

  it('不传 exclude 时发送空数组（服务端语义=行为零变化）', async () => {
    const { posted } = mount(() => ({ items: [{ id: 'px_9', url: 'https://x/v.mp4' }], page: 1 }))
    const out = await searchOnlineStock('音箱', 'video', 1)
    expect(posted[0]?.body.exclude_ids).toEqual([])
    expect(out.items).toHaveLength(1)
    expect(out.exhausted).toBeUndefined()
  })

  it('服务端「无可用在线源」→ exhausted 业务态而非抛错（error 字段包裹形态）', async () => {
    const { posted } = mount(() => ({ error: '视频无可用在线源：未配置 Pexels/Pixabay key' }))
    const out = await searchOnlineStock('音箱', 'video', 1, undefined, ['px_1', 'px_2'])
    expect(posted[0]?.body.exclude_ids).toEqual(['px_1', 'px_2'])
    expect(out.items).toEqual([])
    expect(out.exhausted).toBe(true)
  })

  it('其它错误仍抛出（不吞真故障）', async () => {
    mount(() => ({ error: '服务端内部错误' }))
    await expect(searchOnlineStock('音箱', 'video', 1)).rejects.toThrow('服务端内部错误')
  })
})

describe('collectOnlineIds（已绑定在线素材收集）', () => {
  it('跨镜头收集 stock 轨 onlineId：去重、跳过空值、按服务端上限截断', () => {
    const slotsList = [
      { stock: { url: 'https://a', local: 'C:\\a.mp4', onlineId: 'px_1' } },
      { stock: { url: 'https://b', local: 'C:\\b.mp4', onlineId: 'px_2' } },
      { stock: { url: 'https://a', local: 'C:\\a2.mp4', onlineId: 'px_1' } }, // 重复
      { stock: { url: 'https://c', local: 'C:\\c.mp4' } }, // 无 onlineId（本地引用绑定）
      undefined,
      { stock: { url: '', local: '', onlineId: '  ' } }, // 空白 id
    ]
    expect(collectOnlineIds(slotsList)).toEqual(['px_1', 'px_2'])
  })

  it('超过服务端 200 上限时保留先出现的', () => {
    const slotsList = Array.from({ length: ONLINE_STOCK_EXCLUDE_MAX + 30 }, (_, i) => ({
      stock: { url: `https://x/${String(i)}`, local: `C:\\${String(i)}.mp4`, onlineId: `px_${String(i)}` },
    }))
    const ids = collectOnlineIds(slotsList)
    expect(ids).toHaveLength(ONLINE_STOCK_EXCLUDE_MAX)
    expect(ids[0]).toBe('px_0')
  })
})

describe('picker 候选耗尽业务态', () => {
  it('exhausted → 友好文案而非原始错误', async () => {
    mount(() => ({ error: '视频无可用在线源：未配置 Pexels/Pixabay key' }))
    const picker = useOnlineStockPicker()
    picker.oKw.value = '红色蓝牙音箱'
    await picker.runOnline(1)
    expect(picker.oItems.value).toEqual([])
    expect(picker.oError.value).toContain('在线候选已全部被其它镜头使用')
    expect(picker.oError.value).not.toContain('Pexels')
  })

  it('excludeIds getter 在每次搜索时求值并透传', async () => {
    const { posted } = mount(() => ({ items: [], page: 1 }))
    let bound = ['px_1']
    const picker = useOnlineStockPicker({ excludeIds: () => bound })
    picker.oKw.value = '音箱'
    await picker.runOnline(1)
    bound = ['px_1', 'px_2']
    await picker.runOnline(2)
    expect(posted[0]?.body.exclude_ids).toEqual(['px_1'])
    expect(posted[1]?.body.exclude_ids).toEqual(['px_1', 'px_2'])
  })
})
