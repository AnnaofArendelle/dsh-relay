import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const helpers = source.slice(source.indexOf('    const WORKER_URL'), source.indexOf('    function snapshot'))
const permission = source.slice(source.indexOf('    function notificationPermission'), source.indexOf('    function usePermission'))

function runtime() {
  const streams = []
  const displayed = []
  const notifications = []
  const lockNames = []
  class EventSource {
    constructor(url) { this.url = url; streams.push(this) }
    close() { this.closed = true }
  }
  class Notification { static permission = 'granted' }
  let tail = Promise.resolve()
  const context = vm.createContext({
    window: { isSecureContext: true }, EventSource, Notification,
    setTimeout, clearTimeout,
    navigator: {
      locks: {
        request(name, fn) {
          lockNames.push(name)
          if (name === 'notify-desk.notifier') return new Promise(() => {}) // stale legacy lock
          const result = tail.then(fn)
          tail = result.catch(() => {})
          return result
        },
      },
      serviceWorker: { register: async () => ({
        active: {},
        getNotifications: async () => notifications,
        showNotification: async (title, options) => {
          displayed.push({ title, ...options })
          notifications.push({ data: options.data })
        },
      }) },
    },
  })
  vm.runInContext(`const EVENTS_URL = '/plugin/notify-desk/events';\n${helpers}\n${permission}\nglobalThis.subscribe = subscribeNotifications; globalThis.deliver = deliverOutcome;`, context)
  return { subscribe: context.subscribe, deliver: context.deliver, streams, displayed, lockNames }
}

test('automatic completion establishes SSE even when legacy lifetime lock never resolves', async () => {
  const { subscribe, deliver, streams, displayed, lockNames } = runtime()
  const states = []
  let delivered
  const stop = subscribe(payload => { delivered = deliver('Done', 'Task finished', payload, undefined, () => true) }, state => states.push(state))
  assert.equal(streams.length, 1)
  assert.equal(streams[0].url, '/plugin/notify-desk/events')
  assert.equal(lockNames.length, 0, 'stream connection must not acquire any Web Lock')
  streams[0].onopen()
  streams[0].onmessage({ data: '{broken-json' })
  assert.equal(displayed.length, 0)
  streams[0].onmessage({ data: JSON.stringify({ kind: 'completed', sessionId: 's1', at: 123, id: 1 }) })
  await delivered
  assert.equal(displayed.length, 1)
  assert.deepEqual(lockNames, ['notify-desk.display-once'])
  streams[0].onerror()
  assert.deepEqual(states, ['connecting', 'connected', 'reconnecting'])
  stop()
  assert.equal(streams[0].closed, true)
  assert.equal(streams[0].onmessage, null)
})

test('two connected pages receiving the same turn display one notification', async () => {
  const { deliver, displayed } = runtime()
  const event = { kind: 'completed', sessionId: 's1', at: 123, id: 1 }
  await Promise.all([
    deliver('Done', 'Task finished', event, undefined, () => true),
    deliver('Done', 'Task finished', event, undefined, () => true),
  ])
  assert.equal(displayed.length, 1)
  assert.equal(displayed[0].tag, 'notify-desk:s1')
  assert.equal(displayed[0].renotify, true)
  await deliver('Done', 'Another turn', { ...event, id: 2 }, undefined, () => true)
  assert.equal(displayed.length, 2)
})
