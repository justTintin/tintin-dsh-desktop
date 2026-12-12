/** node --test for scripts/verify-bridge-surface.mjs（纯函数注入式用例）。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  channelPreloadSources,
  consumedBridgeNames,
  exposedLiteralNames,
  listSourceFiles,
  unclassifiedPreloadSources,
  verifyBridgeSurface,
} from './verify-bridge-surface.mjs'

const manifest = () => JSON.parse(JSON.stringify({
  /* 'dshDesktopSetup' is what the "passes a reconciled surface" fixture preload exposes */
  exposure: { preload: ['__DSH_HOST_PATHS__', '__DSH_DIRECTORY_PICKER__', 'dshDesktopSetup'], scoped: ['dshDesktopBrowser'] },
  legacyFallbacks: [
    { name: 'dshDesktopFilePath', pairedPrimary: '__DSH_HOST_PATHS__' },
  ],
  scanRoots: ['pkg'],
  scanExcludedParts: ['node_modules'],
  scanExtensions: ['.js'],
}))

/** A shell whose exposure is exactly the manifest's: one main-window preload pair, one page-level preload. */
const reconciledPreloads = () => ({
  'p/src/preload-app.ts': { kind: 'main', text: "exposeInMainWorld('__DSH_HOST_PATHS__', {}); exposeInMainWorld('__DSH_DIRECTORY_PICKER__', {})" },
  'p/src/preload-locale.ts': { kind: 'main', text: 'export const syncNativeLocale = () => {}' },
  'p/src/tintin/browser-page-preload.ts': { kind: 'scoped', text: "exposeInMainWorld('dshDesktopBrowser', {})" },
  'p/src/preload-shell.ts': { kind: 'other', text: "exposeInMainWorld('desktopNext', {})" },
})

test('consumedBridgeNames captures literal, optional-chained, and TS as-any shapes', () => {
  const text = [
    "window.__DSH_HOST_PATHS__?.pathFor?.(f)",
    "(window as any).__DSH_DIRECTORY_PICKER__?.pick?.()",
    "window.dshDesktopFilePath?.forFile?.(f)",
    "window.dshDesktopActions.invoke(a)",
  ].join('\n')
  assert.deepEqual(
    [...consumedBridgeNames(text)].sort(),
    ['__DSH_DIRECTORY_PICKER__', '__DSH_HOST_PATHS__', 'dshDesktopActions', 'dshDesktopFilePath'],
  )
})

test('exposedLiteralNames reads string literals and ignores contract constants', () => {
  const text = [
    "contextBridge.exposeInMainWorld(DESKTOP_HOST_PATHS_BRIDGE, {})",
    "contextBridge.exposeInMainWorld('dshDesktopSaveFilePicker', {})",
  ].join('\n')
  assert.deepEqual([...exposedLiteralNames(text)], ['dshDesktopSaveFilePicker'])
})

test('verifyBridgeSurface passes a reconciled surface', () => {
  const violations = verifyBridgeSurface({
    manifest: manifest(),
    preloadSources: reconciledPreloads(),
    files: [
      { path: 'pkg/a.ts', text: "window.__DSH_HOST_PATHS__?.pathFor || window.dshDesktopFilePath?.forFile" },
      { path: 'pkg/b.ts', text: "window.dshDesktopBrowser.open()" },
    ],
  })
  assert.deepEqual(violations, [])
})

test('verifyBridgeSurface fails an undeclared consumer bridge', () => {
  const violations = verifyBridgeSurface({
    manifest: manifest(),
    preloadSources: reconciledPreloads(),
    files: [{ path: 'pkg/a.ts', text: 'window.__DSH_SECRET_BRIDGE__.open()' }],
  })
  assert.equal(violations.length, 1)
  assert.match(violations[0], /undeclared bridge 'window\.__DSH_SECRET_BRIDGE__'/)
})

test('verifyBridgeSurface fails a dead legacy name without its paired primary', () => {
  const violations = verifyBridgeSurface({
    manifest: manifest(),
    preloadSources: reconciledPreloads(),
    files: [{ path: 'pkg/a.ts', text: 'window.dshDesktopFilePath?.forFile?.(f)' }],
  })
  assert.equal(violations.length, 1)
  assert.match(violations[0], /legacy bridge 'window\.dshDesktopFilePath' without its current primary/)
})

test('verifyBridgeSurface fails a declared bridge the shell no longer exposes — the 2026-10-20 outage shape', () => {
  // The consumer and the manifest agree on the old name; the shell has moved on. Every other gate is green.
  const preloadSources = reconciledPreloads()
  preloadSources['p/src/preload-app.ts'] = { kind: 'main', text: "exposeInMainWorld('__DSH_DIRECTORY_PICKER__', {})" }
  const violations = verifyBridgeSurface({
    manifest: manifest(),
    preloadSources,
    files: [{ path: 'pkg/a.ts', text: 'window.__DSH_HOST_PATHS__?.pathFor?.(f)' }],
  })
  assert.deepEqual(violations, [
    "scripts/bridge-surface.json: exposure.preload declares '__DSH_HOST_PATHS__', which no main preload of the channel exposes — the shell renamed or removed it",
  ])
})

