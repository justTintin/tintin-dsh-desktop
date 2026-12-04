// ═══════════════════════════════════════════════════════════════
// remotionStudioLogic — Remotion 动效编辑器·纯逻辑层（无 vue/IPC 依赖）
// （2026-12-04 用户裁决：点击 Remotion 占位瓦片进编辑器；默认从当前分镜提取
//  Remotion 擅长的场景类型——动画效果/数字显示/人物切片/原理讲解/数据表格等。
//  零 LLM：关键词规则打分（旁白/画面描述/结构化提示词文本），模板目录按
//  backend/category/name 与场景标签匹配排序。服务端契约 2026-12-04 实测：
//  模板 {id,name,category,backend,params:[{name,type,default,label}],effects}；
//  MGRequest{template,ratio,title,subtitle,text,scenes,params,duration 0.5~30}。）
// ═══════════════════════════════════════════════════════════════

/** Remotion 擅长的场景标签（2026-12-04 用户裁决口径） */
export interface RemotionSceneHint {
  key: string
  label: string
  /** 命中关键词（小写包含匹配；命中任意一个即计分） */
  words: string[]
  /** 该场景倾向的服务端模板 backend（GET /mg/templates 的 backend 字段） */
  backends: string[]
}

export const REMOTION_SCENE_HINTS: RemotionSceneHint[] = [
  { key: 'number', label: '数字显示', words: ['数字', '%', '百分比', '增长', '销量', '计数', '倒计时', '倍', '万', '亿'], backends: ['countdown'] },
  { key: 'table', label: '数据表格', words: ['表格', '对比', '数据', '参数', '评测', '排行', '清单', '规格'], backends: ['benchmark', 'mg_scene'] },
  { key: 'principle', label: '原理讲解', words: ['原理', '如何', '为什么', '结构', '拆解', '工作', '流程', '讲解', '内部'], backends: ['mg_scene'] },
  { key: 'quote', label: '金句引用', words: ['金句', '名言', '记住', '一句话', '总结', '划重点'], backends: ['quote'] },
  { key: 'character', label: '人物切片', words: ['人物', '出镜', '口播', '主讲', '切片', '采访'], backends: ['mg_scene'] },
  { key: 'anim', label: '动画效果', words: ['动画', '动效', '弹出', '飞入', '旋转', '滑入', '闪烁', '发光'], backends: ['mg_scene', 'intro'] },
]

/** 分镜文本 → 场景标签（零 LLM：关键词计分排序；无命中时兜底「动画效果」——
 *  Remotion 的基本盘就是版式动画）。source 遍历顺序=旁白 > 画面描述 > 结构化提示词 */
export function sceneHintsOf(input: { audio?: string; visual?: string; promptZh?: string }): string[] {
  const texts = [String(input.audio || ''), String(input.visual || ''), String(input.promptZh || '')]
  const scored = REMOTION_SCENE_HINTS
    .map((h) => {
      let score = 0
      for (let ti = 0; ti < texts.length; ti++) {
        const t = texts[ti]!.toLowerCase()
        for (const w of h.words) if (t.includes(w.toLowerCase())) { score += (3 - ti) * 10; break }
      }
      return { key: h.key, score }
    })
    .filter((x) => x.score > 0)
  if (!scored.length) return ['anim']
  scored.sort((a, b) => b.score - a.score)
  // 动画效果是 Remotion 基本盘：命中其它场景时追加垫底
  const keys = scored.map((x) => x.key)
  if (!keys.includes('anim')) keys.push('anim')
  return keys
}

/** 服务端模板目录项（GET /mg/templates 实测字段子集） */
export interface RemotionTemplate {
  id: string
  name?: string
  category?: string
  backend?: string
  duration?: number
  params?: Array<{ name: string; type?: string; default?: unknown; label?: string }>
}

/** 场景标签 keys → 模板排序（命中的 backends 场景优先、稳定次序） */
export function matchTemplates(hintKeys: string[], templates: RemotionTemplate[]): RemotionTemplate[] {
  const hints = REMOTION_SCENE_HINTS.filter((h) => hintKeys.includes(h.key))
  const rank = (t: RemotionTemplate): number => {
    const idx = hints.findIndex((h) => h.backends.includes(String(t.backend || '')) || hintKeys.includes(String(t.category || '').toLowerCase()))
    return idx === -1 ? hints.length : idx
  }
  return [...templates].sort((a, b) => rank(a) - rank(b))
}

/** 模板 params schema（[{name,type,default,label}]）→ 默认参数对象 */
export function defaultParamsOf(tpl: RemotionTemplate | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const p of Array.isArray(tpl?.params) ? tpl!.params! : []) {
    if (p && typeof p.name === 'string' && p.name) out[p.name] = p.default
  }
  return out
}

/** 生成请求默认值（MGRequest 子集）：文案从当前分镜提取——
 *  title=镜别+画面描述头 12 字；text=旁白原文（≤200 字，MGScene 上限）；
 *  duration=镜标时长（clamp 0.5~30，服务端硬上限） */
export function defaultRequestOf(input: {
  templateId: string
  visual?: string
  audio?: string
  shotType?: string
  duration?: number
  layout?: string
  params?: Record<string, unknown>
}): { template: string; ratio: string; title: string; text: string; duration: number; params: Record<string, unknown> } {
  const visHead = Array.from(String(input.visual || '').trim()).slice(0, 12).join('')
  const title = [String(input.shotType || '').trim(), visHead].filter(Boolean).join('·')
  const text = Array.from(String(input.audio || '').trim()).slice(0, 200).join('')
  const duration = Math.min(30, Math.max(0.5, Number(input.duration) || 4))
  return {
    template: input.templateId,
    ratio: String(input.layout) === 'horizontal' ? '16:9' : '9:16',
    title,
    text,
    duration,
    params: input.params || {},
  }
}
