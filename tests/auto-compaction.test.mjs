import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAutoCompaction, autoCompactionProjection } from '../auto-compaction.js'
import { shipped } from '../runtime-schema.js'

// Exercise the installed public helper, not a mocked/private range selector.
const { toolPairingBalancedBefore, toolPairingBalancedAfter } = shipped('@deepseek-ai/dsh-compaction')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function message(type, content = [{ type: 'text', text: type }]) {
  if (type === 'user/message') return { type, data: { role: 'user', content } }
  return { type, data: { message: { role: type === 'assistant/message' ? 'assistant' : type === 'tool/result' ? 'tool' : 'system', content } } }
}

const history = () => [
  message('system/message'),
  message('user/message'),
  message('assistant/message'),
  message('assistant/message', [{ type: 'tool-call', id: 'call-1', name: 'read', arguments: '{}' }]),
  message('tool/result'),
]

/**
 * Minimal Session read surface: every visible seq has its matching event, with
 * append-only nodes and an explicit rewrite generation for the real pairing
 * cache. Lifecycle/projection events are durable log entries, not surface nodes.
 * The service is a deterministic compactRegion double: it folds transaction end
 * events but does not call a model, commit a summary, or simulate the GUI/driver.
 */
function fixture({ unit = 'steps', interval = 2, scope = 'global', provider = '', model = '', enabled = true,
  route = { provider: 'provider-a', model: 'model-1' }, surface = history(), registration, stateOfError } = {}) {
  const handlers = new Map()
  const cleanups = []
  const events = []
  const warnings = []
  const published = []
  const operations = []
  const session = {
    id: 's-auto', surface: { nodes: [], replaceGeneration: 0 },
    eventAt: seq => events[seq], requestHeader: () => route ? { config: route } : undefined,
    get seq() { return events.length },
  }
  let state = autoCompactionProjection.init()
  function append(input, visible = false) {
    const event = { ...input, seq: events.length }
    events.push(event)
    if (visible) session.surface.nodes.push(event.seq)
    state = autoCompactionProjection.apply(state, event)
    return event
  }
  for (const event of surface) append(event, true)
  const agent = {
    id: session.id, session, status: 'running', turn: 7,
    // Old cancel/idle/followup behavior must never be used by scheduled hooks.
    cancel() { assert.fail('scheduled compaction must not cancel the existing turn') },
    followup() { assert.fail('scheduled compaction must not enqueue a synthetic turn') },
  }
  const handle = {
    stateOf(target) {
      assert.equal(target, session)
      if (stateOfError) throw stateOfError
      return state
    },
    disposeCalls: 0,
    async dispose() { this.disposeCalls++ },
  }
  const compaction = {
    calls: [], pressureCalls: [], implementation: undefined, pressureImplementation: undefined,
    async compactNow() { assert.fail('scheduled compaction must use compactRegion, not idle maintenance') },
    async compactRegion(start, end, target, signal) {
      assert.equal(target, agent)
      assert.equal(agent.status, 'running')
      assert.equal(toolPairingBalancedBefore(session, start), true)
      assert.equal(toolPairingBalancedAfter(session, end), true)
      const call = { start, end, agent: target, signal, turn: agent.turn }
      this.calls.push(call)
      operations.push('compaction/start')
      append({ type: 'compaction/start', data: { turn: agent.turn } })
      try {
        if (this.implementation) await this.implementation(call)
        signal.throwIfAborted()
        append({ type: 'compaction/end', data: { turn: agent.turn } })
        operations.push('compaction/end')
        const nodes = session.surface.nodes
        return { shadowedSeqs: nodes.slice(nodes.indexOf(start), nodes.indexOf(end) + 1), shadowedTokenCount: 88 }
      } catch (error) {
        append({ type: 'compaction/end', data: { turn: agent.turn, error: String(error) } })
        operations.push('compaction/error')
        throw error
      }
    },
    async compactIfNeeded(target, trigger, signal) {
      this.pressureCalls.push({ agent: target, trigger, signal })
      if (this.pressureImplementation) return this.pressureImplementation(signal)
      return null
    },
  }
  const config = {
    autoCompactionEnabled: enabled, autoCompactionUnit: unit, autoCompactionInterval: interval,
    autoCompactionScope: scope, autoCompactionProvider: provider, autoCompactionModel: model,
  }
  let bindingCleanup
  const bindings = []
  const ctx = {
    logger: { warn: text => warnings.push(text) },
    inject(keys, callback) {
      if (keys[0] !== 'compaction') return () => {} // No web/DOM fixture.
      const binding = callback({
        compaction,
        sessionProjections: { async register(projection) {
          assert.equal(projection, autoCompactionProjection)
          if (registration) await registration.promise
          return handle
        } },
        on(name, fn) {
          assert.equal(handlers.has(name), false)
          handlers.set(name, fn)
          return () => handlers.delete(name)
        },
      })
      bindings.push(Promise.resolve(binding).then(cleanup => { bindingCleanup = cleanup }))
      return () => bindingCleanup?.()
    },
    effect(fn) { cleanups.push(fn()); return () => {} },
  }
  applyAutoCompaction(ctx, config, (...args) => published.push(args))
  const ready = Promise.all(bindings)
  const caller = new AbortController()
  const decision = { kind: 'enter', messages: [] }
  let nextCalls = 0
  async function preStep(signal = caller.signal) {
    return handlers.get('agent/pre-step')({ agent, signal, turn: agent.turn, step: 3, messages: [] }, async () => {
      nextCalls++
      operations.push('next')
      return decision
    })
  }
  async function stopping(signal = caller.signal) {
    return handlers.get('agent/turn-stopping')({ agent, signal, turn: agent.turn })
  }
  // Invoke the overflow-recovery listener the way the driver does, and report
  // whether it passed the original error through instead of retrying.
  async function requestError(failure, signal = caller.signal) {
    let nextCalled = 0
    const result = await handlers.get('agent/request-error')({ agent, failure, signal }, async () => {
      nextCalled++
      return 'pass-through'
    })
    return { result, nextCalled }
  }
  const overflowCalls = () => compaction.pressureCalls.filter(call => call.trigger === 'context-overflow').length
  function steps(count = 1) {
    for (let i = 0; i < count; i++) append({ type: 'step/end', data: { turn: agent.turn, step: i + 1 } })
  }
  return { agent, session, handle, compaction, config, handlers, warnings, published, operations, ready, caller,
    decision, append, steps, preStep, stopping, requestError, overflowCalls, state: () => state, nextCalls: () => nextCalls,
    dispose: () => { for (const cleanup of cleanups) cleanup?.() }, unbind: () => bindingCleanup?.() }
}

