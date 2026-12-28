import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assetRefs, buildFiles, downloadNewBuild, isNewVersion } from './appVersion.js'

const html = (js, css) => `<html><head><script type="module" crossorigin src="/assets/${js}"></script>
<link rel="modulepreload" href="/assets/vendor-1.js">
<link rel="stylesheet" crossorigin href="/assets/${css}"></head><body></body></html>`
const running = ['/assets/index-a.js', '/assets/index-a.css']

test('reads the script and the stylesheet, not preloads', () => {
  assert.deepEqual(assetRefs(html('index-a.js', 'index-a.css')), running)
})
test('the same build is not a new version', () => {
  assert.equal(isNewVersion(html('index-a.js', 'index-a.css'), running), false)
})
test('a new script or a new stylesheet is a new version', () => {
  assert.equal(isNewVersion(html('index-b.js', 'index-a.css'), running), true)
  assert.equal(isNewVersion(html('index-a.js', 'index-b.css'), running), true)
})
test('an error or offline page is not a new version', () => {
  assert.equal(isNewVersion('<html><body>You are offline</body></html>', running), false)
})
test('nothing to compare with (development) stays quiet', () => {
  assert.equal(isNewVersion(html('index-b.js', 'index-b.css'), []), false)
})
test('the download list has the preloaded pieces too', () => {
  assert.deepEqual(buildFiles(html('index-b.js', 'index-b.css')), ['/assets/index-b.js', '/assets/vendor-1.js', '/assets/index-b.css'])
})
test('downloads every new file before the reload, and never hangs', async () => {
  const asked = []
  globalThis.fetch = async (url) => { asked.push(url); return { ok: true, text: async () => html('index-b.js', 'index-b.css'), blob: async () => null } }
  await downloadNewBuild()
  assert.deepEqual(asked, ['/index.html', '/assets/index-b.js', '/assets/vendor-1.js', '/assets/index-b.css'])
  globalThis.fetch = () => new Promise(() => {})
  await downloadNewBuild(20)
})
