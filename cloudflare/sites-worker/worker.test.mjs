import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { hostFolder, filePath, showcaseKey } from './src/index.js';

function bucket(files) {
  return {
    async get(key, opts = {}) {
      if (!(key in files)) return null;
      const f = files[key];
      const etag = `"${key.length}"`;
      const h = opts.onlyIf;
      if (h && h.get && h.get('If-None-Match') === etag) return { httpEtag: etag, writeHttpMetadata() {} };
      return {
        httpEtag: etag, body: f.body, range: undefined,
        writeHttpMetadata(headers) { headers.set('Content-Type', f.type); headers.set('Cache-Control', f.cache || 'public, max-age=60'); },
      };
    },
  };
}
const env = { SITES: bucket({
  'shop.com.ng/index.html': { body: '<h1>hi</h1>', type: 'text/html; charset=utf-8' },
  'shop.com.ng/images/hero.jpg': { body: 'JPG', type: 'image/jpeg', cache: 'public, max-age=3600' },
  'shop.com.ng/robots.txt': { body: 'User-agent: *', type: 'text/plain' },
  'other.ng/index.html': { body: 'other', type: 'text/html' },
  'other.ng/404.html': { body: 'custom 404', type: 'text/html' },
  '_showcase/halcyon-p4J5NDLQi-RJ/index.html': { body: 'sample', type: 'text/html; charset=utf-8' },
  '_showcase/halcyon-p4J5NDLQi-RJ/hero.webp': { body: 'IMG', type: 'image/webp' },
}) };
const get = (url, init = {}) => worker.fetch(new Request(url, init), env);

test('hostFolder', () => {
  assert.equal(hostFolder('WWW.Shop.com.ng'), 'shop.com.ng');
  assert.equal(hostFolder('shop.com.ng:443'), 'shop.com.ng');
  assert.equal(hostFolder('shop.com.ng.'), 'shop.com.ng');
  assert.equal(hostFolder('localhost'), null);
  assert.equal(hostFolder('a/b.com'), null);
  assert.equal(hostFolder(''), null);
});

test('filePath', () => {
  assert.equal(filePath('/'), 'index.html');
  assert.equal(filePath('/images/hero.jpg'), 'images/hero.jpg');
  assert.equal(filePath('/menu/'), 'menu/index.html');
  assert.equal(filePath('/../secret'), null);
  assert.equal(filePath('/%2e%2e/secret'), null);
  assert.equal(filePath('/%E0%A4%A'), null);
});

test('serves index at root, with and without www', async () => {
  for (const u of ['https://shop.com.ng/', 'https://www.shop.com.ng/']) {
    const r = await get(u);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), '<h1>hi</h1>');
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('serves images with their stored cache header', async () => {
  const r = await get('https://shop.com.ng/images/hero.jpg');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
});

test('one site never serves another site\'s files', async () => {
  assert.equal((await get('https://other.ng/images/hero.jpg')).status, 404);
  assert.equal(await (await get('https://other.ng/')).text(), 'other');
});

test('unknown host and missing file are 404', async () => {
  assert.equal((await get('https://nobody.com/')).status, 404);
  assert.equal((await get('https://shop.com.ng/nope.html')).status, 404);
});

test('uses the site\'s own 404.html when it has one', async () => {
  const r = await get('https://other.ng/missing');
  assert.equal(r.status, 404);
  assert.equal(await r.text(), 'custom 404');
});

test('HEAD has no body; POST is refused', async () => {
  const h = await get('https://shop.com.ng/', { method: 'HEAD' });
  assert.equal(h.status, 200);
  assert.equal(await h.text(), '');
  const p = await get('https://shop.com.ng/', { method: 'POST' });
  assert.equal(p.status, 405);
  assert.equal(p.headers.get('allow'), 'GET, HEAD');
});

test('conditional request returns 304', async () => {
  const first = await get('https://shop.com.ng/');
  const etag = first.headers.get('etag');
  const r = await get('https://shop.com.ng/', { headers: { 'If-None-Match': etag } });
  assert.equal(r.status, 304);
});

test('path traversal is refused', async () => {
  assert.equal((await get('https://shop.com.ng/%2e%2e/other.ng/index.html')).status, 404);
});

test('standby copy reads from the SITE_PREFIX folder', async () => {
  const standby = { SITE_PREFIX: 'live/', SITES: bucket({ 'live/shop.com.ng/index.html': { body: 'standby', type: 'text/html' } }) };
  const r = await worker.fetch(new Request('https://shop.com.ng/'), standby);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'standby');
  assert.equal((await worker.fetch(new Request('https://other.ng/'), standby)).status, 404);
});

