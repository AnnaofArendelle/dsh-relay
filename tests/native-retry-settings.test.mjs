import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { applyNativeRetrySettings, getNativeRetrySettings, setNativeRetryCount } from '../native-retry-settings.js'

const PI = '@deepseek-ai/dsh-llm-pi-ai'
const API = '@deepseek-ai/dsh-llm-deepseek-api-key'
const ACCOUNT = '@deepseek-ai/dsh-llm-deepseek-account'
function fixture(name = PI, config = { providers: { custom: { apiKeyEnv: 'SECRET_ENV', models: [{ id: 'model' }], retryPolicy: { mode: 'normal', maxRetries: 5, retryableCodes: ['SERVER'], backoff: { initialDelayMs: 777 } } } }, other: true }) {
  const entry = { options: { id: 'provider-row', name, config } }
  const executor = { options: { id: 'retry-row', name: '@deepseek-ai/dsh-llm-retry' } }
  let route
  const editor = {
    entries: () => [entry, executor],
    async edit(target, change) { assert.equal(target, entry); entry.options.config = change(structuredClone(entry.options.config ?? {}), {}) },
  }
  const ctx = {
    get: key => key === 'configEditor' ? editor : undefined,
    inject(keys, apply) { assert.deepEqual(keys, ['webServer']); apply({ effect: fn => fn(), webServer: { register(value) { route = value; return () => {} } } }) },
  }
  return { ctx, entry, executor, editor, route: () => route, id: () => getNativeRetrySettings(ctx).providers[0].id }
}

for (const count of [1, 1000000, Number.MAX_SAFE_INTEGER, 'unlimited']) {
  test(`persists native count ${count} preserving unrelated config and policy`, async () => {
    const f = fixture()
    const before = structuredClone(f.entry.options.config)
    const view = await setNativeRetryCount(f.ctx, f.id(), count)
    assert.equal(view.providers[0].retries, count)
    assert.equal(view.executorAvailable, true)
    const expected = structuredClone(before)
    expected.providers.custom.retryPolicy.mode = count === 'unlimited' ? 'always' : 'normal'
    if (count === 'unlimited') delete expected.providers.custom.retryPolicy.maxRetries
    else expected.providers.custom.retryPolicy.maxRetries = count
    assert.deepEqual(f.entry.options.config, expected)
    assert(!JSON.stringify(view).includes('SECRET_ENV'))
    if (count === 'unlimited') {
      await setNativeRetryCount(f.ctx, f.id(), 2)
      assert.deepEqual(f.entry.options.config.providers.custom.retryPolicy.retryableCodes, ['SERVER'])
    }
  })
}

for (const name of [API, ACCOUNT]) {
  test(`supports inspected top-level retry policy ${name}`, async () => {
    const f = fixture(name, { apiKeyEnv: 'SECRET_ENV', modelOverrides: { x: { maxTokens: 2 } } })
    assert.equal(getNativeRetrySettings(f.ctx).providers[0].retries, 5)
    await setNativeRetryCount(f.ctx, f.id(), 'unlimited')
    assert.deepEqual(f.entry.options.config, { apiKeyEnv: 'SECRET_ENV', modelOverrides: { x: { maxTokens: 2 } }, retryPolicy: { mode: 'always' } })
  })
}

test('rejects invalid counts without changing anything', async () => {
  const f = fixture()
  const before = structuredClone(f.entry.options.config)
  for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '5', null, {}, 'always']) {
    await assert.rejects(setNativeRetryCount(f.ctx, f.id(), value), { code: 'bad-request' })
  }
  assert.deepEqual(f.entry.options.config, before)
})

test('requires editor and configured executor without enabling anything', async () => {
  assert.throws(() => getNativeRetrySettings({ get: () => undefined }), { code: 'configuration-unavailable' })
  const f = fixture()
  f.executor.options.disabled = true
  assert.equal(getNativeRetrySettings(f.ctx).executorAvailable, false)
  await assert.rejects(setNativeRetryCount(f.ctx, f.id(), 1), { code: 'executor-unavailable' })
})

test('rejects expressions at every modified container and rechecks transaction state', async () => {
  for (const config of [{ __jsExpr: 'secret' }, { providers: { __jsExpr: 'secret' } }, { providers: { custom: { __jsExpr: 'secret' } } }, { providers: { custom: { retryPolicy: { __jsExpr: 'secret' } } } }, { providers: { custom: { retryPolicy: { mode: { __jsExpr: 'secret' } } } } }]) {
    const f = fixture(PI, config)
    assert.deepEqual(getNativeRetrySettings(f.ctx).providers, [])
    await assert.rejects(setNativeRetryCount(f.ctx, '["provider-row","custom"]', 1), { code: 'provider-unavailable' })
  }
  const f = fixture()
  f.editor.edit = async (entry, change) => change({ providers: { custom: { __jsExpr: 'credentials' } } })
  await assert.rejects(setNativeRetryCount(f.ctx, f.id(), 1), { code: 'configuration-changed' })
})

test('resolves stable entry/key IDs fresh and hides editor diagnostic secrets', async () => {
  const f = fixture()
  const id = f.id()
  f.entry.options.id = 'replacement'
  await assert.rejects(setNativeRetryCount(f.ctx, id, 1), { code: 'provider-unavailable' })
  f.editor.edit = async () => { throw new Error('SECRET credential raw config') }
  await assert.rejects(setNativeRetryCount(f.ctx, f.id(), 1), error => error.code === 'save-failed' && !error.message.includes('SECRET'))
})

async function request(f, { method = 'GET', body, kind = 'owner', contentType = 'application/json' } = {}) {
  applyNativeRetrySettings(f.ctx)
  const route = f.route()
  assert.equal(route.auth, 'required')
  assert.equal(route.path, '/plugin/notify-desk/native-retry')
  const req = Readable.from(body === undefined ? [] : [body])
  req.method = method
  req.headers = { 'content-type': contentType }
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(value) { this.body = JSON.parse(value) } }
  await route.handler(req, res, { principal: { kind } })
  return res
}

test('HTTP enforces owner, JSON type, shape, size, and allowed methods', async () => {
  const f = fixture()
  assert.equal((await request(f, { kind: 'guest' })).statusCode, 403)
  assert.equal((await request(f)).statusCode, 200)
  assert.equal((await request(f, { method: 'PUT' })).statusCode, 405)
  assert.equal((await request(f, { method: 'POST', contentType: 'text/plain' })).statusCode, 415)
  for (const body of ['null', '[]', '{', 'true']) assert.equal((await request(f, { method: 'POST', body })).statusCode, 400)
  assert.equal((await request(f, { method: 'POST', body: ' '.repeat(4097) })).statusCode, 413)
  const res = await request(f, { method: 'POST', body: JSON.stringify({ providerId: f.id(), retries: 42 }) })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.providers[0].retries, 42)
  assert.equal(res.headers['cache-control'], 'no-store')
})
