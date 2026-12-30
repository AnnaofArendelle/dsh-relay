import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { analyze } from 'eslint-scope'
import { parse } from 'espree'
import { getChunks, getOriginalDoc } from '@codemirror/merge'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { editorState, summary } from './index.js'

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const globals = new Set([
  'window', 'document', 'navigator', 'history', 'fetch', 'Event', 'Node', 'EventSource',
  'Notification', 'AbortController', 'setTimeout', 'clearTimeout', 'Map', 'Set', 'Promise', 'Error',
  'JSON', 'String', 'Array', 'Number', 'Boolean', 'encodeURIComponent', 'decodeURIComponent', 'undefined',
])

function unbound(source) {
  const ast = parse(source, { ecmaVersion: 2024, range: true, loc: true, sourceType: 'script' })
  const scopes = analyze(ast, { ecmaVersion: 2024, sourceType: 'script' })
  return scopes.globalScope.through.filter(ref => !globals.has(ref.identifier.name))
    .map(ref => `${ref.identifier.name}:${ref.identifier.loc.start.line}`)
}

test('client has no unbound names, including conditional React render paths', () => {
  // A syntax check alone missed these crashes when opening the populated panel.
  assert.deepEqual(unbound(client), [])
  assert.deepEqual(unbound('function WebdavPanel() { return showSecrets ? acceptRestore : handlePull }'),
    ['showSecrets:1', 'acceptRestore:1', 'handlePull:1'])
})

test('real YAML parser and highlighter load for local and pulled drafts', () => {
  const value = 'providers:\n  custom:\n    active: true\n    limit: 10\n'
  const state = editorState({ value, readOnly: true })
  assert.equal(state.facet(EditorView.editable), false)
  assert.equal(state.readOnly, true)
  assert.match(ensureSyntaxTree(state, value.length, 300).toString(), /Key\(Literal\)/)
  assert.equal(getChunks(state), null)
  assert.equal(summary(state), null)
})

test('real merge extension preserves the original and recomputes decorations on edits', () => {
  const original = 'model: old\nshared: true\n'
  const value = 'model: new\nshared: true\n'
  const state = editorState({ original, value })
  assert.equal(state.facet(EditorView.editable), true)
  assert.equal(getOriginalDoc(state).toString(), original)
  assert.equal(getChunks(state).chunks.length, 1)
  assert.deepEqual(summary(state), { added: 1, removed: 1 })
  const edited = state.update({ changes: { from: 7, to: 10, insert: 'old' } }).state
  assert.equal(getOriginalDoc(edited).toString(), original)
  assert.equal(getChunks(edited).chunks.length, 0)
  assert.equal(edited.doc.toString(), original)
})
