import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { applyWebdavSettings } from '../webdav-settings.js'

const OWNER = { principal: { kind: 'owner' }, signal: new AbortController().signal }
const LIMIT = 512 * 1024
const RECORD_KEY = 'notify-desk/webdav'
const PRIVATE_URL = 'https://private-webdav.invalid/secret-root'
const PRIVATE_PASSWORD = 'private-dav-password'
const PRIVATE_KEY = 'sk-private-provider-key'
const OLD_BACKUP = 'previous.yaml'
const OLD_TIME = '2026-01-02 03:04'

function fixture() {
  const providerRow = { options: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { custom: { apiKeyEnv: 'API_KEY', baseURL: 'https://provider.invalid', models: [{ id: 'm' }] } } } } }
  const state = {
    webdavUrl: PRIVATE_URL, webdavUsername: 'private-user', webdavDirectory: '', webdavFilename: 'dsh-models.yaml',
    webdavLastBackup: OLD_BACKUP, webdavLastBackupAt: OLD_TIME, webdavLastRestoreAt: OLD_TIME,
  }
  const pluginRow = { options: { id: 'notify-desk', name: '@local/notify-desk', config: { ...state } } }
  const rows = [providerRow, pluginRow]
  const routes = {}
  const edits = []
  const warnings = []
  const records = new Map([[RECORD_KEY, { kind: 'webdav', payload: { password: PRIVATE_PASSWORD } }]])
  const editor = {
    entries: () => rows,
    configuration: () => rows.map(entry => ({ entry, override: structuredClone(entry.options.config), inherited: {} })),
    async edit(entry, change) {
      const next = change(structuredClone(entry.options.config), {})
      entry.options.config = next
      Object.assign(state, next)
      edits.push(structuredClone(next))
    },
  }
  const credentials = {
    async resolve(ref) { return ref === 'API_KEY' ? { value: PRIVATE_KEY } : undefined },
    async readRecord(key) { return records.get(key) },
  }
  const ctx = {
    fiber: { entry: pluginRow },
    logger: { warn: (...args) => warnings.push(args) },
    get: key => key === 'configEditor' ? editor : key === 'credentials' ? credentials : undefined,
    inject(keys, apply) {
      if (keys.length === 1 && keys[0] === 'webServer') {
        apply({ effect: fn => fn(), webServer: { register(route) { routes[route.path] = route; return () => {} } } })
      }
      return () => {}
    },
  }
  applyWebdavSettings(ctx, state)
  return { routes, state, edits, warnings }
}

async function call(f, operation = 'backup', body = {}) {
  const req = {
    method: operation === 'restore' ? 'GET' : 'POST', url: '/', headers: { 'content-type': 'application/json' },
    on(event, listener) {
      if (event === 'data') listener(Buffer.from(JSON.stringify(body)))
      if (event === 'end') listener()
    },
  }
  const res = {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name] = value },
    end(raw) { this.body = JSON.parse(raw) },
  }
  await f.routes[`/plugin/notify-desk/webdav/${operation}`].handler(req, res, OWNER)
  return res
}

const timedTest = (name, fn) => test(name, { concurrency: false, timeout: 5000 }, fn)
const timeoutError = () => new DOMException(`secret timeout ${PRIVATE_URL} ${PRIVATE_PASSWORD} ${PRIVATE_KEY}`, 'TimeoutError')
const networkError = () => new TypeError(`fetch failed ${PRIVATE_URL} ${PRIVATE_PASSWORD} ${PRIVATE_KEY}`, { cause: Object.assign(new Error('secret socket failure'), { code: 'ECONNRESET' }) })

function mockTransport(t, implementation) {
  const seen = []
  let uploaded
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const info = { url: String(input), ...options }
    seen.push(info)
    if (info.method === 'PUT') uploaded = Buffer.from(info.body)
    return implementation(info, uploaded, seen)
  })
  t.after(() => t.mock.restoreAll())
  return seen
}

function assertUnchanged(f) {
  assert.equal(f.state.webdavLastBackup, OLD_BACKUP)
  assert.equal(f.state.webdavLastBackupAt, OLD_TIME)
  assert.equal(f.state.webdavLastRestoreAt, OLD_TIME)
  assert.equal(f.edits.length, 0, 'an unconfirmed upload must not update bookkeeping')
}

