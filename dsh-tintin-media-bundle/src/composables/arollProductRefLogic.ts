// ═══════════════════════════════════════════════════════════════
// arollProductRefLogic.ts — A-Roll 产物引用归一·纯逻辑（无 vue/IPC 依赖，可单测）
// 契约依据（2026-11-29 服务端变更：生成的 A-roll 不入素材库，落脚本目录 A-roll/{sid}/）：
//   · 服务端 /guide「数字人图片+声音一次上传 → A-roll 生成」④ 与 stage=aroll ⑤/⑤b：
//     aroll.material_id / aroll.segments[i].material_id / 任务 result.material_id /
//     meta.aroll_preview.material_id 恒 null；引用改走 material_path（相对路径
//     /api/storyboard/scripts/{sid}/aroll/file/{full.mp4|rhythmNN.mp4}?v={hash8}）
//   · openapi：GET /api/storyboard/scripts/{script_id}/aroll/file/{name}（Range 流式回传）
//   · 不受影响：实拍直绑 aroll.source=material 与 2026-11-29 前已入库的旧 A-roll 仍是
//     素材库引用（material://{id}）
// 实测（1129，script_cb7acac9e73a + 段任务 2083/2084，只读探针）：done 段 material_id=null、
//   material_path=/api/storyboard/scripts/script_cb7acac9e73a/aroll/file/rhythm00.mp4?v=9018eb0e；
//   段任务 result={"seq":0,…,"material_id":null,"material_path":同值}；取文件带 Range →
//   206 content-range: bytes 0-1023/632130，未生成 → 404 {"detail":"文件不存在"}。
// 消费方：文案混剪停顿段生成/整条/跨机恢复（copywritingMontageVoiceRefLogic +
//   useShotMaterialGen + Step3Voice）与仿视频整条预览（ImitationVideo）。
// ═══════════════════════════════════════════════════════════════

/** A-Roll 产物引用（两种来源并存）：
 *  · materialPath：生成的 A-roll——服务端相对路径（取回=服务地址 + 该路径；不入素材库）
 *  · materialId：素材库引用——实拍直绑 / 旧已入库 A-roll（material://{id}） */
export interface ArollProductRef {
  materialId: number
  materialPath: string
}

const MATERIAL_URI = /^material:\/\/(\d+)$/i
const ABSOLUTE_URL = /^https?:\/\//i

/** 归一产物引用。material_path 优先：相对路径原样保留（绝对 http(s) 亦原样——宿主 httpRequest
 *  认绝对地址）；旧值 material://N 拆成素材库 id。material_id 兜底（>0 的整数才认）。 */
export function arollRefOf(materialId: unknown, materialPath: unknown): ArollProductRef {
  let id = Number(materialId)
  id = Number.isInteger(id) && id > 0 ? id : 0
  const p = String(materialPath ?? '').trim()
  const m = MATERIAL_URI.exec(p)
  if (m) return { materialId: Number(m[1]) || id, materialPath: '' }
  return { materialId: id, materialPath: p }
}

/** 取回地址（相对服务地址；绝对 http(s) 原样）。生成的 A-roll 走 material_path，素材库引用走
 *  /material/serve?material_id=N。material_path 形态不符（既非 / 开头也非 http(s)——契约外的值，
 *  不猜不兜底）时回落素材库 id；两者皆无 → 空串（调用方据 arollProductError 报出实值）。 */
export function arollProductUrl(ref: ArollProductRef): string {
  const p = ref.materialPath
  if (p && (p.startsWith('/') || ABSOLUTE_URL.test(p))) return p
  return ref.materialId > 0 ? `/material/serve?material_id=${ref.materialId}` : ''
}

/** 取不到产物地址时的说明（铁律 2/3：形态不符=显式报出实值，不静默兜底）；可取 → 空串 */
export function arollProductError(ref: ArollProductRef): string {
  if (arollProductUrl(ref)) return ''
  return ref.materialPath
    ? `产物地址形态不符服务端契约（material_path=${ref.materialPath}）`
    : '缺产物地址（material_path 为空且无素材库 material_id）'
}

/** djb2 短哈希（8 位十六进制）：material_path 缺 ?v= 时的去重标签——路径含脚本 id，跨脚本不撞名 */
function shortHex(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(16).padStart(8, '0')
}

/** 产物本地文件名。生成的 A-roll=服务端文件名 + 内容哈希（rhythm00_9018eb0e.mp4；?v= 为内容
 *  哈希前 8 位——同名重生成哈希即变，不与旧产物混用；缺 ?v= 用路径短哈希）；素材库引用沿用
 *  调用方既有按 id 命名（legacyIdName，存量本地缓存名不变）。 */
export function arollLocalFileName(ref: ArollProductRef, prefix: string, legacyIdName: string): string {
  // 取回地址不是 material_path 本身（形态不符回落了素材库 id）→ 同样沿用按 id 命名
  if (!ref.materialPath || arollProductUrl(ref) !== ref.materialPath) return legacyIdName
  const noQuery = ref.materialPath.split('?')[0] || ''
  const file = noQuery.slice(Math.max(0, noQuery.lastIndexOf('/')) + 1)
  const dot = file.lastIndexOf('.')
  const stem = dot > 0 ? file.slice(0, dot) : file
  const hash = /[?&]v=([0-9A-Za-z]+)/.exec(ref.materialPath)?.[1] || shortHex(ref.materialPath)
  return `${prefix}${stem}_${hash}.mp4`
}

/** 整条预览地址（仿视频页 <video> 与整条轨共用）：aroll 块引用优先（生成=material_path；实拍
 *  直绑与旧已入库=material_id / material://N），其次 meta.aroll_preview.url（服务端预览直取键，
 *  1129 起同指新取文件接口），最后旧 meta.aroll_preview.material_id。返回相对服务地址（绝对
 *  http(s) 原样）——界面播放拼服务地址即可；要交给剪辑引擎的时间轴/草稿必须传完整 http 地址。 */
export function arollPreviewUrlOf(aroll: unknown, meta?: unknown): string {
  const a = (aroll && typeof aroll === 'object' && !Array.isArray(aroll) ? aroll : {}) as Record<string, unknown>
  const fromBlock = arollProductUrl(arollRefOf(a.material_id, a.material_path))
  if (fromBlock) return fromBlock
  const m = (meta && typeof meta === 'object' ? meta : {}) as Record<string, unknown>
  const pv = (m.aroll_preview && typeof m.aroll_preview === 'object' ? m.aroll_preview : {}) as Record<string, unknown>
  return arollProductUrl(arollRefOf(pv.material_id, pv.url))
}
