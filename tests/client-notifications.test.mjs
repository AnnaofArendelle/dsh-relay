import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

// Exercise the actual transport helpers without rendering or emulating React/DOM.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const helpers = source.slice(source.indexOf('    const WORKER_URL'), source.indexOf('    function snapshot'))
const permission = source.slice(source.indexOf('    function notificationPermission'), source.indexOf('    function usePermission'))
function transport({ secure = true, granted = true, register, desktop = false, locks, EventSource } = {}) {
  const calls = []
  class Notification {
    static permission = granted ? 'granted' : 'denied'
    constructor(title, options) {
      if (!desktop) throw new TypeError('Mobile constructor is unsupported')
      calls.push(['desktop', title, options])
    }
  }
  const registration = { active: {}, showNotification: async (...args) => { calls.push(['worker', ...args]) } }
  const context = vm.createContext({
    window: { isSecureContext: secure },
    EventSource,
    navigator: { locks, serviceWorker: { register: register ?? (async (url, options) => { calls.push(['register', url, options]); return registration }) } },
    Notification, setTimeout, clearTimeout,
  })
  vm.runInContext(`const EVENTS_URL = '/plugin/notify-desk/events';\n${helpers}\n${permission}\nglobalThis.send = showSystemNotification; globalThis.subscribe = subscribeNotifications; globalThis.deliver = deliverOutcome; globalThis.copy = notificationCopy;`, context)
  return { copy: context.copy, send: context.send, subscribe: context.subscribe, deliver: context.deliver, calls, registration }
}

test('mobile delivery uses namespace worker and never the unsupported constructor', async () => {
  const { send, calls } = transport()
  assert.equal(await send('Done', 'Body', 'session-1'), true)
  assert.equal(calls[0][1], '/plugin/notify-desk/sw.js')
  assert.equal(calls[0][2].scope, '/plugin/notify-desk/')
  assert.equal(calls[1][0], 'worker')
  assert.equal(calls[1][2].data.sessionId, 'session-1')
  assert.equal(calls[1][2].tag, 'notify-desk:test')
  assert.equal(calls[1][2].renotify, true)
  await send('Again', 'Body', 'session-1')
  assert.equal(calls.filter(call => call[0] === 'register').length, 1)
})

test('denied permission neither registers nor displays a system notification', async () => {
  const { send, calls } = transport({ granted: false })
  assert.equal(await send('Done', 'Body', 's'), false)
  assert.equal(calls.length, 0)
})

test('desktop falls back when worker registration fails', async () => {
  const { send, calls } = transport({ desktop: true, register: async () => { throw new Error('network') } })
  assert.equal(await send('Done', 'Body', 's'), true)
  assert.equal(calls[0][0], 'desktop')
})

test('mobile registration failure surfaces to in-page feedback and can retry', async () => {
  let attempts = 0
  const { send } = transport({ register: async () => { attempts++; throw new Error('network') } })
  await assert.rejects(send('Done', 'Body', 's'), /network/)
  await assert.rejects(send('Again', 'Body', 's'), /network/)
  assert.equal(attempts, 2)
})

test('disposal while registration is pending suppresses OS delivery', async () => {
  let resolve
  let shown = 0
  let alive = true
  const { send } = transport({ register: () => new Promise(done => { resolve = done }) })
  const pending = send('Done', 'Body', 's', undefined, () => alive)
  alive = false
  resolve({ active: {}, showNotification: async () => { shown++ } })
  await pending
  assert.equal(shown, 0)
})

test('activation waits for the installed worker rather than root navigator.ready', async () => {
  let listener
  let subscribed
  const ready = new Promise(resolve => { subscribed = resolve })
  let shown = 0
  const worker = {
    state: 'installing',
    addEventListener(_name, fn) { listener = fn; subscribed() },
    removeEventListener() {},
  }
  const { send } = transport({ register: async () => ({ installing: worker, showNotification: async () => { shown++ } }) })
  const pending = send('Done', 'Body', 's')
  await ready
  assert.equal(shown, 0)
  worker.state = 'activated'
  listener()
  assert.equal(await pending, true)
  assert.equal(shown, 1)
})

test('notification body displays reply or pending question, with localized fallback', () => {
  const { copy } = transport()
  const t = (key, values = {}) => {
    const dict = {
      'notify.title.completed': 'DSH 任务完成',
      'notify.body.completed': `${values.title} 已完成。`,
      'notify.title.input-required': 'DSH 需要你的输入',
      'sessionFallback': '一个会话',
    }
    return dict[key] ?? key
  }
  const result = copy({ kind: 'completed', sessionTitle: '插件开发', preview: '已完成构建，17 项检查全部通过。' }, t)
  assert.equal(result.title, 'DSH 任务完成 · 插件开发')
  assert.equal(result.body, '已完成构建，17 项检查全部通过。')
  const input = copy({ kind: 'input-required', preview: '部署到哪个环境？\n测试 / 生产' }, t)
  assert.equal(input.title, 'DSH 需要你的输入')
  assert.match(input.body, /部署到哪个环境/)
  assert.equal(copy({ kind: 'completed', preview: '' }, t).body, '一个会话 已完成。')
})
