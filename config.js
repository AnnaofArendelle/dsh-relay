import { schemastery as z } from './runtime-schema.js'

/** Existing notification preferences plus volatile threshold-based compaction controls. */
export const Config = z.object({
  notifyByDefault: z.boolean().default(true),
  autoContinueByDefault: z.boolean().default(false),
  maxAutoRetries: z.number().step(1).min(0).default(5),
  autoRetryTimeoutMinutes: z.number().min(1).default(20),
  autoRetryDelayMs: z.number().step(1).min(0).default(1500),
  autoCompactionEnabled: z.boolean().default(false).volatile(),
  autoCompactionUnit: z.union([z.const('steps'), z.const('turns')]).default('steps').volatile(),
  autoCompactionInterval: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(20).volatile(),
  autoCompactionScope: z.union([z.const('global'), z.const('provider'), z.const('model')]).default('global').volatile(),
  autoCompactionProvider: z.string().default('').volatile(),
  autoCompactionModel: z.string().default('').volatile(),
  webdavUrl: z.string().default('').volatile(),
  webdavUsername: z.string().default('').volatile(),
  webdavDirectory: z.string().default('').volatile(),
  webdavFilename: z.string().default('dsh-models.yaml').volatile(),
  webdavLastBackup: z.string().default('').volatile(),
  webdavLastBackupAt: z.string().default('').volatile(),
  webdavLastRestoreAt: z.string().default('').volatile(),
})
