import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { apply } from '../index.js'

function fixture(config = {}) {
  const handlers = new Map()
  const routes = new Map()
  const cleanups = []
  const listenerOptions = new Map()
  const frames = []
  const session = { id: 'root-session', header: {} }
  const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } }
  let live = true
  const effect = fn => { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) }
  apply({
    on(name, fn, options) { handlers.set(name, fn); listenerOptions.set(name, options) },
    get() {}, effect,
    agents: { get() { return live ? agent : undefined } },
    inject(_names, cb) { cb({ effect, webServer: { register(route) { routes.set(route.path, route); return () => {} } } }) },
  }, config)
  const req = new EventEmitter()
  req.method = 'GET'
  const res = new EventEmitter()
  res.writeHead = () => {}
  res.write = text => { if (text.startsWith('id:')) frames.push(JSON.parse(text.split('data: ')[1])) }
  res.end = () => {}
  routes.get('/plugin/notify-desk/events').handler(req, res, { principal: { kind: 'owner' } })
  return {
    agent, session, frames, listenerOptions,
    emit(name, ...args) { return handlers.get(name)(...args) },
    removeAgent() { live = false },
    close() { for (const cleanup of cleanups.reverse()) cleanup() },
  }
}

test('runtime error without turn/end still publishes actual failure content', async () => {
  const f = fixture()
  try {
    f.emit('agent/error', { agent: f.agent, error: new Error('Model request failed: HTTP 503') })
    await delay(15)
    assert.equal(f.frames.length, 1)
    assert.equal(f.frames[0].kind, 'failed')
    assert.equal(f.frames[0].preview, 'Model request failed: HTTP 503')
  } finally { f.close() }
})

test('runtime error followed by durable error ending produces one notification', async () => {
  const f = fixture()
  try {
    f.emit('agent/error', { agent: f.agent, error: new Error('network unavailable') })
    f.emit('session/event', f.session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: 'network unavailable' } } } })
    await delay(15)
    assert.equal(f.frames.length, 1)
    assert.equal(f.frames[0].preview, 'network unavailable')
  } finally { f.close() }
})

test('failure still notifies after agent left registry and when retry allowance exhausted', async () => {
  const f = fixture()
  const capped = fixture({ autoContinueByDefault: true, maxAutoRetries: 0 })
  try {
    f.removeAgent()
    f.emit('session/event', f.session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: 'agent exited' } } } })
    assert.equal(f.frames[0].preview, 'agent exited')
    capped.emit('agent/error', { agent: capped.agent, error: new Error('retry failure') })
    await delay(15)
    assert.equal(capped.frames[0].kind, 'retry-stopped')
  } finally { f.close(); capped.close() }
})

test('muted session suppresses runtime failures and interactive questions', async () => {
  const f = fixture({ notifyByDefault: false })
  try {
    f.emit('agent/error', { agent: f.agent, error: new Error('failure') })
    const answer = { answers: [] }
    assert.equal(await f.emit('user-questions/request', { agent: f.agent, questions: [{ question: 'Input?' }] }, () => answer), answer)
    await delay(15)
    assert.equal(f.frames.length, 0)
  } finally { f.close() }
})

test('question observer is prepended, respects abort/subagents and preserves answer errors', async () => {
  const f = fixture()
  try {
    assert.equal(f.listenerOptions.get('user-questions/request').prepend, true)
    const error = new Error('question cancelled')
    await assert.rejects(f.emit('user-questions/request', { agent: f.agent, signal: { aborted: true }, questions: [{ question: 'Input?' }] }, () => Promise.reject(error)), error)
    f.session.header.origin = 'subagent'
    f.emit('user-questions/request', { agent: f.agent, questions: [{ question: 'Input?' }] }, () => ({ answers: [] }))
    assert.equal(f.frames.length, 0)
  } finally { f.close() }
})
