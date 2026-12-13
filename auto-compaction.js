import { requireOwner } from './web-auth.js'
import { schemastery as z, zod, shipped } from './runtime-schema.js'

// Public Host helper; never import implementation-private region selectors.
const { toolPairingBalancedBefore } = shipped('@deepseek-ai/dsh-compaction')
// Provider-confirmed overflow code from the LLM failure contract, resolved from
// the exported constant with a stable literal fallback.
const { CONTEXT_WINDOW_EXCEEDED_CODE = 'CONTEXT_WINDOW_EXCEEDED' } = shipped('@deepseek-ai/dsh-llm')

/** Live UI controls; volatile fields update without restarting this plugin. */
export const AutoCompactionConfig = z.object({
  enabled: z.boolean().default(false).volatile(),
  unit: z.union([z.const('steps'), z.const('turns')]).default('steps').volatile(),
  interval: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(20).volatile(),
})

/** Durable whole-session counters, reset only by a successful compaction/end. */
export const autoCompactionProjection = {
  key: 'notifyDeskAutoCompaction',
  stateVersion: 2,
  stateSchema: zod.object({
    stepsSinceCompaction: zod.number().int().nonnegative(),
    turnsSinceCompaction: zod.number().int().nonnegative(),
    totalCompactions: zod.number().int().nonnegative(),
    lastCompactionFailed: zod.boolean(),
    // A closing-turn compaction already covers that turn; a later model step
    // clears this marker, so a mid-turn compaction still counts new work.
    compactedOpenTurn: zod.number().int().nonnegative().nullable(),
  }),
  init: () => ({ stepsSinceCompaction: 0, turnsSinceCompaction: 0, totalCompactions: 0, lastCompactionFailed: false, compactedOpenTurn: null }),
  apply(state, event) {
    if (event.type === 'step/end') return { ...state, stepsSinceCompaction: state.stepsSinceCompaction + 1, compactedOpenTurn: null }
    if (event.type === 'turn/end') return { ...state,
      turnsSinceCompaction: state.turnsSinceCompaction + (state.compactedOpenTurn === event.data.turn ? 0 : 1), compactedOpenTurn: null }
    if (event.type === 'compaction/end') {
      if (event.data.error !== undefined) return { ...state, lastCompactionFailed: true }
      return { stepsSinceCompaction: 0, turnsSinceCompaction: 0, totalCompactions: state.totalCompactions + 1,
        lastCompactionFailed: false, compactedOpenTurn: event.data.turn ?? null }
    }
    return state
  },
  wire: {
    viewSchema: zod.object({
      stepsSinceCompaction: zod.number().int().nonnegative(),
      turnsSinceCompaction: zod.number().int().nonnegative(),
      totalCompactions: zod.number().int().nonnegative(),
      lastCompactionFailed: zod.boolean(),
    }),
    view: ({ compactedOpenTurn: _internal, ...state }) => state,
  },
}

export const AUTO_COMPACTION_CANCEL_REASON = 'notify-desk:auto-compaction-threshold'
const PATH = '/plugin/notify-desk/auto-compaction'
const ROUTES_PATH = '/plugin/notify-desk/auto-compaction/routes'
const MODES = new Set(['steps', 'turns'])
const SCOPES = new Set(['global', 'provider', 'model'])
/** Mirrors the backend's default maxOverflowRetries: one extra attempt after the first recovery. */
const OVERFLOW_RECOVERY_ATTEMPTS = 1

function setting(config, key, fallback) {
  const value = config?.[key]
  return value && typeof value.get === 'function' ? value.get() : (value ?? fallback)
}
/** Resolve the policy scope against the durably routed model for this session. */
function scopeMatches(config, agent) {
  const scope = setting(config, 'autoCompactionScope', 'global')
  if (scope === 'global') return true
  const header = agent.session.requestHeader()?.config
  if (scope === 'provider') {
    const provider = setting(config, 'autoCompactionProvider', '')
    return provider !== '' && header?.provider === provider
  }
  if (scope === 'model') {
    const provider = setting(config, 'autoCompactionProvider', '')
    const model = setting(config, 'autoCompactionModel', '')
    return provider !== '' && model !== '' && header?.provider === provider && header?.model === model
  }
  return false
}

