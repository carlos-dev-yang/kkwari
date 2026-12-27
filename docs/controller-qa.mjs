// The controller appendix is a historical release. Check its inputs here,
// then run that release's generator and source verifier together. Historical
// experiments cannot attest to the present Folio sources.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from '../node/paths.mjs'
const revision = '838dfcf829a02f22ece7ac285758b081b04423c2'
const check = process.argv.includes('--check')
const appendix = 'docs/controller-qa.ko.md'
execFileSync(
  'git',
  [
    'diff',
    '--exit-code',
    '--quiet',
    revision,
    '--',
    'evidence/controller*',
    'docs/screens/controller',
    'docs/policy',
    'docs/check-publication.py',
    ...(check ? [appendix] : []),
  ],
  { cwd: root },
)
const dir = mkdtempSync(join(tmpdir(), 'kkwari-controller-review-'))
try {
  const input = execFileSync('git', ['archive', '--format=tar', revision], {
    cwd: root,
    maxBuffer: 24 * 1024 * 1024,
  })
  execFileSync('tar', ['-xf', '-'], { cwd: dir, input })
  execFileSync(process.execPath, ['docs/controller-qa.mjs', ...(check ? ['--check'] : [])], {
    cwd: dir,
    stdio: 'inherit',
  })
  if (!check) copyFileSync(join(dir, appendix), join(root, appendix))
  console.log('Historical check only · relay-controller-v1')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
