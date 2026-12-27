// Small local archives for export and browser tests. No real packages or app data.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const tgz = 'kkwari-0.4.0.tgz'

export function archives(dir) {
  function write(file, text) {
    const path = join(dir, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return path
  }
  function pack(version = '0.4.0', isPrivate = true) {
    write('package/package.json', JSON.stringify({ name: 'kkwari', private: isPrivate, version }))
    write('package/packages/kkwari/bin.mjs', '// fixture\n')
    const path = join(dir, 'club/vendor', tgz)
    mkdirSync(dirname(path), { recursive: true })
    execFileSync('tar', ['-czf', path, 'package'], { cwd: dir })
    return path
  }
  function zip({ styled = true } = {}) {
    write('club/package.json', JSON.stringify({ name: 'print-club', private: true, devDependencies: { kkwari: 'file:vendor/' + tgz } }))
    for (const file of ['setup.mjs', 'package-lock.json', 'host.json', 'server/go.mod', 'server/main.go',
      'web/index.html', 'web/style.css', ...['social', 'market', 'pulse', 'gallery'].map(id => 'workflows/' + id + '/mod.rs')]) {
      if (styled || file !== 'web/style.css') write('club/' + file, 'fixture')
    }
    const path = join(dir, styled ? 'print-club.zip' : 'incomplete.zip')
    execFileSync('zip', ['-qr', path, 'club'], { cwd: dir })
    return path
  }
  return { pack, zip, write }
}
