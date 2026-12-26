/**
 * WebDAV backup/restore for the Models YAML view.
 *
 * The browser never talks to the WebDAV server directly (WebDAV endpoints do
 * not send CORS headers), so this Host module proxies both directions over
 * owner-authenticated routes. The server address, account and file name live
 * in the plugin's volatile configuration; the password is a durable
 * credential record that is never returned to any client. Restored documents
 * are handed back for human review — nothing is applied automatically.
 */

import { requireOwner } from './web-auth.js'
import { getModelsYaml } from './config-file-settings.js'

const SETTINGS_PATH = '/plugin/notify-desk/webdav/settings'
const CREDENTIAL_PATH = '/plugin/notify-desk/webdav/credential'
const BACKUP_PATH = '/plugin/notify-desk/webdav/backup'
const RESTORE_PATH = '/plugin/notify-desk/webdav/restore'

/** Mirrors the YAML module's bounded document size. */
const BODY_LIMIT = 512 * 1024
const REQUEST_TIMEOUT_MS = 30_000
const VERIFICATION_TIMEOUT_MS = 15_000
const DEFAULT_FILENAME = 'dsh-models.yaml'
const TIMESTAMP_PLACEHOLDER = '{timestamp}'
/** Durable record under this plugin's registered name: `<owner>/<id>`. */
const RECORD_KEY = 'notify-desk/webdav'
const LOOPBACK_HOSTNAME = /^(localhost|127\.(\d|\.)+|\[::1\]|\[::ffff:127\.(\d|\.)+\])$/

class WebdavError extends Error {
  constructor(status, code, message, details) {
    super(message); this.status = status; this.code = code
    // Only fixed, locally generated classification values belong here.
    this.details = details
  }
}
const fail = (status, code, message) => { throw new WebdavError(status, code, message) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function setting(config, key, fallback) {
  const value = config?.[key]
  return value && typeof value.get === 'function' ? value.get() : (value ?? fallback)
}

function credentialsOf(ctx) {
  try { return ctx.get('credentials') } catch { return undefined }
}

function editorOf(ctx) {
  let editor
  try { editor = ctx.get('configEditor') } catch { /* optional service */ }
  if (!editor || typeof editor.edit !== 'function') {
    fail(503, 'configuration-unavailable', 'Configuration editing is unavailable in this profile.')
  }
  return editor
}

/**
 * Validate the configured server URL. Plain http is accepted only on loopback
 * addresses (local gateways and tests); inline `user:pass` is refused so the
 * account never leaks into configuration, logs or redirects.
 */
function resolveEndpoint(config) {
  const raw = String(setting(config, 'webdavUrl', '') ?? '').trim()
  if (raw === '') fail(400, 'webdav-unconfigured', 'Configure the WebDAV server address first.')
  let url
  try { url = new URL(raw) } catch { fail(400, 'bad-webdav-url', 'The WebDAV address is not a valid URL.') }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK_HOSTNAME.test(url.hostname))) {
    fail(400, 'https-required', 'The WebDAV address must use https:// (plain http is only accepted on loopback).')
  }
  if (url.username !== '' || url.password !== '') {
    fail(400, 'url-credentials-rejected', 'Store the WebDAV account in the settings form, not inside the URL.')
  }
  return url
}

/** Encode user path segments, refusing traversal outside the WebDAV root. */
function encodeSegments(path, label) {
  const segments = String(path ?? '').replaceAll('\\', '/')
    .split('/').filter(segment => segment !== '' && segment !== '.')
  for (const segment of segments) {
    if (segment === '..') fail(400, 'bad-webdav-path', `The WebDAV ${label} cannot reference parent directories.`)
  }
  return segments.map(segment => encodeURIComponent(segment)).join('/')
}

function pad(value) { return String(value).padStart(2, '0') }

function timestampOf(now = new Date()) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** Validate one literal file name: a single path segment, no traversal. */
function literalFilename(raw, label = 'file name') {
  const name = String(raw ?? '').trim()
  if (name === '' || name.includes('/') || name.includes('\\') || name.includes('..')) {
    fail(400, 'bad-webdav-filename', `The WebDAV ${label} must be a single path segment.`)
  }
  return name
}

/** Resolve the backup file name, substituting {timestamp} for dated snapshots. */
function backupFilename(config, now = new Date()) {
  const configured = String(setting(config, 'webdavFilename', DEFAULT_FILENAME) ?? '').trim() || DEFAULT_FILENAME
  return encodeURIComponent(literalFilename(configured).replaceAll(TIMESTAMP_PLACEHOLDER, timestampOf(now)))
}