test('projection v2 resets only on success and hides its open-turn marker from the wire', () => {
  assert.equal(autoCompactionProjection.stateVersion, 2)
  let state = autoCompactionProjection.init()
  const apply = (type, data) => { state = autoCompactionProjection.apply(state, { type, data }) }
  apply('step/end', { turn: 7 })
  apply('turn/end', { turn: 6 })
  apply('compaction/end', { turn: 7, error: 'failed' })
  assert.deepEqual(state, { stepsSinceCompaction: 1, turnsSinceCompaction: 1, totalCompactions: 0, lastCompactionFailed: true, compactedOpenTurn: null })
  apply('compaction/end', { turn: 7 })
  assert.deepEqual(state, { stepsSinceCompaction: 0, turnsSinceCompaction: 0, totalCompactions: 1, lastCompactionFailed: false, compactedOpenTurn: 7 })
  assert.deepEqual(autoCompactionProjection.wire.view(state), { stepsSinceCompaction: 0, turnsSinceCompaction: 0, totalCompactions: 1, lastCompactionFailed: false })
  assert.equal(autoCompactionProjection.stateSchema.safeParse(state).success, true)
  apply('turn/end', { turn: 7 })
  assert.equal(state.turnsSinceCompaction, 0)
  assert.equal(state.compactedOpenTurn, null)
})

