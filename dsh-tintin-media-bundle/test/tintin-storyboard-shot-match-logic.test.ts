// test/tintin-storyboard-shot-match-logic.test.ts — 镜头级匹配纯逻辑（客户端镜头级
// 素材检索接入 · 设计文档 §6.1/§8/§9.1）。钉死：query 清洗、响应容错解析、候选扩展
// start_s/end_s、slice 秒→毫秒、material_slice 往返（toServerShot/normalizeShot）。
// 先红后绿（IRON-04）；跨模块契约补正向+边界（IRON-10）。
import { describe, expect, it } from 'vitest'
import {
  buildShotQuery,
  buildSliceBody,
  buildSliceTaskBody,
  extractTaskId,
  extractSliceFile,
  isTaskFinished,
  sliceTempName,
  parseShotsStatus,
  mapShotHits,
  mapBatchShotHits,
  toCandidate,
  toBatchShots,
} from '../src/composables/storyboardShotMatchLogic'
import { normalizeShot, toServerShot } from '../src/composables/opsStoryboardLogic'

describe('buildShotQuery（§6.1：raw visual 清洗，≤120 字，空回退 audio/name）', () => {
  it('取 visual 并去生成风格尾缀、压缩空白', () => {
    const q = buildShotQuery({ visual: '手指在平板上滑动，特写 8K 电影感 光影渲染' })
    expect(q).toContain('手指在平板上滑动')
    expect(q).not.toMatch(/8K|电影感|光影|渲染/)
  })
  it('visual 空回退 audio，再空回退 name', () => {
    expect(buildShotQuery({ visual: '   ', audio: '产品外观展示' })).toBe('产品外观展示')
    expect(buildShotQuery({ visual: '', audio: '', name: '镜头三' })).toBe('镜头三')
  })
  it('截断到 120 字', () => {
    const q = buildShotQuery({ visual: '画'.repeat(200) })
    expect([...q].length).toBeLessThanOrEqual(120)
  })
  it('全空返回空串', () => {
    expect(buildShotQuery({})).toBe('')
  })
})

describe('mapShotHits（§8 响应容错解析）', () => {
  it('解析 {results:[{parent_id,start_s,end_s,score,thumb_url,filename,reason}]}', () => {
    const hits = mapShotHits({
      results: [
        { parent_id: 456, shot_id: 123, start_s: 12, end_s: 16.5, score: 0.87, thumb_url: '/material/shot_thumb/123', filename: 'a.mp4', reason: '特写/手/平板' },
      ],
      engine: 'wemm-shot',
    })
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ shotId: 123, parentId: 456, startS: 12, endS: 16.5, score: 0.87 })
    expect(hits[0].thumbUrl).toBe('/material/shot_thumb/123')
  })
  it('兼容裸数组与 {items}', () => {
    expect(mapShotHits([{ parent_id: 1, start_s: 0, end_s: 3 }])).toHaveLength(1)
    expect(mapShotHits({ items: [{ parent_id: 2 }] })).toHaveLength(1)
  })
  it('空/非法输入 → []（不抛）', () => {
    expect(mapShotHits(null)).toEqual([])
    expect(mapShotHits({ results: [] })).toEqual([])
    expect(mapShotHits('bad')).toEqual([])
  })
  it('缺 parent_id 的条目丢弃；end 缺省用 start', () => {
    const hits = mapShotHits({ results: [{ start_s: 5, score: 0.5 }, { parent_id: 9 }] })
    expect(hits).toHaveLength(1)
    expect(hits[0].parentId).toBe(9)
  })
})

