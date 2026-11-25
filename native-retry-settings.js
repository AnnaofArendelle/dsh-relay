const PATH = '/plugin/notify-desk/native-retry'
const PI = '@deepseek-ai/dsh-llm-pi-ai'
const DIRECT = new Map([
  ['@deepseek-ai/dsh-llm-deepseek-api-key', 'DeepSeek API key'],
  ['@deepseek-ai/dsh-llm-deepseek-account', 'DeepSeek account'],
])

class SettingsError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}
const fail = (status, code, message) => { throw new SettingsError(status, code, message) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const literal = value => record(value) && !Object.hasOwn(value, '__jsExpr')

function editorOf(ctx) {
  let editor
  try { editor = ctx.get('configEditor') } catch { /* optional service */ }
  if (!editor || typeof editor.entries !== 'function' || typeof editor.edit !== 'function') {
    fail(503, 'configuration-unavailable', 'Native retry configuration cannot be saved in this profile.')
  }
  return editor
}

function policyOf(value) {
  if (value == null) return { retries: 5, raw: {} }
  if (!literal(value)) return undefined
  if (value.mode === 'always') return { retries: 'unlimited', raw: value }
  if (value.mode !== 'normal') return undefined
  const retries = value.maxRetries == null ? 5 : value.maxRetries
  if (!Number.isSafeInteger(retries) || retries < 0) return undefined
  return { retries, raw: value }
}

function targets(entries) {
  const result = []
  for (const entry of entries) {
    const options = entry.options
    if (!options || typeof options.id !== 'string') continue
    const raw = options.config == null ? {} : options.config
    if (!literal(raw)) continue
    if (DIRECT.has(options.name)) {
      const policy = policyOf(raw.retryPolicy)
      if (policy) result.push({ entry, key: null, id: JSON.stringify([options.id, null]), label: `${DIRECT.get(options.name)} (${options.id})`, retries: policy.retries })
    } else if (options.name === PI && literal(raw.providers)) {
      for (const [key, provider] of Object.entries(raw.providers)) {
        if (!literal(provider)) continue
        const policy = policyOf(provider.retryPolicy)
        if (policy) result.push({ entry, key, id: JSON.stringify([options.id, key]), label: `${key} (${options.id})`, retries: policy.retries })
      }
    }
  }
  return result
}

/** Only these inspected official provider schemas are supported. No credentials leave the Host. */
export function getNativeRetrySettings(ctx) {
  const entries = editorOf(ctx).entries()
  return {
    providers: targets(entries).map(({ id, label, retries }) => ({ id, label, retries })),
    // This is configured availability, not a claim about a running fiber's phase.
    executorAvailable: entries.some(entry => entry.options?.name === '@deepseek-ai/dsh-llm-retry' && !entry.options.disabled),
  }
}

/** Shared backend operation for authenticated UI actions or an explicitly registered tool. */
export async function setNativeRetryCount(ctx, providerId, retries) {
  if (typeof providerId !== 'string' || !providerId || !(retries === 'unlimited' || (Number.isSafeInteger(retries) && retries >= 1))) {
    fail(400, 'bad-request', 'Choose a provider and a positive safe integer retry count or unlimited.')
  }
  const editor = editorOf(ctx)
  const entries = editor.entries()
  if (!entries.some(entry => entry.options?.name === '@deepseek-ai/dsh-llm-retry' && !entry.options.disabled)) {
    fail(503, 'executor-unavailable', 'The native LLM retry executor is not configured as enabled.')
  }
  const target = targets(entries).find(item => item.id === providerId)
  if (!target) fail(404, 'provider-unavailable', 'The provider is unavailable or its retry configuration is not a supported literal value.')
  try {
    await editor.edit(target.entry, current => {
      // Revalidate the current serialized value inside the editor's transaction.
      if (!literal(current)) fail(409, 'configuration-changed', 'The provider configuration changed. Reload and try again.')
      if (target.key !== null && (!literal(current.providers) || !Object.hasOwn(current.providers, target.key) || !literal(current.providers[target.key]))) {
        fail(409, 'configuration-changed', 'The provider configuration changed. Reload and try again.')
      }
      const provider = target.key === null ? current : current.providers[target.key]
      const policy = policyOf(provider.retryPolicy)
      if (!policy) fail(409, 'configuration-changed', 'The retry policy is not a supported literal value.')
      const nextPolicy = { ...policy.raw, mode: retries === 'unlimited' ? 'always' : 'normal' }
      // Keep custom retryableCodes even while always mode ignores them, so switching
      // back to normal retains the user's error selection and backoff settings.
      if (retries === 'unlimited') delete nextPolicy.maxRetries
      else nextPolicy.maxRetries = retries
      const nextProvider = { ...provider, retryPolicy: nextPolicy }
      return target.key === null ? nextProvider : { ...current, providers: { ...current.providers, [target.key]: nextProvider } }
    })
  } catch (error) {
    if (error instanceof SettingsError) throw error
    // Editor/Loader diagnostics can include raw configuration or credentials.
    fail(409, 'save-failed', 'Native retry settings could not be saved. Reload and check the profile configuration.')
  }
  return getNativeRetrySettings(ctx)
}

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function bodyOf(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', chunk => {
      if (settled) return
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > 4096) {
        settled = true
        chunks.length = 0
        reject(new SettingsError(413, 'payload-too-large', 'Request body is too large.'))
        return
      }
      chunks.push(bytes)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!record(value)) throw new Error()
        resolve(value)
      } catch { reject(new SettingsError(400, 'bad-request', 'Request body must be a JSON object.')) }
    })
    const unreadable = () => {
      if (settled) return
      settled = true
      reject(new SettingsError(400, 'bad-request', 'Request body is unreadable.'))
    }
    req.on('error', unreadable)
    req.on('aborted', unreadable)
  })
}

export function applyNativeRetrySettings(ctx) {
  ctx.inject(['webServer'], webCtx => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact', path: PATH, auth: 'required',
      async handler(req, res, peer) {
        if (peer?.principal?.kind !== 'owner') {
          send(res, 403, { code: 'forbidden', message: 'Owner access required.' })
          return
        }
        try {
          if (req.method === 'GET') send(res, 200, getNativeRetrySettings(ctx))
          else if (req.method === 'POST') {
            if (String(req.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
              fail(415, 'unsupported-media-type', 'Content-type must be application/json.')
            }
            const body = await bodyOf(req)
            send(res, 200, await setNativeRetryCount(ctx, body.providerId, body.retries))
          } else {
            res.setHeader('allow', 'GET, POST')
            send(res, 405, { code: 'method-not-allowed', message: 'Use GET or POST.' })
          }
        } catch (error) {
          const safe = error instanceof SettingsError ? error : new SettingsError(500, 'settings-unavailable', 'Native retry settings are unavailable.')
          send(res, safe.status, { code: safe.code, message: safe.message })
        }
      },
    }), 'notify-desk: native request retry settings')
  })
}
