// test/tintin-aroll-product-ref.test.ts — A-Roll 产物引用归一·纯函数回归
// （2026-11-29 服务端契约变更：生成的 A-roll 不入素材库——aroll.material_id /
//  aroll.segments[i].material_id / 任务 result.material_id / meta.aroll_preview.material_id 恒 null，
//  引用改走 material_path 相对路径，取文件走 GET /api/storyboard/scripts/{sid}/aroll/file/{name}；
//  实拍直绑与 2026-11-29 前已入库的旧 A-roll 不受影响，仍是素材库引用。
//  样本=1129 只读探针 script_cb7acac9e73a（段 0/1 done）+ 段任务 2083/2084 的 result 实测。）
import { describe, expect, it } from 'vitest'
import { arollRefOf, arollProductUrl, arollProductError, arollLocalFileName, arollPreviewUrlOf } from '../src/composables/arollProductRefLogic'

const SID = 'script_cb7acac9e73a'
const SEG0 = `/api/storyboard/scripts/${SID}/aroll/file/rhythm00.mp4?v=9018eb0e` // 1129 实测 done 段 material_path
const FULL = `/api/storyboard/scripts/${SID}/aroll/file/full.mp4?v=abcd1234` // 契约 ⑤b 整条地址形态

describe('arollRefOf（产物引用归一）', () => {
  it('1129 实测：material_id=null + material_path 相对路径 → 路径引用（id=0）', () => {
    expect(arollRefOf(null, SEG0)).toEqual({ materialId: 0, materialPath: SEG0 })
    expect(arollRefOf(undefined, ` ${SEG0} `)).toEqual({ materialId: 0, materialPath: SEG0 }) // 首尾空白 trim
  })
  it('旧形态仍认：material_id 正整数；material_path=material://N 拆出 id', () => {
    expect(arollRefOf(811501, undefined)).toEqual({ materialId: 811501, materialPath: '' })
    expect(arollRefOf('811501', '')).toEqual({ materialId: 811501, materialPath: '' })
    expect(arollRefOf(null, 'material://811494')).toEqual({ materialId: 811494, materialPath: '' })
  })
  it('无产物 / 非法 id → 空引用（0、负数、非整数、非数字串都不认）', () => {
    expect(arollRefOf(null, null)).toEqual({ materialId: 0, materialPath: '' })
    expect(arollRefOf(0, '')).toEqual({ materialId: 0, materialPath: '' })
    expect(arollRefOf(-5, undefined)).toEqual({ materialId: 0, materialPath: '' })
    expect(arollRefOf(1.5, '')).toEqual({ materialId: 0, materialPath: '' })
    expect(arollRefOf('811501x', '')).toEqual({ materialId: 0, materialPath: '' })
  })
})

describe('arollProductUrl / arollProductError（取回地址）', () => {
  it('生成的 A-roll：material_path 原样（相对路径由宿主 httpRequest 拼服务地址，?v= 缓存戳保留；绝对 http(s) 亦原样）', () => {
    expect(arollProductUrl(arollRefOf(null, SEG0))).toBe(SEG0)
    const abs = 'http://10.118.47.54:8000/api/storyboard/scripts/x/aroll/file/full.mp4'
    expect(arollProductUrl(arollRefOf(null, abs))).toBe(abs)
  })
  it('素材库引用（实拍直绑 / 旧已入库）→ /material/serve?material_id=N', () => {
    expect(arollProductUrl(arollRefOf(811501))).toBe('/material/serve?material_id=811501')
    expect(arollProductUrl(arollRefOf(null, 'material://811494'))).toBe('/material/serve?material_id=811494')
  })
  it('无产物 → 空地址 + 缺产物说明；material_path 契约外形态 → 回落素材库 id，无 id 时报出实值（不猜不兜底）', () => {
    const none = arollRefOf(null, null)
    expect(arollProductUrl(none)).toBe('')
    expect(arollProductError(none)).toContain('缺产物地址')
    const badWithId = arollRefOf(811501, 'A-roll/script_x/full.mp4')
    expect(arollProductUrl(badWithId)).toBe('/material/serve?material_id=811501')
    expect(arollProductError(badWithId)).toBe('')
    const badOnly = arollRefOf(null, 'A-roll/script_x/full.mp4')
    expect(arollProductUrl(badOnly)).toBe('')
    expect(arollProductError(badOnly)).toContain('A-roll/script_x/full.mp4')
  })
})

