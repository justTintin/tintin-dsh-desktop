// Fetch the vendored OpenFilm runtime into the TinTin channel's packaging
// resources (same shape as fetch-tintin-binaries.mjs in dsh-tintin-browser:
// populate tintin-resources/, ship via extraResources, commit nothing).
//
//   node scripts/fetch-openfilm-runtime.mjs
//
// Lands:
//   tintin-resources/bin/openfilm.cmd         shim: node.exe + the packaged CLI
//   tintin-resources/openfilm/                npm install tree + bin/node.exe
//   tintin-resources/playwright-browsers/     headless Chromium builds (PLAYWRIGHT_BROWSERS_PATH)
//   tintin-resources/openfilm-libs/three/     three.js 0.184 module + Font/TTF loaders (+opentype)
//
// three.js is pinned to the version the official examples import (one-prompt
// uses 0.184.0). Films must render offline: the skill tells the agent to copy
// these into the project's lib/ and point the page import map at them instead
// of jsDelivr.
//
// node.exe deliberately does NOT sit in bin/ beside ffmpeg: CreateProcess
// resolves spawned bare names from the parent exe's directory BEFORE PATH, so
// a node-in-bin parent would pin `ffmpeg` to the vendored (often AV-distrusted)
// binary and defeat system-ffmpeg precedence (1017 实测). Kept inside the
// openfilm tree, `ffmpeg` resolves through PATH: system first, resources/bin
// (main-hook append) as fallback.
//
// Pinned versions keep installers reproducible; bump deliberately. Overrides:
// TINTIN_NODE_VERSION, TINTIN_OPENFILM_VERSION. Mirrors fall back to npmmirror
// when the primary host is unreachable (1012/1015 阻断先例).
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

// 打包应用自愈模式(2026-11-17 修复③): plugin.js kick 时设 TINTIN_RESOURCES_TARGET=
// <应用 resources 目录>,全部产物落到该目录(免安装目录/已装应用都能自愈),并跳过
// playwright browsers 段(应用首跑下载兜底);未设 env = 工作区打包资源模式,行为不变。
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
const scriptDir = dirname(fileURLToPath(import.meta.url))
const packagedMode = Boolean(process.env.TINTIN_RESOURCES_TARGET)
  // 自动检测: 打包应用里脚本位于 resources/app/node_modules/dsh-tintin-bundle/scripts,
  // 上三级有 app/package.json(工作区该路径不存在)。免安装目录直接跑本脚本也能自愈。
  || existsSync(join(scriptDir, '..', '..', '..', 'app', 'package.json'))
const resourcesDir = process.env.TINTIN_RESOURCES_TARGET
  ?? (packagedMode ? resolve(scriptDir, '..', '..', '..') : join(repoRoot, 'dsh-plugin-desktop-tintin', 'tintin-resources'))
const binDir = join(resourcesDir, 'bin')
const openfilmDir = join(resourcesDir, 'openfilm')
const browsersDir = join(resourcesDir, 'playwright-browsers')
const threeDir = join(resourcesDir, 'openfilm-libs', 'three')

const NODE_VERSION = process.env.TINTIN_NODE_VERSION ?? '22.23.2'
const OPENFILM_VERSION = process.env.TINTIN_OPENFILM_VERSION ?? '0.5.5'
const THREE_VERSION = process.env.TINTIN_THREE_VERSION ?? '0.184.0'
/** three package paths → vendored paths (the loaders' own relative imports stay valid). */
const THREE_FILES = [
  ['build/three.module.js', 'three.module.js'],
  ['build/three.core.js', 'three.core.js'],
  ['examples/jsm/loaders/FontLoader.js', 'addons/loaders/FontLoader.js'],
  ['examples/jsm/loaders/TTFLoader.js', 'addons/loaders/TTFLoader.js'],
  ['examples/jsm/libs/opentype.module.js', 'addons/libs/opentype.module.js'],
  ['LICENSE', 'LICENSE'],
]
const NODE_MIRRORS = [
  `https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe`,
  `https://npmmirror.com/mirrors/node/v${NODE_VERSION}/win-x64/node.exe`,
]
const NPM_REGISTRIES = [process.env.npm_config_registry, 'https://registry.npmmirror.com'].filter(Boolean)

for (const dir of [binDir, openfilmDir, browsersDir]) mkdirSync(dir, { recursive: true })

