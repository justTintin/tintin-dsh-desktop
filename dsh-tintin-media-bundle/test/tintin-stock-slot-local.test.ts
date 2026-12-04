// test/tintin-stock-slot-local.test.ts — stock 轨（在线搜索）产物就地取件编排回归
// （2026-12-05 服务端契约对齐 + 实弹探针：用户报障「第 1 镜在线搜索素材切片失败」根因=
// 客户端按不存在的 JSON 契约调 /material/slice；旧实现还把取件短链直接写进 local。）
// 修正口径：引用绑定（parentId + 区间）→ 按 (父源, 区间) 定名的本地文件在即复用、不在就
// 取件下载覆写；整条素材引用（无区间）→ 从 0 切够该镜用量（0–0 实测只回 0.29s 空片段）；
// 在线下载产物（url + local，无 parentId）→ 文件不在按 url 重下。local 永远是真实本地路径。
import { afterEach, describe, expect, it } from 'vitest'
import { createStockSlotLocalizer } from '../src/composables/copywritingMontage/useStockSlotLocal'

const BASE = 'http://srv:8000'
const STOCK_DIR = 'C:\\cache\\tintin\\montage_cache\\job-1\\stock'
const TOKEN = '/material/slice/file/TOKEN.src|1796404743.sig'

const g = globalThis as unknown as { window?: unknown; tintin?: unknown }
afterEach(() => { delete g.window; delete g.tintin })

interface Call { kind: 'post' | 'download' | 'exists'; args: unknown[] }

function mount(opts: {
  exists?: string[]
  post?: (path: string, body: Record<string, unknown>) => Promise<unknown>
  download?: (url: string, savePath: string) => Promise<unknown>
} = {}): { calls: Call[]; ensure: ReturnType<typeof createStockSlotLocalizer>['ensureStockSlotLocal']; registry: () => string } {
  const calls: Call[] = []
  const exists = new Set(opts.exists ?? [])
  const store = new Map<string, string>()
  g.tintin = {
    server: {
      post: async (path: string, body?: Record<string, unknown>) => {
        calls.push({ kind: 'post', args: [path, body] })
        return opts.post ? opts.post(path, body ?? {}) : { url: TOKEN, expires_at: 1796404743, expires_in: 599, meta: {} }
      },
      downloadResult: async (url: string, savePath: string) => {
        calls.push({ kind: 'download', args: [url, savePath] })
        return opts.download ? opts.download(url, savePath) : savePath
      },
    },
    liveclip: {
      fileExists: async (args: { path: string }) => {
        calls.push({ kind: 'exists', args: [args.path] })
        return { ok: true, exists: exists.has(args.path) }
      },
    },
  }
  g.window = { tintin: g.tintin, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } } }
  const { ensureStockSlotLocal } = createStockSlotLocalizer({
    readCacheDir: async () => 'C:\\cache\\tintin',
    jobId: () => 'job-1',
    toAbsolute: (u) => (/^https?:\/\//i.test(u) ? u : BASE + u),
  })
  return { calls, ensure: ensureStockSlotLocal, registry: () => store.get('dsh.montage.sliceCache.v1') ?? '' }
}

const ref = { parentId: 7925, startS: 9.214, endS: 16.595, url: `${BASE}/material/serve?material_id=7925`, local: '' }

