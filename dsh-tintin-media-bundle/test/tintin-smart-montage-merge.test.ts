// test/tintin-smart-montage-merge.test.ts — 智能混剪多素材拆解合并纯函数回归
// （2026-12-08 用户裁决：服务端 /imitate 只收单个视频，多素材=逐素材各拆解一次，
//  客户端把各素材分镜按选择顺序拼接进首素材脚本——mergeDecomposeScripts）。
// 覆盖：shots 顺序拼接 / gen.name 跨脚本重编号唯一 / 口播转写顺序拼接 /
// 整体提示词拼接 / 计数重算 / 首素材权威字段保留。
import { describe, expect, it } from 'vitest'
import { mergeDecomposeScripts, shotsTotalDuration, type ImitationShot } from '../src/composables/smartMontageLogic'

const shot = (over: Partial<ImitationShot> = {}): ImitationShot => ({
  shot_type: '特写',
  visual: '画面',
  audio: '旁白',
  duration: 5,
  ...over,
})

const baseRecord = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'script-base',
  topic: '整片主题',
  products: [{ brand: 'X', name: 'P1' }],
  meta: { imitate: { voiceover: '口播甲一甲二', orig_voiceover: '', product_selected: false } },
  shots: [
    shot({ gen: { name: 'shot_01', camera: 'push_in', status: 'done' }, duration: 4 }),
    shot({ gen: { name: 'shot_02', camera: 'orbit', status: 'pending' }, duration: 6 }),
  ],
  version: 3,
  ...over,
})

const incomingRecord = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'script-incoming',
  topic: '另一个素材',
  meta: { imitate: { voiceover: '口播乙一乙二', orig_voiceover: '' } },
  shots: [
    shot({ gen: { name: 'shot_01', camera: 'static' }, duration: 5 }),
    shot({ duration: 7 }), // 无 gen 块的实拍镜
  ],
  version: 1,
  ...over,
})

describe('mergeDecomposeScripts（智能混剪多素材分镜拼接）', () => {
  it('shots 按顺序拼接；shot_count/total_duration 重算', () => {
    const { record, shots } = mergeDecomposeScripts(baseRecord(), incomingRecord())
    expect(shots).toHaveLength(4)
    expect(record.shots).toHaveLength(4)
    expect(record.shot_count).toBe(4)
    expect(record.total_duration).toBe(shotsTotalDuration(shots))
    expect((record.id as string)).toBe('script-base') // 合并落库目标=首素材脚本
  })

  it('incoming 的 gen.name 跨脚本重编号（不与 base 冲突）；其余 gen 字段原样保留；无 gen 镜原样追加', () => {
    const { shots } = mergeDecomposeScripts(baseRecord(), incomingRecord())
    expect(shots[2]!.gen?.name).toBe('shot_03')
    expect(shots[2]!.gen?.camera).toBe('static') // 重编号不改动其他 gen 字段
    expect(shots[3]!.gen).toBeUndefined()
    const names = shots.map((s) => s.gen?.name).filter(Boolean)
    expect(new Set(names).size).toBe(names.length) // 全局唯一（重试合并键/帧端点按 name 寻址）
  })

  it('口播转写 voiceover/orig_voiceover 顺序拼接；imitate 其余字段以首素材为准', () => {
    const { record } = mergeDecomposeScripts(baseRecord(), incomingRecord())
    const imitate = (record.meta as Record<string, unknown>).imitate as Record<string, unknown>
    expect(imitate.voiceover).toBe('口播甲一甲二\n口播乙一乙二')
    expect(imitate.orig_voiceover).toBe('')
    expect(imitate.product_selected).toBe(false)
    expect(record.products).toEqual([{ brand: 'X', name: 'P1' }])
    expect(record.topic).toBe('整片主题')
  })

  it('单侧空文本取另一侧（续拆场景：base 已有转写、incoming 缺转写）', () => {
    const incoming = incomingRecord({ meta: { imitate: { voiceover: '', orig_voiceover: '' } } })
    const { record } = mergeDecomposeScripts(baseRecord(), incoming)
    const imitate = (record.meta as Record<string, unknown>).imitate as Record<string, unknown>
    expect(imitate.voiceover).toBe('口播甲一甲二')
  })

  it('整体提示词 meta.prompt_en 顺序拼接（「——」分隔）；两侧均缺省不新增键', () => {
    const withPrompt = baseRecord({ meta: { imitate: {}, prompt_en: 'A cinematic style' } })
    const incomingWithPrompt = incomingRecord({ meta: { imitate: {}, prompt_en: 'Another tone' } })
    const merged = mergeDecomposeScripts(withPrompt, incomingWithPrompt)
    expect((merged.record.meta as Record<string, unknown>).prompt_en).toBe('A cinematic style\n——\nAnother tone')
    const mergedNoPrompt = mergeDecomposeScripts(baseRecord(), incomingRecord())
    expect((mergedNoPrompt.record.meta as Record<string, unknown>).prompt_en).toBeUndefined()
  })

  it('续拆追加：第三素材接在已合并两素材之后，编号继续顺延（现有 shot_01~03 → shot_04）', () => {
    const step1 = mergeDecomposeScripts(baseRecord(), incomingRecord())
    const third = incomingRecord({ id: 'script-third', shots: [shot({ gen: { name: 'shot_01' }, duration: 3 })] })
    const step2 = mergeDecomposeScripts(step1.record, third)
    expect(step2.shots).toHaveLength(5)
    expect(step2.shots[4]!.gen?.name).toBe('shot_04')
    expect(step2.record.shot_count).toBe(5)
  })

  it('基座 shots 键控对象防御：非数组 shots 按 0 镜参与合并（与壳层数组化口径一致）', () => {
    const bad = baseRecord({ shots: { a: 1 } })
    const { record, shots } = mergeDecomposeScripts(bad, incomingRecord())
    expect(shots).toHaveLength(2)
    expect(record.shot_count).toBe(2)
  })
})