test('projection counts fresh work after mid-turn compaction and unrelated closing turns', () => {
  const success = autoCompactionProjection.apply(autoCompactionProjection.init(), { type: 'compaction/end', data: { turn: 7 } })
  const fresh = autoCompactionProjection.apply(success, { type: 'step/end', data: { turn: 7 } })
  assert.equal(fresh.compactedOpenTurn, null)
  const ended = autoCompactionProjection.apply(fresh, { type: 'turn/end', data: { turn: 7 } })
  assert.equal(ended.stepsSinceCompaction, 1)
  assert.equal(ended.turnsSinceCompaction, 1)
  assert.equal(autoCompactionProjection.apply(success, { type: 'turn/end', data: { turn: 8 } }).turnsSinceCompaction, 1)
  const standalone = autoCompactionProjection.apply(success, { type: 'compaction/end', data: { turn: null } })
  assert.equal(standalone.compactedOpenTurn, null)
  assert.equal(standalone.totalCompactions, 2)
})

test('pre-step awaits same-turn compactRegion, retains the latest complete tool unit, then enters next', async () => {
  const f = fixture()
  await f.ready
  f.steps(1)
  assert.equal(await f.preStep(), f.decision)
  assert.equal(f.compaction.calls.length, 0)
  f.steps(1)
  const started = deferred(), release = deferred()
  f.compaction.implementation = async () => { started.resolve(); await release.promise }
  const run = f.preStep()
  await started.promise
  assert.equal(f.nextCalls(), 1, 'next must wait until the scheduled compaction settles')
  assert.equal(f.compaction.calls[0].turn, 7)
  assert.deepEqual([f.compaction.calls[0].start, f.compaction.calls[0].end], [1, 2])
  release.resolve()
  assert.equal(await run, f.decision)
  assert.deepEqual(f.operations, ['next', 'compaction/start', 'compaction/end', 'next'])
  assert.equal(f.state().stepsSinceCompaction, 0)
  assert.equal(f.state().totalCompactions, 1)
  assert.equal(f.agent.status, 'running')
  assert.equal(f.compaction.pressureCalls.length, 0)
  assert.equal(f.published[0][0], 'compaction-completed')
  assert.match(f.published[0][2], /2 history items.*88 tokens/)
  f.dispose()
})

test('final turn-stopping awaits compaction before normal turn/end, without double counting the covered turn', async () => {
  const f = fixture({ unit: 'turns', interval: 1 })
  await f.ready
  f.steps()
  await f.preStep()
  assert.equal(f.compaction.calls.length, 0)
  const started = deferred(), release = deferred()
  f.compaction.implementation = async () => { started.resolve(); await release.promise }
  let settled = false
  const stop = f.stopping().then(() => { settled = true })
  await started.promise
  assert.equal(settled, false)
  assert.equal(f.state().turnsSinceCompaction, 0)
  release.resolve()
  await stop
  assert.equal(f.state().compactedOpenTurn, 7)
  await f.stopping() // Repeated hook before end must not compact again.
  assert.equal(f.compaction.calls.length, 1)
  f.append({ type: 'turn/end', data: { turn: 7 } })
  assert.equal(f.state().turnsSinceCompaction, 0)
  assert.equal(f.state().compactedOpenTurn, null)
  assert.equal(f.nextCalls(), 1)
  f.dispose()
})

test('step threshold reached on final step is handled by turn-stopping with no next pre-step', async () => {
  const f = fixture()
  await f.ready
  f.steps(2)
  await f.stopping()
  assert.equal(f.compaction.calls.length, 1)
  assert.equal(f.nextCalls(), 0)
  assert.equal(f.state().totalCompactions, 1)
  f.dispose()
})

