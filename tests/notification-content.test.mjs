import assert from 'node:assert/strict'
import test from 'node:test'
import { notificationText, resultPreview, questionPreview, PREVIEW_LIMIT } from '../notification-content.js'

const assistant = (turn, content, interrupted = false) => ({ type: 'assistant/message', data: { turn, message: { content }, interrupted } })
const text = value => ({ type: 'text', text: value })
const log = events => ({ seq: events.length, eventAt: seq => events[seq] })

test('final preview reads latest current-turn reply and excludes reasoning', () => {
  const session = log([
    { type: 'turn/start', data: { turn: 1 } },
    assistant(1, [text('Previous answer')]),
    { type: 'turn/end', data: { turn: 1 } },
    { type: 'turn/start', data: { turn: 2 } },
    assistant(2, [text('Intermediate commentary')]),
    assistant(2, [{ type: 'reasoning', text: 'Private thought' }, text('**Build passed**\n\nAll checks succeeded.')]),
    { type: 'turn/end', data: { turn: 2 } },
  ])
  assert.equal(resultPreview(session, 2), 'Build passed\n\nAll checks succeeded.')
})

test('no final text does not leak prior turn or earlier tool commentary', () => {
  const start = { type: 'turn/start', data: { turn: 2 } }
  assert.equal(resultPreview(log([assistant(1, [text('Stale answer')]), start]), 2), '')
  for (const last of [
    assistant(2, [text('Running command'), { type: 'tool-call', arguments: 'secret' }]),
    assistant(2, [text('Partial answer')], true),
    assistant(2, [{ type: 'reasoning', text: 'Secret thought' }]),
  ]) assert.equal(resultPreview(log([start, assistant(2, [text('Old commentary')]), last]), 2), '')
})

test('batch watermark prevents reading a later assistant from the same committed batch', () => {
  const session = log([assistant(1, [text('First')]), { type: 'turn/end', data: { turn: 1 } }, assistant(2, [text('Future')])])
  session.currentBatchPublication = { seq: 1 }
  assert.equal(resultPreview(session, 1), 'First')
})

test('plain text preserves useful code and strips Markdown destinations', () => {
  assert.equal(notificationText('# Result\n\n**Done**: [report](https://example.com/private)\n```sh\nnpm test\n```'), 'Result\n\nDone: report\n\nnpm test')
  assert.equal(notificationText(undefined), '')
})

test('preview is Unicode-safe and bounded', () => {
  const preview = notificationText('😀'.repeat(1400))
  assert.equal(Array.from(preview).length, PREVIEW_LIMIT)
  assert.equal(preview.endsWith('…'), true)
  assert.equal(preview.includes('\ufffd'), false)
})

test('recognizable credential formats are redacted before notification transport', () => {
  const github = 'ghp_' + 'a'.repeat(36)
  const api = 'sk-' + 'b'.repeat(24)
  const body = notificationText(`${github}\n${api}\nBearer ${'c'.repeat(30)}\n-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----`)
  assert.equal(body.includes(github), false)
  assert.equal(body.includes(api), false)
  assert.equal(body.includes('secret'), false)
  assert.equal((body.match(/\[redacted\]/g) ?? []).length, 4)
})

test('question preview includes prompts/options, never details or submitted answers', () => {
  const preview = questionPreview([{ header: 'Choose', question: 'Deploy where?', detail: 'PRIVATE command', options: [{ label: 'Staging', description: 'private credential' }, { label: 'Production' }], custom: 'submitted secret', answers: ['secret'] }])
  assert.equal(preview, 'Choose: Deploy where?\nStaging / Production')
  assert.equal(questionPreview(null), '')
})
