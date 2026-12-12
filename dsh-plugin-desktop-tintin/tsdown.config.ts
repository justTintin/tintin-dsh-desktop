import { existsSync, readdirSync } from 'node:fs'
import { defineConfig } from 'tsdown'

// Workers of the modules that only a variant following a newer DSH release carries; each runs from its own file in lib/.
const upstreamFamilyWorkers = existsSync('src/upstream-family')
  ? Object.fromEntries(readdirSync('src/upstream-family').filter(name => name.endsWith('-worker.ts'))
    .map(name => [name.slice(0, -'.ts'.length), `src/upstream-family/${name}`]))
  : {}

// Preloads of the channel's own native views (the Studio page and the browser UI page).
const TINTIN_VIEW_PRELOADS = {
  'studio-preload': 'src/tintin/studio-preload.ts',
  'browser-page-preload': 'src/tintin/browser-page-preload.ts',
}
const preload = (entry: Record<string, string>) => ({
  entry,
  outDir: 'lib', format: 'cjs' as const, platform: 'node' as const, target: 'es2024',
  fixedExtension: false, dts: false, clean: false,
  deps: { neverBundle: ['electron'] },
})

export default defineConfig([
  {
    // `main` is the channel's composition entry (src/tintin-main.ts): the hook that installs the
    // channel's main-process capabilities, then the bootstrap. It is the one entry that reaches
    // src/main.ts, so the bundle keeps that order; a second entry for the bootstrap alone would let
    // the bundler run the bootstrap from a shared chunk before the hook.
    entry: { 'diagnostics-export': 'src/diagnostics-export.ts', keybindings: 'src/keybindings.ts', recovery: 'src/recovery.ts', 'browser-guests': 'src/browser-guests.ts', permissions: 'src/permissions.ts', 'desktop-cli': 'src/desktop-cli.ts', 'plugin-cli': 'src/plugin-cli.ts', 'desktop-runtime': 'src/desktop-runtime.ts', main: 'src/tintin-main.ts', host: 'src/host/index.ts', 'host-resolution': 'src/host/resolution.ts', profiles: 'src/profiles.ts', extensions: 'src/extensions.ts', webserver: 'src/webserver.ts', 'startup-entries': 'src/host/startup-entries.ts', 'host-process': 'src/host-process.ts', 'web-document': 'src/web-document.ts', 'app-downloads': 'src/app-downloads.ts', ...upstreamFamilyWorkers },
    outDir: 'lib', format: 'esm', platform: 'node', target: 'es2024',
    // The Vite builds write lib/ while tsdown runs; the build script empties it beforehand with scripts/clean.mjs.
    fixedExtension: false, dts: false, clean: false,
    // The browser domain ships as TypeScript source; bundle it into the
    // channel entry instead of leaving it as a runtime package import.
    deps: { neverBundle: ['electron'], alwaysBundle: ['dsh-tintin-browser'] },
  },
  ...['preload-shell', 'preload-platform-account'].map(name => preload({ [name]: `src/${name}.ts` })),
  // TinTin's application-page preload wraps the framework's src/preload-app.ts and builds under
  // the name the main window loads (lib/preload-app.cjs).
  preload({ 'preload-app': 'src/tintin/tintin-preload-app.ts' }),
  ...Object.entries(TINTIN_VIEW_PRELOADS).map(([name, path]) => preload({ [name]: path })),
])
