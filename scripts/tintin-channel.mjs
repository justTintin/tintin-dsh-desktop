import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The TinTin channel package against the Beta package it derives from (docs/tintin-iron-rules.md).
 *
 * Since upstream v2.0.24-next replaced the Beta shell with the Next framework, the channel is not a
 * fork that is merged: every file Beta also has is Beta's content with the product identity applied,
 * and each file the channel may change further is one declared overlay:
 *
 *   dsh-plugin-desktop-tintin/<path> = toTintinContent(Beta <path>) + tintin-overlays/<path>.patch
 *
 * A Beta change under an overlay either applies by itself (the hunk contexts still match) or fails
 * this gate, which is the point: nothing of the channel is lost silently and nothing is ported
 * without being recorded. Files that are not a derivation at all are listed by name.
 *
 * Usage:
 *   node scripts/tintin-channel.mjs                  verify (the default; run by verify-desktop-variants)
 *   node scripts/tintin-channel.mjs --write-overlays record tintin-overlays/ from the working tree
 */

export const BETA_PACKAGE = 'dsh-plugin-desktop-beta'
export const TINTIN_PACKAGE = 'dsh-plugin-desktop-tintin'
export const OVERLAY_DIRECTORY = 'tintin-overlays'

/** Ordered: each pair is applied to the result of the previous one. */
export const TINTIN_IDENTITY_PAIRS = Object.freeze([
  ['ai.deepseek.dsh.desktop.beta', 'com.tintin.desktop'],
  ['DSH_BETA_BUILD_VERSION', 'DSH_TINTIN_BUILD_VERSION'],
  ['DSH Desktop Beta', 'TinTin'],
  // Artifact names (`TinTin-${version}-x64-Setup.exe`) and the verifiers that look for them.
  ['DSH-Desktop-Beta', 'TinTin'],
  ['dsh-plugin-desktop-beta', 'dsh-plugin-desktop-tintin'],
  ['dsh-desktop-beta', 'dsh-desktop-tintin'],
  ['.dsh-beta', '.dsh-tintin'],
])

/** Beta's text with the channel's product identity. */
export function toTintinContent(text) {
  return TINTIN_IDENTITY_PAIRS.reduce((out, [from, to]) => out.replaceAll(from, to), String(text))
}

/** Files that are the derivation plus the stored patch in tintin-overlays/. */
export const TINTIN_OVERLAYS = Object.freeze([
  // Beta's profile patch plus the four TinTin bundles (host bridge, client UI, media, ops).
  'cordis.patch.yml',
  // The two seams into the bootstrap: the runtime hand-over and each main window.
  'src/main.ts',
  // TinTin publishes its installers on its own Gitea Releases, not the fixed version service.
  'src/updates.ts',
  'src/update-state.ts',
  // …and the two specs that name that service stand in for it and expect TinTin's release page.
  'tests/updates.spec.ts',
  'tests/main-lifecycle.spec.ts',
  // Packaging: an edition name the channel already carries is not routed again; a release version is
  // the source version plus a build stamp, which the directory flow also hands to electron-builder; the
  // Windows flows open with this channel's package gate instead of Stable's.
  'scripts/packaging-command.ts',
  'scripts/package.ts',
  // The lite (post-install download) step and the TinTin uninstall section.
  'build/installer.nsh',
  // The directory of the hot (TinTin bundles only) package.
  '.gitignore',
  // Bilingual records name the channel's own derived documents.
  'README.i18n.yaml',
  'docs/plugin-services.i18n.yaml',
  // The channel's version is the DSH release it follows, not the Desktop product version.
  'tests/package.spec.ts',
])

/** Files that are the channel's own because their content is produced, not derived: listed, not diffed here. */
export const TINTIN_VARIANTS = Object.freeze([
  'package.json',
  'tsdown.config.ts',
])

/**
 * The channel's own artwork — the TinTin icon in every slot upstream gives the whale (the default,
 * Dark and preview images, the classic set) and the tray images — so no Beta artwork ships under the
 * TinTin name. Every other binary file must be Beta's byte for byte.
 */
