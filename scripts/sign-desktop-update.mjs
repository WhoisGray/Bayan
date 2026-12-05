// Run from a checkout of the release tag after downloading its draft assets.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [assetDirectory] = process.argv.slice(2)
if (!assetDirectory || !process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || !process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
  throw new Error('Pass the draft asset directory and set TAURI_SIGNING_PRIVATE_KEY_PATH and TAURI_SIGNING_PRIVATE_KEY_PASSWORD.')
}
const root = new URL('..', import.meta.url)
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const tag = 'v' + version
execFileSync('git', ['describe', '--tags', '--exact-match', '--match', tag], { cwd: root })

const directory = resolve(assetDirectory)
const platforms = {}
for (const [target, file] of [
  ['darwin-aarch64', 'Bayan-macos-arm64.app.tar.gz'],
  ['darwin-x86_64', 'Bayan-macos-x64.app.tar.gz'],
  ['windows-x86_64', 'Bayan-windows-x64-setup.exe'],
]) {
  execFileSync('shasum', ['-a', '256', '-c', file + '.sha256'], { cwd: directory, stdio: 'inherit' })
  const artifact = join(directory, file)
  execFileSync(fileURLToPath(new URL('node_modules/.bin/tauri', root)), ['signer', 'sign', '--app-version', version, artifact], { cwd: root })
  platforms[target] = {
    url: 'https://github.com/WhoisGray/Bayan/releases/download/' + tag + '/' + file,
    signature: readFileSync(artifact + '.sig', 'utf8').trim(),
  }
}
writeFileSync(join(directory, 'latest.json'), JSON.stringify({ version, platforms }, null, 2) + '\n')
