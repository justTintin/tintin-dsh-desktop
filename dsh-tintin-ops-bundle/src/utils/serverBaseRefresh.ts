// serverBaseRefresh — 服务端基址缓存失效广播（2026-12-01 用户裁决）。
// 服务设置弹窗保存成功后广播（invalidateServerBase）：各页面/组件把按面缓存的
// 服务端基址（env.serverPing 取回值）清零，下一次使用时重新取回——宿主按请求头
// x-tintin-scope 分面解析，绝对 URL（预览/缩略图/播放/下载）与 TTS 因此立即改用
// 新地址，不再要求用户重载页面/重启应用。
// 媒体/运营两包字节副本（utils 先例：clientLog/fileUrl）。

export type ServerBaseListener = () => void

const listeners = new Set<ServerBaseListener>()

/** 订阅失效事件；返回退订函数（组件/组合式在作用域销毁时退订，避免订阅泄漏）。 */
export function onServerBaseInvalidated(listener: ServerBaseListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 广播失效：逐个通知；单个订阅抛错不阻断其余订阅。 */
export function invalidateServerBase(): void {
  for (const listener of [...listeners]) {
    try { listener() } catch { /* 订阅方异常不得中断广播 */ }
  }
}
