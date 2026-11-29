// ═══════════════════════════════════════════════════════════════
// useCopywritingMontageVoiceSync.ts — 文案智剪口播音频跨机同步·编排壳
// （2026-09-30 用户裁决 B：克隆产物 wav 上传服务端音频库、应用脚本后按 id 下载
//  回填。附加/提取纯函数在 copywritingMontageVoiceRefLogic.ts；本模块只做 IPC
//  桥接与 tab 状态回写，自 useCopywritingMontageStep3Voice.ts 分离以控其行数
//  ——铁律 10：新文件 ≤1000 行，宿主文件只留接缝。依赖经参数注入，不持状态。）
// 契约：上传 POST /audio/library/upload（category=口播→服务端归一「配音」池，
//  四值枚举别名表 2026-09-30 服务端口径）；下载 GET /audio/library/{id}/file。
// ═══════════════════════════════════════════════════════════════
import { clientError } from '../../utils/clientLog'
import { notify, errText, joinPath, unwrapIpc } from './context'
import { readCacheDir } from '../useSettingsConfig'
import { extractScriptItems } from '../opsStoryboardLogic'
import { isAutoStoryboardName } from '../copywritingMontageStep3VoiceLogic'

/** 编排壳所需的最小 tab 结构（StoryboardTab 结构性满足；voiceAudioId 由本模块维护） */
export interface VoiceSyncTab {
  id: string
  scriptId: string
  voiceWav: string
  voiceDurSec: number
  voiceAudioId: string
}

/** 上传单个 tab 的克隆产物到服务端音频库，成功回写 tab.voiceAudioId。
 *  best-effort：失败仅打点不抛出——脚本仍同步，只是该 tab 无口播引用，
 *  重新批量克隆即可重建（旧库条目自然遗留，tags 带 scriptId 可溯源）。
 *  wavPath（2026-11-29）：按调用方定格的产物路径上传（缺省=tab 当前口播）；回写前同值
 *  校验——克隆收尾上传已转后台（useCopywritingMontageStep3Voice.uploadClonedVoicesThenSync），
 *  上传期间 tab 可能已重新克隆换产物，旧产物的库 id 不得挂到新口播上。 */
export async function uploadTabVoiceWav(tab: VoiceSyncTab, wavPath: string = tab.voiceWav): Promise<void> {
  if (!wavPath) return
  try {
    const up = unwrapIpc<Record<string, unknown>>(
      await window.tintin.server.audioLibraryUpload({
        filePath: wavPath,
        category: '口播',
        tags: tab.scriptId ? `文案智剪 script_${tab.scriptId}` : '文案智剪',
      }),
      '口播音频上传')
    const id = Number(up.id)
    if (Number.isInteger(id) && id > 0 && tab.voiceWav === wavPath) tab.voiceAudioId = String(id)
  } catch (e) {
    clientError('copywriting-montage', '口播音频上传失败', errText(e))
  }
}

export interface VoiceRestoreDeps {
  ensureServerUrl: () => Promise<string>
  getServerUrl: () => string
  /** 响应式代理查找（2026-09-30 实测教训：直接写 addStoryboardTab 返回的原始
   *  对象不触发依赖更新，须经 storyboards.value 重新解析出代理再写） */
  findTab: (id: string) => VoiceSyncTab | undefined
}

/** 应用脚本后按 voice_audio_id 从音频库下载回填 tab.voiceWav。
 *  本地已有克隆产物不覆盖；落缓存与克隆产物同目录口径（copy-montage/voice/，
 *  文件名按脚本 id 稳定，重启/重复应用幂等覆盖）；失败 best-effort：打点+提示。 */
export async function restoreTabVoiceFromLibrary(
  tab: VoiceSyncTab,
  audioId: string,
  durSec: number,
  deps: VoiceRestoreDeps,
): Promise<void> {
  if (!audioId || tab.voiceWav) return
  try {
    await deps.ensureServerUrl()
    const base = deps.getServerUrl().replace(/\/$/, '')
    const url = `${base}/audio/library/${encodeURIComponent(audioId)}/file`
    const dl = unwrapIpc<{ path: string }>(
      await window.tintin.server.audioDownloadTemp({ url, prefix: 'voice_', defaultExt: '.wav' }),
      '口播音频下载')
    if (!dl.path || typeof dl.path !== 'string') throw new Error('下载未返回文件路径')
    const cacheDir = await readCacheDir()
    if (!cacheDir) throw new Error('本地缓存目录不可用，请重启应用后重试')
    const stableId = (tab.scriptId || tab.id).replace(/[^\w.-]/g, '_')
    const target = joinPath(cacheDir, 'copy-montage', 'voice', `voice_script_${stableId}.wav`)
    const saved = await window.tintin.server.ttsSaveAudio({ fromPath: dl.path, savePath: target })
    if (typeof saved !== 'string' || !saved) {
      throw new Error(typeof saved === 'object' && saved && 'error' in saved ? String(saved.error) : '落盘失败')
    }
    const live = deps.findTab(tab.id) ?? tab
    live.voiceWav = target
    live.voiceDurSec = Math.max(0, durSec)
    live.voiceAudioId = audioId
    notify('口播已恢复', '脚本携带的口播音频已从服务端音频库下载回填；重新「批量克隆」可覆盖。')
  } catch (e) {
    clientError('copywriting-montage', '口播音频恢复失败', errText(e))
    notify('口播恢复失败', `${errText(e)}——可重新「批量克隆」生成本地口播。`)
  }
}

/** 进入模块时按 scriptId 回学服务端选题名（2026-09-23 用户裁决：本地持久化只恢复
 *  界面状态，同步是单向推——本地默认名「脚本N」会长期挂 Name；此处一次性拉脚本库
 *  列表，按 id 回填 tab.topic 与 tab.name（display_name 优先），best-effort 静默。
 *  2026-11-05 自宿主迁入（铁律 10 行数付账）；syncedSet 由宿主持有（实例级去重） */
export async function refreshTabNamesFromServer(
  tabs: Array<{ scriptId: string; topic: string; name: string }>,
  syncedSet: Set<string>,
): Promise<void> {
  const withId = tabs.filter((t) => t.scriptId && !syncedSet.has(t.scriptId))
  if (!withId.length) return
  for (const t of withId) syncedSet.add(t.scriptId)
  try {
    const data = (await window.tintin.server.get('/api/storyboard/scripts', { page: 1, page_size: 100 })) as unknown
    if (!data || typeof data !== 'object' || 'error' in data) return
    const items = extractScriptItems(data)
    const byId = new Map<string, Record<string, unknown>>()
    for (const it of items) {
      const id = String((it as Record<string, unknown>).id ?? '').trim()
      if (id) byId.set(id, it as Record<string, unknown>)
    }
    for (const t of withId) {
      const hit = byId.get(String(t.scriptId))
      if (!hit) continue
      const topic = String(hit.topic ?? '').trim()
      const dn = String(hit.display_name ?? '').trim()
      if (topic) t.topic = topic
      if (dn) t.name = dn
      else if (topic && isAutoStoryboardName(t.name)) t.name = topic
    }
  } catch (_) { /* best-effort：失败保持本地名 */ }
}