const TINTIN_OWN_ARTWORK = /^(?:build\/(?:classic\/)?app-icon[^/]*\.(?:ico|icns|png)|assets\/(?:classic\/)?tray-icon[^/]+\.png)$/u
export const isTintinOwnArtwork = path => TINTIN_OWN_ARTWORK.test(path)

/** Tests of the channel's own modules. */
export const TINTIN_TESTS = Object.freeze([
  'film-acp.spec.ts', 'film-acp.e2e.local.spec.ts', 'film-agent-roster.spec.ts', 'film-chat.spec.ts',
  'film-chat-ipc.spec.ts', 'film-conversations.spec.ts', 'film-dreamina-channels.spec.ts', 'film-model-calls.spec.ts',
  'film-project-dir.spec.ts', 'film-studio-api.spec.ts', 'film-studio-stop.spec.ts', 'film-turn-changes.spec.ts',
  'openfilm-view-contract.spec.ts', 'tintin-film-browsers.spec.ts', 'tintin-channel-seams.spec.ts',
  'tintin-package.spec.ts', 'tintin-update-check.spec.ts', 'tintin-update-download.spec.ts',
].map(name => `tests/${name}`))

/** Scripts of the packaging chain and the film agent's resources. */
const TINTIN_SCRIPTS = Object.freeze([
  'download-binaries.ps1', 'prepare-skills.mjs', 'publish-github-release.mjs', 'verify-tintin-resources.mjs',
  // The packaging entry (version stamp, lite staging, previous-product cleanup), the afterPack chain,
  // and the installer entry the Release Builder and the root scripts call by name.
  'tintin-package.ts', 'tintin-after-pack.ts', 'package-nsis-local.mjs',
].map(name => `scripts/${name}`))

/** Whether a path that Beta does not have belongs to the channel; overlay patches are judged by TINTIN_OVERLAYS. */
export function isTintinOnlyPath(path) {
  return path.startsWith('src/tintin/') || path === 'src/tintin-main.ts'
    || path.startsWith('build/extractors/') || path === 'build/tintin-browser.html'
    || path.startsWith('resources/')
    || TINTIN_TESTS.includes(path) || TINTIN_SCRIPTS.includes(path)
}

/**
 * Modules the channel adds to Beta's: everything below src/tintin/, the entry that installs the hook
 * ahead of the bootstrap, and the scripts of the packaging chain — the files `vitest related` is given.
 * @param tintin - The channel package directory.
 * @returns Package-relative POSIX paths.
 */
export function tintinChannelModules(tintin = join(root, TINTIN_PACKAGE)) {
  return [
    ...listPackageFiles(join(tintin, 'src', 'tintin')).map(path => `src/tintin/${path}`),
    'src/tintin-main.ts',
    ...TINTIN_SCRIPTS,
  ].filter(path => /\.(?:[cm]?[jt]s)$/u.test(path))
}

const BINARY_EXTENSIONS = new Set(['.png', '.ico', '.icns', '.webp', '.jpg', '.jpeg', '.gif', '.ttf', '.otf', '.woff', '.woff2', '.tgz', '.zip', '.exe', '.bin'])
/** Output and dependencies, never source. `.desktop-next` = 框架的引导状态目录(运行时写在包旁,非源码)。 */
const IGNORED_DIRECTORIES = new Set(['node_modules', 'lib', 'dist', 'dist-hot', '.desktop-build', 'tintin-resources', '.desktop-next'])

export const isBinary = path => BINARY_EXTENSIONS.has(path.slice(path.lastIndexOf('.')).toLowerCase())

/** Files below a directory, as package-relative POSIX paths. */
export function listPackageFiles(directory, base = directory, out = []) {
  if (!existsSync(directory)) return out
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (IGNORED_DIRECTORIES.has(entry.name)) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) listPackageFiles(path, base, out)
    else if (entry.isFile()) out.push(relative(base, path).split('\\').join('/'))
  }
  return out
}

/** Split into lines, keeping a trailing carriage return as part of its line. */
const lines = text => String(text).split('\n')

