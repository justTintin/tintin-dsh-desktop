// TinTin 的视频剪辑 shell 构建(第三行形态, 2026-10-23 用户裁决):官方 Studio 编辑器与
// 官方聊天两树一起编译,复刻 apps/desktop/shell/vite.config.ts 的结构。源树由
// fetch-openfilm-shell.mjs 按 pin 从 openfilm/openfilm 上游 vendor 到
// tintin-resources/openfilm-shell-src/(npm 包剥离了 studio/ui/src,不能用)。
// 构建产物由 build.mjs 覆盖 vendored openfilm 包的 studio/ui/dist —— 服务端零改动,
// 嵌入视图伺服的编辑器页就自带聊天。
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import type { Plugin as PostcssPlugin } from 'postcss';
import { dirname, join, normalize, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
/* 0.4 workbench 多入口+页面 import map(2026-11-20 报障「Failed to resolve module
   specifier openfilm/workbench/edit」根因):插件 browser 模块(plugins/<id>/ui.js,
   服务端原样伺服)以裸 specifier 指名 workbench,页面 import map 负责映射到构建
   产物——官方桌面壳 apps/desktop/shell/vite.config.ts 的三处接线(workbenches.ts
   助手/插件列表/rollup 入口),0.4 升级 vendor 了助手文件但本配置漏接线。 */
import { workbenchImportMap, workbenchInputs } from '../../dsh-plugin-desktop-tintin/tintin-resources/openfilm-shell-src/openfilm/studio/ui/workbenches.ts';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, '../../dsh-plugin-desktop-tintin/tintin-resources/openfilm-shell-src');
/* with forward slashes, as Vite names files on Windows too */
const STUDIO = normalize(join(SRC, 'openfilm/studio/ui/src') + '/');
const CHAT = normalize(join(SRC, 'chat') + '/');
/* vendor 的 openfilm 包(= 上游 packages/openfilm):它的 exports 说明每个 `openfilm/<子路径>` 是哪个文件 */
const OPENFILM = normalize(join(SRC, 'openfilm') + '/');
const OPENFILM_EXPORTS = (JSON.parse(readFileSync(join(OPENFILM, 'package.json'), 'utf8')) as { exports: Record<string, string> }).exports;
const SHARED = normalize(join(SRC, 'shared') + '/');
/* 各工作台插件的页面源码(0.5.5 起在上游仓库顶层 plugins/, 这里是 build.mjs 放的 junction, 真身在运行时包
   node_modules/openfilm/plugins 里; Vite 按 realpath 认它, 所以按这一段认) */
const PLUGIN_SOURCES = normalize('/node_modules/openfilm/plugins/');

/** `openfilm/<子路径>`:按 vendor 的 openfilm 包的 exports 找文件 —— `openfilm/studio-ui/*` 在 npm 包里指向被
    剥离的 src,与其它子路径一样都在 vendor 的包里(0.5.5: 插件的页面源码也按包名点名叫 openfilm/color、
    openfilm/kernel/seekable…; 上是 pnpm 工作区把包给了每个插件, npm 包不装)。带 `?raw` 这类后缀的先摘掉再
    查表。workbenchImportMap 先接手它共用的那几个名字(openfilm/studio、openfilm/color、openfilm/make…)。 */
