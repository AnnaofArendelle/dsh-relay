import assert from 'node:assert/strict'
import test from 'node:test'
import { requireOwner } from '../web-auth.js'

function response() {
  return { statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name] = value },
    end(body) { this.body = JSON.parse(body) },
  }
}
const owner = () => ({ principal: { kind: 'owner' }, signal: new AbortController().signal })

test('new Web route contract accepts its already-admitted owner Peer', () => {
  const res = response()
  assert.equal(requireOwner({ get() { throw Error('should not re-admit') } }, {}, res, owner()), true)
  assert.equal(res.body, undefined)
})

test('legacy two-argument handler authenticates the actual HTTP request through Connection.admit', () => {
  const req = { method: 'POST', url: '/plugin/notify-desk/state', headers: { host: '127.0.0.1', cookie: 'test-session' } }
  const res = response()
  let calls = 0
  const ctx = { get(name) { assert.equal(name, 'connection'); return { admit(request) { assert.equal(request, req); calls++; return { peer: owner() } } } } }
  assert.equal(requireOwner(ctx, req, res), true)
  assert.equal(calls, 1)
  assert.equal(res.body, undefined)
})

for (const status of [401, 403, 503]) {
  test(`legacy admission preserves ${status} and does not expose request credentials`, () => {
    const req = { headers: { cookie: 'do-not-expose-this', origin: 'https://untrusted.invalid' } }
    const res = response()
    const ctx = { get: () => ({ admit: () => ({ rejection: status }) }) }
    assert.equal(requireOwner(ctx, req, res), false)
    assert.equal(res.statusCode, status)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert(!JSON.stringify(res.body).includes('do-not-expose-this'))
  })
}

test('an admitted non-owner is never replaced with a browser owner', () => {
  const ctx = { get() { throw Error('must not fall back') } }
  const res = response()
  assert.equal(requireOwner(ctx, {}, res, { principal: { kind: 'guest' } }), false)
  assert.equal(res.statusCode, 403)
})

test('legacy non-owner admission is denied', () => {
  const res = response()
  assert.equal(requireOwner({ get: () => ({ admit: () => ({ peer: { principal: { kind: 'guest' } } }) }) }, {}, res), false)
  assert.equal(res.statusCode, 403)
})

test('missing Connection.admit fails closed and never trusts connection.browserPeer', () => {
  for (const connection of [undefined, { browserPeer: owner() }]) {
    const res = response()
    assert.equal(requireOwner({ get: () => connection }, {}, res), false)
    assert.equal(res.statusCode, 503)
    assert.equal(res.body.code, 'authentication-unavailable')
  }
})

test('a revoked owner Peer is denied for either contract', () => {
  const signal = AbortSignal.abort(Error('revoked'))
  const peer = { principal: { kind: 'owner' }, signal }
  for (const supplied of [true, false]) {
    const res = response()
    const ctx = { get: () => ({ admit: () => ({ peer }) }) }
    assert.equal(requireOwner(ctx, {}, res, supplied ? peer : undefined), false)
    assert.equal(res.statusCode, 401)
  }
})

test('admission errors and unknown statuses fail closed without leaking diagnostics', () => {
  for (const connection of [{ admit() { throw Error('secret credential diagnostic') } }, { admit: () => ({ rejection: 200 }) }]) {
    const res = response()
    assert.equal(requireOwner({ get: () => connection }, {}, res), false)
    assert.equal(res.statusCode, 503)
    assert(!JSON.stringify(res.body).includes('secret'))
  }
})