// ── §8 引擎名/备注解析（纯客户端，不依赖实测；响应级 engine 回退逐条）──
describe('mapShotHits / mapBatchShotHits 解析 engine/note（§8）', () => {
  it('逐条 engine/note 直接解析', () => {
    const hits = mapShotHits({ results: [{ parent_id: 1, start_s: 0, end_s: 3, engine: 'qwen3-vl', note: '按运动命中' }] })
    expect(hits[0].engine).toBe('qwen3-vl')
    expect(hits[0].note).toBe('按运动命中')
  })
  it('逐条缺 engine → 响应级 engine 回退；两者都缺 → 空串', () => {
    const fb = mapShotHits({ engine: 'clip-vit', results: [{ parent_id: 1, start_s: 0, end_s: 3 }] })
    expect(fb[0].engine).toBe('clip-vit')
    expect(fb[0].note).toBe('')
    const none = mapShotHits({ results: [{ parent_id: 1, start_s: 0, end_s: 3 }] })
    expect(none[0].engine).toBe('')
  })
  it('逐条 engine 优先于响应级', () => {
    const hits = mapShotHits({ engine: 'resp', results: [{ parent_id: 1, engine: 'item' }] })
    expect(hits[0].engine).toBe('item')
  })
  it('批量：组级 engine 回退命中项，并兼容响应级 engine', () => {
    const g = mapBatchShotHits({ engine: 'resp', results: [{ parent_id: 7, engine: 'grp', results: [{ start_s: 1, end_s: 2 }] }] })
    expect(g[0].parentId).toBe(7)
    expect(g[0].engine).toBe('grp')
    const gResp = mapBatchShotHits({ engine: 'resp', results: [{ parent_id: 7, results: [{ start_s: 1, end_s: 2 }] }] })
    expect(gResp[0].engine).toBe('resp')
    const g2 = mapBatchShotHits({ results: [{ parent_id: 8, hits: [{ start_s: 0, end_s: 1, note: 'n' }] }] })
    expect(g2[0].parentId).toBe(8)
    expect(g2[0].note).toBe('n')
  })
})

describe('toCandidate / buildSliceBody（§9.1 候选扩展 + §7 slice 秒→毫秒）', () => {
  const hit = { shotId: 123, parentId: 456, startS: 12, endS: 16.5, score: 0.87, thumbUrl: '/material/shot_thumb/123', filename: 'a.mp4', reason: 'x', materialId: null }
  it('候选保留既有字段并追加 start_s/end_s', () => {
    const c = toCandidate(hit, 1)
    expect(c).toMatchObject({ source: 'material://456', type: 'video', provider: 'local', rank: 1, match_score: 0.87, thumb: '/material/shot_thumb/123', start_s: 12, end_s: 16.5 })
  })
  it('slice 优先 shot_id；秒转毫秒', () => {
    expect(buildSliceBody(hit)).toEqual({ shot_id: 123, start_ms: 12000, end_ms: 16500 })
  })
  it('无 shot_id 回落 material_id(=parent) + 毫秒', () => {
    const h = { ...hit, shotId: null }
    expect(buildSliceBody(h, { format: 'mp4' })).toEqual({ material_id: 456, start_ms: 12000, end_ms: 16500, format: 'mp4' })
  })
  it('preview 模式：紧裁剪 handle_s=0 + 默认 mp4（§B-28）', () => {
    expect(buildSliceBody(hit, { preview: true })).toEqual({ shot_id: 123, start_ms: 12000, end_ms: 16500, handle_s: 0, format: 'mp4' })
    // 显式 handleS 覆盖 preview 默认 0
    expect(buildSliceBody(hit, { preview: true, handleS: 1 })).toMatchObject({ handle_s: 1 })
  })
})

describe('material_slice / material_candidates 往返（toServerShot ↔ normalizeShot）', () => {
  it('toServerShot 透传 material_slice 与 material_candidates', () => {
    const base = normalizeShot({ index: 1, visual: 'v' }, 1)
    const shot = { ...base, material_id: 456, material_slice: { start_s: 12, end_s: 16.5 }, material_candidates: [{ source: 'material://456', rank: 1, start_s: 12, end_s: 16.5 }] }
    const srv = toServerShot(shot)
    expect(srv.material_slice).toEqual({ start_s: 12, end_s: 16.5 })
    expect(Array.isArray(srv.material_candidates)).toBe(true)
  })
  it('normalizeShot 从服务端响应恢复 material_slice/candidates', () => {
    const s = normalizeShot({ index: 1, material_id: 456, material_slice: { start_s: 12, end_s: 16.5 }, material_candidates: [{ rank: 1, start_s: 12, end_s: 16.5 }] }, 1)
    expect(s.material_slice).toEqual({ start_s: 12, end_s: 16.5 })
    expect(s.material_candidates).toHaveLength(1)
  })
  it('整条素材回退：无 slice 时 material_slice 归一为 null 且 toServerShot 不带 candidates', () => {
    const s = normalizeShot({ index: 1, material_id: 456 }, 1)
    expect(s.material_slice).toBeNull()
    const srv = toServerShot(s)
    expect(srv.material_slice).toBeNull()
    expect(srv.material_candidates).toBeUndefined()
  })
})

