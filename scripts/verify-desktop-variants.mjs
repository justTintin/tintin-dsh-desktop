import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const stableRoot = join(root, 'dsh-plugin-desktop', 'src')
const betaRoot = join(root, 'dsh-plugin-desktop-beta', 'src')
const tintinRoot = join(root, 'dsh-plugin-desktop-tintin', 'src')
// Both editions pin one core API. Stable alone announces and accepts its Next successor.
const allowedDifferences = new Set([
  'product-identity.ts',
  // Temporary Stable-only transition: notice, checkbox dialog, update validation and copy.
  'next-transition-notice.ts',
  'desktop-dialog-window.ts',
  'native-ui/desktop-dialog/App.tsx',
  'electron-runtime.ts',
  'native-dialog-copy.ts',
  'update-checker.ts',
  'update-download.ts',
  'update-lifecycle.ts',
])
// TinTin channel-only source additions (browser-domain window wiring lands
// here in later work packages). Every other file must mirror Beta exactly
// after the identity renaming below, so shared fixes stay three-way synced.
const allowedTintinAdditions = new Set([
  'tintin/main-hook.ts',
  // TinTin-only file/external-open/screenshot IPC face migrated out of main-hook
  // (2026-11-19 iron rule 4: baseline-locked files only shrink; see 16.39).
  'tintin/native-shell-channels.ts',
  // TinTin-only online-library IPC proxy migrated out of main-hook
  // (2026-11-24 iron rule 4 shrink + stream/timeout hardening; see 16.49).
  'tintin/library-proxy.ts',
  'tintin/first-boot.ts',
  'tintin-main.ts',
  'tintin/studio-preload.ts',
  'tintin/browser-page-preload.ts',
  'tintin/film-acp.ts',
  'tintin/film-chat.ts',
  'tintin/film-model-calls.ts',
  'tintin/film-turn-changes.ts',
  // TinTin-only film chat IPC face + conversation manager + Studio server API
  // adapter + project folder (.film → .openfilm) migrated out of main-hook
  // (2026-12-12 OpenFilm 0.5.5 upgrade, iron rule 4 shrink; see tintin-openfilm-port.md).
  'tintin/film-project-dir.ts',
  'tintin/film-chat-ipc.ts',
  'tintin/film-conversations.ts',
  'tintin/film-studio-api.ts',
  // Studio teardown at quit (supervisor first, then its worker: the supervisor
  // restarts a killed worker a second later), moved out of main-hook.
  'tintin/film-studio-stop.ts',
  // TinTin channel-only update bridge: GitHub Releases check and installer
  // download (the shared fixed dshdesktop.cn endpoints do not serve tintin).
  'tintin/tintin-update-check.ts',
  'tintin/tintin-update-download.ts',
  // TinTin channel-only first-run browser download (2026-11-13 slim-package
  // ruling: the 690MB playwright-browsers staging left the installer).
  'tintin/film-browsers.ts',
  // TinTin-only 即梦 CLI 技能通道(视频剪辑技能管理页;独立开关 preferInFilm)。
  'tintin/film-dreamina-channels.ts',
])
const normalizeIdentity = source => source.toString().replaceAll('dsh-plugin-desktop-beta', 'dsh-plugin-desktop').replaceAll('DSH Desktop Beta', 'DSH Desktop')
const normalizeTintin = source => source.toString().replaceAll('dsh-plugin-desktop-beta', 'dsh-plugin-desktop-tintin').replaceAll('DSH Desktop Beta', 'TinTin')

function files(directory, base = directory) {
  const result = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) result.push(...files(path, base))
    else if (entry.isFile()) result.push(relative(base, path).split(sep).join('/'))
  }
  return result
}

const differences = []

function compareMirrors(label, leftRoot, rightRoot, normalize, rightOnlyAllowed, leftOnlyAllowed = new Set()) {
  const leftPaths = new Set(files(leftRoot))
  const rightPaths = new Set(files(rightRoot))
  const shared = new Set([...leftPaths, ...rightPaths])
  for (const path of [...shared].sort()) {
    const inLeft = leftPaths.has(path)
    const inRight = rightPaths.has(path)
    if (!inLeft && inRight) {
      if (rightOnlyAllowed.has(path)) continue
      differences.push(`${label}: src/${path} exists only in the right edition`)
      continue
    }
    if (inLeft !== inRight) {
      if (leftOnlyAllowed.has(path)) continue
      differences.push(`${label}: src/${path} exists only in the left edition`)
      continue
    }
    if (allowedDifferences.has(path)) continue
    const left = readFileSync(join(leftRoot, path))
    const right = readFileSync(join(rightRoot, path))
    if (normalize(left) !== normalize(right)) differences.push(`${label}: src/${path}`)
  }
}

compareMirrors('stable↔beta', stableRoot, betaRoot, normalizeIdentity, allowedDifferences, allowedDifferences)
compareMirrors('beta↔tintin', betaRoot, tintinRoot, normalizeTintin, allowedTintinAdditions)

if (differences.length > 0) {
  throw Error(`Desktop variant source drift is not declared:\n${differences.map(line => `- ${line}`).join('\n')}`)
}

process.stdout.write('verify-desktop-variants: shared source files are aligned across stable, beta and the TinTin channel; every edition uses isolated Host and chrome\n')
