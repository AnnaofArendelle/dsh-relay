import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import {
  applyConfigFileSettings, applyModelsYaml, getModelsYaml, saveConfigEntry,
} from '../config-file-settings.js'

const PI = '@deepseek-ai/dsh-llm-pi-ai'

function fixture() {
  const rows = [
    { options: { id: 'llm-pi-ai', name: PI, config: { providers: { custom: { apiKeyEnv: 'API_KEY', baseURL: 'https://x', models: [{ id: 'm' }] } } } } },
    { options: { id: 'ui-theme', name: '@deepseek-ai/dsh-client-ui-theme', config: { preference: 'light' } } },
    { options: { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: {} } },
  ]
  const routes = {}
  const edits = []
  const editor = {
    entries: () => rows,
    configuration: () => rows.map(entry => ({ entry, override: structuredClone(entry.options.config), inherited: {} })),
    async edit(entry, change) {
      edits.push(entry.options.id)
      entry.options.config = change(structuredClone(entry.options.config), {})
    },
  }
  const ctx = {
    get: key => key === 'configEditor' ? editor : undefined,
    inject(keys, apply) { if (keys.length === 1 && keys[0] === 'webServer') apply({ effect: fn => fn(), webServer: { register(value) { routes[value.path] = value; return () => {} } } }); return () => {} },
  }
  return { ctx, rows, routes, edits, editor, route: () => routes['/plugin/notify-desk/models-yaml'] }
}

test('models YAML covers provider entries only, without keys by default', async () => {
  const f = fixture()
  const view = await getModelsYaml(f.ctx)
  assert.deepEqual(view.ids, ['llm-pi-ai'])
  assert.equal(view.credentials, 0)
  assert(!view.yaml.includes('ui-theme'))
  assert(!view.yaml.includes('agent-default-model'))
  assert.match(view.yaml, /apiKeyEnv: API_KEY/)
})

test('models YAML embeds resolved keys on request and reports unresolved references', async () => {
  const f = fixture()
  const store = { async resolve(ref) { return ref === 'API_KEY' ? { value: 'sk-live' } : undefined } }
  f.ctx.get = key => key === 'credentials' ? store : key === 'configEditor' ? f.editor : undefined
  const full = await getModelsYaml(f.ctx, { includeCredentials: true })
  assert.equal(full.credentials, 1)
  assert.match(full.yaml, /apiKey: sk-live/)

  const missing = { async resolve() { return undefined } }
  f.ctx.get = key => key === 'credentials' ? missing : key === 'configEditor' ? f.editor : undefined
  const none = await getModelsYaml(f.ctx, { includeCredentials: true })
  assert.equal(none.credentials, 0)
  assert.deepEqual(none.unresolved, ['API_KEY'])
})

test('applying pasted YAML stores keys first and never leaves them in configuration', async () => {
  const f = fixture()
  const writes = []
  f.ctx.get = key => key === 'credentials'
    ? { async set(ref, value) { writes.push([ref, value]) } }
    : key === 'configEditor' ? f.editor : undefined
  const document = (await getModelsYaml(f.ctx)).yaml.replace('apiKeyEnv: API_KEY', 'apiKeyEnv: API_KEY\n          apiKey: sk-pasted')
  const result = await applyModelsYaml(f.ctx, { document, includeCredentials: true })
  assert.deepEqual(writes, [['API_KEY', 'sk-pasted']])
  assert.deepEqual(result.applied, ['llm-pi-ai'])
  assert.equal(f.rows[0].options.config.providers.custom.apiKey, undefined)
  assert.equal(f.rows[0].options.config.providers.custom.apiKeyEnv, 'API_KEY')
})

test('non-provider entries are skipped by the models view and never written', async () => {
  const f = fixture()
  const result = await applyModelsYaml(f.ctx, {
    document: ['entries:', '- id: ui-theme', '  config:', '    preference: dark'].join('\n'),
  })
  assert.deepEqual(result.applied, [])
  assert.deepEqual(result.skipped, ['ui-theme'])
  assert.deepEqual(f.rows[1].options.config, { preference: 'light' })
})