function readSettings(config, available) {
  return {
    enabled: Boolean(setting(config, 'autoCompactionEnabled', false)),
    unit: setting(config, 'autoCompactionUnit', 'steps'),
    interval: setting(config, 'autoCompactionInterval', 20),
    scope: setting(config, 'autoCompactionScope', 'global'),
    provider: setting(config, 'autoCompactionProvider', ''),
    model: setting(config, 'autoCompactionModel', ''),
    available: typeof available?.compactRegion === 'function',
  }
}
function send(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}
function readBody(req) {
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
        reject(Object.assign(new Error('request body is too large'), { status: 413 }))
        return
      }
      chunks.push(bytes)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error()
        resolve(body)
      } catch { reject(Object.assign(new Error('request body must be a JSON object'), { status: 400 })) }
    })
    req.on('error', error => { if (!settled) { settled = true; reject(error) } })
    req.on('aborted', () => { if (!settled) { settled = true; reject(new Error('request aborted')) } })
  })
}

/** Select an old balanced prefix, retaining the latest complete tool unit. */
function selectScheduledRange(session) {
  const nodes = session.surface.nodes
  if (nodes.length < 2) return null
  const first = session.eventAt(nodes[0])?.type === 'system/message' ? 1 : 0
  let keep = nodes.length - 1
  while (keep > first && !toolPairingBalancedBefore(session, nodes[keep])) keep -= 1
  if (keep <= first) return null
  return { start: nodes[first], end: nodes[keep - 1] }
}