function fetchTo(urls, dest) {
  for (const url of urls) {
    console.log(`fetch ${url}`)
    // 2026-11-20 报障（打包 4/7 半小时无进展）：fetch 无超时——被限速的连接不会失败
    // 只会龟速爬（实测 nodejs.org ~8KB/s，87MB 要 3 小时），永远不会切到下一个镜像。
    // 总时长超时（300s，>87MB@500KB/s）触发失败→自动换 npmmirror 镜像重试。
    const res = spawnSync(process.execPath, ['-e', `
      const { pipeline } = require('node:stream/promises'); const fs = require('node:fs');
      fetch(process.argv[1], { signal: AbortSignal.timeout(300000) }).then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status)
        return pipeline(r.body, fs.createWriteStream(process.argv[2]))
      }).then(() => console.log('OK')).catch((e) => { console.error(e.message); process.exit(1) })
    `, url, dest], { stdio: 'inherit' })
    if (res.status === 0 && existsSync(dest)) return true
    console.error(`failed from ${url}`)
  }
  return false
}

// 1. node.exe — standalone binary, no archive extraction needed; lives inside
// the openfilm tree, not in bin/ (see the CreateProcess note above).
const nodeExe = join(openfilmDir, 'bin', 'node.exe')
mkdirSync(dirname(nodeExe), { recursive: true })
if (existsSync(nodeExe)) {
  console.log(`node.exe v${NODE_VERSION} already present`)
} else if (!fetchTo(NODE_MIRRORS, nodeExe)) {
  console.error(`node.exe v${NODE_VERSION} unreachable from all mirrors — set TINTIN_NODE_VERSION`)
  process.exitCode = 1
}

// 2. openfilm package tree — a project package.json first: without it npm
// climbs to the nearest manifest and treats dsh-plugin-desktop-tintin as the
// install root (1017 事故:拆了工作区 node_modules 还写入依赖)。
const projectPkg = join(openfilmDir, 'package.json')
writeFileSync(projectPkg, JSON.stringify({
  name: 'tintin-openfilm-runtime', private: true, version: '0.0.0',
}, null, 2) + '\n')
const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
if (!existsSync(npmCli)) {
  console.error(`npm CLI not found at ${npmCli}`)
  process.exitCode = 1
} else {
  // Reinstall when the vendored tree is absent or not the pinned version — a
  // bare existsSync kept an old tree forever after a version bump (0.2.2→0.2.5).
  const vendoredPkg = join(openfilmDir, 'node_modules', 'openfilm', 'package.json')
  let installed = false
  try { installed = JSON.parse(readFileSync(vendoredPkg, 'utf8')).version === OPENFILM_VERSION } catch { /* absent or unreadable: install */ }
  if (installed) console.log(`openfilm@${OPENFILM_VERSION} already vendored`)
  for (const registry of installed ? [] : NPM_REGISTRIES) {
    console.log(`npm install openfilm@${OPENFILM_VERSION} (registry ${registry})`)
    const res = spawnSync(process.execPath, [npmCli, 'install',
      `openfilm@${OPENFILM_VERSION}`, '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'],
    { cwd: openfilmDir, stdio: 'inherit', env: { ...process.env, npm_config_registry: registry } })
    installed = res.status === 0 && existsSync(join(openfilmDir, 'node_modules', 'openfilm', 'package.json'))
    if (installed) {
      /* 重新安装=运行时版本变了: 原厂编辑器 dist 随之换代。壳构建留存的那份「原厂 dist」(dist.stock, 恢复用)
         是旧版的, 且此后包内的 dist 会被壳构建覆盖、再也取不到新原厂 —— 所以趁 dist 还是原厂的样子,
         把旧的 dist.stock 清掉, 让下一次壳构建重新留存(2026-12-12 随 0.5.5 升级)。仅工作区模式。 */
      if (!packagedMode) {
        const stock = join(repoRoot, 'dsh-tintin-bundle', 'openfilm-shell', 'dist.stock')
        if (existsSync(stock)) {
          rmSync(stock, { recursive: true, force: true })
          console.log(`openfilm reinstalled: stale stock editor dist removed (${stock}) — the next shell build keeps the new one`)
        }
      }
      break
    }
  }
  if (!installed) {
    console.error('openfilm install failed from all registries — set TINTIN_OPENFILM_VERSION')
    process.exitCode = 1
  }
}