test('a credential failure blocks that entry instead of half-applying it', async () => {
  const f = fixture()
  f.ctx.get = key => key === 'credentials'
    ? { async set() { throw new Error('store down') } }
    : key === 'configEditor' ? f.editor : undefined
  const document = (await getModelsYaml(f.ctx)).yaml.replace('apiKeyEnv: API_KEY', 'apiKeyEnv: API_KEY\n          apiKey: x')
  const result = await applyModelsYaml(f.ctx, { document, includeCredentials: true })
  assert.deepEqual(result.applied, [])
  assert.deepEqual(result.failures, [{ id: 'llm-pi-ai', code: 'credential-rejected' }])
  assert.equal(f.rows[0].options.config.providers.custom.apiKeyEnv, 'API_KEY')
})

test('saveConfigEntry merges by default shape and replaces on request', async () => {
  const f = fixture()
  await saveConfigEntry(f.ctx, 'llm-pi-ai', 'providers:\n  custom:\n    models:\n      - id: two\n', { mode: 'merge' })
  assert.deepEqual(f.rows[0].options.config.providers.custom.models, [{ id: 'two' }])
  assert.equal(f.rows[0].options.config.providers.custom.apiKeyEnv, 'API_KEY')
  await saveConfigEntry(f.ctx, 'llm-pi-ai', 'providers: {}\n', { mode: 'replace' })
  assert.deepEqual(f.rows[0].options.config, { providers: {} })
})

test('saveConfigEntry rejects non-mappings and unrequested !!js expressions', async () => {
  const f = fixture()
  await assert.rejects(saveConfigEntry(f.ctx, 'llm-pi-ai', '- a\n'), { code: 'bad-config' })
  await assert.rejects(saveConfigEntry(f.ctx, 'missing', 'a: 1'), { code: 'entry-unavailable' })
  await assert.rejects(
    saveConfigEntry(f.ctx, 'llm-pi-ai', 'providers:\n  x:\n    v:\n      __jsExpr: process.exit(1)\n'),
    { code: 'expressions-rejected' },
  )
  assert.deepEqual(f.edits, [])
})

test('malformed YAML reports a position instead of echoing the document', async () => {
  const f = fixture()
  await assert.rejects(
    saveConfigEntry(f.ctx, 'llm-pi-ai', 'providers: [unclosed\n  secret: sk-abc\n'),
    (error) => error.code === 'bad-yaml' && !error.message.includes('sk-abc'),
  )
})

test('registration stays lazy and exposes one owner-gated route', () => {
  const registered = []
  applyConfigFileSettings({
    get: () => undefined,
    inject: (keys, apply) => apply({ effect: fn => fn(), webServer: { register(value) { registered.push(value.path); return () => {} } } }),
  })
  assert.deepEqual(registered, ['/plugin/notify-desk/models-yaml'])
})

test('HTTP route gates owner, method, content type and size', async () => {
  const f = fixture()
  applyConfigFileSettings(f.ctx)
  const route = f.route()
  const call = async (method, { peer = { principal: { kind: 'owner' } }, body, contentType, query = '' } = {}) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(body)])
    req.method = method
    req.headers = contentType === undefined ? {} : { 'content-type': contentType }
    req.url = `/plugin/notify-desk/models-yaml${query}`
    const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(v) { this.body = v } }
    await route.handler(req, res, peer)
    return res
  }
  assert.equal((await call('GET', { peer: { principal: { kind: 'other' } } })).statusCode, 403)
  const list = await call('GET')
  assert.equal(list.statusCode, 200)
  assert.deepEqual(JSON.parse(list.body).ids, ['llm-pi-ai'])
  assert.equal((await call('GET', { query: '?credentials=1' })).statusCode, 200)
  assert.equal((await call('PUT')).statusCode, 405)
  assert.equal((await call('POST', { body: '{}', contentType: 'text/plain' })).statusCode, 415)
  const applied = await call('POST', {
    contentType: 'application/json',
    body: JSON.stringify({ document: 'entries:\n- id: llm-pi-ai\n  config:\n    providers: {}\n' }),
  })
  assert.equal(applied.statusCode, 200)
  assert.deepEqual(JSON.parse(applied.body).applied, ['llm-pi-ai'])
  const huge = await call('POST', { contentType: 'application/json', body: JSON.stringify({ document: 'a'.repeat(600 * 1024) }) })
  assert.equal(huge.statusCode, 413)
})
