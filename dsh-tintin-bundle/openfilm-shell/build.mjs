// Build the TinTin film shell (Studio editor + the official chat) and overlay the dist
// onto the vendored openfilm package's editor dir — the Studio server serves it unchanged
// (startStudio's default EDITOR_DIR), so the embedded view gains the chat with zero
// server changes. The stock dist is kept beside it as `dist.stock` once, for restore.
// 依赖由根 workspace 统一供给(已收编进 yarn workspaces;lexical 等钉定版本与官方聊天
// 一致,nmHoistingLimits 仍把安装产物隔离在本目录 node_modules,不与桌面包混树)。
import { cpSync, existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
/* 本环境的系统 TEMP 偶发拒绝 esbuild 清理其临时目录(权限/AV 竞争)—— 构建期改用工作区本地 TEMP。 */
const buildTemp = join(here, '.tmp')
mkdirSync(buildTemp, { recursive: true })
process.env.TEMP = buildTemp
process.env.TMP = buildTemp
const run = (command, args, options = {}) => {
  const res = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (res.status !== 0) {
    console.error(`build: ${command} ${args.join(' ')} failed (${res.status})`)
    process.exit(1)
  }
}

const sources = resolve(here, '../../dsh-plugin-desktop-tintin/tintin-resources/openfilm-shell-src')
for (const tree of ['openfilm', 'chat', 'shared']) {
  if (!existsSync(join(sources, tree))) {
    console.error(`build: missing vendored sources openfilm-shell-src/${tree} — run fetch-openfilm-shell.mjs first`)
    process.exit(1)
  }
}

if (!existsSync(join(here, 'node_modules'))) {
  console.error('build: openfilm-shell 依赖缺失 — 已由根 workspace 统一供给,请在仓库根执行 corepack yarn install')
  process.exit(1)
}

console.log('build: vite build')
/* vendor 树里的源码要解析本工位的依赖(React 19 等版本与桌面包隔离): 在 vendor 根放一个
   node_modules junction 指向工位依赖。目录名是门禁豁免段, 也不进 git; junction 免管理员
   权限, 非 Windows 用目录 symlink。 */
const vendorModules = join(sources, 'node_modules')
if (!existsSync(vendorModules)) {
  if (process.platform === 'win32') symlinkSync(join(here, 'node_modules'), vendorModules, 'junction')
  else symlinkSync(join(here, 'node_modules'), vendorModules, 'dir')
}
/* 0.5.5 起各工作台(剪辑/画布…)是带页面源码的插件: studio/ui/workbenches.ts 从 <它往上一层层>/plugins/
   读 plugins/<id>/plugin.json、package.json、ui.js 与 src/index.tsx 等, 与编辑器同一次编译才共用同一份
   React/Studio 模块(页面 import map 指向这些入口)。上游仓库里它们在顶层 plugins/(0.4 及之前在包内, 随
   packages/openfilm 整树 vendor); npm 包里带着同一份源码(去掉了测试), 版本与运行时天然一致 —— 所以不另
   vendor 一份(免得源码 pin 与运行时版本两处漂移), 而是按助手写死的相对路径 ../../../../plugins/ 在
   tintin-resources/ 下放一个 junction 指过去(2026-12-12 随 0.5.5 升级; 与上面 node_modules 的做法同款:
   junction 免管理员权限, 目录名已进 .gitignore, 打包的 extraResources 逐项点名也不带它)。 */
const resources = resolve(here, '../../dsh-plugin-desktop-tintin/tintin-resources')
const pluginSources = join(resources, 'plugins')
const pluginTarget = join(resources, 'openfilm', 'node_modules', 'openfilm', 'plugins')
const linked = (path) => { try { lstatSync(path); return true } catch { return false } }
if (!existsSync(pluginTarget)) {
  console.error('build: OpenFilm 运行时缺失(插件的工作台源码在其中) — 请在仓库根执行 corepack yarn workspace dsh-tintin-bundle fetch:openfilm')
  process.exit(1)
}
if (!linked(pluginSources)) {
  if (process.platform === 'win32') symlinkSync(pluginTarget, pluginSources, 'junction')
  else symlinkSync(pluginTarget, pluginSources, 'dir')
}
run(process.execPath, [join(here, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: here })

const dist = join(here, 'dist')
const editorDir = resolve(here, '../../dsh-plugin-desktop-tintin/tintin-resources/openfilm/node_modules/openfilm/studio/ui/dist')
const stock = resolve(here, 'dist.stock')
if (!existsSync(stock)) {
  console.log('build: keeping the stock editor dist as dist.stock (restore path)')
  cpSync(editorDir, stock, { recursive: true })
}
rmSync(editorDir, { recursive: true, force: true })
mkdirSync(editorDir, { recursive: true })
cpSync(dist, editorDir, { recursive: true })
console.log(`build: shell dist overlaid into ${editorDir}`)
