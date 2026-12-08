import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'

/** Prefer the plugin's dependencies, then libraries shipped with the running DSH. */
const anchors = [import.meta.url]
if (typeof process.env.DSH_INSTALL_DIR === 'string' && isAbsolute(process.env.DSH_INSTALL_DIR)) {
  anchors.push(`${process.env.DSH_INSTALL_DIR}/package.json`)
}
if (typeof process.argv[1] === 'string' && isAbsolute(process.argv[1])) anchors.push(process.argv[1])

export function shipped(name) {
  for (const anchor of anchors) {
    try { return createRequire(anchor)(name) } catch { /* Try the next actual runtime anchor. */ }
  }
  throw new Error(`notify-desk: the running DSH does not supply the required schema library ${name}`)
}

export const schemastery = shipped('@deepseek-ai/schemastery')
export const zod = shipped('zod').z