test('failed compaction preserves counters, continues next, deduplicates the boundary and retries after fresh work', async () => {
  const f = fixture()
  await f.ready
  f.steps(2)
  f.compaction.implementation = async () => { throw new Error('summary provider failed') }
  assert.equal(await f.preStep(), f.decision)
  assert.equal(f.state().stepsSinceCompaction, 2)
  assert.equal(f.state().totalCompactions, 0)
  assert.equal(f.state().lastCompactionFailed, true)
  assert.equal(f.published[0][0], 'compaction-failed')
  assert.match(f.published[0][2], /summary provider failed.*continue/)
  await f.preStep()
  await f.stopping()
  assert.equal(f.compaction.calls.length, 1)
  f.steps()
  f.compaction.implementation = undefined
  await f.preStep()
  assert.equal(f.compaction.calls.length, 2)
  assert.equal(f.state().stepsSinceCompaction, 0)
  assert.equal(f.state().lastCompactionFailed, false)
  assert.equal(f.nextCalls(), 3)
  f.dispose()
})

test('policy changes allow retry at an otherwise unchanged failed boundary', async () => {
  const f = fixture()
  await f.ready
  f.steps(3)
  f.compaction.implementation = async () => { throw new Error('failed') }
  await f.preStep()
  f.config.autoCompactionInterval = { get: () => 3 }
  f.compaction.implementation = undefined
  await f.preStep()
  assert.equal(f.compaction.calls.length, 2)
  assert.equal(f.state().totalCompactions, 1)
  f.dispose()
})

test('real caller cancellation during compaction propagates the exact reason and never calls next', async () => {
  const f = fixture({ interval: 1 })
  await f.ready
  f.steps()
  const started = deferred()
  f.compaction.implementation = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    started.resolve()
  })
  const run = f.preStep()
  const reason = new Error('user cancelled')
  const rejected = assert.rejects(run, error => error === reason)
  await started.promise
  f.caller.abort(reason)
  await rejected
  // The failed attempt left a deduplication key; it must not swallow a later
  // stopping hook's real cancellation at the same count/policy boundary.
  await assert.rejects(f.stopping(), error => error === reason)
  assert.equal(f.compaction.calls.length, 1)
  assert.equal(f.compaction.calls[0].signal.aborted, true)
  assert.equal(f.nextCalls(), 0)
  assert.equal(f.published.length, 0)
  assert.equal(f.state().stepsSinceCompaction, 1)
  f.dispose()
})

test('already cancelled caller and cancelled stopping hook never start a compaction', async () => {
  const f = fixture({ interval: 1 })
  await f.ready
  f.steps()
  const reason = { kind: 'parent', detail: 'parent stopped' }
  f.caller.abort(reason)
  await assert.rejects(f.preStep(), error => error === reason)
  // Cancellation remains observable when the same boundary is entered again.
  await assert.rejects(f.stopping(), error => error === reason)
  assert.equal(f.compaction.calls.length, 0)
  assert.equal(f.nextCalls(), 0)
  f.dispose()
})

test('scope uses durable route matching; disabled and out-of-scope routes retain pressure policy', async t => {
  const cases = [
    ['global', {}, true],
    ['matching provider', { scope: 'provider', provider: 'provider-a' }, true],
    ['matching exact model', { scope: 'model', provider: 'provider-a', model: 'model-1' }, true],
    ['wrong provider', { scope: 'provider', provider: 'provider-b' }, false],
    ['wrong model', { scope: 'model', provider: 'provider-a', model: 'model-2' }, false],
    ['model with wrong provider', { scope: 'model', provider: 'provider-b', model: 'model-1' }, false],
    ['empty provider', { scope: 'provider' }, false],
    ['missing durable route', { scope: 'provider', provider: 'provider-a', route: null }, false],
    ['disabled', { enabled: false }, false],
  ]
  for (const [name, options, matched] of cases) await t.test(name, async () => {
    const f = fixture({ interval: 1, ...options })
    await f.ready
    // The live options deliberately disagree; scope must use requestHeader.
    f.agent.options = { provider: 'provider-b', model: 'model-2' }
    f.steps()
    assert.equal(await f.preStep(), f.decision)
    assert.equal(f.compaction.calls.length, matched ? 1 : 0)
    assert.equal(f.compaction.pressureCalls.length, matched ? 0 : 1)
    if (!matched) {
      assert.deepEqual(f.compaction.pressureCalls[0], { agent: f.agent, trigger: 'pressure', signal: f.caller.signal })
      await f.stopping()
      assert.equal(f.compaction.calls.length, 0)
    }
    f.dispose()
  })
})

