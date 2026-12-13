/**
 * Host half of the notify-desk bundle.
 *
 * The Host owns the durable turn outcome: it observes `turn/end` for every live
 * root Session, decides whether an automatic continuation may run, and queues
 * one follow-up turn through the public `Agent.followup()` API. Final outcomes
 * are published over a small authenticated SSE route so any open Web page can
 * raise a browser notification; the Client half owns rendering and the browser
 * Notification permission.
 *
 * Defaults: notifications are on for every Session, automatic continuation is
 * off until the user enables it from the model menu. A continuation episode
 * stops on a completed turn, a blocked turn, an explicit user stop, the retry
 * limit, or the wall-clock timeout.
 */

import { requireOwner } from './web-auth.js'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { notificationText, resultPreview, questionPreview } from './notification-content.js'
import { applyNativeRetrySettings } from './native-retry-settings.js'
import { applyConfigFileSettings } from './config-file-settings.js'
import { applyWebdavSettings } from './webdav-settings.js'
import { Config as PluginConfig } from './config.js'
import { applyAutoCompaction, AUTO_COMPACTION_CANCEL_REASON } from './auto-compaction.js'

/** Patch-level defaults; every value can be changed in cordis.patch.yml. */
const DEFAULTS = Object.freeze({
  notifyByDefault: true,
  autoContinueByDefault: false,
  maxAutoRetries: 5,
  autoRetryTimeoutMinutes: 20,
  autoRetryDelayMs: 1500,
})

/** Authenticated JSON route holding one Session's two toggles. */
const STATE_PATH = '/plugin/notify-desk/state'
/** Authenticated SSE route carrying final outcomes to open pages. */
const EVENTS_PATH = '/plugin/notify-desk/events'
/** Anonymous worker script; its default maximum scope stays inside this plugin. */
const WORKER_PATH = '/plugin/notify-desk/sw.js'
/** Hard bound for the small toggle request body. */
const BODY_LIMIT = 4096
/** Bound for detail text carried into a notification. */
const DETAIL_LIMIT = 160
/** Bound for waiting on whole-agent quiescence before one continuation attempt. */
const CONTINUATION_IDLE_WAIT_MS = 5000

export const name = 'notify-desk'
export const Config = PluginConfig
export const inject = ['agents']

/**
 * Register the turn observer, the continuation driver, and the browser routes.
 * @param ctx - Host Context owning the registrations.
 * @param config - Optional patch configuration overriding {@link DEFAULTS}.
 */
