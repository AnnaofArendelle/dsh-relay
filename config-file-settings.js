/**
 * YAML view of the profile's model-provider configuration for Settings → Models.
 *
 * Reads and writes through `configEditor`, DSH's sanctioned path: only the
 * selected entry's `config` is replaced, other rows and their comments are
 * preserved, `!!js` expressions round-trip as `{ __jsExpr }`, and the write is
 * atomic with reconciliation rollback. This module never edits the patch file
 * as raw text, and never resolves credentials unless the caller asks for them.
 */

import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const SCHEMA = 'dsh-notify-desk/config@1'
/** Provider entries only: the Models page must not see unrelated settings. */
const PROVIDER_PREFIX = '@deepseek-ai/dsh-llm-'
const MODELS_PATH = '/plugin/notify-desk/models-yaml'
/** Bounds the pasted YAML body. */
const BODY_LIMIT = 512 * 1024

class ConfigError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}
const fail = (status, code, message) => { throw new ConfigError(status, code, message) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Whether a value would be written as a `!!js` expression the loader evaluates. */
function hasExpression(value) {
  if (Array.isArray(value)) return value.some(hasExpression)
  if (!record(value)) return false
  if (typeof value.__jsExpr === 'string') return true
  return Object.values(value).some(hasExpression)
}

/** Deep merge plain objects; arrays and scalars from `patch` win. */
function mergeConfig(base, patch) {
  if (!record(base) || !record(patch)) return patch
  const merged = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    merged[key] = record(value) && record(merged[key]) ? mergeConfig(merged[key], value) : value
  }
  return merged
}

/** Credential references a configuration names with `apiKeyEnv`. */
function collectCredentialRefs(value, found = new Set()) {
  if (Array.isArray(value)) { for (const item of value) collectCredentialRefs(item, found); return found }
  if (!record(value)) return found
  for (const [key, item] of Object.entries(value)) {
    if (key === 'apiKeyEnv' && typeof item === 'string' && item.trim() !== '') found.add(item)
    else collectCredentialRefs(item, found)
  }
  return found
}

/** Optional credentials service, used only by an explicitly requested view. */
function credentialsOf(ctx) {
  try { return ctx.get('credentials') } catch { return undefined }
}

let yamlModule
/**
 * Load DSH's YAML implementation, which the running installation already ships.
 * @returns the module, or `null` when this build exposes none (JSON still works).
 */
function yaml() {
  if (yamlModule !== undefined) return yamlModule
  const roots = []
  const push = (value) => { if (typeof value === 'string' && value !== '' && !roots.includes(value)) roots.push(value) }
  push(process.env.DSH_INSTALL_DIR)
  push(process.env.DSH_INSTALL_DIR === undefined ? undefined : `${process.env.DSH_INSTALL_DIR}/..`)
  if (typeof process.argv[1] === 'string') push(dirname(resolve(process.argv[1])))
  if (typeof process.execPath === 'string') {
    // Packaged layout: <release>/node/bin/node beside <release>/app/node_modules.
    push(`${resolve(dirname(process.execPath), '..', 'app')}/node_modules`)
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const require = createRequire(import.meta.url)
    for (const paths of roots) {
      try {
        yamlModule = require(require.resolve('yaml', { paths: [paths] }))
        return yamlModule
      } catch { /* try the next root */ }
    }
  } catch { /* resolution unavailable */ }
  yamlModule = null
  return yamlModule
}

function parseDocumentText(text) {
  const module = yaml()
  if (module) {
    try { return module.parse(text) } catch (error) {
      // The parser quotes the offending source line; keep only the position.
      const line = error?.linePos?.[0]?.line
      const column = error?.linePos?.[0]?.col
      const where = line === undefined ? '' : ` at line ${line}${column === undefined ? '' : `, column ${column}`}`
      fail(400, 'bad-yaml', `The YAML could not be parsed${where}.`)
    }
  }
  // JSON is a YAML subset: without the library the panel still accepts its own export.
  try { return JSON.parse(text) } catch { fail(400, 'yaml-unavailable', 'This DSH build exposes no YAML parser; provide JSON instead.') }
}

function serializeDocumentText(value) {
  const module = yaml()
  return module ? module.stringify(value, { lineWidth: 120 }) : `${JSON.stringify(value, null, 2)}\n`
}

function editorOf(ctx) {
  let editor
  try { editor = ctx.get('configEditor') } catch { /* optional service */ }
  if (!editor || typeof editor.entries !== 'function' || typeof editor.edit !== 'function') {
    fail(503, 'configuration-unavailable', 'Configuration editing is unavailable in this profile.')
  }
  return editor
}

