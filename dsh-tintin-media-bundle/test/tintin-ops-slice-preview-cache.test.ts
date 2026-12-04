// test/tintin-ops-slice-preview-cache.test.ts — 运营分镜·素材候选镜头预览取件缓存回归
// （2026-12-05 服务端契约对齐：POST /material/slice 回签名短链（≈600s 有效）而非文件；
// 预览缓存须过期感知，且命中时回的必须是绝对 URL——自审抓到实现把相对路径存进缓存、
// 命中直接返回，第二次预览拿到相对地址打不开。）
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useOpsStoryboard, type MaterialHit } from '../src/composables/useOpsStoryboard'
import { invalidateServerBase } from '../src/utils/serverBaseRefresh'

const TOKEN = '/material/slice/file/TOKEN.src|1796404743.sig'
const ABS = `http://srv:8000${TOKEN}`
const g = globalThis as unknown as { window?: unknown }

const hit = (over: Partial<MaterialHit> = {}): MaterialHit =>
  ({ id: '7925', name: 'a.mp4', path: '/x/a.mp4', hash: 'h', score: 0.9, parentId: 7925, shotId: null, startS: 9.2, endS: 16.6, ...over })

afterEach(() => { delete g.window; vi.useRealTimers() })

/** 实例化真实 composable（无组件实例：onMounted 不执行），经 searchMaterials 触发
 *  ensureServerUrl（真实调用序同此：先检索后预览）把 serverUrl 解析出来 */
async function mount(respond: (body: Record<string, unknown>) => unknown): Promise<{ sb: ReturnType<typeof useOpsStoryboard>; posts: unknown[]; scope: ReturnType<typeof effectScope> }> {
  const posts: unknown[] = []
  g.window = {
    tintin: {
      server: {
        post: async (path: string, body?: Record<string, unknown>) => {
          if (path !== '/material/slice') return { results: [] }
          posts.push(body)
          return respond(body ?? {})
        },
        get: async () => ({}),
      },
      env: { serverPing: async () => ({ url: 'http://srv:8000' }) },
    },
  }
  const scope = effectScope()
  const sb = scope.run(() => useOpsStoryboard())!
  sb.shots.value.push({ index: 1, visual: '实验室走廊', audio: '', duration: 3 } as never)
  await sb.searchMaterials()
  await new Promise((r) => setTimeout(r, 0))
  return { sb, posts, scope }
}

const ok = (extra: Record<string, unknown> = {}) => ({ url: TOKEN, expires_at: Math.round(Date.now() / 1000) + 599, expires_in: 599, meta: {}, ...extra })

describe('useOpsStoryboard.requestSlicePreview — 取件短链缓存', () => {
  it('正：首取 POST 体带 return_url + 紧裁剪（preview 口径），回绝对 URL', async () => {
    const { sb, posts } = await mount(() => ok())
    expect(await sb.requestSlicePreview(hit())).toBe(ABS)
    expect(posts).toEqual([{ material_id: 7925, start_ms: 9200, end_ms: 16600, handle_s: 0, format: 'mp4', return_url: true }])
  })

  it('回归：有效期内二次预览命中缓存——回的仍是绝对 URL，且不再 POST', async () => {
    const { sb, posts } = await mount(() => ok())
    await sb.requestSlicePreview(hit())
    expect(await sb.requestSlicePreview(hit())).toBe(ABS)
    expect(posts).toHaveLength(1)
  })

  it('过期：短链过期后视为未命中，重新取件', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }) // 只假时钟：挂载里的真实 setTimeout 照常跑
    vi.setSystemTime(1796404743000)
    const { sb, posts } = await mount(() => ok())
    await sb.requestSlicePreview(hit())
    vi.setSystemTime(1796404743000 + 570_000) // 剩 29s < 安全余量 30s → 已过期
    expect(await sb.requestSlicePreview(hit())).toBe(ABS)
    expect(posts).toHaveLength(2)
  })

  it('剩余时长未知（响应无 expires_*）→ 不缓存，每次重新取件', async () => {
    const { sb, posts } = await mount(() => ({ url: TOKEN }))
    await sb.requestSlicePreview(hit())
    await sb.requestSlicePreview(hit())
    expect(posts).toHaveLength(2)
  })

  it('失败：响应无产物地址 / 请求抛错 → 回空串且缓存失败（不重复 POST）；二进制字节数组不算产物', async () => {
    const m1 = await mount(() => ({ type: 'Buffer', data: [0, 0, 0, 32] }))
    expect(await m1.sb.requestSlicePreview(hit())).toBe('')
    expect(await m1.sb.requestSlicePreview(hit())).toBe('')
    expect(m1.posts).toHaveLength(1)
    const m2 = await mount(() => { throw new Error('HTTP 400：{"detail":"裁切范围为空"}') })
    expect(await m2.sb.requestSlicePreview(hit())).toBe('')
    expect(await m2.sb.requestSlicePreview(hit())).toBe('')
    expect(m2.posts).toHaveLength(1)
  })

  it('非镜头项（无裁切范围）→ 空串，不发请求（调用方回退整条预览）', async () => {
    const { sb, posts } = await mount(() => ok())
    expect(await sb.requestSlicePreview(hit({ parentId: undefined, startS: undefined, endS: undefined }))).toBe('')
    expect(posts).toHaveLength(0)
  })

  it('基址失效广播（2026-12-01 裁决）：清切片缓存与基址——下次预览重新取件且仍回绝对 URL', async () => {
    const { sb, posts } = await mount(() => ok())
    await sb.requestSlicePreview(hit())
    invalidateServerBase()
    expect(await sb.requestSlicePreview(hit())).toBe(ABS)
    expect(posts).toHaveLength(2)
  })
})