test('verifyBridgeSurface fails a scoped bridge exposed from the main preload', () => {
  const violations = verifyBridgeSurface({
    manifest: manifest(),
    preloadSources: { 'p/src/preload-app.ts': { kind: 'main', text: "exposeInMainWorld('dshDesktopBrowser', {})" } },
    files: [],
  })
  assert.ok(violations.some(violation => /undeclared bridge 'dshDesktopBrowser'/u.test(violation)))
})

test('verifyBridgeSurface fails a bridge exposed in the main window but missing from the manifest', () => {
  const violations = verifyBridgeSurface({
    manifest: manifest(),
    preloadSources: { ...reconciledPreloads(), 'p/src/preload-app.ts': { kind: 'main', text: "exposeInMainWorld('__DSH_HOST_PATHS__', {}); exposeInMainWorld('__DSH_DIRECTORY_PICKER__', {}); exposeInMainWorld('desktopNext', {})" } },
    files: [],
  })
  assert.deepEqual(violations, ["p/src/preload-app.ts: main preload exposes undeclared bridge 'desktopNext' — update scripts/bridge-surface.json (exposure.preload)"])
})

test('verifyBridgeSurface leaves the bridges of other windows out of the reconciled surface', () => {
  // The Settings shell and the account window expose their own bridges; no TinTin consumer runs there.
  assert.deepEqual(verifyBridgeSurface({ manifest: manifest(), preloadSources: reconciledPreloads(), files: [] }), [])
})

test('unclassifiedPreloadSources names a source that exposes a bridge and no helper module', () => {
  const candidates = {
    'p/src/preload-app.ts': "exposeInMainWorld('dshDesktop', {})",
    'p/src/preload-theme.ts': 'export const syncNativeTheme = () => {}',
    'p/src/tintin/tintin-preload-app.ts': "exposeInMainWorld('dshDesktopOpenFilm', {})",
  }
  assert.deepEqual(unclassifiedPreloadSources(candidates, new Set(['p/src/preload-app.ts'])), [
    'p/src/tintin/tintin-preload-app.ts: exposes a bridge but is not listed under preloads in scripts/bridge-surface.json — classify it as main, scoped or other',
  ])
})

test('channelPreloadSources lists every preload-named source of the channel with POSIX paths', () => {
  const table = {
    'root/pkg/src': [
      { name: 'preload-app.ts', isDirectory: () => false },
      { name: 'main.ts', isDirectory: () => false },
      { name: 'tintin', isDirectory: () => true },
    ],
    'root/pkg/src/tintin': [
      { name: 'tintin-preload-app.ts', isDirectory: () => false },
      { name: 'studio-preload.ts', isDirectory: () => false },
      { name: 'main-hook.ts', isDirectory: () => false },
    ],
  }
  const readdir = (directory) => {
    const entries = table[directory.replaceAll('\\', '/')]
    if (entries === undefined) throw new Error(`ENOENT: ${directory}`)
    return entries
  }
  const sources = channelPreloadSources('root', 'pkg', readdir, path => `source of ${path.replaceAll('\\', '/')}`)
  assert.deepEqual(sources, {
    'pkg/src/preload-app.ts': 'source of root/pkg/src/preload-app.ts',
    'pkg/src/tintin/tintin-preload-app.ts': 'source of root/pkg/src/tintin/tintin-preload-app.ts',
    'pkg/src/tintin/studio-preload.ts': 'source of root/pkg/src/tintin/studio-preload.ts',
  })
})

test('listSourceFiles walks declared roots and skips excluded directory parts', () => {
  const table = {
    'root/pkg': [
      { name: 'a.js', isDirectory: () => false },
      { name: 'sub', isDirectory: () => true },
      { name: 'node_modules', isDirectory: () => true },
    ],
    'root/pkg/sub': [{ name: 'b.ts', isDirectory: () => false }],
    'root/pkg/node_modules': [{ name: 'c.js', isDirectory: () => false }],
    'root/other': [{ name: 'd.js', isDirectory: () => false }],
  }
  const readdir = (directory) => {
    const entries = table[directory.replaceAll('\\', '/')]
    if (entries === undefined) throw new Error(`ENOENT: ${directory}`)
    return entries
  }
  const files = listSourceFiles('root', {
    scanRoots: ['pkg'],
    scanExcludedParts: ['node_modules'],
    scanExtensions: ['.js', '.ts'],
  }, readdir)
  assert.deepEqual(files.map(path => path.replaceAll('\\', '/')), ['root/pkg/a.js', 'root/pkg/sub/b.ts'])
})