/** Entries this editor can address, with their explicit override values. */
function editableEntries(ctx) {
  const editor = editorOf(ctx)
  const rows = editor.entries()
  const configuration = typeof editor.configuration === 'function' ? editor.configuration() : []
  return rows.map((entry) => {
    const row = configuration.find(item => item.entry === entry)
    return {
      entry,
      id: entry.options.id,
      name: entry.options.name,
      disabled: entry.options.disabled === true,
      override: record(row?.override) ? row.override : {},
    }
  })
}

/** Whether an entry configures a model provider (pi-ai, DeepSeek API key and account). */
const isProviderEntry = row => typeof row.name === 'string' && row.name.startsWith(PROVIDER_PREFIX)

/**
 * Replace one entry's configuration through the configuration editor.
 * @param ctx - Host Context carrying the optional configuration editor.
 * @param id - Loader entry id to write.
 * @param yamlText - YAML (or JSON) text of the settings for that entry.
 * @param options - `mode` merge|replace and the `!!js` opt-in.
 * @returns the entry's new state.
 */
export async function saveConfigEntry(ctx, id, yamlText, options = {}) {
  if (typeof id !== 'string' || id === '') fail(400, 'bad-request', 'id must name a configuration entry.')
  if (typeof yamlText !== 'string') fail(400, 'bad-request', 'yaml must be a string.')
  if (yamlText.length > BODY_LIMIT) fail(413, 'payload-too-large', 'Configuration text is too large.')
  const mode = options.mode === undefined ? 'replace' : options.mode
  if (mode !== 'merge' && mode !== 'replace') fail(400, 'bad-mode', 'mode must be "merge" or "replace".')
  const allowExpressions = options.allowExpressions === true
  const editor = editorOf(ctx)
  const row = editableEntries(ctx).find(item => item.id === id)
  if (!row) fail(404, 'entry-unavailable', `Configuration entry "${id}" is not addressable in this profile.`)
  const parsed = yamlText.trim() === '' ? {} : parseDocumentText(yamlText)
  if (parsed !== undefined && !record(parsed)) {
    fail(400, 'bad-config', 'A configuration entry must be a YAML mapping of settings.')
  }
  const value = parsed === undefined ? {} : parsed
  // A `!!js` node becomes executable code on reconcile; a pasted file must opt in.
  if (hasExpression(value) && !allowExpressions) {
    fail(400, 'expressions-rejected', 'This document contains !!js expressions. Enable expression import explicitly to apply it.')
  }
  try {
    await editor.edit(row.entry, (current) => {
      if (!record(current)) fail(409, 'configuration-changed', 'The entry configuration changed. Reload and try again.')
      return mode === 'merge' ? mergeConfig(current, value) : value
    })
  } catch (error) {
    if (error instanceof ConfigError) throw error
    // Loader/validation diagnostics can quote configuration values; keep a generic message.
    fail(422, 'rejected', `The configuration for "${id}" was rejected. Check the values against the plugin schema.`)
  }
  return { schema: SCHEMA, id }
}

/**
 * Render the provider subset of the configuration as YAML.
 * @param ctx - Host Context carrying the optional configuration editor.
 * @param options - `includeCredentials` appends each reference's secret as `apiKey`.
 * @returns YAML text, the entry ids it covers, and credential facts.
 */
export async function getModelsYaml(ctx, options = {}) {
  const rows = editableEntries(ctx).filter(isProviderEntry)
  const entries = rows.map(row => ({ id: row.id, name: row.name, config: structuredClone(row.override) }))
  let credentials = 0
  const unresolved = []
  if (options.includeCredentials === true) {
    const store = credentialsOf(ctx)
    for (const entry of entries) {
      for (const ref of collectCredentialRefs(entry.config)) {
        let resolved
        try { resolved = await store?.resolve(ref) } catch { resolved = undefined }
        if (typeof resolved?.value !== 'string' || resolved.value === '') { unresolved.push(ref); continue }
        embedCredential(entry.config, ref, resolved.value)
        credentials += 1
      }
    }
  }
  return {
    schema: SCHEMA,
    ids: rows.map(row => row.id),
    credentials,
    unresolved,
    yaml: serializeDocumentText({ schema: SCHEMA, entries }),
  }
}

/** Attach a resolved secret beside the reference that names it, for one entry tree. */
function embedCredential(value, ref, secret) {
  if (Array.isArray(value)) { for (const item of value) embedCredential(item, ref, secret); return }
  if (!record(value)) return
  if (value.apiKeyEnv === ref && value.apiKey === undefined) value.apiKey = secret
  for (const item of Object.values(value)) embedCredential(item, ref, secret)
}

/** Move `apiKey` values out of a configuration tree into the credential list. */
function extractCredentials(value, found) {
  if (Array.isArray(value)) { for (const item of value) extractCredentials(item, found); return }
  if (!record(value)) return
  if (typeof value.apiKey === 'string' && value.apiKey !== '' && typeof value.apiKeyEnv === 'string' && value.apiKeyEnv !== '') {
    found.push({ ref: value.apiKeyEnv, value: value.apiKey })
    delete value.apiKey
  }
  for (const item of Object.values(value)) extractCredentials(item, found)
}