// ── D-landing 临时文件入轨（§7.2/§7.3：/material/slice/task 队列 m_ 任务，不入素材库）──
describe('slice/task 任务体与结果解析（§D 命中片段渲染）', () => {
  const hit = { shotId: 123, parentId: 456, startS: 12, endS: 16.5, score: 0.87, thumbUrl: '', filename: 'a.mp4', reason: '', materialId: null }
  it('buildSliceTaskBody 复用 slice 口径（秒→毫秒），可带 queue/format', () => {
    expect(buildSliceTaskBody(hit)).toEqual({ shot_id: 123, start_ms: 12000, end_ms: 16500 })
    expect(buildSliceTaskBody({ ...hit, shotId: null }, { format: 'mp4' })).toEqual({ material_id: 456, start_ms: 12000, end_ms: 16500, format: 'mp4' })
  })
  it('extractTaskId：兼容 task_id/id/job_id/data 包裹；无 → 空串', () => {
    expect(extractTaskId({ task_id: 'm_123' })).toBe('m_123')
    expect(extractTaskId({ data: { id: 'm_9' } })).toBe('m_9')
    expect(extractTaskId({ job_id: 7 })).toBe('7')
    expect(extractTaskId(null)).toBe('')
    expect(extractTaskId({})).toBe('')
  })
  it('isTaskFinished：status 完成态/progress=100/已带结果文件均算完成', () => {
    expect(isTaskFinished({ status: 'done' })).toBe(true)
    expect(isTaskFinished({ status: 'SUCCESS' })).toBe(true)
    expect(isTaskFinished({ progress: 100 })).toBe(true)
    expect(isTaskFinished({ file_url: '/x/y.mp4' })).toBe(true)
    expect(isTaskFinished({ status: 'pending', progress: 30 })).toBe(false)
    expect(isTaskFinished(null)).toBe(false)
  })
  it('extractSliceFile：兼容 file_url/result.url/output/path/data.file；无 → 空串', () => {
    expect(extractSliceFile({ file_url: '/material/serve?f=1' })).toBe('/material/serve?f=1')
    expect(extractSliceFile({ result: { url: '/a.mp4' } })).toBe('/a.mp4')
    expect(extractSliceFile({ data: { output: '/b.mp4' } })).toBe('/b.mp4')
    expect(extractSliceFile({ status: 'done' })).toBe('')
    expect(extractSliceFile(null)).toBe('')
  })
  it('sliceTempName：稳定文件名（含 idx），扩展名归一 .mp4，非法字符剔除', () => {
    expect(sliceTempName(3, 'a/b:c.mp4')).toBe('slice_3_a_b_c.mp4')
    expect(sliceTempName(1, '')).toBe('slice_1_clip.mp4')
  })
})

// ── §C 接入前置核验④：索引未灌满探测（/material/shots/status）──
describe('parseShotsStatus（shots/status 容错探测）', () => {
  it('正：enabled=true + total_shots 读取；data 包裹兼容', () => {
    expect(parseShotsStatus({ enabled: true, total_shots: 1280 })).toMatchObject({ enabled: true, totalShots: 1280, probed: true })
    expect(parseShotsStatus({ data: { enabled: true, indexed: 500 } })).toMatchObject({ enabled: true, totalShots: 500, probed: true })
  })
  it('边界：enabled 缺省用 total_shots>0 推断；索引为空 enabled=false', () => {
    expect(parseShotsStatus({ total_shots: 42 })).toMatchObject({ enabled: true, totalShots: 42, probed: true })
    expect(parseShotsStatus({ enabled: true, total_shots: 0 })).toMatchObject({ enabled: false, totalShots: 0, probed: true })
  })
  it('403/error/非法 → probed=false（不可得，不阻断主链）', () => {
    expect(parseShotsStatus({ error: 'require_lan_admin' })).toMatchObject({ enabled: false, totalShots: 0, probed: false })
    expect(parseShotsStatus({ detail: '403 Forbidden' })).toMatchObject({ probed: false })
    expect(parseShotsStatus(null)).toMatchObject({ probed: false })
    expect(parseShotsStatus('bad')).toMatchObject({ probed: false })
  })
})