// 2b. skills 整目录补拷（2026-11-13 用户报障「明明已装却判运行时未安装」）：npm 包
// 产物不含 skills/（仓库工作区 openfilm 才带，~2MB 七个技能）——skills 抽屉与
// openfilm:skills 的 runtimeOk 探测都要它。npm install 重置 openfilm 包，因此与
// tintin provider 同款「每次 fetch 后重拷」（幂等，含 install 跳过时）。
// 打包模式技能源=bundle 自带副本(2026-11-17 修复③)：dsh-tintin-bundle/lib/openfilm/
// openfilm-skills/（构建时随包携带），工作区路径在打包应用里不存在。
const wsSkills = packagedMode
  ? join(scriptDir, '..', 'lib', 'openfilm', 'openfilm-skills')
  : join(repoRoot, 'node_modules', 'openfilm', 'skills')
const skillsDst = join(openfilmDir, 'node_modules', 'openfilm', 'skills')
if (existsSync(wsSkills)) {
  rmSync(skillsDst, { recursive: true, force: true })
  cpSync(wsSkills, skillsDst, { recursive: true })
  console.log(`openfilm skills vendored (${readdirSync(skillsDst).length} entries)`)
} else {
  console.warn(`skills seed missing at ${wsSkills} — 跳过补拷（技能抽屉将为空,视频剪辑本体不受影响）`)
}

// 2c. TinTin 一等 provider（2026-11-09 用户裁决：TinTin 服务=内置连接服务，不借 OpenAI 外皮）：
// 源文件在 dsh-tintin-bundle/lib/openfilm/providers/tintin.mjs（tracked）；npm install 重置整个
// openfilm 包，因此每次 fetch 后重拷并挂进 providers/index.mjs（幂等，含 install 跳过时）。
// 路径改为脚本相对(2026-11-17 修复③)：scripts/.. = bundle 根,工作区与打包应用两模式通用。
// 2026-12-12 随 OpenFilm 0.4.0→0.5.5：index.mjs 的结构变了 —— 没有 keenable.mjs 和 BUILT_IN 数组了，
// 服务 = 插件带入的(SHIPPED) + 内核的(KERNEL: openfilm, local) 组成 BASE，freshProviders 每次按 BASE
// 重建清单，所以挂载点是「import 行 + BASE 数组」两处。锚点对不上 = 立刻报错退出：0.4 的两个锚点串
// 在 0.5.5 上都不存在，旧写法（对不上就不改）会让 TinTin 服务悄悄消失而脚本照样报 OK。
const tintinSrc = join(scriptDir, '..', 'lib', 'openfilm', 'providers', 'tintin.mjs')
const tintinDst = join(openfilmDir, 'node_modules', 'openfilm', 'studio', 'server', 'providers', 'tintin.mjs')
const tintinIdx = join(openfilmDir, 'node_modules', 'openfilm', 'studio', 'server', 'providers', 'index.mjs')
const TINTIN_IMPORT = "import tintin from './tintin.mjs';"
const IMPORT_AT = "import local from './local.mjs';"
const BASE_AT = 'const BASE = [...SHIPPED, ...KERNEL];'
const BASE_WITH = 'const BASE = [...SHIPPED, openfilm, tintin, local];'
const tintinFailed = (why) => {
  console.error(`tintin provider: ${why} —— TinTin 服务端不会出现在视频剪辑的连接服务里`)
  process.exitCode = 1
}
if (!existsSync(tintinSrc)) tintinFailed(`源文件不在 ${tintinSrc}`)
else if (!existsSync(tintinIdx)) tintinFailed(`openfilm 包里没有 providers/index.mjs（${tintinIdx}）`)
else {
  copyFileSync(tintinSrc, tintinDst)
  let idx = readFileSync(tintinIdx, 'utf8')
  if (!idx.includes(TINTIN_IMPORT)) {
    if (!idx.includes(IMPORT_AT) || !idx.includes(BASE_AT)) {
      tintinFailed(`providers/index.mjs 的挂载点对不上（OpenFilm ${OPENFILM_VERSION} 的结构又变了？）—— 缺: ${!idx.includes(IMPORT_AT) ? IMPORT_AT : ''} ${!idx.includes(BASE_AT) ? BASE_AT : ''}`)
    } else {
      idx = idx.replace(IMPORT_AT, `${IMPORT_AT}\n${TINTIN_IMPORT}`).replace(BASE_AT, BASE_WITH)
      writeFileSync(tintinIdx, idx)
    }
  }
  /* 以落盘的结果为准复核，不以「改过」为准 */
  const now = existsSync(tintinIdx) ? readFileSync(tintinIdx, 'utf8') : ''
  if (now.includes(TINTIN_IMPORT) && now.includes(BASE_WITH) && existsSync(tintinDst)) {
    console.log('tintin provider vendored + registered in providers/index.mjs')
  } else if (!process.exitCode) tintinFailed('挂载后复核未通过')
}
// 3. Playwright browsers — the build matching the vendored playwright-core,
// into PLAYWRIGHT_BROWSERS_PATH so the packaged app never first-run-downloads.
// 打包模式跳过(2026-11-17 修复③): 浏览器 ~700MB 不进应用目录,由应用首跑下载兜底。
const playwrightCli = join(openfilmDir, 'node_modules', 'playwright-core', 'cli.js')
if (packagedMode) {
  console.log('packaged mode: playwright browsers 由应用首跑下载兜底——此处跳过')
} else if (existsSync(playwrightCli)) {
  console.log('playwright install chromium (headless shell + deps)')
  const res = spawnSync(process.execPath, [playwrightCli, 'install', 'chromium'], {
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersDir },
  })
  if (res.status !== 0) {
    console.error('playwright browser install failed — openfilm would first-run-download instead')
    process.exitCode = 1
  }
} else if (existsSync(join(openfilmDir, 'node_modules', 'openfilm'))) {
  console.error(`playwright-core CLI missing at ${playwrightCli}`)
  process.exitCode = 1
}

