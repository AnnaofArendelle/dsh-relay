import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

// Materialize the actual package-local chunk and exercise CodeMirror's real
// document state, not a stand-in renderer or a separate diff implementation.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const chunk = readFileSync(new URL('../client.yaml.js', import.meta.url), 'utf8')
let registration
vm.runInNewContext(chunk, { window: { __ModuleLoader__: { load(entry) { registration = entry } } } }, { timeout: 5000 })
const editor = registration.factory()
const helpers = source.slice(source.indexOf('    function editorSession('), source.indexOf('    async function readModels('))
const { editorSession, yamlPayload } = vm.runInNewContext(`${helpers}\n({editorSession, yamlPayload})`)

test('client requests its own lazy highlighted editor without adoption handlers', () => {
  assert.equal(registration.id, '@local/notify-desk')
  assert.equal(registration.chunk, 'client.yaml.js')
  assert.ok(source.includes(`require.async('./${registration.chunk}')`))
  assert.equal(typeof editor.mount, 'function')
  assert.doesNotMatch(source, /acceptRestore|discardRestore|restoreDiff|diffAccept|restoreAccepted/)
  assert.match(source, /onPull: handlePull/)
  assert.match(source, /body: JSON.stringify\(yamlPayload\(draft\)\)/)
})

for (const [name, original, value, added, removed] of [
  ['identical', 'a\nb\nc', 'a\nb\nc', 0, 0],
  ['insertion', 'a\nb', 'a\nc\nb', 1, 0],
  ['deletion', 'a\nb\nc', 'a\nc', 0, 1],
  ['edited property', 'a: 1', 'a: 2', 1, 1],
  ['wholesale replacement', 'old-1\nold-2', 'new-1\nnew-2\nnew-3', 3, 2],
  ['trailing newline', 'a\n', 'a\nb\n', 1, 0],
  ['whitespace', 'key: 1', 'key:  1', 1, 1],
  ['Windows line endings', 'a\r\nb\r\n', 'a\nb\n', 0, 0],
  ['separate changes', 'provider-a: keep\nprovider-b: remove-me\nshared: 1\nprovider-c: add-after\n',
    'provider-a: keep\nprovider-b: renamed\nshared: 1\nprovider-c: add-after\nnew: true\n', 2, 1],
]) {
  test(`editor diff: ${name}`, () => {
    const state = editor.editorState({ original, value })
    assert.deepEqual({ ...editor.summary(state) }, { added, removed })
    assert.equal(state.doc.toString(), value)
  })
}

test('inline edits update the diff without placing old lines or markers in the applied YAML', () => {
  const original = 'model: old\nlimit: 10\n'
  const draft = { document: 'model: new\nlimit: 10\n', withKeys: true, previous: { document: original } }
  const state = editor.editorState(editorSession(editor, draft, true))
  const edited = state.update({ changes: { from: 7, to: 10, insert: 'custom' } }).state
  assert.deepEqual({ ...editor.summary(edited) }, { added: 1, removed: 1 })
  const payload = yamlPayload({ ...draft, document: edited.doc.toString() })
  assert.deepEqual({ ...payload }, { document: 'model: custom\nlimit: 10\n', mode: 'merge', includeCredentials: true })
  const restored = edited.update({ changes: { from: 7, to: 13, insert: 'old' } }).state
  assert.deepEqual({ ...editor.summary(restored) }, { added: 0, removed: 0 })
  assert.equal(draft.previous.document, original)
})

test('masked diff hides keys on both sides but direct Apply sends the exact backup', () => {
  const draft = {
    document: 'entries:\n  - config: { "apiKey": "new-test-key", apiKeyEnv: KEY, value: 2 }\n', withKeys: true,
    previous: { document: 'entries:\n  - config:\n      apiKey: |-\n        old-test-key\n      apiKeyEnv: KEY\n      value: 1\n' },
  }
  const preview = editorSession(editor, draft, false)
  assert.doesNotMatch(preview.value + preview.original, /test-key/)
  assert.match(preview.value, /apiKeyEnv: KEY/)
  const state = editor.editorState({ ...preview, readOnly: true })
  assert.equal(state.readOnly, true)
  assert.deepEqual({ ...editor.summary(state) }, { added: 1, removed: 1 })
  assert.equal(yamlPayload(draft).document, draft.document)
  assert.equal(yamlPayload(draft).includeCredentials, true)
  assert.equal(editorSession(editor, draft, true).value, draft.document)
})

test('masked key-only change does not turn a restore into a no-op', () => {
  const draft = { previous: { document: 'apiKeyEnv: KEY\n' }, document: 'apiKeyEnv: KEY\napiKey: changed\n', withKeys: true }
  const masked = editorSession(editor, draft, false)
  assert.equal(masked.value, masked.original)
  assert.equal(yamlPayload(draft).document, draft.document)
  assert.equal(yamlPayload(draft).includeCredentials, true)
})

test('masked view rejects invalid documents and aliases instead of falling back to plaintext', () => {
  for (const text of ['apiKey: [invalid', 'apiKey: one\napiKey: two', 'apiKey: &key abc\ncopy: *key']) {
    assert.throws(() => editor.withoutKeys(text))
  }
})

test('large changes keep the complete editable document, even with a bounded diff', () => {
  const lines = prefix => Array.from({ length: 2500 }, (_, i) => `${prefix}: ${i}`).join('\n')
  const value = lines('new')
  const state = editor.editorState({ original: lines('old'), value })
  assert.equal(state.doc.toString(), value)
  assert.ok(editor.summary(state).added > 0)
})