/**
 * Apply a unified diff (the hunks of `git diff`, headers optional) to the text it was made against.
 * Like `git apply`, each hunk is tried at its recorded line first and then at growing distances
 * from it, so a change elsewhere in the file does not reject a hunk that still applies, while a
 * hunk whose own lines changed is rejected instead of guessed.
 * @param {string} text - The text the patch was made against.
 * @param {string[]} patch - The patch's lines.
 * @returns {string} The patched text.
 * @throws {Error} naming the hunk when its lines are not found.
 */
export function applyUnifiedPatch(text, patch) {
  const source = lines(text)
  const hunks = [...patch]
  // The newline that ends the patch is not an empty context line.
  if (hunks[hunks.length - 1] === '') hunks.pop()
  const output = []
  let cursor = 0
  let index = 0
  let hunk = 0
  const count = value => value === undefined ? 1 : Number(value)
  while (index < hunks.length) {
    // `--- a/<path>` and `+++ b/<path>` may precede the first hunk; nothing else may.
    if (hunks[index].startsWith('--- ') || hunks[index].startsWith('+++ ')) { index++; continue }
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(hunks[index])
    if (header === null) throw new Error(`tintin overlay: expected a hunk header at patch line ${String(index + 1)}`)
    hunk++
    index++
    // The header's counts bound the hunk, so a line that itself begins like a header is still a line of it.
    const before = [], after = []
    let oldLines = 0, newLines = 0
    while (oldLines < count(header[2]) || newLines < count(header[4])) {
      const line = hunks[index] ?? ''
      const mark = line.charAt(0)
      const body = line.slice(1)
      if (line.startsWith('\\')) { index++; continue }
      if (mark === ' ' || mark === '') { before.push(body); after.push(body); oldLines++; newLines++ }
      else if (mark === '-') { before.push(body); oldLines++ }
      else if (mark === '+') { after.push(body); newLines++ }
      else throw new Error(`tintin overlay: hunk ${String(hunk)} has an unknown line "${line}"`)
      index++
    }
    // A hunk without old lines (`-N,0`) is inserted after line N; `-0,0` inserts at the very start.
    const recorded = header[1] === '0' ? 0 : before.length === 0 ? Number(header[1]) : Number(header[1]) - 1
    const matches = candidate => candidate >= cursor && candidate + before.length <= source.length
      && before.every((line, offset) => source[candidate + offset] === line)
    let found = -1
    for (let distance = 0; found === -1 && distance <= source.length; distance++) {
      for (const candidate of distance === 0 ? [recorded] : [recorded - distance, recorded + distance]) {
        if (matches(candidate)) { found = candidate; break }
      }
    }
    if (found === -1) throw new Error(`tintin overlay: hunk ${String(hunk)} no longer applies`)
    output.push(...source.slice(cursor, found), ...after)
    cursor = found + before.length
  }
  output.push(...source.slice(cursor))
  return output.join('\n')
}

/** True when the file's text mixes no other line ending than the derivation's. */
const usesCarriageReturns = text => text.includes('\r')

const root = resolve(import.meta.dirname, '..')

/**
 * Compare the channel package with its derivation from Beta.
 * @param {string} [beta] - Beta package directory.
 * @param {string} [tintin] - channel package directory.
 * @returns {string[]} every violation, empty when the channel is exactly its declared derivation.
 */