function assertPrivate(result, f) {
  const serialized = JSON.stringify({ body: result.body, warnings: f.warnings })
  for (const secret of [PRIVATE_URL, 'private-webdav.invalid', 'secret-root', PRIVATE_PASSWORD, PRIVATE_KEY, 'secret timeout', 'secret socket failure']) {
    assert.equal(serialized.includes(secret), false, `public errors/logs must not reveal ${secret}`)
  }
}

function assertUnconfirmed(result, f, reason = 'webdav-timeout', verification) {
  assert.equal(result.statusCode, reason === 'webdav-timeout' ? 504 : 502)
  assert.equal(result.body.code, 'webdav-upload-unconfirmed')
  assert.equal(result.body.reason, reason)
  assert.equal(typeof result.body.verification, 'string')
  if (verification !== undefined) assert.equal(result.body.verification, verification)
  assert.notEqual(result.body.verification, 'match')
  assert.notEqual(result.body.verification, 'matched')
  assert.notEqual(result.body.ok, true)
  assertUnchanged(f)
  assertPrivate(result, f)
}

for (const [kind, makeError] of [['timeout', timeoutError], ['connection reset', networkError]]) {
  timedTest(`${kind} after persisted PUT does not report failure when an exact GET matches`, async t => {
    const f = fixture()
    const deadlines = []
    const realTimeout = AbortSignal.timeout.bind(AbortSignal)
    t.mock.method(AbortSignal, 'timeout', milliseconds => { deadlines.push(milliseconds); return realTimeout(milliseconds) })
    const seen = mockTransport(t, (info, uploaded) => {
      if (info.method === 'PUT') throw makeError()
      assert.equal(info.method, 'GET', 'verification must not use HEAD or another PUT')
      return new Response(uploaded)
    })
    const result = await call(f)
    assert.equal(result.statusCode, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.verifiedAfterError, true)
    assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
    assert.equal(seen[1].url, seen[0].url)
    assert.equal(seen[1].redirect, 'manual')
    assert.equal(seen[1].cache, 'no-store')
    assert.ok(seen[1].signal instanceof AbortSignal)
    assert.deepEqual(deadlines, [30_000, 15_000])
    assert.equal(seen[1].headers.authorization, seen[0].headers.authorization)
    assert.equal(f.state.webdavLastBackup, 'dsh-models.yaml')
    assert.notEqual(f.state.webdavLastBackupAt, OLD_TIME)
    assert.equal(result.body.backedUpAt, f.state.webdavLastBackupAt)
    assert.equal(f.edits.length, 1)
    assert.equal(result.body.bytes, Buffer.byteLength(seen[0].body))
    assert.equal(result.body.path, seen[0].url)
    assert.equal(JSON.stringify(result.body).includes(PRIVATE_PASSWORD), false)
    assert.equal(JSON.stringify(result.body).includes(PRIVATE_KEY), false)
  })
}

timedTest('a real persisted PUT with a destroyed response socket does not fail or repeat the upload', async t => {
  const f = fixture()
  const methods = []
  const paths = []
  let stored
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      methods.push(req.method)
      paths.push(req.url)
      if (req.method === 'PUT') {
        stored = Buffer.concat(chunks)
        res.socket.destroy()
      } else if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/yaml', 'content-length': stored.length })
        res.end(stored)
      } else { res.writeHead(405); res.end() }
    })
  })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  f.state.webdavUrl = `http://127.0.0.1:${server.address().port}/dav`
  const result = await call(f)
  assert.equal(result.statusCode, 200, JSON.stringify(result.body))
  assert.equal(result.body.verifiedAfterError, true)
  assert.deepEqual(methods, ['PUT', 'GET'])
  assert.equal(paths[1], paths[0])
  assert.ok(stored.length > 0)
  assert.equal(f.state.webdavLastBackup, 'dsh-models.yaml')
})

timedTest('verification does not accept HEAD metadata or different bytes of the same length', async t => {
  const f = fixture()
  const seen = mockTransport(t, (info, uploaded) => {
    if (info.method === 'PUT') throw timeoutError()
    if (info.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(uploaded.length) } })
    const different = Buffer.from(uploaded)
    different[0] ^= 1
    return new Response(different, { headers: { 'content-length': String(uploaded.length) } })
  })
  const result = await call(f, 'backup', { includeCredentials: true })
  assertUnconfirmed(result, f, 'webdav-timeout', 'different')
  assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
})