describe('createStockSlotLocalizer — 引用绑定按引用定名取件', () => {
  it('正：文件不在 → POST /material/slice（return_url 恒 true + 毫秒区间）→ downloadResult(绝对短链, 定名本地路径) → 回本地路径并登记 TTL', async () => {
    const { calls, ensure, registry } = mount()
    const local = await ensure(ref, 1, 3)
    expect(local).toBe(`${STOCK_DIR}\\stock_7925_9214-16595.mp4`)
    expect(calls.filter((c) => c.kind === 'post')).toEqual([
      { kind: 'post', args: ['/material/slice', { material_id: 7925, start_ms: 9214, end_ms: 16595, return_url: true }] },
    ])
    expect(calls.filter((c) => c.kind === 'download')).toEqual([
      { kind: 'download', args: [`${BASE}${TOKEN}`, `${STOCK_DIR}\\stock_7925_9214-16595.mp4`] },
    ])
    expect(registry()).toContain('stock_7925_9214-16595.mp4')
  })

  it('复用：定名文件已在 → 零网络（不取件不下载）；slot.local 指向的旧路径不作数', async () => {
    const local0 = `${STOCK_DIR}\\stock_7925_9214-16595.mp4`
    const { calls, ensure } = mount({ exists: [local0] })
    const local = await ensure({ ...ref, local: 'D:\\旧缓存目录\\stock_7925_9214-16595.mp4' }, 1, 3)
    expect(local).toBe(local0)
    expect(calls.some((c) => c.kind === 'post' || c.kind === 'download')).toBe(false)
  })

  it('整条素材引用（无区间）→ 从 0 切够该镜用量；文件名带该区间（用量变了即另切，不误用短片段）', async () => {
    const { calls, ensure } = mount()
    const local = await ensure({ parentId: 7925, url: `${BASE}/material/serve?material_id=7925`, local: '' }, 2, 2)
    expect(local).toBe(`${STOCK_DIR}\\stock_7925_0-2000.mp4`)
    expect(calls.find((c) => c.kind === 'post')?.args[1])
      .toEqual({ material_id: 7925, start_ms: 0, end_ms: 2000, return_url: true })
    const { calls: calls2 } = mount({ exists: [local] })
    // 用量 2s 的文件已在，但本镜要 5s → 定名不同 → 仍取件
    await ensure({ parentId: 7925, url: `${BASE}/material/serve?material_id=7925`, local }, 2, 5)
    expect(calls2.filter((c) => c.kind === 'post')).toHaveLength(1)
  })

  it('失败透传：取件抛错（HTTP 400 文案原样）；下载 null=离线 / {error}=失败 → 带镜号转异常', async () => {
    const m1 = mount({ post: async () => { throw new Error('HTTP 400：{"detail":"material 999999999 不存在"}') } })
    await expect(m1.ensure({ parentId: 999999999, local: '' }, 2, 3)).rejects.toThrow('material 999999999 不存在')

    const m2 = mount({ download: async () => null })
    await expect(m2.ensure(ref, 2, 3)).rejects.toThrow('第 2 镜在线搜索切片下载：服务端不可达（OFFLINE）')

    const m3 = mount({ download: async () => ({ error: 'HTTP 404：Not Found' }) })
    await expect(m3.ensure(ref, 2, 3)).rejects.toThrow('第 2 镜在线搜索切片下载：HTTP 404：Not Found')
  })

  it('缺来源：无 parentId 且无可下载 url → 显式报错，不发请求', async () => {
    const { calls, ensure } = mount()
    await expect(ensure({ url: '', local: '' }, 1, 3)).rejects.toThrow('在线搜索素材缺少可重新取件的来源')
    await expect(ensure(undefined, 1, 3)).rejects.toThrow('在线搜索素材缺少可重新取件的来源')
    expect(calls.filter((c) => c.kind !== 'exists')).toHaveLength(0)
  })
})

describe('createStockSlotLocalizer — 在线下载产物（url + local，无 parentId）', () => {
  it('文件在 → 原样回 local，零网络', async () => {
    const local = `${STOCK_DIR}\\在线素材_x.mp4`
    const { calls, ensure } = mount({ exists: [local] })
    expect(await ensure({ url: 'https://cdn.example/x.mp4', local }, 3, 3)).toBe(local)
    expect(calls.some((c) => c.kind === 'post' || c.kind === 'download')).toBe(false)
  })

  it('文件不在 → 按 url 重新下载回原路径（不报「缺少父源素材 ID」）', async () => {
    const local = `${STOCK_DIR}\\在线素材_x.mp4`
    const { calls, ensure } = mount()
    expect(await ensure({ url: 'https://cdn.example/x.mp4', local }, 3, 3)).toBe(local)
    expect(calls.filter((c) => c.kind === 'download')).toEqual([{ kind: 'download', args: ['https://cdn.example/x.mp4', local] }])
    expect(calls.some((c) => c.kind === 'post')).toBe(false)
  })

  it('重下失败 → 带镜号转异常', async () => {
    const local = `${STOCK_DIR}\\在线素材_x.mp4`
    const { ensure } = mount({ download: async () => ({ error: 'HTTP 403：Forbidden' }) })
    await expect(ensure({ url: 'https://cdn.example/x.mp4', local }, 3, 3)).rejects.toThrow('第 3 镜在线素材下载：HTTP 403：Forbidden')
  })
})
