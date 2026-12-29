import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

// Exercise the real shipped diff algorithm, extracted from the client bundle
// source between its marker comments (the client bundle has no exports).
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const block = source.slice(source.indexOf('/* yaml-diff:start */'), source.indexOf('/* yaml-diff:end */'))
if (!block.includes('function diffLines')) throw Error('diffLines block not found in client.js')
// The vm realm's object prototypes differ from this file's realm, which would
// fail deepStrictEqual on identical structures: normalize through JSON.
const rawDiffLines = vm.runInNewContext(`${block}\ndiffLines`, {}, { timeout: 5000 })
const diffLines = (before, after) => JSON.parse(JSON.stringify(rawDiffLines(before, after)))

test('identical documents produce no rows', () => {
  const result = diffLines('a\nb\nc', 'a\nb\nc')
  assert.equal(result.identical, true)
  assert.deepEqual(result.rows, [])
  assert.equal(result.added, 0)
  assert.equal(result.removed, 0)
})

test('pure insertion is reported as one added line between context', () => {
  const result = diffLines('a\nb', 'a\nc\nb')
  assert.equal(result.identical, false)
  assert.equal(result.added, 1)
  assert.equal(result.removed, 0)
  assert.deepEqual(result.rows, [
    { type: 'context', text: 'a' },
    { type: 'add', text: 'c' },
    { type: 'context', text: 'b' },
  ])
})

test('pure deletion is reported as one removed line', () => {
  const result = diffLines('a\nb\nc', 'a\nc')
  assert.equal(result.removed, 1)
  assert.equal(result.added, 0)
  assert.deepEqual(result.rows, [
    { type: 'context', text: 'a' },
    { type: 'del', text: 'b' },
    { type: 'context', text: 'c' },
  ])
})

test('a modified line is one removal plus one addition', () => {
  const result = diffLines('a: 1', 'a: 2')
  assert.equal(result.removed, 1)
  assert.equal(result.added, 1)
  assert.deepEqual(result.rows, [
    { type: 'del', text: 'a: 1' },
    { type: 'add', text: 'a: 2' },
  ])
})

test('a whole-document replacement marks every line and drops nothing', () => {
  const result = diffLines('old-1\nold-2', 'new-1\nnew-2\nnew-3')
  assert.equal(result.rows.filter(row => row.type === 'del').length, 2)
  assert.equal(result.rows.filter(row => row.type === 'add').length, 3)
  assert.equal(result.rows.every(row => row.type !== 'context'), true)
})

test('empty inputs diff against full content', () => {
  const added = diffLines('', 'a\nb')
  assert.equal(added.added, 2)
  assert.equal(added.removed, 0)
  const removed = diffLines('a\nb', '')
  assert.equal(removed.added, 0)
  assert.equal(removed.removed, 2)
})

test('trailing newlines are compared as final empty lines', () => {
  const result = diffLines('a\n', 'a\nb\n')
  assert.deepEqual(result.rows, [
    { type: 'context', text: 'a' },
    { type: 'add', text: 'b' },
  ])
})

test('interleaved changes keep context anchors on both sides', () => {
  const result = diffLines(
    'provider-a: keep\nprovider-b: remove-me\nshared: 1\nprovider-c: add-after\n',
    'provider-a: keep\nprovider-b: renamed\nshared: 1\nprovider-c: add-after\nnew: true\n',
  )
  assert.deepEqual(result.rows, [
    { type: 'context', text: 'provider-a: keep' },
    { type: 'del', text: 'provider-b: remove-me' },
    { type: 'add', text: 'provider-b: renamed' },
    { type: 'context', text: 'shared: 1' },
    { type: 'context', text: 'provider-c: add-after' },
    { type: 'add', text: 'new: true' },
  ])
})

test('documents too large for the exact table fall back to wholesale replacement', () => {
  const oldLines = Array.from({ length: 2100 }, (_, index) => `old ${index}`)
  const newLines = Array.from({ length: 2100 }, (_, index) => `new ${index}`)
  const result = diffLines(oldLines.join('\n'), newLines.join('\n'))
  assert.equal(result.rows.length, 4200)
  assert.equal(result.rows.filter(row => row.type === 'del').length, 2100)
  assert.equal(result.rows.filter(row => row.type === 'add').length, 2100)
})

test('whitespace-only differences still count as changes', () => {
  const result = diffLines('key: 1', 'key:  1')
  assert.equal(result.identical, false)
  assert.deepEqual(result.rows, [
    { type: 'del', text: 'key: 1' },
    { type: 'add', text: 'key:  1' },
  ])
})