test('pressure fallback errors continue next, but genuine pressure cancellation propagates', async () => {
  const f = fixture({ enabled: false })
  await f.ready
  f.compaction.pressureImplementation = async () => { throw new Error('pressure backend unavailable') }
  assert.equal(await f.preStep(), f.decision)
  assert.match(f.warnings[0], /fallback pressure compaction failed/)
  const reason = new Error('parent cancellation')
  f.compaction.pressureImplementation = async () => { f.caller.abort(reason); throw reason }
  await assert.rejects(f.preStep(), error => error === reason)
  assert.equal(f.nextCalls(), 1)
  f.dispose()
})

test('no safe history prefix is a no-op and retries only after fresh work', async () => {
  const f = fixture({ interval: 1, surface: [message('system/message'), ...history().slice(3)] })
  await f.ready
  f.steps()
  const original = [...f.session.surface.nodes]
  assert.equal(await f.preStep(), f.decision)
  await f.stopping()
  assert.equal(f.compaction.calls.length, 0)
  assert.equal(f.published.length, 1)
  assert.match(f.published[0][2], /No safe history prefix/)
  assert.deepEqual(f.session.surface.nodes, original)
  assert.equal(f.state().stepsSinceCompaction, 1)
  assert.equal(f.state().lastCompactionFailed, false, 'no transaction was started')
  f.steps()
  await f.preStep()
  assert.equal(f.published.length, 2)
  f.dispose()
})

test('range edges follow surface position, not numeric seq order after a rewrite', async () => {
  const f = fixture({ interval: 1 })
  await f.ready
  // Prime the public helper's cache before changing surface generation/order.
  assert.equal(toolPairingBalancedBefore(f.session, 3), true)
  const newest = f.append(message('user/message'))
  // A compacted summary can occupy the old prefix's position with a newer seq.
  f.session.surface.nodes = [0, newest.seq, 3, 4]
  f.session.surface.replaceGeneration++
  f.steps()
  await f.preStep()
  assert.deepEqual([f.compaction.calls[0].start, f.compaction.calls[0].end], [newest.seq, newest.seq])
  f.dispose()
})

test('preparation errors cannot terminate the next model step', async () => {
  const f = fixture({ stateOfError: new Error('projection lookup failed') })
  await f.ready
  assert.equal(await f.preStep(), f.decision)
  assert.match(f.warnings[0], /scheduled compaction skipped.*projection lookup failed/)
  assert.equal(f.compaction.calls.length, 0)
  f.dispose()
})

test('pending compaction is not started twice for concurrent boundaries', async () => {
  const f = fixture({ interval: 1 })
  await f.ready
  f.steps()
  const started = deferred(), release = deferred()
  f.compaction.implementation = async () => { started.resolve(); await release.promise }
  const run = f.preStep()
  await started.promise
  await f.stopping()
  assert.equal(f.compaction.calls.length, 1)
  release.resolve()
  await run
  f.dispose()
})

test('disposal before asynchronous projection registration completes disposes the late handle without attaching hooks', async () => {
  const registration = deferred()
  const f = fixture({ registration })
  f.dispose()
  registration.resolve()
  await f.ready
  assert.equal(f.handle.disposeCalls, 1)
  assert.equal(f.handlers.size, 0)
  assert.equal(f.compaction.calls.length, 0)
})

