// The only editable document is the draft. CodeMirror renders deleted lines as
// non-editable decorations, not as characters that can leak into Apply or undo.
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { yaml } from '@codemirror/lang-yaml'
import { getChunks, getOriginalDoc, unifiedMergeView } from '@codemirror/merge'
import { tags } from '@lezer/highlight'
import { parse, stringify } from 'yaml'

const syntax = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--dsw-alias-brand-primary)', fontWeight: '600' },
  { tag: [tags.number, tags.bool, tags.null, tags.keyword], color: 'var(--dsw-alias-state-warn-primary)' },
  { tag: [tags.string, tags.content], color: 'var(--dsw-alias-label-primary)' },
  { tag: [tags.punctuation, tags.meta], color: 'var(--dsw-alias-label-secondary)' },
  { tag: tags.comment, color: 'var(--dsw-alias-label-secondary)', fontStyle: 'italic' },
])

// Mask both sides of a comparison before creating any editor state (including
// its undo history). Do not try to match arbitrary YAML with a line regexp.
export function withoutKeys(text) {
  if (!text) return ''
  const value = parse(text, { logLevel: 'error', prettyErrors: false, maxAliasCount: 0 })
  const pending = [value]
  while (pending.length) {
    const item = pending.pop()
    if (item === null || typeof item !== 'object') continue
    if (Object.hasOwn(item, 'apiKey')) delete item.apiKey
    for (const child of Object.values(item)) pending.push(child)
  }
  return stringify(value, { lineWidth: 120 })
}

const access = new Compartment()
const accessMode = readOnly => [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]

export function editorState({ value, original = null, readOnly = false, label = 'YAML', onChange }) {
  return EditorState.create({
    doc: value,
    extensions: [
      yaml(), syntaxHighlighting(syntax), lineNumbers(), history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      access.of(accessMode(readOnly)),
      EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
      original === null ? [] : unifiedMergeView({
        original, mergeControls: false, gutter: false, allowInlineDiffs: false,
        diffConfig: { scanLimit: 500, timeout: 80 },
      }),
      EditorView.updateListener.of(update => {
        if (update.docChanged) onChange?.(update.state.doc.toString(), summary(update.state))
      }),
    ],
  })
}

function lineCount(doc, from, to) {
  if (from === to) return 0
  return doc.lineAt(to - 1).number - doc.lineAt(from).number + 1
}

export function summary(state) {
  const diff = getChunks(state)
  if (!diff) return null
  const original = getOriginalDoc(state)
  let added = 0, removed = 0
  for (const chunk of diff.chunks) {
    added += lineCount(state.doc, chunk.fromB, chunk.toB)
    removed += lineCount(original, chunk.fromA, chunk.toA)
  }
  return { added, removed }
}

export function mount(parent, options) {
  const state = editorState(options)
  const first = getChunks(state)?.chunks[0]
  const view = new EditorView({ state, parent, scrollTo: first
    ? EditorView.scrollIntoView(Math.min(first.fromB, state.doc.length), { y: 'center' }) : undefined })
  return {
    counts: summary(state),
    setReadOnly(value) {
      if (value !== view.state.readOnly) view.dispatch({ effects: access.reconfigure(accessMode(value)) })
    },
    destroy() { view.destroy() },
  }
}
