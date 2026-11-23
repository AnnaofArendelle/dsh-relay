import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { apply } from '../index.js'

// Use an actual Node HTTP request lifecycle, not EventEmitter request doubles.
test('a live SSE response stays open after GET completes and receives a finished turn', { timeout: 4000 }, async () => {
  const handlers = new Map()
  const routes = new Map()
  const cleanups = []
  const session = { id: 'session-http-integration', header: {} }
  const agent = { id: session.id, inbox: { nextTurn: [], nextStep: [] } }
  const effect = fn => { const disposer = fn(); if (typeof disposer === 'function') cleanups.push(disposer) }
  const ctx = {
    on(name, fn) { handlers.set(name, fn) },
    get() {},
    effect,
    agents: { get(id) { return id === session.id ? agent : undefined } },
    inject(_names, fn) { fn({ effect, webServer: { register(route) { routes.set(route.path, route); return () => {} } } }) },
  }
  apply(ctx, {})
  const server = createServer((req, res) => routes.get('/plugin/notify-desk/events').handler(req, res, { principal: { kind: 'owner' } }))
  const controller = new AbortController()
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const response = await fetch(`http://127.0.0.1:${server.address().port}/plugin/notify-desk/events`, { signal: controller.signal })
    assert.equal(response.status, 200)
    const reader = response.body.getReader()
    const initial = await reader.read()
    assert.equal(initial.done, false)
    assert.match(new TextDecoder().decode(initial.value), /retry: 3000/)
    await delay(40)
    handlers.get('session/event')(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    const next = await reader.read()
    assert.equal(next.done, false, 'GET completion must not close the response before the turn finishes')
    const frame = new TextDecoder().decode(next.value)
    assert.match(frame, /"kind":"completed"/)
    assert.match(frame, /"sessionId":"session-http-integration"/)
    await reader.cancel()
  } finally {
    controller.abort()
    for (const cleanup of cleanups.reverse()) cleanup()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
