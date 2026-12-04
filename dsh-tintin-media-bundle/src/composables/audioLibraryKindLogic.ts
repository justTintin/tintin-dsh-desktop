// ═══════════════════════════════════════════════════════════════
// audioLibraryKindLogic.ts — 服务端 audio_library.category → 客户端 kind 映射纯逻辑
// （音频库行徽章/行内分类下拉/kind 过滤共用的唯一映射；抽离自 useAudioGen
//  闭包内联，使映射契约可单测。本文件零 DOM/IPC，纯函数。）
// 契约依据：
//   · 2026-09-05 服务端契约：category 枚举统一为 音乐/音效/配音/其它
//     （GET /audio/categories 权威清单）；历史旧值 配乐/BGM 仍在未迁移记录 → 归 music。
//   · 2026-09-30 契约口径：口播=配音池别名（copywritingMontageVoiceRefLogic.ts 头注）。
//   · 2026-12-05 实测补口播别名：服务端 TTS 管线内部入库（source=tts，落
//     音频库/口播/ 目录）绕过 /audio/library/upload 的别名归一，category
//     落库裸值「口播」（GET /audio/categories 实证 count=10 越轨值）——
//     服务端迁移清账前，客户端映射先行归一，UI 显示「配音」不再落「未分类」。
// ═══════════════════════════════════════════════════════════════

/** kind 过滤码 → 行内下拉/tooltip 展示名（未匹配由调用方回落「未分类」） */
export const AUDIO_KIND_TEXT: Record<string, string> = {
  sfx: '音效',
  voice: '配音',
  music: '音乐',
  other: '其它',
  ui: 'UI',
}

/** audio_library.category（含历史别名/越轨值）→ 本地 kind 过滤码；未知/空 → ''（未分类） */
export function categoryToKind(category: unknown): string {
  const c = String(category || '')
  if (c === '音乐' || c === '配乐' || c === 'BGM' || c === 'music') return 'music'
  if (c === '音效' || c === 'sfx') return 'sfx'
  if (c === '配音' || c === '口播' || c === 'voice') return 'voice'
  if (c === '其它' || c === 'other') return 'other'
  if (c === 'UI' || c === 'ui') return 'ui'
  return ''
}