/** Await native compaction inside the existing turn; never cancel or wake it. */
export function applyAutoCompaction(ctx, config, publish) {
  let compaction
  let projectionHandle
  let disposed = false
  const pending = new Set()
  const attempted = new Map()
  // Overflow-retry bookkeeping mirroring the backend's automatic recovery.
  const overflowRetries = new Map()
  const overflowSessions = new Map()
  const lifetime = new AbortController()

  const projectionBinding = ctx.inject(['compaction', 'sessionProjections'], async scoped => {
    if (typeof scoped?.compaction?.compactRegion !== 'function' || !scoped?.sessionProjections) return () => {}
    const handle = await scoped.sessionProjections.register(autoCompactionProjection)
    if (disposed) { await handle.dispose(); return () => {} }
    const bindingLifetime = new AbortController()
    projectionHandle = handle
    compaction = scoped.compaction

    const runUnsafe = async (agent, callerSignal, closingTurn) => {
      callerSignal.throwIfAborted()
      if (disposed || !setting(config, 'autoCompactionEnabled', false) || !scopeMatches(config, agent) || pending.has(agent.id)) return
      const state = handle.stateOf(agent.session)
      if (!state) return
      const unit = setting(config, 'autoCompactionUnit', 'steps')
      const interval = setting(config, 'autoCompactionInterval', 20)
      if (!MODES.has(unit) || !Number.isSafeInteger(interval) || interval < 1) return
      const finishing = closingTurn !== undefined && state.compactedOpenTurn !== closingTurn ? 1 : 0
      const count = unit === 'steps' ? state.stepsSinceCompaction : state.turnsSinceCompaction + finishing
      if (count < interval) return
      // Retry a failed/no-op attempt only after fresh work or policy changes,
      // never twice at the same boundary (including repeated stopping hooks).
      const header = agent.session.requestHeader()?.config
      const key = JSON.stringify([state.stepsSinceCompaction, state.turnsSinceCompaction,
        state.totalCompactions, unit, interval, setting(config, 'autoCompactionScope', 'global'),
        setting(config, 'autoCompactionProvider', ''), setting(config, 'autoCompactionModel', ''), header?.provider, header?.model])
      if (attempted.get(agent.id) === key) return
      attempted.set(agent.id, key)
      pending.add(agent.id)
      const signal = AbortSignal.any([callerSignal, lifetime.signal, bindingLifetime.signal])
      try {
        signal.throwIfAborted()
        const range = selectScheduledRange(agent.session)
        if (!range) {
          publish('compaction-failed', agent.session, 'No safe history prefix can currently be compacted; the current run will continue unchanged.')
          return
        }
        const result = await scoped.compaction.compactRegion(range.start, range.end, agent, signal)
        publish('compaction-completed', agent.session,
          `Automatically compacted ${result.shadowedSeqs.length} history items (about ${result.shadowedTokenCount} tokens).`)
      } catch (error) {
        // Real user/parent cancellation belongs to the driver, not the plugin.
        if (callerSignal.aborted) throw callerSignal.reason
        if (!lifetime.signal.aborted && !bindingLifetime.signal.aborted) publish('compaction-failed', agent.session,
          `${error instanceof Error ? error.message : String(error)} The current run will continue with its existing history.`)
      } finally {
        pending.delete(agent.id)
      }
    }

    // Preparation (projection/policy lookup) must not terminate the driver either.
    const run = async (agent, signal, closingTurn) => {
      try { await runUnsafe(agent, signal, closingTurn) }
      catch (error) {
        if (signal.aborted) throw signal.reason
        if (!lifetime.signal.aborted && !bindingLifetime.signal.aborted) {
          ctx.logger.warn(`scheduled compaction skipped; run continues: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    const stopPreStep = scoped.on('agent/pre-step', async ({ agent, signal }, next) => {
      if (setting(config, 'autoCompactionEnabled', false) && scopeMatches(config, agent)) {
        await run(agent, signal)
      } else {
        // Keep the existing pressure policy for routes outside the schedule.
        try { await scoped.compaction.compactIfNeeded(agent, 'pressure', signal) }
        catch (error) {
          if (signal.aborted) throw signal.reason
          ctx.logger.warn(`fallback pressure compaction failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      signal.throwIfAborted()
      return next()
    })
    // The last step has no next pre-step. This awaited public hook still owns
    // the open turn; it compacts then lets the normal end commit, without making
    // up another turn. The projection avoids counting this covered turn twice.
    const stopStopping = scoped.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
      signal.throwIfAborted()
      await run(agent, signal, turn)
      signal.throwIfAborted()
    })
    // Provider-confirmed overflow recovery for every route. This is a failure
    // net after a rejected request, not a competing pre-emptive trigger, so it
    // runs regardless of the scheduled scope — restoring the native listener
    // the installed `auto: false` patch removes. Retry bookkeeping mirrors the
    // backend: one extra attempt, reset on idle or a successful reply.
    const stopOverflowStatus = scoped.on('agent/status', ({ agent, status }) => {
      if (status === 'idle') overflowRetries.delete(agent.id)
    }, { global: true })
    const stopOverflowSession = scoped.on('session/event', (session, event) => {
      if (event.type !== 'assistant/message') return
      const agentId = overflowSessions.get(session.id)
      if (agentId !== undefined) overflowRetries.delete(agentId)
    })
    const stopOverflowError = scoped.on('agent/request-error', async ({ agent, failure, signal }, next) => {
      if (failure?.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) return next()
      overflowSessions.set(agent.session.id, agent.id)
      const retries = overflowRetries.get(agent.id) ?? 0
      if (retries >= OVERFLOW_RECOVERY_ATTEMPTS) return next()
      const generation = agent.session.surface.replaceGeneration
      const recoverySignal = AbortSignal.any([signal, lifetime.signal, bindingLifetime.signal])
      let result
      try {
        result = await scoped.compaction.compactIfNeeded(agent, 'context-overflow', recoverySignal)
      } catch (recoveryError) {
        // A model-free prune can land before later summary work fails; that
        // durable reduction is sufficient retry proof. Cancellation still wins.
        if (!recoverySignal.aborted && agent.session.surface.replaceGeneration > generation) {
          ctx.logger.warn(`context-overflow recovery failed after durable surface progress: ${recoveryError instanceof Error ? recoveryError.message : String(recoveryError)}; retrying from the replacement surface`)
          overflowRetries.set(agent.id, retries + 1)
          return { kind: 'retry' }
        }
        if (!recoverySignal.aborted) {
          ctx.logger.warn(`context-overflow recovery failed: ${recoveryError instanceof Error ? recoveryError.message : String(recoveryError)}; preserving the original request error`)
        }
        return next()
      }
      if (recoverySignal.aborted || agent.session.surface.replaceGeneration <= generation) return next()
      if (result !== null) {
        publish('compaction-completed', agent.session,
          `Recovered from a context-overflow rejection by compacting ${result.shadowedSeqs.length} history items (about ${result.shadowedTokenCount} tokens).`)
      }
      overflowRetries.set(agent.id, retries + 1)
      return { kind: 'retry' }
    })
    const stopDispose = scoped.on('agent/disposed', ({ agent }) => {
      attempted.delete(agent.id)
      overflowRetries.delete(agent.id)
      for (const [sessionId, agentId] of overflowSessions) {
        if (agentId === agent.id) overflowSessions.delete(sessionId)
      }
    }, { global: true })
    return () => {
      bindingLifetime.abort(new Error('notify-desk compaction dependencies disposed'))
      stopPreStep(); stopStopping(); stopOverflowStatus(); stopOverflowSession(); stopOverflowError(); stopDispose()
      overflowRetries.clear(); overflowSessions.clear()
      void handle.dispose()
      if (projectionHandle === handle) { projectionHandle = undefined; compaction = undefined }
    }
  })

  ctx.effect(() => () => {
    disposed = true
    lifetime.abort(new Error('notify-desk automatic compaction disposed'))
    attempted.clear()
    overflowRetries.clear(); overflowSessions.clear()
    if (typeof projectionBinding === 'function') projectionBinding()
  }, 'notify-desk: automatic compaction lifecycle')

  ctx.inject(['webServer'], webCtx => webCtx.effect(() => {
    const stops = []
    stops.push(webCtx.webServer.register({
      kind: 'exact', path: ROUTES_PATH, auth: 'required',
      handler(req, res, peer) {
        if (!requireOwner(ctx, req, res, peer)) return
        try {
          const editor = ctx.get('configEditor')
          const configuration = typeof editor?.configuration === 'function' ? editor.configuration() : []
          const routes = []
          for (const entry of editor?.entries?.() ?? []) {
            if (!String(entry.options?.name ?? '').startsWith('@deepseek-ai/dsh-llm-')) continue
            const row = configuration.find(row => row.entry === entry)
            const inherited = row?.inherited ?? entry.options?.config ?? {}
            const override = row?.override ?? {}
            const providers = { ...(inherited.providers ?? {}), ...(override.providers ?? {}) }
            for (const [provider, raw] of Object.entries(providers)) {
              const value = { ...(inherited.providers?.[provider] ?? {}), ...(raw ?? {}) }
              for (const model of Array.isArray(value?.models) ? value.models : []) {
                if (typeof model?.id === 'string' && model.id) routes.push({ provider, model: model.id })
              }
            }
          }
          send(res, 200, { routes })
        } catch { send(res, 200, { routes: [] }) }
      },
    }))
    stops.push(webCtx.webServer.register({
      kind: 'exact', path: PATH, auth: 'required',
    async handler(req, res, peer) {
      if (!requireOwner(ctx, req, res, peer)) return
      if (req.method === 'GET') { send(res, 200, readSettings(config, compaction)); return }
      if (req.method !== 'POST') { res.setHeader('allow', 'GET, POST'); send(res, 405, { code: 'method-not-allowed', message: 'Use GET or POST.' }); return }
      try {
        if (String(req.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
          send(res, 415, { code: 'unsupported-media-type', message: 'Use application/json.' }); return
        }
        const body = await readBody(req)
        const scope = body.scope ?? 'global'
        const provider = typeof body.provider === 'string' ? body.provider : ''
        const model = typeof body.model === 'string' ? body.model : ''
        if (typeof body.enabled !== 'boolean' || !MODES.has(body.unit) || !SCOPES.has(scope)
          || !Number.isSafeInteger(body.interval) || body.interval < 1
          || (scope !== 'global' && provider === '') || (scope === 'model' && model === '')) {
          send(res, 400, { code: 'bad-request', message: 'enabled, unit, positive interval, scope and matching provider/model are required.' }); return
        }
        if (body.enabled && !compaction) {
          send(res, 503, { code: 'compaction-unavailable', message: 'The DSH compaction backend is not active.' }); return
        }
        const entry = ctx.fiber?.entry
        const editor = ctx.get('configEditor')
        if (!entry || !editor) throw new Error('Profile configuration cannot be saved in this DSH profile.')
        await editor.edit(entry, currentConfig => ({ ...currentConfig,
          autoCompactionEnabled: body.enabled,
          autoCompactionUnit: body.unit,
          autoCompactionInterval: body.interval,
          autoCompactionScope: scope,
          autoCompactionProvider: provider,
          autoCompactionModel: model,
        }))
        send(res, 200, readSettings(config, compaction))
      } catch {
        send(res, 409, { code: 'save-failed', message: 'Auto-compaction settings could not be saved. Check the profile configuration.' })
      }
    },
    }))
    return () => { for (const stop of stops) stop?.() }
  }, 'notify-desk: auto compaction settings'))
}