/** Resolve the restore file name: explicit override, literal name, or the last backup. */
function restoreFilename(config, override) {
  if (typeof override === 'string' && override.trim() !== '') {
    return encodeURIComponent(literalFilename(override, 'restore file name'))
  }
  const configured = String(setting(config, 'webdavFilename', DEFAULT_FILENAME) ?? '').trim() || DEFAULT_FILENAME
  if (!configured.includes(TIMESTAMP_PLACEHOLDER)) return encodeURIComponent(literalFilename(configured))
  const last = String(setting(config, 'webdavLastBackup', '') ?? '').trim()
  if (last === '') {
    fail(400, 'restore-filename-required', 'The file name contains {timestamp}; run a backup first or request an exact file name.')
  }
  return encodeURIComponent(literalFilename(last, 'restore file name'))
}

function buildTarget(endpoint, directory, encodedFilename) {
  const target = new URL(endpoint)
  const base = target.pathname.replace(/\/+$/, '')
  target.pathname = `${base}${directory ? `/${directory}` : ''}/${encodedFilename}`
  return target
}

function authorizationHeader(config, record) {
  const username = String(setting(config, 'webdavUsername', '') ?? '')
  const password = typeof record?.payload?.password === 'string' ? record.payload.password : ''
  if (username === '' && password === '') return undefined
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
}

function davHeaders(config, record, extra = {}) {
  const headers = { ...extra }
  const auth = authorizationHeader(config, record)
  if (auth !== undefined) headers.authorization = auth
  return headers
}

async function drain(response) {
  try { await response.body?.cancel() } catch { /* already consumed or gone */ }
}

async function readWebdavRecord(ctx) {
  const store = credentialsOf(ctx)
  if (!store || typeof store.readRecord !== 'function') return undefined
  try { return await store.readRecord(RECORD_KEY) } catch { return undefined }
}

