// test/tintin-visual-types-logic.test.ts — /material/visual_types 枚举解析纯函数回归
// （2026-12-03 用户裁决：素材库图片分类下拉由硬编码「产品图/全部」改为动态枚举，
//  数据层 GET /material/visual_types → {items:[{visual_type,count}]}，UI 零 URL 拼装）。
// 先红后绿（IRON-04）：正向（items 主形态）+ 边界（裸数组/value·name 键/去重/count 兜底/空输入）。
import { describe, expect, it } from 'vitest'
import { pickVisualTypes } from '../src/composables/workbenchChatContext'
import {
  VISUAL_GROUP_OPTION_VALUE,
  groupVisualTypes,
  visualFilterParams,
  visualGroupOptionOf,
  visualGroupSelectableOptions,
  visualScenarioOf,
} from '../src/composables/materialLibraryLogic'

describe('pickVisualTypes（/material/visual_types 容错解析）', () => {
  it('主形态：{items:[{visual_type,count}]} 保序提取 value+count', () => {
    const data = {
      items: [
        { visual_type: '白底透明图', count: 94677 },
        { visual_type: '电商上架图', count: 72274 },
        { visual_type: '白底图', count: 11812 },
      ],
    }
    expect(pickVisualTypes(data)).toEqual([
      { value: '白底透明图', count: 94677 },
      { value: '电商上架图', count: 72274 },
      { value: '白底图', count: 11812 },
    ])
  })

  it('兼容裸数组与 values 键、name/value 字段回落', () => {
    expect(pickVisualTypes([{ visual_type: '产品', count: 5 }])).toEqual([{ value: '产品', count: 5 }])
    expect(pickVisualTypes({ values: [{ name: '人物', count: 3 }] })).toEqual([{ value: '人物', count: 3 }])
    expect(pickVisualTypes({ items: [{ value: '  场景图  ', count: 7 }] })).toEqual([{ value: '场景图', count: 7 }])
    // 纯字符串条目：count 回 0
    expect(pickVisualTypes({ items: ['外观'] })).toEqual([{ value: '外观', count: 0 }])
  })

  it('去空/去重（同名取首个 count）/剔除 null，count 非有限或负数 → 0', () => {
    const data = {
      items: [
        { visual_type: '图表', count: 4510 },
        { visual_type: '图表', count: 9999 },
        { visual_type: '', count: 10 },
        { visual_type: null, count: 10 },
        null,
        { visual_type: '文字', count: -5 },
        { visual_type: '价格图', count: 'x' },
      ],
    }
    expect(pickVisualTypes(data)).toEqual([
      { value: '图表', count: 4510 },
      { value: '文字', count: 0 },
      { value: '价格图', count: 0 },
    ])
  })

  it('空输入/非数组/标量 → 空数组', () => {
    expect(pickVisualTypes({})).toEqual([])
    expect(pickVisualTypes([])).toEqual([])
    expect(pickVisualTypes(null)).toEqual([])
    expect(pickVisualTypes(undefined)).toEqual([])
    expect(pickVisualTypes('abc')).toEqual([])
    expect(pickVisualTypes({ items: 'not-array' })).toEqual([])
  })
})

describe('visualScenarioOf（raw visual_type → 场景大类）', () => {
  it('干净类按关键字命中优先级', () => {
    expect(visualScenarioOf('白底图')).toBe('usable')
    expect(visualScenarioOf('白底透明图')).toBe('usable')
    expect(visualScenarioOf('product_view')).toBe('usable')
    expect(visualScenarioOf('电商上架图')).toBe('ecommerce')
    expect(visualScenarioOf('详情图')).toBe('ecommerce')
    expect(visualScenarioOf('实拍图')).toBe('ecommerce')
    expect(visualScenarioOf('平台截图')).toBe('reprocess')
    expect(visualScenarioOf('价格图')).toBe('reprocess')
    expect(visualScenarioOf('文字')).toBe('misc')
    expect(visualScenarioOf('图表')).toBe('misc')
    expect(visualScenarioOf('其他')).toBe('misc')
  })
  it('需重处理优先于可用/电商（平台截图含“图”不致误归）', () => {
    expect(visualScenarioOf('价格图')).toBe('reprocess')
  })
  it('复合类按所含关键字归首个命中大类；未命中/空 → other', () => {
    expect(visualScenarioOf('产品/外观')).toBe('usable') // 含产品
    expect(visualScenarioOf('人物/动作')).toBe('ecommerce') // 电商先于杂图
    expect(visualScenarioOf('人物/文字')).toBe('ecommerce') // 含人物
    expect(visualScenarioOf('文字/图表')).toBe('misc')
    expect(visualScenarioOf('未知新类')).toBe('other')
    expect(visualScenarioOf('')).toBe('other')
    expect(visualScenarioOf('  ')).toBe('other')
  })
})