for (const status of [404, 401, 403, 500, 302]) {
  timedTest(`verification HTTP ${status} does not confirm or retry a timed-out PUT`, async t => {
    const f = fixture()
    const seen = mockTransport(t, info => {
      if (info.method === 'PUT') throw timeoutError()
      return new Response('secret response body', { status, headers: status === 302 ? { location: 'https://redirect-private.invalid/secret' } : {} })
    })
    const result = await call(f)
    assertUnconfirmed(result, f, 'webdav-timeout', ({ 404: 'not-found', 401: 'access-denied', 403: 'access-denied', 500: 'http-error', 302: 'redirect' })[status])
    assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
    assert.equal(seen[1].redirect, 'manual')
    assert.equal(JSON.stringify(result.body).includes('secret response body'), false)
    assert.equal(JSON.stringify(result.body).includes('redirect-private'), false)
  })
}

for (const status of [206, 200]) {
  timedTest(`partial GET response (${status} with Content-Range) does not confirm even identical bytes`, async t => {
    const f = fixture()
    const seen = mockTransport(t, (info, uploaded) => {
      if (info.method === 'PUT') throw timeoutError()
      return new Response(uploaded, { status, headers: { 'content-range': `bytes 0-${uploaded.length - 1}/${uploaded.length}` } })
    })
    const result = await call(f)
    assertUnconfirmed(result, f)
    assert.equal(result.body.verification, 'http-error')
    assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
  })
}

for (const [label, makeError] of [['network failure', networkError], ['timeout', timeoutError]]) {
  timedTest(`verification ${label} does not turn an unknown upload into success`, async t => {
    const f = fixture()
    const seen = mockTransport(t, info => { if (info.method === 'PUT') throw timeoutError(); throw makeError() })
    const result = await call(f)
    assertUnconfirmed(result, f, 'webdav-timeout', 'unavailable')
    assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
  })
}

for (const declared of [false, true]) {
  timedTest(`oversized verification ${declared ? 'with' : 'without'} Content-Length does not buffer the entire response or confirm`, async t => {
    const f = fixture()
    let pulls = 0
    let canceled = false
    const stream = new ReadableStream({
      pull(controller) { pulls++; controller.enqueue(new Uint8Array(64 * 1024)); if (pulls === 10) controller.close() },
      cancel() { canceled = true },
    }, { highWaterMark: 0 })
    const seen = mockTransport(t, info => {
      if (info.method === 'PUT') throw timeoutError()
      return new Response(stream, { headers: declared ? { 'content-length': String(LIMIT + 1) } : {} })
    })
    const result = await call(f)
    assertUnconfirmed(result, f, 'webdav-timeout', 'too-large')
    assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
    assert.equal(canceled, true, 'bounded verification must cancel its unread remainder')
    assert.ok(pulls <= (declared ? 0 : 9), `read too many 64KiB chunks: ${pulls}`)
  })
}

timedTest('verification does not ignore an error emitted after a matching response prefix', async t => {
  const f = fixture()
  let pulls = 0
  mockTransport(t, (info, uploaded) => {
    if (info.method === 'PUT') throw timeoutError()
    return new Response(new ReadableStream({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(uploaded)
        else controller.error(networkError())
      },
    }))
  })
  assertUnconfirmed(await call(f), f)
})

timedTest('successful PUT does not fetch a verification document', async t => {
  const f = fixture()
  const seen = mockTransport(t, info => {
    assert.equal(info.method, 'PUT')
    return new Response(null, { status: 201 })
  })
  const result = await call(f)
  assert.equal(result.statusCode, 200)
  assert.equal(result.body.ok, true)
  assert.notEqual(result.body.verifiedAfterError, true)
  assert.deepEqual(seen.map(info => info.method), ['PUT'])
  assert.equal(f.state.webdavLastBackup, 'dsh-models.yaml')
})

for (const status of [401, 500]) {
  timedTest(`ordinary PUT HTTP ${status} is not mislabeled as a transport timeout or verified`, async t => {
    const f = fixture()
    const seen = mockTransport(t, () => new Response(null, { status }))
    const result = await call(f)
    assert.equal(result.statusCode, status === 401 ? 401 : 502)
    assert.equal(result.body.code, status === 401 ? 'webdav-authfailed' : 'webdav-error')
    assert.notEqual(result.body.code, 'webdav-upload-unconfirmed')
    assert.deepEqual(seen.map(info => info.method), ['PUT'])
    assertUnchanged(f)
    assertPrivate(result, f)
  })
}

