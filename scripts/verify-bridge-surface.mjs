/**
 * verify-bridge-surface — 桥面对账 gate（2026-10-20 桥面事故根治）。
 *
 * 事故：0.2.1-rc.2 壳基线升级把文件路径桥从 __DSH_DESKTOP_FILE_PATH__ 换成
 * 上游 __DSH_HOST_PATHS__，消费端（dsh-tintin-* 各 bundle）还在试旧名——
 * 类型检查/单测/行数基线全绿灯，功能静默失效（媒体工具拖入/选择全断）。
 *
 * 本 gate 把「壳暴露什么」与「消费端用什么」锁在同一份
 * scripts/bridge-surface.json 上。壳 = TinTin 通道包（消费端只跑在它的窗口里；通道内上游那
 * 部分 preload 与 Beta 逐字相同，由 verify-desktop-variants 把关）。上游 v2.0.24-next 起
 * preload 不再是单个 src/preload.ts：主窗口 = src/preload-app.ts + TinTin 包装层
 * src/tintin/tintin-preload-app.ts，页面级 = browser-page-preload / studio-preload，清单
 * preloads 按窗口类别逐文件登记（main / scoped / other）。
 *   A. 壳的暴露面与清单双向相等：main / scoped 源内的 exposeInMainWorld 字面量 ⊆ 对应类别
 *      （新增/改名桥必须显式更新 JSON——review diff 一眼可见）；清单里的每个桥名也必须真被
 *      对应类别的源暴露（壳改了名、清单还留着旧名 = fail）；通道内暴露了桥却没在 preloads
 *      登记的源 = fail；
 *   B. dsh-tintin-* 源内消费的 window.<桥名> ⊆ exposure.preload ∪ scoped
 *      ∪ legacyFallbacks（未声明桥名直接 fail）；
 *   C. 含 legacyFallback 桥名的文件必须同时引用其 pairedPrimary 现行主桥
 *      （死桥独写 = fail，根治"消费点只试旧名"的回归形态）。
 * 与 scripts/verify-tintin-gate.mjs 同构：check 函数可注入，node --test 单测。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BRIDGE_NAME_PATTERN = /(?:\(\s*window as any\s*\)|\bwindow)\s*\.\s*(__DSH_[A-Za-z0-9_]+__|dshDesktop[A-Za-z0-9_]*)/g
const EXPOSE_LITERAL_PATTERN = /exposeInMainWorld\(\s*(?:'([^']+)'|"([^"]+)")\s*,/g

/** 列出目录下按扩展名过滤的源文件（跳过 excludedParts 目录段；readdir 可注入）。 */
export function listSourceFiles(root, options, readdir = defaultReaddir) {
  const { scanRoots, scanExcludedParts, scanExtensions } = options
  const excluded = new Set(scanExcludedParts)
  const extensions = new Set(scanExtensions)
  const files = []
  const walk = (directory) => {
    for (const entry of readdir(directory)) {
      if (entry.isDirectory()) {
        if (!excluded.has(entry.name)) walk(join(directory, entry.name))
      } else if (extensions.has(entry.name.slice(entry.name.lastIndexOf('.')))) {
        files.push(join(directory, entry.name))
      }
    }
  }
  for (const item of scanRoots) {
    const directory = join(root, item)
    let entries
    try { entries = readdir(directory) } catch { continue }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!excluded.has(entry.name)) walk(join(directory, entry.name))
      } else if (extensions.has(entry.name.slice(entry.name.lastIndexOf('.')))) {
        files.push(join(directory, entry.name))
      }
    }
  }
  return files.sort()
}

const defaultReaddir = (directory) => readdirSync(directory, { withFileTypes: true })

/** 提取文本内消费的全部桥名（window.X / (window as any).X）。 */
export function consumedBridgeNames(text) {
  const names = new Set()
  for (const match of text.matchAll(BRIDGE_NAME_PATTERN)) names.add(match[1])
  return names
}

/** 提取 preload 源内 exposeInMainWorld 的字面量桥名。 */
export function exposedLiteralNames(text) {
  const names = new Set()
  for (const match of text.matchAll(EXPOSE_LITERAL_PATTERN)) {
    names.add(match[1] ?? match[2])
  }
  return names
}

/** 通道内可能暴露桥的 preload 源：src/preload*.ts 与 src/tintin/*preload*.ts，path → 源文本。 */
export function channelPreloadSources(root, channel, readdir = defaultReaddir, read = path => readFileSync(path, 'utf8')) {
  const sources = {}
  for (const directory of [`${channel}/src`, `${channel}/src/tintin`]) {
    for (const entry of readdir(join(root, ...directory.split('/')))) {
      if (!entry.isDirectory() && /preload.*\.ts$/u.test(entry.name)) {
        const path = `${directory}/${entry.name}`
        sources[path] = read(join(root, ...path.split('/')))
      }
    }
  }
  return sources
}