/**
 * Apply provider YAML back to the profile: credentials first, then configuration.
 * @param ctx - Host Context carrying the optional configuration editor.
 * @param body - `{document, mode, includeCredentials, allowExpressions}`.
 * @returns per-entry outcome.
 */
export async function applyModelsYaml(ctx, body) {
  if (!record(body) || typeof body.document !== 'string') {
    fail(400, 'bad-request', 'document must be the YAML text to apply.')
  }
  if (body.document.length > BODY_LIMIT) fail(413, 'payload-too-large', 'Configuration text is too large.')
  const mode = body.mode === 'merge' ? 'merge' : 'replace'
  const parsed = parseDocumentText(body.document)
  const rows = Array.isArray(parsed) ? parsed : record(parsed) && Array.isArray(parsed.entries) ? parsed.entries : undefined
  if (rows === undefined) fail(400, 'bad-document', 'Expected the YAML mapping produced by this editor.')
  const known = new Map(editableEntries(ctx).filter(isProviderEntry).map(row => [row.id, row]))
  const applied = []
  const skipped = []
  const failures = []
  const credentialsWritten = []
  for (const row of rows.filter(record)) {
    const target = typeof row.id === 'string' ? known.get(row.id) : undefined
    if (target === undefined) { skipped.push(typeof row.id === 'string' ? row.id : ''); continue }
    const config = record(row.config) ? row.config : {}
    // Pull pasted plaintext keys out of the tree and store them as credentials.
    const secrets = []
    extractCredentials(config, secrets)
    let credentialFailure = false
    for (const { ref, value } of secrets) {
      if (body.includeCredentials !== true) continue
      const store = credentialsOf(ctx)
      if (!store || typeof store.set !== 'function') { failures.push({ id: row.id, code: 'credentials-unavailable' }); credentialFailure = true; continue }
      try { await store.set(ref, value); credentialsWritten.push(ref) } catch { failures.push({ id: row.id, code: 'credential-rejected' }); credentialFailure = true }
    }
    if (credentialFailure) continue
    if (hasExpression(config) && body.allowExpressions !== true) {
      failures.push({ id: row.id, code: 'expressions-rejected' })
      continue
    }
    try {
      await saveConfigEntry(ctx, row.id, serializeDocumentText(config), { mode, allowExpressions: true })
      applied.push(row.id)
    } catch (error) {
      failures.push({ id: row.id, code: typeof error?.code === 'string' ? error.code : 'rejected' })
    }
  }
  return {
    schema: SCHEMA, mode, applied, skipped, failures, credentials: credentialsWritten,
    partial: (applied.length > 0 || credentialsWritten.length > 0) && failures.length > 0,
  }
}

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function bodyOf(req) {
  return new Promise((resolve_, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > BODY_LIMIT) {
        settled = true
        chunks.length = 0
        reject(new ConfigError(413, 'payload-too-large', 'Request body is too large.'))
        return
      }
      chunks.push(bytes)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!record(value)) throw new Error('not an object')
        resolve_(value)
      } catch { reject(new ConfigError(400, 'bad-request', 'Request body must be a JSON object.')) }
    })
    const unreadable = () => {
      if (settled) return
      settled = true
      reject(new ConfigError(400, 'bad-request', 'Request body is unreadable.'))
    }
    req.on('error', unreadable)
    req.on('aborted', unreadable)
  })
}

/**
 * Register the owner-authenticated Models YAML routes.
 * @param ctx - Host Context owning the registration.
 */
export function applyConfigFileSettings(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact', path: MODELS_PATH, auth: 'required',
      async handler(req, res, peer) {
        if (peer?.principal?.kind !== 'owner') {
          send(res, 403, { code: 'forbidden', message: 'Owner access required.' })
          return
        }
        try {
          const url = new URL(String(req.url ?? '/'), 'http://dsh.invalid')
          if (req.method === 'GET') {
            send(res, 200, await getModelsYaml(ctx, { includeCredentials: url.searchParams.get('credentials') === '1' }))
            return
          }
          if (req.method !== 'POST') {
            res.setHeader('allow', 'GET, POST')
            send(res, 405, { code: 'method-not-allowed', message: 'Use GET or POST.' })
            return
          }
          if (String(req.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
            fail(415, 'unsupported-media-type', 'Content-type must be application/json.')
          }
          send(res, 200, await applyModelsYaml(ctx, await bodyOf(req)))
        } catch (error) {
          const safe = error instanceof ConfigError
            ? error
            : new ConfigError(500, 'config-unavailable', 'Configuration operations are unavailable.')
          send(res, safe.status, { code: safe.code, message: safe.message })
        }
      },
    }), 'notify-desk: models YAML view')
  })
}
