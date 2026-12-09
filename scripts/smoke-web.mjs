#!/usr/bin/env node
// Real DSH HTTP integration check; no browser mocks or model credentials needed.
// Usage: DSH_CLI=/path/to/dsh node scripts/smoke-web.mjs
// The script installs this checkout with `dsh plugin` in its own temporary home.
// Optional: DSH_SMOKE_ARTIFACT_DIR=/path/to/redacted-evidence
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, writeFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = await mkdtemp(join(tmpdir(), 'notify-desk-web-smoke-'))
const artifacts = process.env.DSH_SMOKE_ARTIFACT_DIR
  ? resolve(process.env.DSH_SMOKE_ARTIFACT_DIR)
  : await mkdtemp(join(tmpdir(), 'notify-desk-smoke-evidence-'))
const cli = process.env.DSH_CLI || 'dsh'
const env = { ...process.env, DSH_HOME: home }
// Do not inherit the calling Harness profile or any model/CI credentials.
for (const key of Object.keys(env)) {
  if ((key.startsWith('DSH_') && !['DSH_HOME', 'DSH_INSTALL_DIR', 'DSH_NODE_EXECUTABLE'].includes(key))
    || /(?:TOKEN|SECRET|PASSWORD|API_KEY|COOKIE)/i.test(key)) delete env[key]
}
const secrets = new Set()
const logs = { install: '', stdout: '', stderr: '' }
const result = {
  checkedAt: new Date().toISOString(), architecture: process.arch,
  node: process.version, endpoints: [], passed: false,
}
let child
let interrupted = false
const stopSignal = () => { interrupted = true; child?.kill('SIGTERM') }
process.on('SIGINT', stopSignal)
process.on('SIGTERM', stopSignal)
const scrub = value => {
  let text = String(value)
  for (const secret of secrets) if (secret) text = text.replaceAll(secret, '[redacted]')
  return text.replace(/([?&]token=)[^\s&"'<>]+/gi, '$1[redacted]')
    .replace(/((?:authorization|cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/gi, '$1[redacted]')
}
function append(channel, data) {
  // Keep diagnostics bounded. Never stream raw server output to CI logs.
  logs[channel] = (logs[channel] + data.toString()).slice(-4 * 1024 * 1024)
}
async function stop(processToStop) {
  if (!processToStop || processToStop.exitCode !== null || processToStop.signalCode !== null) return
  const exited = once(processToStop, 'exit')
  processToStop.kill('SIGTERM')
  const timer = setTimeout(() => processToStop.kill('SIGKILL'), 10_000)
  try { await exited } finally { clearTimeout(timer) }
}
async function install() {
  child = spawn(cli, ['plugin', '--profile', 'web', 'add', root], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', data => append('install', data))
  child.stderr.on('data', data => append('install', data))
  const timer = setTimeout(() => child.kill('SIGTERM'), 180_000)
  try {
    const [code, signal] = await once(child, 'exit')
    assert.equal(code, 0, `dsh plugin installation failed (exit ${code}, signal ${signal})`)
    // Never approve ignored dependency scripts implicitly in a verification job.
    assert.doesNotMatch(logs.install, /Ignored build scripts|pendingBuilds["']?\s*:\s*\[[^\]]*\S[^\]]*\]/i,
      'Installation has unapproved dependency builds; review and authorize them explicitly')
    result.pluginInstalled = true
  } finally { clearTimeout(timer) }
}
function readiness() {
  return new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => finish(new Error('DSH Web readiness timeout')), 120_000)
    const check = () => {
      const match = (logs.stdout + '\n' + logs.stderr).match(/dsh web:\s+(https?:\/\/\S+)/)
      if (match) finish(null, match[1])
    }
    const failed = error => finish(error)
    const exited = (code, signal) => finish(new Error(`DSH Web exited before readiness (${code}, ${signal})`))
    const finish = (error, value) => {
      clearTimeout(timer)
      child.stdout.off('data', check); child.stderr.off('data', check)
      child.off('error', failed); child.off('exit', exited)
      error ? reject(error) : resolveReady(value)
    }
    child.stdout.on('data', check); child.stderr.on('data', check)
    child.once('error', failed); child.once('exit', exited)
    check()
  })
}

try {
  await install()
  assert.equal(interrupted, false, 'Smoke check interrupted')
  child = spawn(cli, ['web', '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', data => append('stdout', data))
  child.stderr.on('data', data => append('stderr', data))
  const entry = new URL(await readiness())
  assert.equal(entry.hostname, '127.0.0.1', 'Smoke server must bind loopback')
  assert.ok(entry.searchParams.get('token'), 'Startup URL must contain a launch token')
  secrets.add(entry.searchParams.get('token'))
  const origin = entry.origin
  const auth = await fetch(entry, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
  assert.equal(auth.status, 303, 'Launch token must exchange for a 303 redirect')
  const cookies = auth.headers.getSetCookie().map(value => value.split(';', 1)[0])
  for (const cookie of cookies) {
    secrets.add(cookie)
    secrets.add(cookie.slice(cookie.indexOf('=') + 1))
  }
  assert.ok(cookies.length, 'Authentication must issue an owner cookie')
  const cookie = cookies.join('; ')
  await auth.body?.cancel()
  result.authenticationStatus = auth.status

  async function request(method, path, body, anonymous = false) {
    const response = await fetch(origin + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { origin, ...(!anonymous ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    result.endpoints.push({ method, path, anonymous, status: response.status })
    return response
  }
  async function json(method, path, body) {
    const response = await request(method, path, body)
    assert.equal(response.status, 200, `${method} ${path} must succeed`)
    assert.match(response.headers.get('content-type') || '', /application\/json/i)
    return response.json()
  }
  const shell = await request('GET', '/')
  assert.equal(shell.status, 200)
  const html = await shell.text()
  assert.ok(html.includes('__DSH_BOOT__'), 'Real dsh web must inject its boot payload')
  assert.ok(html.includes('@local/notify-desk'), 'Installed Relay must be in the real boot payload')
  result.bootInjected = true
  result.relayInBoot = true

  const sessionId = 'notify-desk-smoke-session'
  const statePath = `/plugin/notify-desk/state?session=${sessionId}`
  const state = await json('GET', statePath)
  try {
    const changed = await json('POST', '/plugin/notify-desk/state', {
      sessionId, notify: !state.notify, autoContinue: !state.autoContinue,
    })
    assert.equal(changed.notify, !state.notify)
    assert.equal(changed.autoContinue, !state.autoContinue)
    const saved = await json('GET', statePath)
    assert.equal(saved.notify, changed.notify)
    assert.equal(saved.autoContinue, changed.autoContinue)
  } finally {
    const restored = await json('POST', '/plugin/notify-desk/state', {
      sessionId, notify: state.notify, autoContinue: state.autoContinue,
    })
    assert.equal(restored.notify, state.notify)
    assert.equal(restored.autoContinue, state.autoContinue)
    result.stateRestored = true
  }

  const events = await request('GET', '/plugin/notify-desk/events')
  assert.equal(events.status, 200)
  assert.match(events.headers.get('content-type') || '', /^text\/event-stream/)
  const reader = events.body.getReader()
  try {
    let handshake = ''
    const decoder = new TextDecoder()
    while (!handshake.includes('\n\n')) {
      const chunk = await reader.read()
      assert.equal(chunk.done, false, 'SSE closed before retry handshake')
      handshake += decoder.decode(chunk.value, { stream: true })
      assert.ok(handshake.length <= 4096, 'SSE handshake is unexpectedly large')
    }
    assert.match(handshake, /^retry: \d+\n\n/)
    result.sseRetryHandshake = true
  } finally { await reader.cancel() }

  const autoPath = '/plugin/notify-desk/auto-compaction'
  const original = await json('GET', autoPath)
  assert.equal(original.available, true, 'Real default Web profile must expose the compaction backend')
  const settings = value => ({ enabled: value.enabled, unit: value.unit, interval: value.interval,
    scope: value.scope, provider: value.provider, model: value.model })
  try {
    const changed = await json('POST', autoPath, { ...settings(original), enabled: !original.enabled })
    assert.equal(changed.enabled, !original.enabled)
    const saved = await json('GET', autoPath)
    assert.equal(saved.enabled, !original.enabled)
    assert.equal(saved.available, true)
  } finally {
    const restored = await json('POST', autoPath, settings(original))
    assert.deepEqual(settings(restored), settings(original), 'Auto-compaction settings must be restored')
    result.autoCompactionRestored = true
  }
  for (const path of [autoPath + '/routes', '/plugin/notify-desk/native-retry', '/plugin/notify-desk/models-yaml']) {
    await json('GET', path)
  }
  for (const path of [statePath, '/plugin/notify-desk/events', autoPath, autoPath + '/routes',
    '/plugin/notify-desk/native-retry', '/plugin/notify-desk/models-yaml']) {
    const response = await request('GET', path, undefined, true)
    assert.ok([401, 403].includes(response.status), `Anonymous ${path} must be rejected`)
    await response.body?.cancel()
  }
  const wrongOrigin = await fetch(origin + autoPath, {
    headers: { cookie, origin: 'https://not-trusted.invalid' },
    redirect: 'manual', signal: AbortSignal.timeout(15_000),
  })
  result.endpoints.push({ method: 'GET', path: autoPath, wrongOrigin: true, status: wrongOrigin.status })
  assert.equal(wrongOrigin.status, 403, 'An authenticated request from an untrusted Origin must be rejected')
  await wrongOrigin.body?.cancel()
  // The service worker is deliberately anonymous and must remain usable before login.
  const workerPath = '/plugin/notify-desk/sw.js'
  const worker = await request('GET', workerPath, undefined, true)
  assert.equal(worker.status, 200)
  assert.match(worker.headers.get('content-type') || '', /javascript/i)
  assert.equal(await worker.text(), await readFile(join(root, 'sw.js'), 'utf8'))
  const head = await request('HEAD', workerPath, undefined, true)
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  const post = await request('POST', workerPath, undefined, true)
  assert.equal(post.status, 405)
  assert.match(post.headers.get('allow') || '', /GET/)
  assert.match(post.headers.get('allow') || '', /HEAD/)
  await post.body?.cancel()
  assert.equal(interrupted, false, 'Smoke check interrupted')
  result.passed = true
} catch (error) {
  result.error = scrub(error.stack || String(error))
  process.exitCode = 1
} finally {
  await stop(child)
  result.dshStopped = child ? { exitCode: child.exitCode, signal: child.signalCode } : null
  process.off('SIGINT', stopSignal); process.off('SIGTERM', stopSignal)
  try {
    await mkdir(artifacts, { recursive: true })
    const report = scrub(JSON.stringify(result, null, 2))
    await writeFile(join(artifacts, 'result.json'), report + '\n')
    for (const [channel, text] of Object.entries(logs)) await writeFile(join(artifacts, `${channel}.log`), scrub(text))
    console.log(report)
    console.log(`Redacted evidence: ${artifacts}`)
  } finally {
    // Clean only the exact mkdtemp profile home, even if evidence writing fails.
    assert.equal(await realpath(home), home, 'Temporary home must not resolve elsewhere')
    assert.equal(dirname(home), await realpath(tmpdir()), 'Temporary home must belong to the system temp directory')
    assert.ok(home.startsWith(join(await realpath(tmpdir()), 'notify-desk-web-smoke-')), 'Unexpected cleanup target')
    if (!artifacts.startsWith(home + '/')) await rm(home, { recursive: true })
  }
}
