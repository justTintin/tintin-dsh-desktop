import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  applyUnifiedPatch,
  isTintinOnlyPath,
  TINTIN_OVERLAYS,
  tintinChannelDifferences,
  tintinChannelModules,
  toTintinContent,
} from './tintin-channel.mjs'
import { relatedTestTargets } from './test-tintin-channel.mjs'

/** A patch as the gate reads it: its lines. */
const patch = lines => lines

/** Two package trees built for one case: every overlay path plus whatever the case adds. */
function packages(build) {
  const work = mkdtempSync(join(tmpdir(), 'tintin-channel-'))
  const beta = join(work, 'beta')
  const tintin = join(work, 'tintin')
  const write = (base, path, content) => {
    mkdirSync(join(base, ...path.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(base, ...path.split('/')), content)
  }
  for (const path of TINTIN_OVERLAYS) {
    write(beta, path, `beta ${path}\n`)
    write(tintin, path, `beta ${path}\n`)
  }
  build({ beta, tintin, write })
  return { work, beta, tintin }
}

test('applies every kind of overlay hunk', () => {
  const source = 'const beta = 1\nconst keep = 2\nconst gone = 3\nconst tail = 4\n\n'
  const overlay = patch([
    '--- a/src/example.ts',
    '+++ b/src/example.ts',
    '@@ -1,3 +1,4 @@',
    ' const beta = 1',
    '+// TinTin: added above the unchanged line',
    ' const keep = 2',
    '-const gone = 3',
    '+const instead = 3',
    '',
  ])
  assert.equal(applyUnifiedPatch(source, overlay),
    'const beta = 1\n// TinTin: added above the unchanged line\nconst keep = 2\nconst instead = 3\nconst tail = 4\n\n')
})

test('finds a hunk after the file changed above it, but not when its own lines changed', () => {
  const overlay = patch(['@@ -2,2 +2,2 @@', ' const keep = 2', '-const gone = 3', '+const instead = 3', ''])
  // An upstream line was added above the hunk: the recorded offset is stale, the context still matches.
  assert.equal(applyUnifiedPatch('const newer = 0\nconst beta = 1\nconst keep = 2\nconst gone = 3\n', overlay),
    'const newer = 0\nconst beta = 1\nconst keep = 2\nconst instead = 3\n')
  // Upstream edited the line the overlay replaces: the gate must reject it instead of guessing.
  assert.throws(() => applyUnifiedPatch('const beta = 1\nconst keep = 2\nconst upstreamChanged = 3\n', overlay), /no longer applies/u)
})

test('rejects a patch that is not made of hunks', () => {
  assert.throws(() => applyUnifiedPatch('a\n', patch(['diff --git a/x b/x', 'index 1..2 100644'])), /expected a hunk header/u)
  assert.throws(() => applyUnifiedPatch('a\n', patch(['@@ -1,1 +1,1 @@', 'a', '+b', ''])), /unknown line/u)
})

test('places a pure insertion by its recorded line and prefers the nearest match', () => {
  // `-3,0`: three lines are inserted after line 3 of a five-line file.
  assert.equal(applyUnifiedPatch('a\nb\nc\nd\ne\n', patch(['@@ -3,0 +4,2 @@', '+x', '+y', ''])), 'a\nb\nc\nx\ny\nd\ne\n')
  // `-0,0`: inserted at the very start.
  assert.equal(applyUnifiedPatch('a\nb\n', patch(['@@ -0,0 +1,1 @@', '+first', ''])), 'first\na\nb\n')
  // The same context occurs twice; the hunk belongs to the copy nearest its recorded line.
  const twice = 'same\nkeep\nsame\nkeep\nsame\nkeep\n'
  assert.equal(applyUnifiedPatch(twice, patch(['@@ -3,2 +3,2 @@', ' same', '-keep', '+changed', ''])),
    'same\nkeep\nsame\nchanged\nsame\nkeep\n')
})

test('applies the identity pairs in order', () => {
  assert.equal(toTintinContent('DSH Desktop Beta dsh-plugin-desktop-beta .dsh-beta ai.deepseek.dsh.desktop.beta'),
    'TinTin dsh-plugin-desktop-tintin .dsh-tintin com.tintin.desktop')
  assert.equal(toTintinContent('const DSH_BETA_BUILD_VERSION = 1'), 'const DSH_TINTIN_BUILD_VERSION = 1')
})

test('lists the channel-only paths by name, not by directory', () => {
  assert.equal(isTintinOnlyPath('src/tintin/main-hook.ts'), true)
  assert.equal(isTintinOnlyPath('src/tintin-main.ts'), true)
  assert.equal(isTintinOnlyPath('tests/film-acp.spec.ts'), true)
  // A mirrored path, a test or script that was never declared, and the fetched runtime are not;
  // overlay patches are judged against the declared overlays, not as channel-only files.
  assert.equal(isTintinOnlyPath('src/main.ts'), false)
  assert.equal(isTintinOnlyPath('tests/stray.spec.ts'), false)
  assert.equal(isTintinOnlyPath('scripts/stray.mjs'), false)
  assert.equal(isTintinOnlyPath('tintin-resources/openfilm/package.json'), false)
  assert.equal(isTintinOnlyPath('tintin-overlays/src/main.ts.patch'), false)
})

test('hands Vitest only the channel files it can place in its module graph', () => {
  assert.deepEqual(
    relatedTestTargets([
      'package.json',
      'cordis.patch.yml',
      'build/installer.nsh',
      'assets/app-icon.png',
      'scripts/download-binaries.ps1',
      'src/tintin/main-hook.ts',
      'scripts/tintin-package.ts',
      'tests/tintin-package.spec.ts',
    ]),
    ['src/tintin/main-hook.ts', 'scripts/tintin-package.ts', 'tests/tintin-package.spec.ts'],
  )
})

test('lists every module the channel adds to Beta, and nothing else', () => {
  const work = mkdtempSync(join(tmpdir(), 'tintin-channel-modules-'))
  const write = (path, text) => {
    mkdirSync(join(work, ...path.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(work, ...path.split('/')), text)
  }
  try {
    write('src/tintin/main-hook.ts', 'export {}\n')
    write('src/tintin/studio/nested.ts', 'export {}\n')
    write('src/tintin/browser.html', '<html></html>\n')
    write('src/tintin/lib/generated.js', 'export {}\n')
    write('src/tintin/node_modules/dep/index.js', 'export {}\n')
    write('src/main.ts', 'export {}\n')
    write('scripts/download-binaries.ps1', '# PowerShell\n')
    const modules = tintinChannelModules(work)
    for (const path of ['src/tintin/main-hook.ts', 'src/tintin/studio/nested.ts', 'src/tintin-main.ts', 'scripts/tintin-package.ts', 'scripts/package-nsis-local.mjs']) {
      assert.ok(modules.includes(path), `${path} is missing from:\n${modules.join('\n')}`)
    }
    // Output, dependencies and non-modules are not Vitest targets; a mirrored file is Beta's, not the channel's.
    for (const path of ['src/tintin/browser.html', 'src/tintin/lib/generated.js', 'src/tintin/node_modules/dep/index.js', 'src/main.ts', 'scripts/download-binaries.ps1']) {
      assert.ok(!modules.includes(path), `${path} must not reach Vitest`)
    }
    assert.equal(new Set(modules).size, modules.length)
    // The entry and the packaging scripts are listed by name: a package without the channel's sources
    // still reaches Vitest, never an empty run.
    assert.deepEqual(tintinChannelModules(join(work, 'nowhere')), [
      'src/tintin-main.ts', 'scripts/prepare-skills.mjs', 'scripts/publish-github-release.mjs', 'scripts/verify-tintin-resources.mjs',
      'scripts/tintin-package.ts', 'scripts/tintin-after-pack.ts', 'scripts/package-nsis-local.mjs',
    ])
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test('reports every way a package can stop being its derivation', () => {
  const trees = packages(({ beta, tintin, write }) => {
    write(beta, 'src/shared.ts', 'export const product = "DSH Desktop Beta"\n')
    write(beta, 'src/edited.ts', 'export const edited = 1\n')
    write(beta, 'src/missing.ts', 'export const missing = 1\n')
    write(beta, 'package.json', '{"name":"dsh-plugin-desktop-beta"}\n')
    write(tintin, 'src/shared.ts', 'export const product = "TinTin"\n')
    write(tintin, 'src/edited.ts', 'export const edited = 2\n')
    write(tintin, 'package.json', '{"name":"dsh-plugin-desktop-tintin"}\n')
    write(tintin, 'src/tintin/main-hook.ts', 'export {}\n')
    // One overlay that is the derivation plus its patch, and one whose stored patch is stale.
    write(tintin, 'cordis.patch.yml', 'beta cordis.patch.yml\n# TinTin\n')
    write(tintin, 'tintin-overlays/cordis.patch.yml.patch', '--- a/cordis.patch.yml\n+++ b/cordis.patch.yml\n@@ -1 +1,2 @@\n beta cordis.patch.yml\n+# TinTin\n')
    write(tintin, 'src/updates.ts', 'beta src/updates.ts\n# TinTin, recorded later\n')
    write(tintin, 'tintin-overlays/src/updates.ts.patch', '--- a/src/updates.ts\n+++ b/src/updates.ts\n@@ -1 +1,2 @@\n beta src/updates.ts\n+# stale\n')
    // A seam that was edited in the channel without recording its patch.
    write(tintin, 'src/main.ts', 'beta src/main.ts\n# seam\n')
  })
  try {
    const violations = tintinChannelDifferences(trees.beta, trees.tintin)
    const expected = [
      'src/missing.ts exists only in Beta',
      'src/edited.ts is not its derivation',
      'src/updates.ts is not its derivation plus tintin-overlays/src/updates.ts.patch',
      'src/main.ts differs from its derivation but tintin-overlays/src/main.ts.patch is missing',
    ]
    for (const violation of expected) assert.ok(violations.includes(violation), `missing among:\n${violations.join('\n')}`)
    assert.ok(!violations.some(violation => violation.startsWith('cordis.patch.yml')), violations.join('\n'))
    assert.ok(!violations.some(violation => violation.startsWith('package.json')), violations.join('\n'))
    // The remaining declared overlays equal their derivation here, so each asks to be undeclared.
    const stale = violations.filter(violation => violation.endsWith('equals its derivation; remove it from TINTIN_OVERLAYS and delete its patch'))
    assert.equal(stale.length, TINTIN_OVERLAYS.length - 3, violations.join('\n'))
    assert.equal(violations.length, expected.length + stale.length, violations.join('\n'))
  } finally {
    rmSync(trees.work, { recursive: true, force: true })
  }
})

test('reports an overlay patch that no declared overlay owns', () => {
  const trees = packages(({ tintin, write }) => {
    write(tintin, 'tintin-overlays/src/shared.ts.patch', '--- a/src/shared.ts\n+++ b/src/shared.ts\n')
  })
  try {
    const violations = tintinChannelDifferences(trees.beta, trees.tintin)
    assert.ok(violations.includes('tintin-overlays/src/shared.ts.patch records no declared overlay'), violations.join('\n'))
    assert.equal(violations.length, TINTIN_OVERLAYS.length + 1, violations.join('\n'))
  } finally {
    rmSync(trees.work, { recursive: true, force: true })
  }
})
