import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { apply } from '../index.js'

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8')
const origin = 'https://dsh.example'

function worker(windows = []) {
  const handlers = new Map()
  const calls = []
  const context = vm.createContext({
    URL,
    self: {
      location: { origin },
      addEventListener: (type, handler) => handlers.set(type, handler),
      skipWaiting: async () => { calls.push(['skipWaiting']) },
      clients: {
        matchAll: async (options) => {
          calls.push(['matchAll', options])
          return windows
        },
        openWindow: async (url) => { calls.push(['openWindow', url]) },
      },
    },
  })
  vm.runInContext(source, context, { filename: 'sw.js' })
  async function click(data) {
    let pending
    handlers.get('notificationclick')({
      notification: { data, close: () => calls.push(['close']) },
      waitUntil: (promise) => { pending = promise },
    })
    await pending
  }
  return { handlers, calls, click }
}

test('worker activates promptly without fetch, push, or claim handling', async () => {
  const { handlers, calls } = worker()
  assert.deepEqual([...handlers.keys()].sort(), ['install', 'notificationclick'])
  let pending
  handlers.get('install')({ waitUntil: (promise) => { pending = promise } })
  await pending
  assert.deepEqual(calls, [['skipWaiting']])
})

test('click focuses a same-origin root app and sends the session handoff', async () => {
  const actions = []
  const root = {
    url: `${origin}/?view=chat#old`,
    focus: async () => { actions.push('focus') },
    postMessage: (message) => { actions.push(JSON.parse(JSON.stringify(message))) },
  }
  const unrelated = (url) => ({
    url,
    focus: async () => { assert.fail(`must not focus ${url}`) },
  })
  const { click, calls } = worker([
    unrelated('https://evil.example/'),
    unrelated(`${origin}/plugin/other/`),
    unrelated('not a URL'),
    root,
  ])
  await click({ sessionId: 'session/with spaces', url: 'https://evil.example/' })
  assert.deepEqual(actions, ['focus', {
    type: 'notify-desk:open-session', sessionId: 'session/with spaces',
  }])
  assert.equal(calls[0][0], 'close')
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), [
    'matchAll', { type: 'window', includeUncontrolled: true },
  ])
  assert.equal(calls.some(([name]) => name === 'openWindow'), false)
})

test('click opens only the root app with an encoded session hash when no app window exists', async () => {
  const { click, calls } = worker()
  const sessionId = 'id /?#=&中文'
  await click({ sessionId, url: 'https://evil.example/' })
  const opened = calls.find(([name]) => name === 'openWindow')[1]
  assert.equal(opened, `${origin}/#notify-desk-session=${encodeURIComponent(sessionId)}`)
})

test('click continues to another app window if a client closes during focus', async () => {
  let delivered = false
  const { click, calls } = worker([
    { url: `${origin}/`, focus: async () => { throw new Error('closed') } },
    {
      url: `${origin}/`,
      focus: async () => {},
      postMessage: () => { delivered = true },
    },
  ])
  await click({ sessionId: 'session' })
  assert.equal(delivered, true)
  assert.equal(calls.some(([name]) => name === 'openWindow'), false)
})

test('click reopens root if all matching windows can no longer focus', async () => {
  const { click, calls } = worker([
    { url: `${origin}/`, focus: async () => { throw new Error('closed') } },
  ])
  await click({ sessionId: 'session' })
  assert.deepEqual(calls.at(-1), ['openWindow', `${origin}/#notify-desk-session=session`])
})

test('malformed notification data closes without navigation or messaging', async () => {
  for (const data of [undefined, null, {}, { sessionId: null }, { sessionId: 42 },
    { sessionId: {} }, { sessionId: '' }, { sessionId: '  ' }, { sessionId: '\ud800' }]) {
    const { click, calls } = worker()
    await click(data)
    assert.deepEqual(calls, [['close']])
  }
})

function registeredRoutes() {
  const routes = []
  const ctx = {
    on() {},
    effect() {},
    inject(dependencies, callback) {
      if (dependencies[0] !== 'webServer') return () => {}
      assert.deepEqual(dependencies, ['webServer'])
      callback({
        effect: (register) => { register() },
        webServer: { register: (route) => { routes.push(route); return () => {} } },
      })
      return () => {}
    },
  }
  apply(ctx, {})
  return routes
}

function response() {
  return {
    headers: {},
    statusCode: undefined,
    body: undefined,
    setHeader(name, value) { this.headers[name] = value },
    end(body) { this.body = body },
  }
}

test('worker route is exact and anonymous; GET and HEAD share safe script headers', () => {
  const routes = registeredRoutes()
  const route = routes.find(({ path }) => path === '/plugin/notify-desk/sw.js')
  assert.ok(route)
  assert.equal(route.kind, 'exact')
  assert.equal(route.auth, 'anonymous')
  for (const method of ['GET', 'HEAD']) {
    const res = response()
    route.handler({ method }, res)
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['content-type'], 'text/javascript; charset=utf-8')
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.headers['x-content-type-options'], 'nosniff')
    assert.equal(res.headers['content-length'], Buffer.byteLength(source))
    assert.equal(res.headers['service-worker-allowed'], undefined)
    assert.equal(method === 'HEAD' ? res.body : res.body.toString('utf8'), method === 'HEAD' ? undefined : source)
  }
  assert.equal(routes.find(({ path }) => path.endsWith('/state')).auth, 'required')
  assert.equal(routes.find(({ path }) => path.endsWith('/events')).auth, 'required')
})

test('worker route rejects non-read requests', () => {
  const route = registeredRoutes().find(({ path }) => path === '/plugin/notify-desk/sw.js')
  const res = response()
  route.handler({ method: 'POST' }, res)
  assert.equal(res.statusCode, 405)
  assert.equal(res.headers.allow, 'GET, HEAD')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.body, undefined)
})
