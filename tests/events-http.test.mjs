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
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'Build passed. All 17 checks succeeded.' }] } } },
  ]
  const session = { id: 'session-http-integration', header: {}, seq: events.length, eventAt: seq => events[seq] }
  const agent = { id: session.id, session, inbox: { nextTurn: [], nextStep: [] } }
  const effect = fn => { const disposer = fn(); if (typeof disposer === 'function') cleanups.push(disposer) }
  const ctx = {
    on(name, fn) { handlers.set(name, fn) },
    get() {},
    effect,
    agents: { get(id) { return id === session.id ? agent : undefined } },
    inject(names, fn) { if (names.length === 1 && names[0] === 'webServer') fn({ effect, webServer: { register(route) { routes.set(route.path, route); return () => {} } } }); return () => {} },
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
    assert.match(frame, /"preview":"Build passed. All 17 checks succeeded."/)

    // The input reminder must arrive while the question is still waiting, and
    // the original waterfall answer must be passed through untouched.
    let answer
    const waiting = new Promise(resolve => { answer = resolve })
    const pending = handlers.get('user-questions/request')({
      agent,
      questions: [{ header: 'Deploy', question: 'Which target?', detail: 'private', options: [{ label: 'Staging' }, { label: 'Production' }] }],
    }, () => waiting)
    const questionFrame = await reader.read()
    assert.equal(questionFrame.done, false)
    const reminder = new TextDecoder().decode(questionFrame.value)
    assert.match(reminder, /"kind":"input-required"/)
    assert.match(reminder, /Which target/)
    assert.equal(reminder.includes('private'), false)
    const chosen = { answers: [{ id: 'target', selected: ['Staging'] }] }
    answer(chosen)
    assert.equal(await pending, chosen)
    await reader.cancel()
  } finally {
    controller.abort()
    for (const cleanup of cleanups.reverse()) cleanup()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