export function apply(ctx, config) {
  applyNativeRetrySettings(ctx)
  applyConfigFileSettings(ctx)
  applyWebdavSettings(ctx, config)
  applyAutoCompaction(ctx, config, (kind, session, detail) => {
    if (kind === 'compaction-completed') {
      publish(kind, session, detail)
    } else {
      publish(kind, session, detail, detail)
    }
  })
  const settings = resolveSettings(config)
  /** Session preference by Session id; absence means the configured defaults. */
  const prefs = new Map()
  /** One continuation episode per Session id. */
  const retries = new Map()
  const pendingErrors = new Map()
  /** Open SSE clients; each entry owns its response and keepalive. */
  const subscribers = new Set()
  /** Monotonic SSE event id shared by all subscribers. */
  let eventSeq = 0

  function prefOf(sessionId) {
    let value = prefs.get(sessionId)
    if (value === undefined) {
      value = { notify: settings.notifyByDefault, autoContinue: settings.autoContinueByDefault }
      prefs.set(sessionId, value)
    }
    return value
  }

  function titleOf(session) {
    try {
      const titles = ctx.get('sessionTitle')
      const snapshot = titles?.get(session)
      if (snapshot !== undefined && typeof snapshot.title === 'string') return snapshot.title
    } catch {
      // Title generation is optional in minimal profiles; the Client has a fallback.
    }
    return ''
  }

  /**
   * Publish one final outcome to every open page.
   * Nothing is published for intermediate automatic retries.
   */
  function publish(kind, session, detail, preview = '') {
    if (!prefOf(session.id).notify) return
    const payload = {
      id: ++eventSeq,
      kind,
      sessionId: session.id,
      sessionTitle: notificationText(titleOf(session), 120),
      detail: truncate(notificationText(detail), DETAIL_LIMIT),
      preview: notificationText(preview),
      at: Date.now(),
    }
    const frame = `id: ${payload.id}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const subscriber of [...subscribers]) {
      try {
        subscriber.res.write(frame)
      } catch {
        subscriber.close()
      }
    }
  }

  function clearTimer(state) {
    if (state?.timer !== undefined) {
      clearTimeout(state.timer)
      state.timer = undefined
    }
  }

  function dropEpisode(sessionId) {
    const state = retries.get(sessionId)
    clearTimer(state)
    retries.delete(sessionId)
  }

  /**
   * Observe one `turn/end` and choose the next action.
   * @param session - the committed Session.
   * @param reason - the durable turn-ending reason.
   */
  function onTurnEnd(session, reason, turn) {
    const sessionId = session.id
    const state = retries.get(sessionId)
    clearTimer(state)
    if (reason === null || typeof reason !== 'object') return
    if (isSubagent(session)) {
      retries.delete(sessionId)
      return
    }
    const agent = ctx.agents.get(sessionId)
    // Durable failure/completion notifications do not require a still-live Agent.
    // Queued next-turn input makes the loop open another turn immediately; the
    // real outcome belongs to that later turn, so nothing is final yet.
    const continuesQueued = (agent?.inbox?.nextTurn?.length ?? 0) > 0
    switch (reason.kind) {
      case 'completed':
        retries.delete(sessionId)
        if (!continuesQueued) publish('completed', session, '', resultPreview(session, turn))
        return
      case 'blocked':
        retries.delete(sessionId)
        if (!continuesQueued) publish('blocked', session, '')
        return
      case 'error':
        if (continuesQueued) {
          retries.delete(sessionId)
          return
        }
        fail(session, failureText(reason.error, 'The turn failed.'))
        return
      case 'max-tokens':
        if (continuesQueued) {
          retries.delete(sessionId)
          return
        }
        fail(session, 'The model reached its output token limit.')
        return
      case 'aborted': {
        const cause = typeof reason.reason?.kind === 'string' ? reason.reason.kind : 'legacy'
        if (cause === 'hook' && reason.reason?.reason === AUTO_COMPACTION_CANCEL_REASON) {
          retries.delete(sessionId)
          return
        }
        if (cause === 'user') {
          retries.delete(sessionId)
          if (!continuesQueued) publish('stopped', session, 'Stopped by request.')
          return
        }
        if (cause === 'disposed') {
          retries.delete(sessionId)
          return
        }
        if (continuesQueued) {
          retries.delete(sessionId)
          return
        }
        fail(session, `The turn was interrupted (${cause}).`)
        return
      }
      default:
        // `interrupted`/`forked` are repair or fork-seed markers, never a live ending.
        return
    }
  }

  /**
   * Record one failure and either schedule an automatic continuation or publish
   * the final failure notification.
   * @param session - the Session whose turn failed.
   * @param detail - human-readable failure summary.
   */
  function fail(session, detail) {
    const sessionId = session.id
    const pref = prefOf(sessionId)
    if (!pref.autoContinue) {
      retries.delete(sessionId)
      publish('failed', session, detail, detail)
      return
    }
    let state = retries.get(sessionId)
    if (state === undefined) {
      state = { attempts: 0, startedAt: 0, timer: undefined, queuing: false }
      retries.set(sessionId, state)
    }
    const now = Date.now()
    const timeoutMs = settings.autoRetryTimeoutMinutes * 60_000
    if (state.startedAt !== 0 && now - state.startedAt >= timeoutMs) {
      retries.delete(sessionId)
      publish(
        'retry-stopped',
        session,
        `Automatic continuation ran for ${settings.autoRetryTimeoutMinutes} minutes without finishing.`,
      )
      return
    }
    if (state.attempts >= settings.maxAutoRetries) {
      retries.delete(sessionId)
      publish(
        'retry-stopped',
        session,
        `Automatic continuation reached its limit of ${settings.maxAutoRetries} attempts.`,
      )
      return
    }
    if (state.startedAt === 0) state.startedAt = now
    state.attempts += 1
    clearTimer(state)
    const timer = setTimeout(() => {
      state.timer = undefined
      if (retries.get(sessionId) !== state) return
      queueContinuation(session, state, detail)
    }, settings.autoRetryDelayMs)
    timer.unref?.()
    state.timer = timer
  }

  /**
   * Queue the continuation prompt once the failed turn's driver quiesces.
   * The turn/end event is published while the driver still drains, so one
   * immediate status check would abandon valid retries. Human input or another
   * driver winning the idle race cancels this attempt through the inbox
   * listener; a Session that stays busy is reported instead of vanishing.
   */
  async function queueContinuation(session, state, detail) {
    const sessionId = session.id
    if (retries.get(sessionId) !== state) return
    const agent = ctx.agents.get(sessionId)
    if (agent === undefined) {
      retries.delete(sessionId)
      publish('retry-stopped', session, 'The agent is no longer available for automatic continuation.')
      return
    }
    if (hasPendingInput(agent)) {
      retries.delete(sessionId)
      return
    }
    if (agent.status !== 'idle') {
      try {
        await Promise.race([agent.whenIdle(), sleep(CONTINUATION_IDLE_WAIT_MS)])
      } catch {
        // Disposal during the wait: the guard below settles the attempt.
      }
    }
    if (retries.get(sessionId) !== state) return
    if (agent.status !== 'idle') {
      retries.delete(sessionId)
      publish(
        'retry-stopped',
        session,
        'Automatic continuation could not start because the Session stayed busy.',
      )
      return
    }
    if (hasPendingInput(agent)) {
      // Queued work already continues the Session; no continuation and no extra notice.
      retries.delete(sessionId)
      return
    }
    const message = {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: continuationPrompt(detail) }],
      source: { kind: 'user' },
    }
    state.queuing = true
    try {
      agent.followup(message)
    } catch (error) {
      state.queuing = false
      retries.delete(sessionId)
      publish('retry-stopped', session, `Could not queue the automatic continuation: ${messageOf(error)}`)
    } finally {
      state.queuing = false
    }
  }

  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object') return
    if (event.type === 'turn/start') {
      clearTimer(retries.get(session.id))
      return
    }
    if (event.type !== 'turn/end') return
    const pending = pendingErrors.get(session.id)
    if (pending) clearTimeout(pending)
    pendingErrors.delete(session.id)
    onTurnEnd(session, event.data?.reason, event.data?.turn)
  })

  // Some runtime failures have no durable turn/end (e.g. checkpoint or
  // preparation failure). Defer one tick so a normal error ending can handle it
  // first, and emit only one failure rather than both runtime and durable alerts.
  ctx.on('agent/error', ({ agent, error }) => {
    if (!agent?.session || isSubagent(agent.session)) return
    const previous = pendingErrors.get(agent.id)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
      if (pendingErrors.get(agent.id) !== timer) return
      pendingErrors.delete(agent.id)
      const detail = failureText(error, messageOf(error))
      if (ctx.agents.get(agent.id) === agent) fail(agent.session, detail)
      else publish('failed', agent.session, detail, detail)
    }, 0)
    timer.unref?.()
    pendingErrors.set(agent.id, timer)
  })

  // Observe before the UI answerer claims the waterfall, without answering or
  // changing authorization. No answers/custom text or question details are sent.
  ctx.on('user-questions/request', (request, next) => {
    try {
      const agent = request.agent
      if (agent?.session && !request.signal?.aborted && !isSubagent(agent.session)) {
        publish('input-required', agent.session, '', questionPreview(request.questions))
      }
    } catch {
      // Notification delivery must never block the actual question or its answer.
    }
    return next()
  }, { prepend: true })

  ctx.on('agent/inbox/inserted', ({ agent }) => {
    const state = retries.get(agent.id)
    if (state === undefined || state.queuing === true) return
    // Fresh input from the user or another driver outranks an automatic retry,
    // including while one attempt is waiting for the driver to become idle.
    clearTimer(state)
    retries.delete(agent.id)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    dropEpisode(agent.id)
  })

  ctx.effect(() => () => {
    for (const state of retries.values()) clearTimer(state)
    retries.clear()
    for (const timer of pendingErrors.values()) clearTimeout(timer)
    pendingErrors.clear()
    for (const subscriber of [...subscribers]) subscriber.close()
    subscribers.clear()
  }, 'notify-desk: timers and notification streams')

  function stateHandler(req, res, peer) {
    if (!requireOwner(ctx, req, res, peer)) return
    const url = new URL(String(req.url ?? '/'), 'http://dsh.invalid')
    if (req.method === 'GET') {
      const sessionId = url.searchParams.get('session')
      if (sessionId === null || sessionId === '') {
        sendJson(res, 400, { code: 'bad-request', message: 'missing session' })
        return
      }
      sendJson(res, 200, { ...prefOf(sessionId), limits: limitsView() })
      return
    }
    if (req.method === 'POST') {
      const essence = String(req.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase()
      if (essence !== 'application/json') {
        sendJson(res, 415, { code: 'unsupported-media-type', message: 'content-type must be application/json' })
        return
      }
      void readJsonBody(req).then((body) => {
        if (body === null) {
          sendJson(res, 413, { code: 'payload-too-large', message: 'request body is too large' })
          return
        }
        if (body === undefined) {
          sendJson(res, 400, { code: 'bad-request', message: 'request body is not valid JSON' })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (sessionId === '') {
          sendJson(res, 400, { code: 'bad-request', message: 'sessionId must be a non-empty string' })
          return
        }
        if ('notify' in body && typeof body.notify !== 'boolean') {
          sendJson(res, 400, { code: 'bad-request', message: 'notify must be a boolean' })
          return
        }
        if ('autoContinue' in body && typeof body.autoContinue !== 'boolean') {
          sendJson(res, 400, { code: 'bad-request', message: 'autoContinue must be a boolean' })
          return
        }
        const pref = prefOf(sessionId)
        if (typeof body.notify === 'boolean') pref.notify = body.notify
        if (typeof body.autoContinue === 'boolean') {
          pref.autoContinue = body.autoContinue
          if (!pref.autoContinue) dropEpisode(sessionId)
        }
        sendJson(res, 200, { ...pref, limits: limitsView() })
      }, () => {
        sendJson(res, 400, { code: 'bad-request', message: 'request body is unreadable' })
      })
      return
    }
    res.setHeader('allow', 'GET, POST')
    sendJson(res, 405, { code: 'method-not-allowed', message: 'use GET or POST' })
  }

  function eventsHandler(req, res, peer) {
    let ownerPeer
    if (!requireOwner(ctx, req, res, peer, admitted => { ownerPeer = admitted })) return
    const ownerSignal = ownerPeer?.signal
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET')
      sendJson(res, 405, { code: 'method-not-allowed', message: 'use GET' })
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    res.write('retry: 3000\n\n')
    res.flushHeaders?.()
    const subscriber = {
      res,
      closed: false,
      close() {
        if (subscriber.closed) return
        subscriber.closed = true
        ownerSignal?.removeEventListener('abort', subscriber.close)
        clearInterval(keepalive)
        subscribers.delete(subscriber)
        try {
          res.end()
        } catch {
          // The socket is already gone.
        }
      },
    }
    const keepalive = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        subscriber.close()
      }
    }, 20_000)
    keepalive.unref?.()
    subscribers.add(subscriber)
    ownerSignal?.addEventListener('abort', subscriber.close, { once: true })
    if (ownerSignal?.aborted) subscriber.close()
    req.on('close', () => subscriber.close())
    res.on('close', () => subscriber.close())
  }

  ctx.inject(['webServer'], (webCtx) => {
    const workerScript = readFileSync(new URL('./sw.js', import.meta.url))
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'exact',
        path: WORKER_PATH,
        auth: 'anonymous',
        handler(req, res) {
          res.setHeader('cache-control', 'no-store')
          res.setHeader('x-content-type-options', 'nosniff')
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.statusCode = 405
            res.setHeader('allow', 'GET, HEAD')
            res.end()
            return
          }
          res.statusCode = 200
          res.setHeader('content-type', 'text/javascript; charset=utf-8')
          res.setHeader('content-length', workerScript.length)
          res.end(req.method === 'HEAD' ? undefined : workerScript)
        },
      }),
      'notify-desk: notification worker script',
    )
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: STATE_PATH, auth: 'required', handler: stateHandler }),
      'notify-desk: session state route',
    )
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: EVENTS_PATH, auth: 'required', handler: eventsHandler }),
      'notify-desk: notification stream route',
    )
  })

  function limitsView() {
    return {
      maxAutoRetries: settings.maxAutoRetries,
      autoRetryTimeoutMinutes: settings.autoRetryTimeoutMinutes,
      autoRetryDelayMs: settings.autoRetryDelayMs,
    }
  }
}

/**
 * Merge patch configuration over the defaults and clamp unusable numbers.
 * @param config - raw patch configuration.
 * @returns normalized settings.
 */
function resolveSettings(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const number = (value, fallback, min) => (
    typeof value === 'number' && Number.isFinite(value) && value >= min ? value : fallback
  )
  return {
    notifyByDefault: typeof raw.notifyByDefault === 'boolean' ? raw.notifyByDefault : DEFAULTS.notifyByDefault,
    autoContinueByDefault: typeof raw.autoContinueByDefault === 'boolean'
      ? raw.autoContinueByDefault
      : DEFAULTS.autoContinueByDefault,
    maxAutoRetries: Math.floor(number(raw.maxAutoRetries, DEFAULTS.maxAutoRetries, 0)),
    autoRetryTimeoutMinutes: number(raw.autoRetryTimeoutMinutes, DEFAULTS.autoRetryTimeoutMinutes, 1),
    autoRetryDelayMs: Math.floor(number(raw.autoRetryDelayMs, DEFAULTS.autoRetryDelayMs, 0)),
  }
}

/** Whether the live inbox already holds work that will open another turn. */
function hasPendingInput(agent) {
  const inbox = agent.inbox
  return (inbox?.nextTurn?.length ?? 0) > 0 || (inbox?.nextStep?.length ?? 0) > 0
}

/** Resolve after a bounded delay; the timer never keeps the process alive on its own. */
function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

/** Subagent sessions are driven by their parent; notifying or retrying them duplicates work. */
function isSubagent(session) {
  const header = session?.header
  if (header === null || header === undefined) return false
  if (header.origin === 'subagent') return true
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
}

/**
 * Read at most {@link BODY_LIMIT} bytes and parse JSON.
 * @returns the parsed value, `null` when oversized, or `undefined` when invalid.
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > BODY_LIMIT) {
        settled = true
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text === '' ? {} : JSON.parse(text))
      } catch {
        resolve(undefined)
      }
    })
    req.on('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

/** One JSON response with the no-store cache policy every API answer uses. */
function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

/** Flatten an unknown failure into one line. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Structured LLM failure text carried by `turn/end`. */
function failureText(error, fallback) {
  if (error !== null && typeof error === 'object') {
    if (typeof error.message === 'string' && error.message !== '') return error.message
    if (typeof error.code === 'string' && error.code !== '') return error.code
  }
  return fallback
}

/** Bound notification detail text. */
function truncate(value, limit) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/**
 * The user-role prompt handed to the model after a failed turn.
 * @param detail - the failure that ended the previous turn.
 */
function continuationPrompt(detail) {
  return [
    '[notify-desk] The previous turn ended without completing the task:',
    detail,
    '',
    'Continue the unfinished task from its current state, using the workspace and tool results already recorded.',
    'Do not repeat work that already finished. If the task cannot proceed, explain the blocker briefly and stop.',
  ].join('\n')
}