describe('arollLocalFileName（产物本地文件名）', () => {
  it('生成的 A-roll=服务端文件名 + 内容哈希：同名重生成哈希变 → 不与旧产物混用', () => {
    expect(arollLocalFileName(arollRefOf(null, SEG0), '', 'seg_1_0.mp4')).toBe('rhythm00_9018eb0e.mp4')
    expect(arollLocalFileName(arollRefOf(null, FULL), 'aroll_', 'aroll_0.mp4')).toBe('aroll_full_abcd1234.mp4')
    expect(arollLocalFileName(arollRefOf(null, `/api/storyboard/scripts/${SID}/aroll/file/rhythm00.mp4?v=11111111`), '', 'x.mp4')).toBe('rhythm00_11111111.mp4')
  })
  it('缺 ?v= → 路径短哈希去重（路径含脚本 id：跨脚本同名的 rhythm00.mp4 不撞名）；同路径结果确定', () => {
    const a = arollLocalFileName(arollRefOf(null, `/api/storyboard/scripts/${SID}/aroll/file/rhythm00.mp4`), '', 'x.mp4')
    const b = arollLocalFileName(arollRefOf(null, '/api/storyboard/scripts/script_other/aroll/file/rhythm00.mp4'), '', 'x.mp4')
    expect(a).toMatch(/^rhythm00_[0-9a-f]{8}\.mp4$/)
    expect(a).not.toBe(b)
    expect(arollLocalFileName(arollRefOf(null, `/api/storyboard/scripts/${SID}/aroll/file/rhythm00.mp4`), '', 'x.mp4')).toBe(a)
  })
  it('素材库引用沿用调用方既有按 id 命名（存量本地缓存名不变）；契约外路径回落 id 时同样按 id 命名', () => {
    expect(arollLocalFileName(arollRefOf(811501), '', 'seg_1_811501.mp4')).toBe('seg_1_811501.mp4')
    expect(arollLocalFileName(arollRefOf(811493), 'aroll_', 'aroll_811493.mp4')).toBe('aroll_811493.mp4')
    expect(arollLocalFileName(arollRefOf(811501, 'A-roll/x.mp4'), '', 'seg_1_811501.mp4')).toBe('seg_1_811501.mp4')
  })
})

describe('arollPreviewUrlOf（仿视频整条预览地址）', () => {
  it('1129 契约：aroll.material_path 优先；aroll 块无产物时取 meta.aroll_preview.url（同指取文件接口）', () => {
    expect(arollPreviewUrlOf({ source: 'digital_human', material_id: null, material_path: FULL })).toBe(FULL)
    expect(arollPreviewUrlOf({ source: 'digital_human', material_id: null }, { aroll_preview: { material_id: null, url: FULL } })).toBe(FULL)
  })
  it('实拍直绑 / 旧已入库 → /material/serve?material_id=N（aroll.material_id、material://N、旧 meta.aroll_preview 三处同口径）', () => {
    expect(arollPreviewUrlOf({ source: 'material', material_id: 555 })).toBe('/material/serve?material_id=555')
    expect(arollPreviewUrlOf({ source: 'digital_human', material_path: 'material://811493' })).toBe('/material/serve?material_id=811493')
    expect(arollPreviewUrlOf({ source: 'digital_human' }, { aroll_preview: { material_id: 811493, url: '/material/serve?material_id=811493' } })).toBe('/material/serve?material_id=811493')
  })
  it('无产物 / 非法输入 → 空串', () => {
    expect(arollPreviewUrlOf({ source: 'digital_human', status: 'running', material_id: null })).toBe('')
    expect(arollPreviewUrlOf(null, undefined)).toBe('')
    expect(arollPreviewUrlOf('x', [])).toBe('')
  })
})
