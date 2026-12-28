/**
 * appVersion.js (UPDATE-NOTICE-1) - tells an open app that a newer front end has been deployed.
 *
 * Every build gives its files new names (/assets/index-<hash>.js). The open app asks the server for
 * index.html again and compares the file names in it with the ones it is running. Same names, same
 * version: a deploy that only changed the server does not show the message.
 */

/** The hashed /assets/ scripts and stylesheets an index.html asks for. */
export function assetRefs(html) {
  const tags = String(html ?? '').match(/<(script|link)\b[^>]*>/gi) ?? []
  const refs = []
  for (const tag of tags) {
    if (/^<link/i.test(tag) && !/rel=["']stylesheet["']/i.test(tag)) continue
    const m = tag.match(/\s(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/i)
    if (m) refs.push(m[1])
  }
  return refs
}

/**
 * True when the server's index.html names a file the running page does not have.
 * An answer without a script (offline page, error page) is never a new version, and neither is
 * anything in development, where the page runs no /assets/ script.
 */
export function isNewVersion(serverHtml, running) {
  const server = assetRefs(serverHtml)
  if (!server.some((r) => r.endsWith('.js'))) return false
  if (!running.some((r) => r.endsWith('.js'))) return false
  return server.some((r) => !running.includes(r))
}

export function runningRefs(doc = document) {
  return [...doc.querySelectorAll('script[src], link[rel="stylesheet"][href]')]
    .map((el) => el.getAttribute('src') || el.getAttribute('href'))
    .filter((r) => r && r.startsWith('/assets/'))
}

export async function checkForNewVersion() {
  try {
    const res = await fetch('/index.html', { cache: 'no-store' })
    if (!res.ok) return false
    return isNewVersion(await res.text(), runningRefs())
  } catch {
    return false   // offline: ask again later
  }
}

/** Every built file an index.html asks for, preloaded pieces included. */
export function buildFiles(html) {
  return [...new Set(String(html ?? '').match(/(?<=\s(?:src|href)=["'])\/assets\/[^"']+\.(?:js|css)(?=["'])/gi) ?? [])]
}

const WAIT_MS = 30 * 1000

/**
 * BLANK-UPDATE-1: fetch the new build while the old screen is still showing, so the reload finds it
 * ready. Gives up after 30 seconds; the reload then downloads what is missing.
 */
export async function downloadNewBuild(waitMs = WAIT_MS) {
  let timer
  const work = (async () => {
    const res = await fetch('/index.html', { cache: 'reload' })
    if (!res.ok) return
    await Promise.all(buildFiles(await res.text()).map(async (file) => {
      const got = await fetch(file, { cache: 'reload' })
      await got.blob()      // the file is only kept once all of it has arrived
    }))
  })().catch(() => { /* the reload still happens */ })
  await Promise.race([work, new Promise((done) => { timer = setTimeout(done, waitMs) })])
  clearTimeout(timer)
}

/** The same result as Ctrl+Shift+R: drop what the browser kept, fetch the page afresh, reload. */
export async function updateNow() {
  try {
    if (window.caches) await Promise.all((await window.caches.keys()).map((k) => window.caches.delete(k)))
  } catch { /* nothing kept */ }
  try {
    // update() and not unregister(): unregistering would switch off the phone's push notifications.
    const reg = await navigator.serviceWorker?.getRegistration?.()
    await reg?.update()
  } catch { /* the reload still happens */ }
  try {
    await fetch(window.location.href, { cache: 'reload' })
  } catch { /* the reload still happens */ }
  await downloadNewBuild()
  window.location.reload()
}