test('dependency disposal aborts pending compaction and unregisters hooks without reporting caller failure', async () => {
  const f = fixture({ interval: 1 })
  await f.ready
  f.steps()
  const started = deferred()
  f.compaction.implementation = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    started.resolve()
  })
  const run = f.preStep()
  await started.promise
  f.unbind()
  assert.equal(await run, f.decision)
  assert.equal(f.compaction.calls[0].signal.aborted, true)
  assert.equal(f.caller.signal.aborted, false)
  assert.equal(f.handle.disposeCalls, 1)
  assert.equal(f.handlers.size, 0)
  assert.equal(f.published.length, 0)
  f.dispose()
})

const OVERFLOW = { code: 'CONTEXT_WINDOW_EXCEEDED' }

test('provider-confirmed overflow recovers on any route, retries once, and resets after a reply', async () => {
  // A non-matching schedule proves the recovery net is route-independent.
  const f = fixture({ scope: 'provider', provider: 'other-provider' })
  await f.ready
  f.compaction.pressureImplementation = async () => {
    f.session.surface.replaceGeneration += 1 // The backend rewrote the surface during recovery.
    return { shadowedSeqs: [1, 2], shadowedTokenCount: 50 }
  }
  const first = await f.requestError(OVERFLOW)
  assert.deepEqual(first.result, { kind: 'retry' })
  assert.equal(first.nextCalled, 0)
  assert.equal(f.overflowCalls(), 1)
  assert.equal(f.published.at(-1)[0], 'compaction-completed')
  assert.match(f.published.at(-1)[2], /2 history items.*50 tokens/)
  // The single extra attempt is spent: an immediate repeat passes through.
  const second = await f.requestError(OVERFLOW)
  assert.equal(second.result, 'pass-through')
  assert.equal(second.nextCalled, 1)
  assert.equal(f.overflowCalls(), 1)
  // A successful assistant reply resets the recovery sequence.
  f.handlers.get('session/event')(f.session, { type: 'assistant/message', data: { turn: 7, step: 1, message: { role: 'assistant', content: [] } } })
  const third = await f.requestError(OVERFLOW)
  assert.deepEqual(third.result, { kind: 'retry' })
  assert.equal(f.overflowCalls(), 2)
  f.dispose()
})

test('overflow recovery preserves the original error without durable progress and ignores other failures', async () => {
  const f = fixture()
  await f.ready
  // compactIfNeeded returned null and nothing was rewritten: pass through.
  const none = await f.requestError(OVERFLOW)
  assert.equal(none.result, 'pass-through')
  assert.equal(none.nextCalled, 1)
  assert.equal(f.overflowCalls(), 1)
  assert.equal(f.warnings.some(warning => /context-overflow recovery failed/.test(warning)), false)
  // Unrelated provider failures are never intercepted.
  const other = await f.requestError({ code: 'RATE_LIMITED' })
  assert.equal(other.result, 'pass-through')
  assert.equal(f.overflowCalls(), 1)
  // An aborted request never starts recovery.
  const controller = new AbortController()
  controller.abort()
  const aborted = await f.requestError(OVERFLOW, controller.signal)
  assert.equal(aborted.result, 'pass-through')
  assert.equal(f.overflowCalls(), 1)
  f.dispose()
})

test('a failed recovery still retries when a durable prune landed, and the budget is spent', async () => {
  const f = fixture()
  await f.ready
  f.compaction.pressureImplementation = async () => {
    f.session.surface.replaceGeneration += 1
    throw new Error('summary failed')
  }
  const outcome = await f.requestError(OVERFLOW)
  assert.deepEqual(outcome.result, { kind: 'retry' })
  assert.match(f.warnings.at(-1), /context-overflow recovery failed/)
  assert.equal(f.published.length, 0)
  // The spent budget passes the repeat through without another attempt.
  const repeat = await f.requestError(OVERFLOW)
  assert.equal(repeat.result, 'pass-through')
  assert.equal(f.overflowCalls(), 1)
  // An idle transition restores the budget.
  f.handlers.get('agent/status')({ agent: f.agent, status: 'idle' })
  const afterIdle = await f.requestError(OVERFLOW)
  assert.deepEqual(afterIdle.result, { kind: 'retry' })
  assert.equal(f.overflowCalls(), 2)
  f.dispose()
})