function openfilmAliases(): Plugin {
  return {
    name: 'tintin-openfilm-alias',
    enforce: 'pre',
    resolveId(source) {
      if (source === '@openfilm/shared/markdown') return this.resolve(join(SHARED, 'markdown-blocks.ts'), undefined, { skipSelf: true });
      if (source === '@openfilm/shared') return this.resolve(join(SHARED, 'index.ts'), undefined, { skipSelf: true });
      if (!source.startsWith('openfilm/')) return null;
      const at = source.search(/\?|#/);
      /* exports 的键是 `./studio-ui/App.tsx` 这样的子路径(包名之后的部分) */
      const name = `./${source.slice('openfilm/'.length, at === -1 ? undefined : at)}`;
      const suffix = at === -1 ? '' : source.slice(at);
      const exact = OPENFILM_EXPORTS[name];
      let file = typeof exact === 'string' ? exact : null;
      if (file === null) {
        /* exports 里带 * 的条目(./color/transforms/*) */
        for (const [pattern, target] of Object.entries(OPENFILM_EXPORTS)) {
          const star = pattern.indexOf('*');
          if (star === -1 || !pattern.startsWith('./') || !pattern.endsWith('*')) continue;
          const head = pattern.slice(0, star), tail = pattern.slice(star + 1);
          if (name.startsWith(head) && name.endsWith(tail)) { file = target.replace('*', name.slice(head.length, name.length - tail.length)); break }
        }
      }
      if (file === null) return null;
      return this.resolve(`${normalize(join(OPENFILM, file))}${suffix}`, undefined, { skipSelf: true });
    },
  };
}

/**
 * 插件的页面源码点名自己的依赖(react、@xyflow/react、lucide-react、@tiptap/*…)时,按本工位的依赖解析:上游是
 * pnpm 工作区给每个插件装的(plugins/<id>/node_modules), npm 包不装插件 package.json 里的依赖, 而那些文件在
 * 运行时包的 node_modules 里, 往上找不到本工位 —— 与 build.mjs 给 vendor 树放的 node_modules junction 同一个
 * 用意。workbenchImportMap 先接手 react、react-dom 这几个页面共用的名字。
 */
function pluginDeps(): Plugin {
  return {
    name: 'tintin-plugin-deps',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (!importer || !normalize(importer).includes(PLUGIN_SOURCES)) return null;
      if (source.startsWith('.') || source.startsWith('/') || source.startsWith('\0') || source.startsWith('@/')) return null;
      return this.resolve(source, join(here, 'package.json'), { ...options, skipSelf: true });
    },
  };
}

/** `@/…` is the importing file's own tree: Studio's files and the chat's each name their `src` so. */
function twoTrees(): Plugin {
  return {
    name: 'tintin-two-trees',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (!source.startsWith('@/') || !importer) return null;
      const base = normalize(importer).startsWith(CHAT) ? CHAT : STUDIO;
      return this.resolve(join(base, source.slice(2)), importer, { ...options, skipSelf: true });
    },
  };
}

/**
 * The chat's styles, kept to the chat: every selector applies inside `.of-chat` (its column and its layer); `:root`,
 * `html` and `body` mean the chat itself; a theme on the page reaches the chat under it. Rules only a page of the
 * chat's own needed (its title bar, the see-through column, a theme from the system, the focus ring and the timeline
 * cursor Studio already has) are left out.
 */
const scopeChat: PostcssPlugin = {
  postcssPlugin: 'tintin-scope-chat',
  Once(root, { result }) {
    if (!normalize(result.opts.from ?? '').startsWith(CHAT)) return;
    root.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes$/i.test((rule.parent as { name: string }).name)) return;
      const selectors = new Set<string>();
      for (const raw of rule.selectors) {
        const s = raw.trim();
        if (/:not\(\[data-theme\]\)|data-assets-open|openfilm-inset-titlebar|openfilm-fullscreen|tl-scrubbing|data-focus-nav/.test(s)) continue;
        const page = /^(?::root|html|body)(?![\w-])/.exec(s);
        const theme = /^\[data-theme='(?:light|dark)'\]/.exec(s);
        if (page) selectors.add(`.of-chat${s.slice(page[0].length)}`);
        else if (theme) selectors.add(`${theme[0]} .of-chat${s.slice(theme[0].length)}`);
        else selectors.add(`.of-chat ${s}`);
      }
      if (selectors.size) rule.selectors = [...selectors];
      else rule.remove();
    });
  },
};

export default defineConfig({
  /* workbenchImportMap 在 openfilmAliases 之前: 页面与工作台共用的名字(openfilm/studio、react…)它先接手 */
  plugins: [twoTrees(), react(), tailwind(), workbenchImportMap(), openfilmAliases(), pluginDeps()],
  css: { postcss: { plugins: [scopeChat] } },
  /* one React for both trees (each would find its own package's otherwise) */
  resolve: { dedupe: ['react', 'react-dom', 'lucide-react'] },
  build: {
    outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false,
    /* a workbench's entry keeps what it exports (its element): it is imported by name, from outside the build */
    rollupOptions: {
      preserveEntrySignatures: 'exports-only',
      input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), ...workbenchInputs() },
    },
  },
});