/** 暴露了桥、却没在清单 preloads 下登记的通道 preload 源；不暴露任何桥的辅助模块无需登记。 */
export function unclassifiedPreloadSources(candidateSources, classified) {
  const violations = []
  for (const [path, text] of Object.entries(candidateSources)) {
    if (!classified.has(path) && exposedLiteralNames(text).size > 0) {
      violations.push(`${path}: exposes a bridge but is not listed under preloads in scripts/bridge-surface.json — classify it as main, scoped or other`)
    }
  }
  return violations
}

/**
 * 纯检查核心：返回违规列表（空数组 = 通过）。
 * files: [{ path, text }]；manifest = scripts/bridge-surface.json 解析结果；
 * preloadSources: 壳的 preload 源，path → { kind: 'main' | 'scoped' | 'other', text }。
 */
export function verifyBridgeSurface({ files, manifest, preloadSources }) {
  const violations = []
  const declared = { preload: new Set(manifest.exposure.preload), scoped: new Set(manifest.exposure.scoped) }
  const legacyByName = new Map(manifest.legacyFallbacks.map(item => [item.name, item]))
  const allowed = new Set([...declared.preload, ...declared.scoped, ...legacyByName.keys()])
  const exposed = { main: new Set(), scoped: new Set() }
  const declaredBy = { main: declared.preload, scoped: declared.scoped }

  // A. 暴露面与清单双向相等；other 窗口（设置壳、账号窗）的桥只要求源已登记
  // exposure.preload ↔ main 源，exposure.scoped ↔ scoped 源
  const lists = { main: 'preload', scoped: 'scoped' }
  for (const [path, source] of Object.entries(preloadSources)) {
    const kind = source.kind
    for (const name of exposedLiteralNames(source.text)) {
      if (kind === 'other') continue
      exposed[kind].add(name)
      if (!declaredBy[kind].has(name)) {
        violations.push(`${path}: ${kind} preload exposes undeclared bridge '${name}' — update scripts/bridge-surface.json (exposure.${lists[kind]})`)
      }
    }
  }
  for (const [kind, list] of Object.entries(lists)) {
    for (const name of declaredBy[kind]) {
      if (!exposed[kind].has(name)) {
        violations.push(`scripts/bridge-surface.json: exposure.${list} declares '${name}', which no ${kind} preload of the channel exposes — the shell renamed or removed it`)
      }
    }
  }

  // B. 消费端桥名 ⊆ 声明全集；C. legacy 必须与现行主桥同文件成对
  for (const file of files) {
    const names = consumedBridgeNames(file.text)
    for (const name of names) {
      if (allowed.has(name)) continue
      violations.push(`${file.path}: consumes undeclared bridge 'window.${name}' — declare it in scripts/bridge-surface.json or switch to the current contract`)
    }
    for (const legacy of legacyByName.values()) {
      if (!names.has(legacy.name)) continue
      if (!names.has(legacy.pairedPrimary)) {
        violations.push(`${file.path}: legacy bridge 'window.${legacy.name}' without its current primary 'window.${legacy.pairedPrimary}' in the same file — dead-name-only probes are how the 2026-10-20 outage shipped`)
      }
    }
  }
  return violations
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const manifest = JSON.parse(readFileSync(join(root, 'scripts', 'bridge-surface.json'), 'utf8'))
  const classified = new Set(Object.values(manifest.preloads).flat())
  const preloadSources = {}
  for (const [kind, paths] of Object.entries(manifest.preloads)) {
    for (const path of paths) preloadSources[path] = { kind, text: readFileSync(join(root, ...path.split('/')), 'utf8') }
  }
  const files = listSourceFiles(root, manifest).map(path => ({
    path: path.slice(root.length + 1).replaceAll('\\', '/'),
    text: readFileSync(path, 'utf8'),
  }))
  const violations = [
    ...unclassifiedPreloadSources(channelPreloadSources(root, manifest.channel), classified),
    ...verifyBridgeSurface({ files, manifest, preloadSources }),
  ]
  if (violations.length > 0) {
    process.stderr.write(`verify-bridge-surface: FAILED\n- ${violations.join('\n- ')}\n`)
    process.exit(1)
  }
  process.stdout.write(`verify-bridge-surface: OK — ${files.length} source files reconciled against ${manifest.exposure.preload.length} main and ${manifest.exposure.scoped.length} page-level bridges of the TinTin channel\n`)
}