async function writeWebdavPassword(ctx, password) {
  const store = credentialsOf(ctx)
  if (!store || (password !== '' && typeof store.modifyRecord !== 'function')
    || (password === '' && typeof store.deleteRecord !== 'function')) {
    fail(503, 'credentials-unavailable', 'The credential service is unavailable in this profile.')
  }
  try {
    if (password === '') await store.deleteRecord(RECORD_KEY)
    // `grant` is the only record kind the store accepts for plugin-held
    // secrets; the payload is opaque JSON only this plugin interprets. An
    // unknown kind would pass the write path but poison the whole credentials
    // document at the next DSH start.
    else await store.modifyRecord(RECORD_KEY, async () => ({ kind: 'grant', payload: { password } }))
  } catch (error) {
    fail(409, 'credential-rejected', `The WebDAV password could not be stored: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function settingsView(config, hasCredential) {
  return {
    url: String(setting(config, 'webdavUrl', '') ?? ''),
    username: String(setting(config, 'webdavUsername', '') ?? ''),
    directory: String(setting(config, 'webdavDirectory', '') ?? ''),
    filename: String(setting(config, 'webdavFilename', DEFAULT_FILENAME) ?? ''),
    lastBackup: String(setting(config, 'webdavLastBackup', '') ?? ''),
    lastBackupAt: String(setting(config, 'webdavLastBackupAt', '') ?? ''),
    lastRestoreAt: String(setting(config, 'webdavLastRestoreAt', '') ?? ''),
    credentialStored: hasCredential === true,
  }
}

/** Reference timestamp shown to the user, in the Host's local time. */
function displayTime(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** Persist volatile bookkeeping fields through the configuration editor. */
async function recordBookkeeping(ctx, updates) {
  try {
    const entry = ctx.fiber?.entry
    if (entry) await editorOf(ctx).edit(entry, current => ({ ...current, ...updates }))
  } catch { /* A failed bookkeeping write must not fail the completed transfer. */ }
}

async function saveSettings(ctx, config, body) {
  if (!record(body)) fail(400, 'bad-request', 'Request body must be a JSON object.')
  // Accept both the config keys and the shorter client form so a contract
  // mismatch can never silently drop the whole save.
  const aliases = { url: 'webdavUrl', username: 'webdavUsername', directory: 'webdavDirectory', filename: 'webdavFilename' }
  const input = { ...body }
  for (const [short, long] of Object.entries(aliases)) {
    if (!Object.hasOwn(input, long) && Object.hasOwn(input, short)) input[long] = input[short]
  }
  const updates = {}
  for (const key of ['webdavUrl', 'webdavUsername', 'webdavDirectory', 'webdavFilename']) {
    if (!Object.hasOwn(input, key)) continue
    const value = input[key]
    if (typeof value !== 'string') fail(400, 'bad-request', `${key} must be a string.`)
    if (value.length > 512) fail(400, 'bad-request', `${key} is too long.`)
    updates[key] = value.trim()
  }
  if (updates.webdavFilename === '') delete updates.webdavFilename // empty restores the default
  if (typeof updates.webdavUrl === 'string' && updates.webdavUrl !== '') {
    // Store the canonical form (no trailing slash) so the view matches what requests use.
    const normalized = resolveEndpoint({ webdavUrl: updates.webdavUrl })
    updates.webdavUrl = `${normalized.origin}${normalized.pathname.replace(/\/+$/, '')}`
  }
  if (updates.webdavDirectory !== undefined) encodeSegments(updates.webdavDirectory, 'directory')
  if (updates.webdavFilename !== undefined) literalFilename(updates.webdavFilename)
  const entry = ctx.fiber?.entry
  if (!entry) fail(503, 'configuration-unavailable', 'Profile configuration cannot be saved in this profile.')
  try {
    await editorOf(ctx).edit(entry, current => ({ ...current, ...updates }))
  } catch (error) {
    fail(409, 'save-failed', `WebDAV settings could not be saved: ${error instanceof Error ? error.message : String(error)}`)
  }
  return settingsView(config, (await readWebdavRecord(ctx)) !== undefined)
}

/** Classify transport failures without reflecting URLs, credentials or raw errors. */
function transportError(error) {
  const codes = new Set()
  let timedOut = false
  for (let item = error, depth = 0; item && depth < 6; item = item.cause, depth++) {
    if (item.name === 'TimeoutError') timedOut = true
    if (typeof item.code === 'string') codes.add(item.code)
  }
  if (timedOut || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].some(code => codes.has(code))) {
    return new WebdavError(504, 'webdav-timeout', 'The WebDAV request timed out.')
  }
  if (['ENOTFOUND', 'EAI_AGAIN'].some(code => codes.has(code))) {
    return new WebdavError(502, 'webdav-dns-error', 'The WebDAV server address could not be resolved.')
  }
  if ([...codes].some(code => code.startsWith('ERR_TLS_') || code.startsWith('CERT_') || ['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(code))) {
    return new WebdavError(502, 'webdav-tls-error', 'The WebDAV TLS connection or certificate verification failed. Check the server certificate.')
  }
  return new WebdavError(502, 'webdav-network-error', 'The WebDAV connection failed or was interrupted.')
}

async function davRequest(target, options) {
  try { return await fetch(target, options) }
  catch (error) { throw transportError(error) }
}

/** Read bytes, not UTF-16 characters, and stop before buffering an oversized body. */
async function readLimited(response, limit = BODY_LIMIT) {
  try {
    const declared = response.headers.get('content-length')
    if (declared !== null && Number.isFinite(Number(declared)) && Number(declared) > limit) {
      fail(413, 'payload-too-large', 'The remote file exceeds the transfer limit.')
    }
    if (!response.body) return Buffer.alloc(0)
    const reader = response.body.getReader()
    try {
      let size = 0
      const chunks = []
      while (true) {
        const { done, value } = await reader.read()
        if (done) return Buffer.concat(chunks, size)
        size += value.byteLength
        if (size > limit) fail(413, 'payload-too-large', 'The remote file exceeds the transfer limit.')
        chunks.push(Buffer.from(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  } catch (error) {
    await drain(response)
    if (error instanceof WebdavError) throw error
    throw transportError(error)
  }
}

/** No PUT retry: a fresh, bounded GET is the only evidence of a completed write. */
async function verifyUpload(target, headers, expected) {
  let response
  try {
    response = await davRequest(target, {
      method: 'GET', headers: { ...headers, 'cache-control': 'no-cache, no-store', pragma: 'no-cache' },
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(VERIFICATION_TIMEOUT_MS),
    })
    if (response.status === 404) return 'not-found'
    if ([401, 403].includes(response.status)) return 'access-denied'
    if (response.status >= 300 && response.status < 400) return 'redirect'
    // Partial/range responses cannot verify the whole uploaded document.
    if (response.status !== 200 || response.headers.has('content-range')) return 'http-error'
    const bytes = await readLimited(response)
    return bytes.equals(expected) ? 'matched' : 'different'
  } catch (error) {
    return error instanceof WebdavError && error.code === 'payload-too-large' ? 'too-large' : 'unavailable'
  } finally {
    if (response) await drain(response)
  }
}

/** Create every missing directory level; WebDAV answers 405 for existing ones. */
async function ensureCollection(endpoint, directory, headers) {
  const segments = directory.split('/')
  for (let index = 1; index <= segments.length; index++) {
    const response = await davRequest(buildTarget(endpoint, segments.slice(0, index - 1).join('/'), `${encodeURIComponent(segments[index - 1])}`), {
      method: 'MKCOL', headers, redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    await drain(response)
    if (response.ok || response.status === 405) continue // created or already exists
    fail(502, 'webdav-error', `Creating the WebDAV folder failed (${response.status}). Check the directory setting.`)
  }
}

async function backup(ctx, config, body) {
  const includeCredentials = body?.includeCredentials === true
  const endpoint = resolveEndpoint(config)
  const directory = encodeSegments(setting(config, 'webdavDirectory', ''), 'directory')
  const filename = backupFilename(config)
  const view = await getModelsYaml(ctx, { includeCredentials })
  const document = typeof view?.yaml === 'string' ? view.yaml : ''
  if (document.trim() === '') fail(409, 'empty-document', 'The generated configuration is empty; nothing was uploaded.')
  const expected = Buffer.from(document, 'utf8')
  if (expected.byteLength > BODY_LIMIT) fail(413, 'payload-too-large', 'The generated configuration exceeds the WebDAV transfer limit.')
  const record = await readWebdavRecord(ctx)
  const headers = davHeaders(config, record, { 'content-type': 'application/yaml; charset=utf-8' })
  // Resolve once, including any timestamp placeholder, so verification always
  // checks the same file as the attempted write (including after MKCOL).
  const target = buildTarget(endpoint, directory, filename)
  let verifiedAfterError = false
  const put = async () => {
    try {
      return await davRequest(target, {
        method: 'PUT', headers, body: document, redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      const verification = await verifyUpload(target, davHeaders(config, record), expected)
      if (verification === 'matched') {
        verifiedAfterError = true
        return null
      }
      // A failure to receive the PUT response does not prove a failed write.
      // Do not overwrite again or advance the last-success timestamp on a guess.
      throw new WebdavError(error.status, 'webdav-upload-unconfirmed',
        `${error.message} The upload result is unconfirmed: the remote file could not be verified as identical. No automatic upload retry was made; the last successful backup time is unchanged.`,
        { reason: error.code, verification })
    }
  }
  let response = await put()
  if (response?.status === 409 && directory !== '') {
    // Only an explicit missing-collection response permits a second PUT.
    await drain(response)
    await ensureCollection(endpoint, directory, davHeaders(config, record))
    response = await put()
  }
  if (response !== null) {
    await drain(response)
    if (response.status === 401) fail(401, 'webdav-authfailed', 'The WebDAV server rejected the account or password.')
    if (!response.ok) fail(502, 'webdav-error', `The WebDAV server rejected the upload (${response.status}).`)
  }
  const resolved = decodeURIComponent(filename)
  const now = new Date()
  await recordBookkeeping(ctx, { webdavLastBackup: resolved, webdavLastBackupAt: displayTime(now) })
  return {
    ok: true, filename: resolved, bytes: expected.byteLength, credentials: includeCredentials,
    verifiedAfterError,
    backedUpAt: displayTime(now),
    path: buildTarget(endpoint, directory, filename).toString(),
  }
}

async function restore(ctx, config, overrideFilename) {
  const endpoint = resolveEndpoint(config)
  const directory = encodeSegments(setting(config, 'webdavDirectory', ''), 'directory')
  const filename = restoreFilename(config, overrideFilename)
  const record = await readWebdavRecord(ctx)
  const target = buildTarget(endpoint, directory, filename)
  const response = await davRequest(target, {
    method: 'GET', headers: davHeaders(config, record), redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status === 404) { await drain(response); fail(404, 'webdav-not-found', `The WebDAV server has no file named ${decodeURIComponent(filename)}${directory ? ` in ${directory}` : ''}.`) }
  if (response.status === 401) { await drain(response); fail(401, 'webdav-authfailed', 'The WebDAV server rejected the account or password.') }
  if (!response.ok) { await drain(response); fail(502, 'webdav-error', `The WebDAV server rejected the download (${response.status}).`) }
  const bytes = await readLimited(response)
  const document = bytes.toString('utf8')
  if (document.trim() === '') fail(409, 'empty-document', 'The remote file is empty.')
  await recordBookkeeping(ctx, { webdavLastRestoreAt: displayTime() })
  return {
    yaml: document, bytes: Buffer.byteLength(document),
    filename: decodeURIComponent(filename), lastModified: response.headers.get('last-modified') ?? undefined,
  }
}

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function jsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', chunk => {
      if (settled) return
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > BODY_LIMIT) {
        settled = true
        chunks.length = 0
        reject(new WebdavError(413, 'payload-too-large', 'Request body is too large.'))
        return
      }
      chunks.push(bytes)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        if (!record(value)) throw new Error('not an object')
        resolve(value)
      } catch { reject(new WebdavError(400, 'bad-request', 'Request body must be a JSON object.')) }
    })
    const unreadable = () => {
      if (settled) return
      settled = true
      reject(new WebdavError(400, 'bad-request', 'Request body is unreadable.'))
    }
    req.on('error', unreadable)
    req.on('aborted', unreadable)
  })
}

function report(res, error) {
  const safe = error instanceof WebdavError ? error : new WebdavError(500, 'webdav-unavailable', 'WebDAV backup is unavailable.')
  send(res, safe.status, { code: safe.code, message: safe.message, ...safe.details })
}

/**
 * Register the owner-authenticated WebDAV backup routes.
 * @param ctx - Host Context owning the registration.
 * @param config - Plugin configuration carrying the volatile WebDAV fields.
 */
export function applyWebdavSettings(ctx, config) {
  ctx.inject(['webServer'], webCtx => webCtx.effect(() => {
    const stops = []
    stops.push(webCtx.webServer.register({
      kind: 'exact', path: SETTINGS_PATH, auth: 'required',
      async handler(req, res, peer) {
        if (!requireOwner(ctx, req, res, peer)) return
        try {
          if (req.method === 'GET') {
            send(res, 200, settingsView(config, (await readWebdavRecord(ctx)) !== undefined))
            return
          }
          if (req.method !== 'POST') { res.setHeader('allow', 'GET, POST'); send(res, 405, { code: 'method-not-allowed', message: 'Use GET or POST.' }); return }
          send(res, 200, await saveSettings(ctx, config, await jsonBody(req)))
        } catch (error) { report(res, error) }
      },
    }))
    stops.push(webCtx.webServer.register({
      kind: 'exact', path: CREDENTIAL_PATH, auth: 'required',
      async handler(req, res, peer) {
        if (!requireOwner(ctx, req, res, peer)) return
        try {
          if (req.method !== 'POST') { res.setHeader('allow', 'POST'); send(res, 405, { code: 'method-not-allowed', message: 'Use POST.' }); return }
          const body = await jsonBody(req)
          if (typeof body.password !== 'string') fail(400, 'bad-request', 'password must be a string.')
          if (body.password.length > 1024) fail(400, 'bad-request', 'password is too long.')
          const password = body.password.trim()
          await writeWebdavPassword(ctx, password)
          send(res, 200, { ok: true, credentialStored: password !== '' })
        } catch (error) { report(res, error) }
      },
    }))
    stops.push(webCtx.webServer.register({
      kind: 'exact', path: BACKUP_PATH, auth: 'required',
      async handler(req, res, peer) {
        if (!requireOwner(ctx, req, res, peer)) return
        try {
          if (req.method !== 'POST') { res.setHeader('allow', 'POST'); send(res, 405, { code: 'method-not-allowed', message: 'Use POST.' }); return }
          const body = await jsonBody(req).catch(() => ({}))
          send(res, 200, await backup(ctx, config, body))
        } catch (error) { report(res, error) }
      },
    }))
    stops.push(webCtx.webServer.register({
      kind: 'exact', path: RESTORE_PATH, auth: 'required',
      async handler(req, res, peer) {
        if (!requireOwner(ctx, req, res, peer)) return
        try {
          if (req.method !== 'GET') { res.setHeader('allow', 'GET'); send(res, 405, { code: 'method-not-allowed', message: 'Use GET.' }); return }
          const url = new URL(String(req.url ?? '/'), 'http://dsh.invalid')
          send(res, 200, await restore(ctx, config, url.searchParams.get('filename') ?? undefined))
        } catch (error) { report(res, error) }
      },
    }))
    return () => { for (const stop of stops) stop?.() }
  }, 'notify-desk: webdav backup settings'))
}