// 3b. three.js — the version the official examples import, module + the
// Font/TTF loader closure (TTFLoader pulls opentype). Text files, ~1.1 MB.
const threePresent = () => existsSync(join(threeDir, 'VERSION'))
  && THREE_FILES.every(([, to]) => existsSync(join(threeDir, to)))
if (threePresent()) {
  console.log(`three.js ${THREE_VERSION} already present`)
} else {
  const work = mkdtempSync(join(tmpdir(), 'tintin-three-'))
  try {
    writeFileSync(join(work, 'package.json'), '{"name":"tintin-three-pack","private":true}\n')
    const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    // npm install (not pack+tar): tar on Windows reads `C:\…` as a remote host.
    const install = spawnSync(process.execPath, [npmCli, 'install', `three@${THREE_VERSION}`,
      '--omit=dev', '--no-audit', '--no-fund', '--registry=https://registry.npmmirror.com', '--loglevel=error'],
    { cwd: work, stdio: 'inherit' })
    const pkgRoot = join(work, 'node_modules', 'three')
    if (install.status === 0 && existsSync(pkgRoot)) {
      for (const [from, to] of THREE_FILES) {
        const dest = join(threeDir, to)
        mkdirSync(dirname(dest), { recursive: true })
        copyFileSync(join(pkgRoot, from), dest)
      }
      writeFileSync(join(threeDir, 'VERSION'), `${THREE_VERSION}\n`)
      console.log(`three.js ${THREE_VERSION} vendored in ${threeDir}`)
    } else {
      console.error(`three.js ${THREE_VERSION} fetch failed — films that use three would need the CDN`)
      process.exitCode = 1
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

// 4. The shim — bare `openfilm` on the agent shell's PATH once the app appends
// resources/bin (main-hook). Self-contained: sets the browsers path only when
// the environment lacks it. Node runs from the openfilm tree so its parent-exe
// directory holds no ffmpeg (CreateProcess parent-dir precedence, see above).
const shim = join(binDir, 'openfilm.cmd')
writeFileSync(shim, [
  '@echo off',
  'setlocal',
  'if "%PLAYWRIGHT_BROWSERS_PATH%"=="" if exist "%~dp0..\\playwright-browsers" set "PLAYWRIGHT_BROWSERS_PATH=%~dp0..\\playwright-browsers"',
  '"%~dp0..\\openfilm\\bin\\node.exe" "%~dp0..\\openfilm\\node_modules\\openfilm\\bin\\openfilm.mjs" %*',
  '',
].join('\r\n'))
console.log(`wrote ${shim}`)

const ok = existsSync(nodeExe)
  && existsSync(join(openfilmDir, 'node_modules', 'openfilm', 'bin', 'openfilm.mjs'))
  && existsSync(shim)
console.log(ok ? 'OK: OpenFilm runtime vendored in tintin-resources/' : 'incomplete — see errors above')
if (!ok) process.exitCode = 1