timedTest('409 MKCOL then timed-out second PUT does not regenerate the timestamp or upload again', async t => {
  const f = fixture()
  f.state.webdavDirectory = 'nested/dav'
  f.state.webdavFilename = 'snap-{timestamp}.yaml'
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-19T08:02:00Z') })
  let puts = 0
  const seen = mockTransport(t, (info, uploaded) => {
    if (info.method === 'PUT') {
      if (++puts === 1) { t.mock.timers.tick(2000); return new Response(null, { status: 409 }) }
      t.mock.timers.tick(2000)
      throw timeoutError()
    }
    if (info.method === 'MKCOL') return new Response(null, { status: 201 })
    assert.equal(info.method, 'GET')
    return new Response(uploaded)
  })
  const result = await call(f)
  assert.equal(result.statusCode, 200)
  assert.equal(result.body.verifiedAfterError, true)
  assert.deepEqual(seen.map(info => info.method), ['PUT', 'MKCOL', 'MKCOL', 'PUT', 'GET'])
  assert.equal(seen[0].url, seen[3].url)
  assert.equal(seen[0].url, seen[4].url)
  assert.equal(seen[0].body, seen[3].body)
  assert.equal(result.body.path, seen[0].url)
  assert.match(result.body.filename, /^snap-\d{8}-\d{6}\.yaml$/)
  assert.equal(f.state.webdavLastBackup, result.body.filename)
  assert.equal(f.edits.length, 1)
})

for (const [label, code, expected] of [
  ['DNS', 'ENOTFOUND', 'webdav-dns-error'],
  ['TLS', 'CERT_HAS_EXPIRED', 'webdav-tls-error'],
  ['network', 'ECONNRESET', 'webdav-network-error'],
]) {
  timedTest(`${label} upload failure is classified without disclosing secrets or claiming a timeout`, async t => {
    const f = fixture()
    const error = new TypeError(`fetch failed ${PRIVATE_URL} ${PRIVATE_PASSWORD} ${PRIVATE_KEY}`, { cause: Object.assign(new Error('secret socket failure'), { code }) })
    const seen = mockTransport(t, info => { if (info.method === 'PUT') throw error; return new Response(null, { status: 404 }) })
    const result = await call(f, 'backup', { includeCredentials: true })
    assertUnconfirmed(result, f, expected)
    assert.deepEqual(seen.map(info => info.method), ['PUT', 'GET'])
  })
}

for (const [label, makeError, expected, status] of [
  ['timeout', timeoutError, 'webdav-timeout', 504],
  ['DNS', () => new TypeError(`fetch failed ${PRIVATE_URL}`, { cause: Object.assign(new Error(PRIVATE_PASSWORD), { code: 'ENOTFOUND' }) }), 'webdav-dns-error', 502],
  ['TLS', () => new TypeError(`fetch failed ${PRIVATE_KEY}`, { cause: Object.assign(new Error(PRIVATE_PASSWORD), { code: 'CERT_HAS_EXPIRED' }) }), 'webdav-tls-error', 502],
  ['network', networkError, 'webdav-network-error', 502],
]) {
  timedTest(`restore ${label} failure is not leaked as a raw exception or mislabeled`, async t => {
    const f = fixture()
    const seen = mockTransport(t, () => { throw makeError() })
    const result = await call(f, 'restore')
    assert.equal(result.statusCode, status)
    assert.equal(result.body.code, expected)
    assert.deepEqual(seen.map(info => info.method), ['GET'])
    assertUnchanged(f)
    assertPrivate(result, f)
  })
}

for (const declared of [false, true]) {
  timedTest(`restore oversized UTF-8 bytes ${declared ? 'with' : 'without'} Content-Length are not accepted or read unboundedly`, async t => {
    const f = fixture()
    let pulls = 0
    let canceled = false
    // Each chunk is valid UTF-8: 32K characters but 64KiB bytes. Character-count
    // limits alone would accept more than the promised 512KiB transfer bound.
    const chunk = Buffer.from('\u00e9'.repeat(32 * 1024))
    const stream = new ReadableStream({
      pull(controller) { pulls++; controller.enqueue(chunk); if (pulls === 10) controller.close() },
      cancel() { canceled = true },
    }, { highWaterMark: 0 })
    mockTransport(t, () => new Response(stream, { headers: declared ? { 'content-length': String(LIMIT + 1) } : {} }))
    const result = await call(f, 'restore')
    assert.equal(result.statusCode, 413)
    assert.equal(result.body.code, 'payload-too-large')
    assert.ok(pulls <= (declared ? 0 : 9), `read too many 64KiB chunks: ${pulls}`)
    assert.equal(canceled, true)
    assertUnchanged(f)
    assertPrivate(result, f)
  })
}
