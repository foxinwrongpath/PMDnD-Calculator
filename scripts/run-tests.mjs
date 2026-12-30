import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const outDir = mkdtempSync(join(tmpdir(), 'pmdnd-test-'))
const outFile = join(outDir, 'automation.test.mjs')

try {
  await build({
    entryPoints: [resolve('tests/automation.test.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    alias: {
      '@renderer': resolve('src/renderer/src')
    },
    banner: {
      js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);'
    },
    logLevel: 'silent'
  })

  const res = spawnSync(process.execPath, ['--test', outFile], { stdio: 'inherit' })
  process.exitCode = res.status ?? 1
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