describe('groupVisualTypes（场景聚合）', () => {
  it('固定组序可用→电商→需重处理→杂图→其他，剔除空组，total=count 之和', () => {
    const list = [
      { value: '白底透明图', count: 94677 },
      { value: '电商上架图', count: 72274 },
      { value: '平台截图', count: 40547 },
      { value: '白底图', count: 11812 },
      { value: '价格图', count: 1087 },
      { value: '文字', count: 1665 },
    ]
    const groups = groupVisualTypes(list)
    expect(groups.map((g) => g.key)).toEqual(['usable', 'ecommerce', 'reprocess', 'misc'])
    expect(groups[0].items.map((i) => i.value)).toEqual(['白底透明图', '白底图'])
    expect(groups[0].total).toBe(94677 + 11812)
    expect(groups[2].total).toBe(40547 + 1087)
    // 组内保持入参（服务端 count 降序）原序
    expect(groups[1].items.map((i) => i.value)).toEqual(['电商上架图'])
  })
  it('未命中落 other 兑底；空 value 项跳过', () => {
    const groups = groupVisualTypes([{ value: '未知新类', count: 5 }, { value: '  ', count: 9 }])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('other')
    expect(groups[0].items).toEqual([{ value: '未知新类', count: 5 }])
  })
  it('空/非法入参 → []，不改入参', () => {
    expect(groupVisualTypes([])).toEqual([])
    expect(groupVisualTypes(null)).toEqual([])
    expect(groupVisualTypes(undefined)).toEqual([])
    const src = [{ value: '白底图', count: 3 }]
    const snapshot = JSON.stringify(src)
    groupVisualTypes(src)
    expect(JSON.stringify(src)).toBe(snapshot)
  })
})

describe('整组可选（2026-12-06 用户裁决：〔整组〕哨兵 → purpose=product 服务端产品图口径）', () => {
  const groups = groupVisualTypes([
    { value: '白底透明图', count: 94785 },
    { value: '电商上架图', count: 72688 },
    { value: '白底图', count: 11812 },
  ])
  const usable = groups.find((g) => g.key === 'usable')!
  const ecommerce = groups.find((g) => g.key === 'ecommerce')!

  it('仅 usable 组有整组选项（哨兵值不与 raw 撞名），其余组 null 不加', () => {
    expect(visualGroupOptionOf(usable)?.value).toBe(VISUAL_GROUP_OPTION_VALUE)
    expect(VISUAL_GROUP_OPTION_VALUE.startsWith('__')).toBe(true)
    expect(visualGroupOptionOf(ecommerce)).toBeNull()
    expect(visualGroupOptionOf({ ...usable, key: 'misc' })).toBeNull()
  })

  it('usable 组选项列表=〔整组〕在首 + raw 成员沿旧渲染（label 含 count）', () => {
    const opts = visualGroupSelectableOptions(usable)
    expect(opts[0]).toEqual({ value: VISUAL_GROUP_OPTION_VALUE, label: '〔整组〕白底/透明/产品（产品图口径）' })
    expect(opts.slice(1)).toEqual([
      { value: '白底透明图', label: '白底透明图 (94785)' },
      { value: '白底图', label: '白底图 (11812)' },
    ])
    // 无整组选项的组只含 raw 成员
    expect(visualGroupSelectableOptions(ecommerce)).toEqual([
      { value: '电商上架图', label: '电商上架图 (72688)' },
    ])
  })

  it('选中值 → 过滤参数映射：哨兵 → purpose=product 且不带 visual_type（两口径互斥不叠加）', () => {
    expect(visualFilterParams(VISUAL_GROUP_OPTION_VALUE)).toEqual({ visualType: '', purpose: 'product' })
  })
  it('raw 值 → visual_type、purpose 空；\'\' → 都不带（=全部）', () => {
    expect(visualFilterParams('白底透明图')).toEqual({ visualType: '白底透明图', purpose: '' })
    expect(visualFilterParams('')).toEqual({ visualType: '', purpose: '' })
    expect(visualFilterParams('  ')).toEqual({ visualType: '', purpose: '' })
  })
})
