// useStockSlotLocal.ts — stock 轨（在线搜索）产物就地取件编排（2026-12-05 服务端契约对齐）
// 职责：出方案前保证每镜 stock 轨有**真实本地文件**（local 契约=本地产物路径：导出器交给
// 合成、瓦片 toFileUrl 播放——不能存取件短链 URL）。
//   · 引用绑定（parentId + 区间）：按 (父源, 区间) 定名的本地文件在即复用，不在就取件
//     （requestShotSlice → 签名短链 ≈600s 有效）后立即下载覆写——同引用重切不留孤儿；
//   · 整条素材引用（无区间）：从 0 切够该镜用量（0–0 实测只回 0.29s 空片段）；
//   · 在线下载产物（url + local，无 parentId）：文件不在按 url 重下回原路径。
// 入参/文件名是纯决策（copywritingMontageTrackLogic），HTTP 在数据层（requestShotSlice），
// 本文件只做 IPC 编排（下载桥 / 文件存在桥 / 切片 TTL 登记），零 URL 拼装（IRON-06）。
import { unwrapIpc, joinPath } from './context'
import { stockSlotHit, stockSliceFileName } from '../copywritingMontageTrackLogic'
import { requestShotSlice } from '../useWorkbenchPickers'
import { registerSliceTemp } from '../sliceCacheTtl'

export interface StockSlotRef { parentId?: unknown; startS?: unknown; endS?: unknown; url?: unknown; local?: unknown }

export interface StockSlotLocalizerDeps {
  /** 缓存根目录（宿主 env:cacheDir；空串=宿主不可达） */
  readCacheDir: () => Promise<string>
  /** 当前分割任务号（缓存子目录隔离；空=按 session） */
  jobId: () => string
  /** 服务端相对路径 → 绝对 URL（http 原样） */
  toAbsolute: (url: string) => string
}

/** 本地文件是否存在（liveclip:fileExist 桥）：空路径/桥不可用/异常 → false */
async function localFileExists(path: string): Promise<boolean> {
  if (!path) return false
  try {
    return !!((await window.tintin?.liveclip?.fileExists?.({ path }))?.exists)
  } catch (_) {
    return false
  }
}

export function createStockSlotLocalizer(deps: StockSlotLocalizerDeps) {
  /** 返回该镜 stock 轨的本地文件路径；取件/下载失败、无来源 → 抛错（原因由调用方透出）。
   *  wholeDurSec=该镜用量（秒），仅整条素材引用用作切片长度。downloadResult 不抛错：
   *  null=离线、{error}=失败，经 unwrapIpc 统一转异常。 */
  async function ensureStockSlotLocal(slot: StockSlotRef | null | undefined, shotNo: number, wholeDurSec: number): Promise<string> {
    const dir = joinPath(await deps.readCacheDir(), 'montage_cache', deps.jobId() || 'session', 'stock')
    const hit = stockSlotHit(slot, wholeDurSec)
    if (hit) {
      const local = joinPath(dir, stockSliceFileName(hit.parentId, hit.startS, hit.endS))
      if (!(await localFileExists(local))) {
        const rel = await requestShotSlice(hit)
        unwrapIpc(await window.tintin.server.downloadResult(deps.toAbsolute(rel), local), `第 ${shotNo} 镜在线搜索切片下载`)
      }
      registerSliceTemp(local)
      return local
    }
    const url = String(slot?.url ?? '').trim()
    const local = String(slot?.local ?? '').trim()
    if (/^https?:\/\//i.test(url) && local) {
      if (!(await localFileExists(local))) {
        unwrapIpc(await window.tintin.server.downloadResult(url, local), `第 ${shotNo} 镜在线素材下载`)
      }
      return local
    }
    throw new Error('在线搜索素材缺少可重新取件的来源（父源素材 ID 或下载地址），请重新选择')
  }
  return { ensureStockSlotLocal }
}