test('showcaseKey', () => {
  assert.deepEqual(showcaseKey('/ref/halcyon-p4J5NDLQi-RJ/'), { name: 'halcyon-p4J5NDLQi-RJ', key: '_showcase/halcyon-p4J5NDLQi-RJ/index.html', bare: false });
  assert.equal(showcaseKey('/ref/short/'), null);
  assert.equal(showcaseKey('/ref/halcyon-p4J5NDLQi-RJ/../x'), null);
});

test('showcase page is served on the allowed host only, unindexed', async () => {
  const r = await get('https://velorastudio.com.ng/ref/halcyon-p4J5NDLQi-RJ/');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'sample');
  assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
  assert.equal((await get('https://www.velorastudio.com.ng/ref/halcyon-p4J5NDLQi-RJ/hero.webp')).status, 200);
  assert.equal((await get('https://shop.com.ng/ref/halcyon-p4J5NDLQi-RJ/')).status, 404);
});

test('showcase: bare link redirects, wrong or short token is 404', async () => {
  const r = await get('https://velorastudio.com.ng/ref/halcyon-p4J5NDLQi-RJ');
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('Location'), '/ref/halcyon-p4J5NDLQi-RJ/');
  assert.equal((await get('https://velorastudio.com.ng/ref/halcyon-AAAAAAAAAAAA/')).status, 404);
  assert.equal((await get('https://velorastudio.com.ng/ref/')).status, 404);
});

test('showcase: a Range request gets 206 with Content-Range (video playback)', async () => {
  const rangeEnv = { SITES: { async get(key, opts = {}) {
    if (key !== '_showcase/vid-AAAAAAAAAAAAAAAA/media/a.mp4') return null;
    const ranged = opts.range && opts.range.get && opts.range.get('Range');
    return { httpEtag: '"v"', size: 1000, body: 'x', range: ranged ? { offset: 100, length: 200 } : undefined,
      writeHttpMetadata(h) { h.set('Content-Type', 'video/mp4'); } };
  } } };
  const r = await worker.fetch(new Request('https://velorastudio.com.ng/ref/vid-AAAAAAAAAAAAAAAA/media/a.mp4', { headers: { Range: 'bytes=100-299' } }), rangeEnv);
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('Content-Range'), 'bytes 100-299/1000');
  assert.equal(r.headers.get('Accept-Ranges'), 'bytes');
});

test('OG-RANGE-1: a page is sent whole (200) even when a link reader asks for a range', async () => {
  let asked;
  const e = { SITES: { async get(key, opts = {}) {
    asked = opts;
    if (key !== 'shop.com.ng/index.html') return null;
    const ranged = opts.range && opts.range.get && opts.range.get('Range');
    return { httpEtag: '"p"', size: 5000, body: '<html>', range: ranged ? { offset: 0, length: 100 } : undefined,
      writeHttpMetadata(h) { h.set('Content-Type', 'text/html'); } };
  } } };
  const r = await worker.fetch(new Request('https://shop.com.ng/?v=2', { headers: { Range: 'bytes=0-99' } }), e);
  assert.equal(r.status, 200);
  assert.equal(asked.range, undefined);
  assert.equal(r.headers.get('Content-Range'), null);
});

test('OG-RANGE-1: other files still answer a range with 206 and Content-Range', async () => {
  const e = { SITES: { async get(key, opts = {}) {
    const ranged = opts.range && opts.range.get && opts.range.get('Range');
    return { httpEtag: '"i"', size: 1000, body: 'x', range: ranged ? { offset: 0, length: 100 } : undefined,
      writeHttpMetadata(h) { h.set('Content-Type', 'image/jpeg'); } };
  } } };
  const r = await worker.fetch(new Request('https://shop.com.ng/photo-hero.jpg', { headers: { Range: 'bytes=0-99' } }), e);
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('Content-Range'), 'bytes 0-99/1000');
  assert.equal(r.headers.get('Content-Length'), '100');
});