describe('toBatchShots prompt_struct 上传契约（2026-12-04 服务端检索内容升级+风格路融合）', () => {
  const STRUCT = { zh: { subject: '黑色哑光电竞鼠标' }, en: { time: 'Night indoor' } }
  it('镜带非空 prompt_struct 时随镜上传（其余字段口径不变）', () => {
    const shots = toBatchShots([{ visual: '鼠标特写', audio: '旁白', duration: 3, prompt_struct: STRUCT }])
    expect(shots[0]).toMatchObject({ shot_index: 0, visual: '鼠标特写', audio: '旁白', duration: 3, prompt_struct: STRUCT })
  })
  it('无/空对象 prompt_struct 不携带该键（服务端缺省兼容口径）', () => {
    for (const s of [{ visual: '画面' }, { visual: '画面', prompt_struct: {} }]) {
      const shots = toBatchShots([s])
      expect('prompt_struct' in shots[0]!).toBe(false)
    }
  })
  it('多镜混合：带与不带互不影响，shot_index 连续回填', () => {
    const shots = toBatchShots([
      { visual: '画面一', duration: 2 },
      { visual: '画面二', duration: 3, prompt_struct: STRUCT },
    ])
    expect('prompt_struct' in shots[0]!).toBe(false)
    expect(shots[1]!.prompt_struct).toEqual(STRUCT)
    expect(shots.map((s) => s.shot_index)).toEqual([0, 1])
  })
})

describe('mapBatchShotHits 2026-12 服务端升级形态（分组在顶层 shots 键，实测 script_f7a6bf445e05 冒烟）', () => {
  /** 2026-12-04 实测真实响应节选：{script_id, shots:[{shot_index, results:[…]}], engine, fusion, judge} */
  const NEW_SHAPE = {
    script_id: '',
    engine: 'local_hybrid',
    fusion: true,
    judge: true,
    shots: [
      {
        shot_index: 0,
        query: '9 16竖屏 昏暗电竞房内',
        results: [
          {
            source: 'material://4669', type: 'video', match_score: 0.7223, score: 0.7223, provider: 'local',
            material_id: 4669, shot_id: 715, start_s: 19.04, end_s: 26.2, duration_s: 7.16,
            thumb: '/material/shot_thumb/715', aesthetic_score: 4.6,
            filename: 'G502 X Anniversary 30s video-9X16.mp4',
            meta: { parent_id: 4669 }, routes: { main: 0.557, style: 0.5338 }, judge: { rank: 1, prob: 0.5603 },
          },
        ],
      },
      {
        shot_index: 1,
        results: [{ material_id: 5001, shot_id: 900, start_s: 1, end_s: 3, score: 0.61 }],
      },
    ],
  }
  it('分组在顶层 shots 键：逐组解析为扁平命中（旧 results 键形态并存不回归）', () => {
    const hits = mapBatchShotHits(NEW_SHAPE)
    expect(hits).toHaveLength(2)
    expect(hits[0]).toMatchObject({ parentId: 4669, shotId: 715, startS: 19.04, endS: 26.2 })
    expect(hits[1]).toMatchObject({ parentId: 5001, shotId: 900, startS: 1, endS: 3 })
    expect(hits[0]!.score).toBeCloseTo(0.7223)
  })
  it('engine 回落顶层 engine 字段（组内无 engine 时）', () => {
    const hits = mapBatchShotHits({ shots: [{ shot_index: 0, results: [{ material_id: 1, shot_id: 2, start_s: 0, end_s: 1 }] }], engine: 'local_hybrid' })
    expect(hits[0]!.engine ?? '').toBe('local_hybrid')
  })
  it('shots 键与旧 results 键同时存在时不重复解析', () => {
    const hits = mapBatchShotHits({ ...NEW_SHAPE, results: [{ material_id: 9, shot_id: 9, start_s: 0, end_s: 1 }] })
    expect(hits).toHaveLength(2)
  })
})
