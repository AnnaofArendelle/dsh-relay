import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { applyWebdavSettings } from '../webdav-settings.js'
import { getModelsYaml } from '../config-file-settings.js'

const OWNER = { principal: { kind: 'owner' }, signal: new AbortController().signal }
const PI = '@deepseek-ai/dsh-llm-pi-ai'
const RECORD_KEY = 'notify-desk/webdav'
const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`

function fixture() {
  const providerRow = { options: { id: 'llm-pi-ai', name: PI, config: { providers: { custom: { apiKeyEnv: 'API_KEY', baseURL: 'https://x', models: [{ id: 'm' }] } } } } }
  const pluginRow = { options: { id: 'notify-desk', name: '@local/notify-desk', config: {} } }
  const rows = [providerRow, pluginRow]
  const routes = {}
  const edits = []
  const state = { webdavUrl: '', webdavUsername: '', webdavDirectory: '', webdavFilename: 'dsh-models.yaml', webdavLastBackup: '' }
  const records = new Map()
  const credentialCalls = []
  const editor = {
    entries: () => rows,
    configuration: () => rows.map(entry => ({ entry, override: structuredClone(entry.options.config), inherited: {} })),
    async edit(entry, change) {
      edits.push(entry.options.id)
      const next = change(structuredClone(entry.options.config), {})
      entry.options.config = next
      Object.assign(state, next) // Volatile fields update the live view in place.
    },
  }
  const credentials = {
    async resolve(ref) { return ref === 'API_KEY' ? { value: 'sk-live' } : undefined },
    async readRecord(key) { return records.get(key) },
    async modifyRecord(key, mutate) {
      const next = await mutate(records.get(key))
      if (next !== undefined) records.set(key, next)
      credentialCalls.push(['modify', key])
      return next
    },
    async deleteRecord(key) { records.delete(key); credentialCalls.push(['delete', key]) },
  }
  const ctx = {
    fiber: { entry: pluginRow },
    logger: { warn: () => {} },
    get: key => key === 'configEditor' ? editor : key === 'credentials' ? credentials : undefined,
    inject(keys, apply) {
      if (keys.length === 1 && keys[0] === 'webServer') apply({ effect: fn => fn(), webServer: { register(value) { routes[value.path] = value; return () => {} } } })
      return () => {}
    },
  }
  applyWebdavSettings(ctx, state)
  return { ctx, routes, state, edits, records, credentialCalls, editor }
}

function response() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name] = value },
    end(raw) { this.body = JSON.parse(raw) },
  }
}

async function call(route, req, peer = OWNER) {
  const res = response()
  await route.handler(req, res, peer)
  return res
}

/** POST request double that actually streams a JSON body to jsonBody(). */
const request = body => ({
  method: 'POST', url: '/', headers: { 'content-type': 'application/json' },
  on(event, listener) {
    if (event === 'data') listener(Buffer.from(JSON.stringify(body ?? {})))
    if (event === 'end') listener()
  },
})

const settings = f => f.routes['/plugin/notify-desk/webdav/settings']
const credential = f => f.routes['/plugin/notify-desk/webdav/credential']
const backupRoute = f => f.routes['/plugin/notify-desk/webdav/backup']
const restoreRoute = f => f.routes['/plugin/notify-desk/webdav/restore']

async function webdavServer(handler) {
  const seen = []
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', async () => {
      const info = {
        method: req.method, url: req.url,
        authorization: req.headers.authorization ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
      }
      seen.push(info)
      const outcome = await handler(info)
      res.writeHead(outcome.status ?? 200, outcome.headers ?? {})
      res.end(outcome.body ?? '')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    seen,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

test('settings start empty and never expose the stored password', async () => {
  const f = fixture()
  const view = await call(settings(f), { method: 'GET', url: '/plugin/notify-desk/webdav/settings', headers: {} })
  assert.equal(view.statusCode, 200)
  assert.deepEqual(view.body, {
    url: '', username: '', directory: '', filename: 'dsh-models.yaml', lastBackup: '',
    lastBackupAt: '', lastRestoreAt: '', credentialStored: false,
  })
})

test('POST /settings persists canonical fields; http is loopback-only and URL credentials are refused', async () => {
  const f = fixture()
  const plain = await call(settings(f), request({ webdavUrl: 'http://example.com/dav', webdavUsername: 'u' }))
  assert.equal(plain.statusCode, 400)
  assert.equal(plain.body.code, 'https-required')

  const inline = await call(settings(f), request({ webdavUrl: 'https://user:secret@dav.example.com/dav' }))
  assert.equal(inline.statusCode, 400)
  assert.equal(inline.body.code, 'url-credentials-rejected')

  const traversal = await call(settings(f), request({ webdavDirectory: '../etc' }))
  assert.equal(traversal.statusCode, 400)
  assert.equal(traversal.body.code, 'bad-webdav-path')

  const badName = await call(settings(f), request({ webdavFilename: 'a/b.yaml' }))
  assert.equal(badName.statusCode, 400)
  assert.equal(badName.body.code, 'bad-webdav-filename')

  const loopback = await call(settings(f), request({
    webdavUrl: 'http://127.0.0.1:9000/dav/', webdavUsername: 'user', webdavDirectory: 'dsh/backup', webdavFilename: 'snap-{timestamp}.yaml',
  }))
  assert.equal(loopback.statusCode, 200)
  assert.deepEqual(f.state, {
    webdavUrl: 'http://127.0.0.1:9000/dav', webdavUsername: 'user', webdavDirectory: 'dsh/backup',
    webdavFilename: 'snap-{timestamp}.yaml', webdavLastBackup: '',
  })
  assert.deepEqual(f.edits, ['notify-desk'])
})

test('settings accept the client short field names (contract regression)', async () => {
  const f = fixture()
  const saved = await call(settings(f), request({
    url: 'https://dav.example.com/dav/', username: 'user', directory: 'backup', filename: 'a.yaml',
  }))
  assert.equal(saved.statusCode, 200)
  assert.equal(saved.body.url, 'https://dav.example.com/dav')
  assert.equal(saved.body.username, 'user')
  assert.equal(f.state.webdavUrl, 'https://dav.example.com/dav')
  assert.equal(f.state.webdavUsername, 'user')
  assert.equal(f.state.webdavDirectory, 'backup')
  assert.equal(f.state.webdavFilename, 'a.yaml')
})

// The credentials store rejects unknown record kinds AT STARTUP — a bad
// kind poisons the whole credentials document for every plugin and service
// (regression: kind 'webdav' broke the login URL until hand-repaired).
test('stored WebDAV password records use a store-accepted record kind', async () => {
  const f = fixture()
  const stored = await call(credential(f), request({ password: 'dav-secret' }))
  assert.equal(stored.statusCode, 200)
  const record = f.records.get(RECORD_KEY)
  assert.ok(['grant', 'api-key'].includes(record.kind), `unsupported record kind: ${record.kind}`)
  assert.deepEqual(Object.keys(record).sort(), ['kind', 'payload'])
})

test('the password is stored as a durable record, cleared empty, and never echoed', async () => {
  const f = fixture()
  const stored = await call(credential(f), request({ password: '  dav-secret  ' }))
  assert.equal(stored.statusCode, 200)
  assert.deepEqual(f.credentialCalls, [['modify', RECORD_KEY]])
  assert.equal(f.records.get(RECORD_KEY).payload.password, 'dav-secret')

  const view = await call(settings(f), { method: 'GET', url: '/', headers: {} })
  assert.equal(view.body.credentialStored, true)
  assert.equal(JSON.stringify(view.body).includes('dav-secret'), false)

  const cleared = await call(credential(f), request({ password: '' }))
  assert.equal(cleared.statusCode, 200)
  assert.deepEqual(f.credentialCalls.at(-1), ['delete', RECORD_KEY])
  assert.equal(f.records.has(RECORD_KEY), false)
})

test('backup uploads the masked YAML with basic auth and records the concrete file name', async () => {
  const f = fixture()
  const dav = await webdavServer(info => {
    if (info.method === 'PUT' && info.url === '/dsh-models.yaml') {
      return { status: info.authorization === basic('user', 'dav-secret') ? 201 : 401, body: '' }
    }
    return { status: 404, body: JSON.stringify(info) }
  })
  try {
    f.state.webdavUrl = dav.url
    f.state.webdavUsername = 'user'
    f.records.set(RECORD_KEY, { kind: 'grant', payload: { password: 'dav-secret' } })
    const done = await call(backupRoute(f), request())
    assert.equal(done.statusCode, 200, `server saw: ${JSON.stringify(dav.seen)}`)
    assert.equal(done.body.credentials, false)
    assert.equal(done.body.filename, 'dsh-models.yaml')
    assert.equal(done.body.path, `${dav.url}/dsh-models.yaml`)
    assert.equal(f.state.webdavLastBackup, 'dsh-models.yaml')
    assert.match(f.state.webdavLastBackupAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    assert.equal(done.body.backedUpAt, f.state.webdavLastBackupAt)
    // Masked: the generated document matches the plain view and carries no key.
    const expected = (await getModelsYaml(f.ctx)).yaml
    assert.equal(done.body.bytes, Buffer.byteLength(expected))
  } finally { await dav.close() }
})

test('backup with plaintext keys uploads the resolved document', async () => {
  const f = fixture()
  let seen
  const dav = await webdavServer(info => { seen = info; return { status: 201 } })
  try {
    f.state.webdavUrl = dav.url
    f.records.set(RECORD_KEY, { kind: 'grant', payload: { password: 'p' } })
    const done = await call(backupRoute(f), request({ includeCredentials: true }))
    assert.equal(done.statusCode, 200)
    assert.equal(done.body.credentials, true)
    assert.match(seen.body, /apiKey: sk-live/)
    assert.equal(seen.authorization, basic('', 'p'))
  } finally { await dav.close() }
})

test('backup creates missing collections on 409 and maps authentication failures', async () => {
  const f = fixture()
  const puts = []
  const dav = await webdavServer(info => {
    if (info.method === 'MKCOL') return { status: info.url === '/nested' ? 201 : 405 }
    if (info.method === 'PUT') { puts.push(info.url); return { status: puts.length === 1 ? 409 : 201 } }
    return { status: 404 }
  })
  try {
    f.state.webdavUrl = dav.url
    f.state.webdavDirectory = 'nested/dav'
    const ok = await call(backupRoute(f), request())
    assert.equal(ok.statusCode, 200)
    assert.deepEqual(puts, ['/nested/dav/dsh-models.yaml', '/nested/dav/dsh-models.yaml'])
    assert.equal(ok.body.path, `${dav.url}/nested/dav/dsh-models.yaml`)

    const authDav = await webdavServer(() => ({ status: 401 }))
    try {
      f.state.webdavUrl = authDav.url
      const rejected = await call(backupRoute(f), request())
      assert.equal(rejected.statusCode, 401)
      assert.equal(rejected.body.code, 'webdav-authfailed')
    } finally { await authDav.close() }
  } finally { await dav.close() }
})

test('backup and restore refuse unconfigured and non-https targets', async () => {
  const f = fixture()
  const unconfigured = await call(backupRoute(f), request())
  assert.equal(unconfigured.statusCode, 400)
  assert.equal(unconfigured.body.code, 'webdav-unconfigured')

  f.state.webdavUrl = 'http://example.com/dav'
  const plain = await call(restoreRoute(f), { method: 'GET', url: '/', headers: {} })
  assert.equal(plain.statusCode, 400)
  assert.equal(plain.body.code, 'https-required')
})

test('restore returns the remote document for review and maps misses and oversize', async () => {
  const f = fixture()
  const document = (await getModelsYaml(f.ctx)).yaml
  const dav = await webdavServer(info => {
    if (info.method === 'GET' && info.url === '/dsh-models.yaml') {
      return { status: 200, headers: { 'content-type': 'application/yaml', 'last-modified': 'Sun, 13 Dec 2026 06:00:00 GMT' }, body: document }
    }
    return { status: 404 }
  })
  try {
    f.state.webdavUrl = dav.url
    const pulled = await call(restoreRoute(f), { method: 'GET', url: '/', headers: {} })
    assert.equal(pulled.statusCode, 200)
    assert.equal(pulled.body.yaml, document)
    assert.equal(pulled.body.filename, 'dsh-models.yaml')
    assert.equal(pulled.body.lastModified, 'Sun, 13 Dec 2026 06:00:00 GMT')
    assert.match(f.state.webdavLastRestoreAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)

    const miss = await call(restoreRoute(f), { method: 'GET', url: '/?filename=missing.yaml', headers: {} })
    assert.equal(miss.statusCode, 404)
    assert.equal(miss.body.code, 'webdav-not-found')
    assert.match(miss.body.message, /missing\.yaml/)
  } finally { await dav.close() }
})

test('timestamped file names restore the recorded last backup', async () => {
  const f = fixture()
  let stored = null
  const dav = await webdavServer(info => {
    if (info.method === 'PUT') { stored = info.url; return { status: 201 } }
    if (info.method === 'GET' && (info.url === '/snap-20261213-140000.yaml' || info.url === stored)) {
      return { status: 200, body: 'restored: true' }
    }
    return { status: 404, body: JSON.stringify(info) }
  })
  try {
    f.state.webdavUrl = dav.url
    f.state.webdavFilename = 'snap-{timestamp}.yaml'
    // No backup yet: the placeholder cannot be resolved.
    const unresolved = await call(restoreRoute(f), { method: 'GET', url: '/', headers: {} })
    assert.equal(unresolved.statusCode, 400)
    assert.equal(unresolved.body.code, 'restore-filename-required')

    const done = await call(backupRoute(f), request())
    assert.match(done.body.filename, /^snap-\d{8}-\d{6}\.yaml$/)
    assert.equal(f.state.webdavLastBackup, done.body.filename)

    // Restore with an explicit override uses it verbatim.
    const override = await call(restoreRoute(f), { method: 'GET', url: '/?filename=snap-20261213-140000.yaml', headers: {} })
    assert.equal(override.statusCode, 200, `server saw: ${JSON.stringify(dav.seen)}`)
    assert.equal(override.body.yaml, 'restored: true')
    // Restore without an override falls back to the last concrete backup name.
    const fallback = await call(restoreRoute(f), { method: 'GET', url: '/', headers: {} })
    assert.equal(fallback.statusCode, 200)
    assert.equal(fallback.body.filename, done.body.filename)
  } finally { await dav.close() }
})

test('oversized remote files are refused', async () => {
  const f = fixture()
  const dav = await webdavServer(() => ({ status: 200, headers: { 'content-length': String(600 * 1024) }, body: 'x'.repeat(600 * 1024) }))
  try {
    f.state.webdavUrl = dav.url
    const oversized = await call(restoreRoute(f), { method: 'GET', url: '/', headers: {} })
    assert.equal(oversized.statusCode, 413)
    assert.equal(oversized.body.code, 'payload-too-large')
  } finally { await dav.close() }
})

test('all four routes reject unauthenticated callers on the legacy contract', async () => {
  const f = fixture()
  f.ctx.get = key => key === 'connection'
    ? { admit: () => ({ rejection: 403 }) }
    : key === 'configEditor' ? f.editor : undefined
  for (const route of [settings(f), credential(f), backupRoute(f), restoreRoute(f)]) {
    const res = response()
    // Legacy two-argument dispatch: the carrier passes no peer, so the plugin
    // must authenticate the actual request through Connection.admit.
    await route.handler({ method: 'GET', url: '/', headers: { cookie: 'do-not-leak' } }, res)
    assert.equal(res.statusCode, 403)
    assert.equal(res.body.code, 'forbidden')
    assert.equal(JSON.stringify(res.body).includes('do-not-leak'), false)
  }
})