export function tintinChannelDifferences(beta = join(root, BETA_PACKAGE), tintin = join(root, TINTIN_PACKAGE)) {
  const violations = []
  const betaPaths = listPackageFiles(beta)
  const tintinPaths = listPackageFiles(tintin)
  const read = (base, path, encoding) => encoding === undefined ? readFileSync(join(base, ...path.split('/'))) : readFileSync(join(base, ...path.split('/')), encoding)
  for (const path of betaPaths) {
    if (!tintinPaths.includes(path)) { violations.push(`${path} exists only in Beta`); continue }
    if (TINTIN_VARIANTS.includes(path)) continue
    if (isBinary(path)) {
      if (!isTintinOwnArtwork(path) && !read(tintin, path).equals(read(beta, path))) violations.push(`${path} differs from Beta's file`)
      continue
    }
    const derived = toTintinContent(read(beta, path, 'utf8'))
    const actual = read(tintin, path, 'utf8')
    if (derived === actual) {
      if (TINTIN_OVERLAYS.includes(path)) violations.push(`${path} equals its derivation; remove it from TINTIN_OVERLAYS and delete its patch`)
      continue
    }
    if (!TINTIN_OVERLAYS.includes(path)) { violations.push(`${path} is not its derivation`); continue }
    const patchPath = `${OVERLAY_DIRECTORY}/${path}.patch`
    if (!tintinPaths.includes(patchPath)) { violations.push(`${path} differs from its derivation but ${patchPath} is missing`); continue }
    const patch = read(tintin, patchPath, 'utf8')
    if (usesCarriageReturns(actual) !== usesCarriageReturns(derived) || patch.includes('\r')) {
      violations.push(`${path} and its overlay patch disagree on line endings`)
      continue
    }
    try {
      if (applyUnifiedPatch(derived, lines(patch)) !== actual) violations.push(`${path} is not its derivation plus ${patchPath}`)
    } catch (error) {
      violations.push(`${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  for (const path of tintinPaths) {
    if (betaPaths.includes(path)) continue
    if (path.startsWith(`${OVERLAY_DIRECTORY}/`)) {
      if (!TINTIN_OVERLAYS.some(overlay => `${OVERLAY_DIRECTORY}/${overlay}.patch` === path)) violations.push(`${path} records no declared overlay`)
    } else if (!isTintinOnlyPath(path)) violations.push(`${path} exists only in the TinTin channel`)
  }
  for (const path of TINTIN_OVERLAYS) {
    if (!betaPaths.includes(path)) violations.push(`${path} is declared as an overlay but Beta no longer has it`)
  }
  return violations
}

/** Re-record every overlay patch from the working tree: derivation (Beta) → channel file. */
function writeOverlays(beta = join(root, BETA_PACKAGE), tintin = join(root, TINTIN_PACKAGE)) {
  const work = join(root, '.git', 'tintin-overlay-work')
  rmSync(work, { recursive: true, force: true })
  let written = 0
  for (const path of TINTIN_OVERLAYS) {
    const derived = toTintinContent(readFileSync(join(beta, ...path.split('/')), 'utf8'))
    const actual = readFileSync(join(tintin, ...path.split('/')), 'utf8')
    if (derived === actual) continue
    for (const [side, content] of [['a', derived], ['b', actual]]) {
      mkdirSync(dirname(join(work, side, path)), { recursive: true })
      writeFileSync(join(work, side, path), content, 'utf8')
    }
    let diff
    try {
      diff = execFileSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--src-prefix=', '--dst-prefix=', join(work, 'a', path), join(work, 'b', path)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 })
    } catch (error) {
      if (typeof error?.status !== 'number' || error.status !== 1) throw error
      diff = error.stdout
    }
    // git names the two temporary copies; the stored patch names the package-relative path.
    const body = diff.split('\n').filter(line => !/^(?:diff --git|index |old mode|new mode|new file mode|deleted file mode|similarity index|rename )/u.test(line))
      .map(line => line.startsWith('--- ') ? `--- a/${path}` : line.startsWith('+++ ') ? `+++ b/${path}` : line)
    mkdirSync(dirname(join(tintin, OVERLAY_DIRECTORY, path)), { recursive: true })
    writeFileSync(join(tintin, OVERLAY_DIRECTORY, `${path}.patch`), `${body.join('\n').trimEnd()}\n`, 'utf8')
    written++
    process.stdout.write(`tintin-channel: wrote ${OVERLAY_DIRECTORY}/${path}.patch\n`)
  }
  rmSync(work, { recursive: true, force: true })
  process.stdout.write(`tintin-channel: recorded ${String(written)} overlay patches\n`)
}

export function verifyTinTinChannel() {
  const violations = tintinChannelDifferences()
  if (violations.length > 0) {
    throw new Error(`TinTin channel is not Beta's declared derivation:\n${violations.map(path => `- ${path}`).join('\n')}`)
  }
  process.stdout.write(`verify-desktop-variants: the TinTin channel is Beta's derivation with ${String(TINTIN_OVERLAYS.length)} declared overlays, and its channel-only files are declared\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write-overlays')) writeOverlays()
  else verifyTinTinChannel()
}
