/**
 * Client half of the notify-desk bundle.
 *
 * Two rows below Model and Effort in the composer model menu open a settings
 * pane each: "Notify when done" (on by default) and "Auto-retry on error" (off
 * until enabled). Each pane shows one switch and the feature description, the
 * same interaction the Agent Teams settings use. A frame-wide null renderer
 * owns the authenticated SSE connection and raises a browser Notification for
 * each final Host outcome, falling back to an in-page notice.
 */

window.__ModuleLoader__.load({
  id: '@local/notify-desk',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement

    /** Client locale namespace owned by this bundle. */
    const NS = 'notifyDesk'
    /** Authenticated Host route holding the two Session toggles. */
    const STATE_URL = '/plugin/notify-desk/state'
    /** Provider-scoped YAML view used by the Models page. */
    const MODELS_YAML_URL = '/plugin/notify-desk/models-yaml'
    /** Owner routes proxying the user's own WebDAV server for YAML backups. */
    const WEBDAV_SETTINGS_URL = '/plugin/notify-desk/webdav/settings'
    const WEBDAV_CREDENTIAL_URL = '/plugin/notify-desk/webdav/credential'
    const WEBDAV_BACKUP_URL = '/plugin/notify-desk/webdav/backup'
    const WEBDAV_RESTORE_URL = '/plugin/notify-desk/webdav/restore'
    /** Authenticated Host SSE route carrying final outcomes. */
    const EVENTS_URL = '/plugin/notify-desk/events'
    /** Root-menu pane key for the notification settings. */
    const PANE_NOTIFY = 'notify-desk.notify'
    /** Root-menu pane key for the continuation settings. */
    const PANE_RETRY = 'notify-desk.retry'
    /** Shared defaults; the Host owns the durable copy. */
    const DEFAULTS = { notify: true, autoContinue: false, limits: null }

    const en = {
      'auto.title': 'Scheduled context compaction',
      'auto.description': 'At the step or turn limit, DSH compacts history inside the current Agent run and naturally continues with the summary. It does not cancel the turn or send a follow-up message. The schedule applies globally, to one provider, or to one exact provider/model. Other routes retain pressure-based compaction. Counters reset only after a successful summary; a failed or unsafe compaction keeps the existing history and lets the run continue.',
      'auto.enable': 'Enable scheduled compaction',
      'auto.unit': 'Count by',
      'auto.steps': 'Steps',
      'auto.turns': 'Turns',
      'auto.interval': 'Compact every',
      'auto.scope': 'Apply to',
      'auto.global': 'All providers and models',
      'auto.provider': 'One provider',
      'auto.model': 'One provider and model',
      'auto.chooseProvider': 'Choose provider',
      'auto.chooseModel': 'Choose model',
      'auto.routeHelp': 'No configured model routes are available. Check the Models page configuration.',
      'auto.save': 'Save schedule',
      'auto.loading': 'Loading schedule…',
      'auto.saved': 'Schedule saved.',
      'auto.unavailable': 'The DSH compaction backend is unavailable.',
      'auto.failed': 'Could not load or save the schedule.',
      'auto.countSteps': '{count} steps',
      'auto.stats.title': 'Compaction statistics',
      'auto.stats.sinceSteps': 'Steps since compaction',
      'auto.stats.sinceTurns': 'Turns since compaction',
      'auto.stats.total': 'Successful compactions',
      'auto.stats.failure': 'Last automatic compaction failed',
      'auto.stats.failureValue': 'Yes',
      'notify.title.compaction-completed': 'DSH context compacted',
      'notify.body.compaction-completed': '{detail}',
      'notify.title.compaction-failed': 'DSH compaction failed',
      'notify.body.compaction-failed': '{detail}',
      'native.title': 'Model request retries',
      'native.description': 'Change DSH’s native request retry count for the selected provider. This is separate from the chat Auto-retry on error switch. Values are saved to this profile and survive restart; existing requests may keep their captured policy.',
      'native.provider': 'Model provider',
      'native.count': 'Retry count',
      'native.finite': 'Limited',
      'native.unlimited': 'Unlimited',
      'native.warning': 'Unlimited uses DSH always mode: every model request error, including invalid credentials or exhausted quota, may retry until success or Stop. Each request can incur charges.',
      'native.help': 'Retries are additional attempts after the initial request. Finite mode retains eligible error codes and backoff. Existing chat auto-continuation settings are unchanged.',
      'native.save': 'Save',
      'native.loading': 'Loading retry settings…',
      'native.saving': 'Saving…',
      'native.saved': 'Saved. Applies to later model requests.',
      'native.invalid': 'Enter a whole number from 1 to 9,007,199,254,740,991, or select Unlimited.',
      'native.empty': 'No supported provider configurations are available. Supports DeepSeek API key, DeepSeek account and pi-ai providers.',
      'native.executor': 'The DSH request retry executor is not enabled. Enable it before changing retries.',
      'native.failed': 'Could not load or save retry settings. Check the Host configuration and retry.',
      'native.retry': 'Reload settings',


      'my.mode': 'YAML mode',
      'my.description': 'Show every configured model provider as one YAML block: copy it, paste it, edit it, and apply. Applying writes credentials first, then configuration; the form above refreshes from the saved profile.',
      'my.showSecrets': 'Show keys in plaintext',
      'my.hidden': 'Keys are hidden. Turn on “Show keys in plaintext” to edit the YAML or inspect keys. Hiding them does not remove them from your draft.',
      'my.apply': 'Apply YAML',
      'my.reload': 'Reload',
      'my.applied': 'Applied {applied} entries and {credentials} credentials.',
      'my.refreshFailed': 'YAML was applied, but refreshing failed. Click Reload, not Apply YAML.',
      'webdav.staged': 'WebDAV draft loaded. Review the changes in the editor, then click Apply YAML.',
      'my.partial': 'Applied {applied} entries, {credentials} credentials; failed: {detail}.',
      'my.loading': 'Reading provider configuration…',
      'my.empty': 'No model provider configuration is addressable in this profile.',
      'my.failed': 'YAML operation failed: {message}',
      'webdav.title': 'WebDAV backup',
      'webdav.description': 'Back up the generated YAML — always including plaintext API keys — to your own WebDAV server, or pull it back. The “Show keys in plaintext” switch only controls whether the editor displays the keys; it never changes what is uploaded. Pulled text is only staged in the editor — review it, then click Apply YAML.',
      'webdav.url': 'Server address (https)',
      'webdav.username': 'User name',
      'webdav.password': 'Password (stored securely; leave blank to keep the saved one)',
      'webdav.credentialStored': 'A password is stored.',
      'webdav.credentialEmpty': 'No password stored.',
      'webdav.directory': 'Folder on the server (optional)',
      'webdav.filename': 'File name ({timestamp} = snapshot time)',
      'webdav.save': 'Save settings',
      'webdav.saved': 'WebDAV settings saved.',
      'webdav.backup': 'Back up to WebDAV',
      'webdav.warning': 'Backups always include plaintext API keys; they will be stored on the WebDAV server.',
      'webdav.backupConfirm': 'Upload the configuration with plaintext API keys to the WebDAV server?',
      'webdav.backupDone': 'Backed up {bytes} bytes to {path}.',
      'webdav.backupVerified': 'The upload response was interrupted, but a download confirmed the remote file is identical. Backup confirmed: {bytes} bytes to {path}.',
      'webdav.restore': 'Pull from WebDAV',
      'webdav.needUrl': 'Fill in the WebDAV server address first.',
      'my.unmatched': 'no matching provider',
      'my.editor': 'Model configuration YAML',
      'my.revealFailed': 'Could not load the original keys for comparison. Your draft is unchanged.',
      'my.editorError': 'The highlighting editor could not load. Your draft is unchanged. Reload to try again.',
      'my.invalidPreview': 'Cannot safely preview this YAML with keys hidden. Check the syntax and remove aliases. Your draft was not overwritten.',
      'my.hiddenDraft': 'Draft hidden. Show keys again to correct the YAML syntax or remove aliases, or reload to discard your edits.',
      'webdav.pulling': 'Pulling from WebDAV…',
      'webdav.backingUp': 'Backing up to WebDAV…',
      'webdav.diffSummary': 'WebDAV draft · +{added} / −{removed} lines',
      'webdav.diffDiscard': 'Undo pull',
      'webdav.mergeNote': 'Red lines are absent from the draft. Apply YAML merges it into the profile, keeping omitted object fields.',
      'webdav.hiddenKeys': 'Keys are hidden. Apply YAML includes the backup’s keys. Turn on plaintext to review or edit them.',
      'webdav.noVisibleDiff': 'No visible differences. Hidden keys may still differ.',
      'webdav.restoreIdentical': 'The backup matches the editor. Nothing was changed.',
      'webdav.restoreDiscarded': 'Pull undone. Your previous draft is back.',
      'webdav.lastBackup': 'Last backup: {filename} · {time}',
      'webdav.lastRestore': 'Last pull: {time}',
      'webdav.failed': 'WebDAV operation failed: {message}',

      'system.insecure': 'A trusted HTTPS connection is required. Resolve certificate warnings before installing or enabling system notifications.',
      'system.limit': 'Keep a DSH page or app open and connected for task notifications. Android may suspend background apps; closing the app stops delivery. Installation does not enable Web Push.',
      'system.stream.connecting': 'Automatic notifications: connecting…',
      'system.stream.connected': 'Automatic notifications: connected',
      'system.stream.reconnecting': 'Automatic notifications: connection lost, reconnecting…',
      'system.allow': 'Allow system notifications',
      'system.allowed': 'System notifications allowed',
      'system.denied': 'Notifications blocked — change site settings',
      'system.unsupported': 'This browser does not support system notifications.',
      'system.test': 'Send test notification',
      'system.testTitle': 'DSH notifications are ready',
      'system.testBody': 'This is a test notification from DeepSeek Harness.',
      'system.testSent': 'Test notification sent. Check your system notification center.',
      'system.failure': 'Could not complete the action: {message}',

      'notify.label': 'Notify when done',
      'notify.description': 'Send a browser notification when this Session finishes, fails, is stopped, or waits for your input. Shows the final reply or the question waiting for your answer. Previews may appear on the lock screen. Each Session has its own switch and starts on; keep this page open and allow browser notifications.',
      'retry.label': 'Auto-retry on error',
      'retry.description': 'When a turn ends in an error or interruption, add one follow-up turn so the task continues instead of idling. It stops on completion, a blocked turn, a manual stop, {retries} retries, or {minutes} minutes.',
      'state.on': 'On',
      'state.off': 'Off',
      'permission.pending': 'Click Allow system notifications to grant this browser permission.',
      'permission.blocked': 'Browser notifications are blocked for this site. An in-page notice still appears; allow notifications in the site settings to use system notifications.',
      'sessionFallback': 'A Session',
      'error.blocked': 'Browser notifications are blocked. Allow notifications for this site in the browser settings.',
      'error.save': 'Could not save the setting: {message}',
      'notify.title.input-required': 'DSH needs your input',
      'notify.body.input-required': '{title} has a question for you. Open DSH to respond.',
      'notify.title.completed': 'DSH task finished',
      'notify.title.failed': 'DSH task failed',
      'notify.title.stopped': 'DSH task stopped',
      'notify.title.blocked': 'DSH is waiting',
      'notify.title.retry-stopped': 'DSH auto-retry stopped',
      'notify.body.completed': '{title} finished.',
      'notify.body.failed': '{title}: {detail}',
      'notify.body.stopped': '{title} was stopped.',
      'notify.body.blocked': '{title} is waiting for your input.',
      'notify.body.retry-stopped': '{title}: {detail}',
    }

    const zh = {
      'auto.title': '按步数自动压缩上下文',
      'auto.description': '达到步数或轮数限制时，DSH 会在当前 Agent 运行中压缩历史，并使用摘要自然继续；不会取消当前轮次，也不会发送插件续跑消息。计划可应用于全局、单个服务商或精确的服务商/模型，其他路由保留压力压缩。只有成功生成摘要后计数才清零；压缩失败或没有安全选区时保留原历史并继续运行。',
      'auto.enable': '启用定量自动压缩',
      'auto.unit': '计数单位',
      'auto.steps': '步',
      'auto.turns': '轮',
      'auto.interval': '每达到多少',
      'auto.scope': '应用范围',
      'auto.global': '全局（所有服务商与模型）',
      'auto.provider': '指定服务商',
      'auto.model': '指定服务商和模型',
      'auto.chooseProvider': '选择服务商',
      'auto.chooseModel': '选择模型',
      'auto.routeHelp': '没有可用的模型路由，请检查“设置 → 模型”中的配置。',
      'auto.save': '保存设置',
      'auto.loading': '正在读取设置…',
      'auto.saved': '设置已保存。',
      'auto.unavailable': 'DSH 上下文压缩后端不可用。',
      'auto.failed': '无法加载或保存自动压缩设置。',
      'auto.countSteps': '{count}步',
      'auto.stats.title': '压缩统计',
      'auto.stats.sinceSteps': '上次压缩后的步数',
      'auto.stats.sinceTurns': '上次压缩后的轮数',
      'auto.stats.total': '成功压缩次数',
      'auto.stats.failure': '上次自动压缩失败',
      'auto.stats.failureValue': '是',
      'notify.title.compaction-completed': 'DSH 上下文已压缩',
      'notify.body.compaction-completed': '{detail}',
      'notify.title.compaction-failed': 'DSH 上下文压缩失败',
      'notify.body.compaction-failed': '{detail}',
      'native.title': '模型请求重试次数',
      'native.description': '修改所选服务商的 DSH 内置请求重试次数，与聊天里的“报错自动重试”开关相互独立。设置保存到当前 profile，重启后保留；已发起的请求可能仍使用原策略。',
      'native.provider': '模型服务商',
      'native.count': '重试次数',
      'native.finite': '有限次数',
      'native.unlimited': '无限',
      'native.warning': '无限采用 DSH 的 always 模式：包括密钥错误、额度不足在内的所有模型请求错误，都可能持续重试直到成功或手动停止。重复请求可能产生费用。',
      'native.help': '次数指首次请求失败后的额外尝试次数。有限模式保留可重试错误类型和退避间隔。聊天中的自动继续设置保持不变。',
      'native.save': '保存',
      'native.loading': '正在加载重试设置…',
      'native.saving': '正在保存…',
      'native.saved': '已保存，将用于后续模型请求。',
      'native.invalid': '请输入 1 至 9,007,199,254,740,991 的整数，或选择“无限”。',
      'native.empty': '没有可修改的服务商配置。支持 DeepSeek API key、DeepSeek 账号及 pi-ai 服务商。',
      'native.executor': 'DSH 请求重试执行器未启用，请先启用后再修改次数。',
      'native.failed': '无法加载或保存重试设置，请检查 Host 配置后重试。',
      'native.retry': '重新加载设置',


      'my.mode': 'YAML 模式',
      'my.description': '把所有已配置的模型提供商显示为一段 YAML：可整段复制、粘贴、编辑并应用。应用时先写凭据再写配置，上方表单随后从已保存的 profile 刷新。',
      'my.showSecrets': '明文显示密钥',
      'my.hidden': '密钥已隐藏。打开「明文显示密钥」即可编辑 YAML 或查看密钥。隐藏不会移除草稿中的密钥。',
      'my.apply': '应用 YAML',
      'my.reload': '重新读取',
      'my.applied': '已应用 {applied} 个条目、{credentials} 项凭据。',
      'my.refreshFailed': 'YAML 已应用，但刷新失败。请点「重新读取」，无需再次应用。',
      'webdav.staged': '已拉取 WebDAV 草稿。核对编辑器内的高亮变更后，点击「应用 YAML」。',
      'my.partial': '已应用 {applied} 个条目、{credentials} 项凭据；失败：{detail}。',
      'my.loading': '正在读取提供商配置…',
      'my.empty': '当前 profile 没有可编辑的模型提供商配置。',
      'my.failed': 'YAML 操作失败：{message}',
      'webdav.title': 'WebDAV 备份',
      'webdav.description': '把生成的 YAML（始终包含明文 API 密钥）备份到自己的 WebDAV 服务器，或从服务器拉取。“明文显示密钥”开关只切换编辑器里是否显示密钥，不影响上传内容。拉取的内容只填入编辑框——请审阅后再点“应用 YAML”。',
      'webdav.url': '服务器地址（https）',
      'webdav.username': '用户名',
      'webdav.password': '密码（安全保存；留空则保留已存密码）',
      'webdav.credentialStored': '已保存密码。',
      'webdav.credentialEmpty': '未保存密码。',
      'webdav.directory': '服务器上的文件夹（可选）',
      'webdav.filename': '文件名（{timestamp} = 快照时间）',
      'webdav.save': '保存设置',
      'webdav.saved': 'WebDAV 设置已保存。',
      'webdav.backup': '备份到 WebDAV',
      'webdav.warning': '备份始终包含明文 API 密钥，将存储到 WebDAV 服务器。',
      'webdav.backupConfirm': '把包含明文 API 密钥的配置上传到 WebDAV 服务器？',
      'webdav.backupDone': '已备份 {bytes} 字节到 {path}。',
      'webdav.backupVerified': '上传响应中断，但已下载核对远端文件，内容完全一致。备份确认成功：{bytes} 字节，{path}。',
      'webdav.restore': '从 WebDAV 拉取',
      'webdav.needUrl': '请先填写 WebDAV 服务器地址。',
      'my.unmatched': '没有匹配的服务商',
      'my.editor': '模型配置 YAML',
      'my.revealFailed': '无法读取原配置中的密钥进行对比，草稿未更改。',
      'my.editorError': '高亮编辑器加载失败，草稿未更改。请重新读取或刷新页面。',
      'my.invalidPreview': '这份 YAML 无法安全隐藏密钥，请检查语法并移除别名。原草稿未被覆盖。',
      'my.hiddenDraft': '已隐藏草稿。可重新打开「明文显示密钥」修正语法或移除别名，也可重新读取并放弃修改。',
      'webdav.pulling': '正在从 WebDAV 拉取…',
      'webdav.backingUp': '正在备份到 WebDAV…',
      'webdav.diffSummary': 'WebDAV 草稿 · 新增 {added} 行，删除 {removed} 行',
      'webdav.diffDiscard': '撤销拉取',
      'webdav.mergeNote': '红色行表示草稿中没有这些内容。「应用 YAML」按合并方式写入，未列出的对象字段会保留。',
      'webdav.hiddenKeys': '密钥已隐藏，应用时会一并写入备份中的密钥。打开「明文显示密钥」即可核对或编辑。',
      'webdav.noVisibleDiff': '可见内容一致，隐藏的密钥仍可能不同。',
      'webdav.restoreIdentical': '备份与当前编辑器内容一致，未做更改。',
      'webdav.restoreDiscarded': '已撤销拉取，恢复了原来的草稿。',
      'webdav.lastBackup': '最近备份：{filename} · {time}',
      'webdav.lastRestore': '最近拉取：{time}',
      'webdav.failed': 'WebDAV 操作失败：{message}',

      'system.insecure': '需要受信任的 HTTPS 连接。请先解决证书警告，再安装应用或启用系统通知。',
      'system.limit': '任务通知需要保持 DSH 页面或应用打开并连接。Android 可能暂停后台应用；关闭应用后停止投递。安装应用不会自动启用 Web Push。',
      'system.stream.connecting': '自动通知：正在连接…',
      'system.stream.connected': '自动通知：已连接',
      'system.stream.reconnecting': '自动通知：连接断开，正在重连…',
      'system.allow': '允许系统通知',
      'system.allowed': '系统通知已授权',
      'system.denied': '通知被阻止，请修改站点设置',
      'system.unsupported': '此浏览器不支持系统通知。',
      'system.test': '发送测试通知',
      'system.testTitle': 'DSH 通知已就绪',
      'system.testBody': '这是一条来自 DeepSeek Harness 的测试通知。',
      'system.testSent': '测试通知已发送，请查看系统通知栏或通知中心。',
      'system.failure': '操作未完成：{message}',

      'notify.label': '完成后通知',
      'notify.description': '本会话完成、失败、被停止或等待输入时发送浏览器通知。通知显示最终回复或待回答的问题，内容可能显示在锁屏上。每个会话各自开关，默认开启；需要保持页面打开并允许浏览器通知权限。',
      'retry.label': '报错自动重试',
      'retry.description': '回合因报错或中断结束时自动追加一轮继续任务，而不是待机等待输入。任务完成、等待输入、手动停止、达到 {retries} 次重试或 {minutes} 分钟后停止。',
      'state.on': '开启',
      'state.off': '关闭',
      'permission.pending': '点击“允许系统通知”，由你手动授权当前浏览器。',
      'permission.blocked': '浏览器已阻止本站点通知。页面内仍会显示提示条；如需系统通知，请在站点设置中允许通知。',
      'sessionFallback': '一个会话',
      'error.blocked': '浏览器通知已被阻止，请在浏览器的站点设置中允许通知。',
      'error.save': '无法保存设置：{message}',
      'notify.title.input-required': 'DSH 需要你的输入',
      'notify.body.input-required': '{title} 有问题等待你回答，点击返回 DSH。',
      'notify.title.completed': 'DSH 任务完成',
      'notify.title.failed': 'DSH 任务失败',
      'notify.title.stopped': 'DSH 任务已停止',
      'notify.title.blocked': 'DSH 等待输入',
      'notify.title.retry-stopped': 'DSH 自动重试已停止',
      'notify.body.completed': '{title} 已完成。',
      'notify.body.failed': '{title}：{detail}',
      'notify.body.stopped': '{title} 已停止。',
      'notify.body.blocked': '{title} 正在等待你的操作。',
      'notify.body.retry-stopped': '{title}：{detail}',
    }

    /** Last known preference per Session id, shared by rows and panes. */
    const cache = new Map()
    /** Components subscribed to preference changes. */
    const listeners = new Set()

    const STYLES = `
.dsh-nd-summary {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 34px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  text-align: start;
  cursor: pointer;
  outline: none;
}
.dsh-nd-summary:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-nd-summary:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover);
}
@media (hover: hover) {
  .dsh-nd-summary:not(:disabled):hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-nd-summaryLabel {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.dsh-nd-summaryState,
.dsh-nd-summaryChevron {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-nd-summaryChevron {
  width: 12px;
  height: 12px;
}
.dsh-nd-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dsh-nd-switchRow {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 34px;
  padding: 0 8px;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.dsh-nd-switchLabel {
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-nd-switch {
  box-sizing: border-box;
  corner-shape: round;
  flex: none;
  width: 36px;
  height: 20px;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3);
  cursor: pointer;
  position: relative;
}
.dsh-nd-switch[aria-checked="true"] {
  background: var(--dsw-alias-brand-primary);
}
.dsh-nd-switch:disabled {
  cursor: default;
  opacity: 0.5;
}
.dsh-nd-switch:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dsh-nd-thumb {
  corner-shape: round;
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-label-primary-foreground);
  transition: transform 0.12s;
}
.dsh-nd-switch[aria-checked="false"] .dsh-nd-thumb {
  background: var(--dsw-alias-switch-thumb);
}
.dsh-nd-switch[aria-checked="true"] .dsh-nd-thumb {
  transform: translate(16px);
}
.dsh-nd-switchRow .dsh-nd-switch {
  position: static;
}
.dsh-nd-switch::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: var(--dsw-radius-md);
}
@media (hover: hover) {
  .dsh-nd-switchRow:has(.dsh-nd-switch:not(:disabled)):hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-nd-description {
  margin: 0;
  padding: 4px 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-nd-note {
  margin: 0;
  padding: 0 8px 4px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-nd-settings { max-width: 600px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.dsh-nd-settings h3 { margin: 0 0 8px; font-size: 14px; font-weight: 500; }
.dsh-nd-settings-description { color: var(--dsw-alias-label-secondary); margin: 8px 0; }
.dsh-nd-settings fieldset { border: 0; padding: 0; margin: 12px 0; display: flex; flex-direction: column; gap: 8px; }
.dsh-nd-settings label { display: block; }
.dsh-nd-settings select, .dsh-nd-settings input { box-sizing: border-box; width: 100%; max-width: 420px; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; }
.dsh-nd-settings select:focus-visible, .dsh-nd-settings input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-nd-settings .dsh-nd-action { width: fit-content; min-width: 80px; margin: 4px 0; text-align: center; }
.dsh-nd-auto-form { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.dsh-nd-auto-form input, .dsh-nd-auto-form select { box-sizing: border-box; width: min(100%, 320px); padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; }
.dsh-nd-auto-form .dsh-nd-action { margin-left: 0; }
.dsh-nd-webdav { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; padding: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; }
.dsh-nd-webdav summary { cursor: pointer; font-weight: 500; }
.dsh-nd-webdav label { display: block; }
.dsh-nd-webdav input { box-sizing: border-box; width: min(100%, 320px); padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; }
.dsh-nd-webdav input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-nd-yaml-summary { margin: 8px 0; font-weight: 500; font-variant-numeric: tabular-nums; }
.dsh-nd-yaml-editor { --nd-add: var(--dsw-alias-state-success-primary); --nd-del: var(--dsw-alias-state-error-primary); box-sizing: border-box; min-width: 0; width: 100%; height: clamp(240px, 46vh, 480px); min-height: 180px; resize: vertical; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.dsh-nd-yaml-editor:focus-within { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-nd-yaml-editor .cm-editor { height: 100%; color: var(--dsw-alias-label-primary); }
.dsh-nd-yaml-editor .cm-editor.cm-focused { outline: none; }
.dsh-nd-yaml-editor .cm-scroller { font: 12px/19px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow: auto; }
.dsh-nd-yaml-editor .cm-content { caret-color: var(--dsw-alias-label-primary); }
.dsh-nd-yaml-editor .cm-gutters { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border-color: var(--dsw-alias-border-l1); }
.dsh-nd-yaml-editor .cm-editor .cm-line, .dsh-nd-yaml-editor .cm-editor .cm-deletedChunk { padding-left: 20px; }
.dsh-nd-yaml-editor .cm-editor.cm-merge-b .cm-changedLine { background: color-mix(in srgb, var(--nd-add) 16%, transparent); box-shadow: inset 2px 0 var(--nd-add); }
.dsh-nd-yaml-editor .cm-editor.cm-merge-b .cm-deletedChunk { background: color-mix(in srgb, var(--nd-del) 14%, transparent); box-shadow: inset 2px 0 var(--nd-del); }
.dsh-nd-yaml-editor .cm-editor.cm-merge-b .cm-changedText { background: color-mix(in srgb, var(--nd-add) 24%, transparent); }
.dsh-nd-yaml-editor .cm-editor.cm-merge-b .cm-deletedChunk .cm-deletedText { background: color-mix(in srgb, var(--nd-del) 23%, transparent); }
.dsh-nd-yaml-editor .cm-changedLine::before, .dsh-nd-yaml-editor .cm-deletedLine::before { position: absolute; margin-left: -15px; font-weight: 700; pointer-events: none; }
.dsh-nd-yaml-editor .cm-changedLine::before { content: '+'; color: var(--nd-add); }
.dsh-nd-yaml-editor .cm-deletedLine::before { content: '−'; color: var(--nd-del); }
.dsh-nd-yaml-editor .cm-editor.cm-merge-b .cm-collapsedLines { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.dsh-nd-stat-root { display: inline-flex; align-items: center; align-self: center; flex: 0 1 auto; min-width: 72px; max-width: 100%; vertical-align: middle; font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px); line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); }
.dsh-nd-stat-pill { display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; min-width: 0; max-width: 100%; margin: 0; padding: 1px 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-variant-numeric: tabular-nums; line-height: inherit; text-align: start; white-space: nowrap; cursor: pointer; }
.dsh-nd-stat-icon { width: 14px; height: 14px; flex: none; }
.dsh-nd-stat-pill > span { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-nd-stat-pill[aria-expanded=true] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
@media (hover: hover) { .dsh-nd-stat-pill:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); } }
.dsh-nd-stat-pill:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-nd-stat-details { position: fixed; z-index: 1100; box-sizing: border-box; width: max-content; min-width: min(300px, calc(100vw - 24px)); max-width: min(440px, calc(100vw - 24px)); padding: 16px; border: 0; border-radius: var(--dsw-radius-lg); background: var(--dsw-specific-menu); backdrop-filter: var(--dsw-menu-backdrop-filter); --dsw-elevation-stroke-color: var(--dsw-alias-border-l1); box-shadow: var(--dsw-elevation-prominent); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); max-height: calc(100dvh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px))); overflow-x: hidden; overflow-y: auto; top: max(12px, var(--dsh-frame-overlay-top, 12px)); bottom: max(12px, calc(anchor(top) + 8px)); left: max(12px, anchor(left)); right: 12px; position-area: none; position-try-fallbacks: --nd-stat-window, --nd-stat-opposite, --nd-stat-wide-opposite, --nd-stat-tall, --nd-stat-viewport; align-self: end; justify-self: start; height: fit-content; min-height: 0; margin: 0; }
.dsh-nd-stat-title { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 8px; color: var(--dsw-alias-label-primary); font-weight: 500; }
.dsh-nd-stat-title-label { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.dsh-nd-stat-title-value { font-variant-numeric: tabular-nums; }
.dsh-nd-stat-rule { margin-bottom: 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-nd-stat-details dl { display: grid; grid-template-columns: minmax(76px, auto) minmax(0, 1fr); gap: 6px 16px; margin: 0; color: var(--dsw-alias-label-tertiary); }
.dsh-nd-stat-details dt, .dsh-nd-stat-details dd { min-width: 0; margin: 0; }
.dsh-nd-stat-details dd { color: var(--dsw-alias-label-secondary); text-align: right; font-variant-numeric: tabular-nums; }
.dsh-nd-stat-details .dsh-nd-stat-failure { color: var(--dsw-alias-state-warn-primary); }
.dsh-nd-stat-tooltip { position: fixed; z-index: 1101; bottom: calc(anchor(top) + 8px); left: max(12px, min(anchor(left), calc(100vw - 172px))); max-width: min(160px, calc(100vw - 24px)); padding: 4px 8px; border-radius: var(--dsw-radius-sm); background: var(--dsw-specific-menu); box-shadow: var(--dsw-elevation-prominent); color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; pointer-events: none; }
@position-try --nd-stat-window { position-area: none; top: max(12px, var(--dsh-frame-overlay-top, 12px)); bottom: max(12px, calc(anchor(top) + 8px)); left: 12px; right: 12px; margin: 0; align-self: safe end; justify-self: safe end; }
@position-try --nd-stat-opposite { top: max(12px, calc(anchor(bottom) + 8px)); bottom: 12px; align-self: start; }
@position-try --nd-stat-wide-opposite { top: max(12px, calc(anchor(bottom) + 8px)); bottom: 12px; left: 12px; right: 12px; align-self: start; justify-self: safe end; }
@position-try --nd-stat-tall { position-area: none; top: max(12px, var(--dsh-frame-overlay-top, 12px)); bottom: 12px; left: max(12px, anchor(left)); right: 12px; margin: 0; align-self: safe start; justify-self: start; }
@position-try --nd-stat-viewport { position-area: none; inset: max(12px, var(--dsh-frame-overlay-top, 12px)) 12px 12px; margin: 0; align-self: safe start; justify-self: safe end; }
.dsh-nd-settings-warning { margin: 4px 0; color: var(--dsw-alias-state-warn-primary); }
.dsh-nd-catalog-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.dsh-nd-catalog-actions .dsh-nd-action { width: auto; min-width: 96px; margin: 4px 0; }
.dsh-nd-catalog-check { display: flex; gap: 8px; align-items: flex-start; }
.dsh-nd-catalog-draft { display: flex; flex-direction: column; gap: 8px; margin: 8px 0; padding: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; }
.dsh-nd-notificationActions {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-nd-action {
  display: block;
  width: calc(100% - 16px);
  margin: 4px 8px;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  text-align: start;
  cursor: pointer;
}
.dsh-nd-action:hover:not(:disabled), .dsh-nd-action:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-nd-action:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); }
.dsh-nd-action:disabled { opacity: .5; cursor: default; }
.dsh-nd-toast {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 1200;
  box-sizing: border-box;
  width: min(360px, calc(100vw - 32px));
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-overlay);
  box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-primary);
}
.dsh-nd-toastTitle {
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
}
.dsh-nd-toastBody {
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
`

    const WORKER_URL = '/plugin/notify-desk/sw.js'
    const WORKER_SCOPE = '/plugin/notify-desk/'
    let workerPromise
    function getNotificationWorker() {
      if (!window.isSecureContext || !('serviceWorker' in navigator)) {
        return Promise.reject(new Error('Service Worker is unavailable on this connection'))
      }
      if (workerPromise) return workerPromise
      workerPromise = (async () => {
        // Namespace-scoped registration never replaces a DSH root worker.
        const registration = await navigator.serviceWorker.register(WORKER_URL, {
          scope: WORKER_SCOPE, updateViaCache: 'none',
        })
        if (registration.active) return registration
        await new Promise((resolve, reject) => {
          const worker = registration.installing || registration.waiting
          if (!worker) { reject(new Error('No notification worker was installed')); return }
          const finish = (error) => {
            clearTimeout(timer)
            worker.removeEventListener('statechange', changed)
            error ? reject(error) : resolve()
          }
          const changed = () => {
            if (worker.state === 'activated') finish()
            else if (worker.state === 'redundant') finish(new Error('Notification worker installation failed'))
          }
          const timer = setTimeout(() => finish(new Error('Notification worker activation timed out')), 10000)
          worker.addEventListener('statechange', changed)
          changed()
        })
        return registration
      })().catch((error) => { workerPromise = undefined; throw error })
      return workerPromise
    }

    async function showSystemNotification(title, body, sessionId, open, alive = () => true, eventKey) {
      if (!alive()) return true
      if (notificationPermission() !== 'granted') return false
      const options = {
        body,
        tag: eventKey ? `notify-desk:${sessionId || ''}` : 'notify-desk:test',
        renotify: true,
        icon: '/icon-192.png',
        data: { sessionId, eventKey },
      }
      try {
        const registration = await getNotificationWorker()
        if (!alive()) return true
        if (eventKey && registration.getNotifications) {
          const existing = await registration.getNotifications({ tag: options.tag })
          if (!alive() || existing.some(note => note.data?.eventKey === eventKey)) return true
        }
        await registration.showNotification(title, options)
        return true
      } catch (workerError) {
        if (!alive()) return true
        // Desktop fallback; Android's constructor throws and returns to in-page feedback.
        try {
          const note = new Notification(title, options)
          note.onclick = () => { open?.(); note.close() }
          return true
        } catch {
          throw workerError
        }
      }
    }

    let streamState = 'connecting'
    const streamListeners = new Set()
    function updateStreamState(state) {
      streamState = state
      for (const listener of streamListeners) listener(state)
    }
    function useStreamState() {
      const [state, setState] = React.useState(streamState)
      React.useEffect(() => {
        streamListeners.add(setState)
        setState(streamState)
        return () => streamListeners.delete(setState)
      }, [])
      return state
    }

    // Each page receives outcomes independently. Never hold a Web Lock for the
    // lifetime of a stream: a dormant tab or old hot-reload instance can starve it.
    function subscribeNotifications(onPayload, onState) {
      const source = new EventSource(EVENTS_URL)
      onState('connecting')
      source.onopen = () => onState('connected')
      source.onerror = () => onState('reconnecting')
      source.onmessage = (event) => {
        let payload
        try { payload = JSON.parse(event.data) } catch { return }
        if (payload && typeof payload === 'object') onPayload(payload)
      }
      return () => {
        source.onopen = null
        source.onerror = null
        source.onmessage = null
        source.close()
      }
    }

    async function deliverOutcome(title, body, payload, open, alive) {
      const eventKey = `${payload.at}:${payload.id}:${payload.sessionId}`
      const display = async () => showSystemNotification(title, body, payload.sessionId, open, alive, eventKey)
      // A short critical section prevents two pages from showing the same event.
      // This key deliberately differs from legacy lifetime locks.
      if (navigator.locks?.request) {
        return navigator.locks.request('notify-desk.display-once', display)
      }
      return display()
    }

    function notificationCopy(payload, translate) {
      const kinds = ['completed', 'failed', 'stopped', 'blocked', 'retry-stopped', 'input-required', 'compaction-completed', 'compaction-failed']
      const kind = kinds.includes(payload.kind) ? payload.kind : 'completed'
      const sessionTitle = typeof payload.sessionTitle === 'string' && payload.sessionTitle.trim()
        ? payload.sessionTitle.trim() : ''
      const status = translate(`notify.title.${kind}`)
      const title = sessionTitle ? `${status} · ${sessionTitle}` : status
      const preview = typeof payload.preview === 'string' ? payload.preview.trim() : ''
      const body = preview || translate(`notify.body.${kind}`, {
        title: sessionTitle || translate('sessionFallback'),
        detail: typeof payload.detail === 'string' ? payload.detail : '',
      })
      return { title, body }
    }

    function snapshot(sessionId) {
      return cache.get(sessionId) ?? DEFAULTS
    }

    function commit(sessionId, value) {
      cache.set(sessionId, value)
      for (const listener of [...listeners]) listener(sessionId)
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    async function loadPrefs(sessionId) {
      try {
        const response = await fetch(`${STATE_URL}?session=${encodeURIComponent(sessionId)}`, {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        if (!response.ok) return
        const data = await response.json()
        if (data === null || typeof data !== 'object') return
        commit(sessionId, {
          notify: data.notify === true,
          autoContinue: data.autoContinue === true,
          limits: data.limits ?? null,
        })
      } catch {
        // Leave the last known or default value; the toggle retries on change.
      }
    }

    async function savePrefs(sessionId, patch) {
      const previous = snapshot(sessionId)
      commit(sessionId, { ...previous, ...patch })
      try {
        const response = await fetch(STATE_URL, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ sessionId, ...patch }),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = await response.json()
        if (data !== null && typeof data === 'object') {
          commit(sessionId, {
            notify: data.notify === true,
            autoContinue: data.autoContinue === true,
            limits: data.limits ?? previous.limits,
          })
        }
      } catch (error) {
        commit(sessionId, previous)
        throw error
      }
    }

    function usePrefs(sessionId) {
      const [value, setValue] = React.useState(() => snapshot(sessionId))
      React.useEffect(() => {
        let alive = true
        const onChange = (changed) => {
          if (changed === sessionId && alive) setValue(snapshot(sessionId))
        }
        listeners.add(onChange)
        void loadPrefs(sessionId)
        return () => {
          alive = false
          listeners.delete(onChange)
        }
      }, [sessionId])
      return value
    }

    function notificationPermission() {
      if (typeof Notification === 'undefined') return 'denied'
      try {
        return Notification.permission
      } catch {
        return 'denied'
      }
    }

    function usePermission() {
      const [value, setValue] = React.useState(notificationPermission)
      React.useEffect(() => {
        let alive = true
        const update = () => {
          if (alive) setValue(notificationPermission())
        }
        document.addEventListener('visibilitychange', update)
        window.addEventListener('notify-desk:permission', update)
        let status
        try {
          const query = navigator.permissions?.query?.({ name: 'notifications' })
          if (query !== undefined) {
            void query.then((result) => {
              if (!alive) return
              status = result
              result.addEventListener?.('change', update)
            }, () => {})
          }
        } catch {
          // No Permissions API: the visibility listener still refreshes the pane.
        }
        return () => {
          alive = false
          document.removeEventListener('visibilitychange', update)
          window.removeEventListener('notify-desk:permission', update)
          status?.removeEventListener?.('change', update)
        }
      }, [])
      return value
    }

    function ensureStyles() {
      const existing = document.querySelector('style[data-dsh-notify-desk]')
      if (existing !== null) return () => {}
      const element = document.createElement('style')
      element.setAttribute('data-dsh-notify-desk', '')
      element.textContent = STYLES
      document.head.appendChild(element)
      return () => {
        element.remove()
      }
    }

    function ChevronIcon({ className }) {
      // Exact geometry of the host IconChevronRightOutlineRegular (viewBox 1 1 14 14,
      // regular stroke 1, non-scaling stroke). The class sits on the svg exactly like
      // the host icon, so the CSS 12px box sizes the icon itself rather than a wrapper.
      return h(
        'svg',
        {
          className,
          viewBox: '1 1 14 14',
          width: 14,
          height: 14,
          fill: 'none',
          strokeWidth: 1,
          'aria-hidden': true,
        },
        h('path', {
          vectorEffect: 'non-scaling-stroke',
          d: 'M6 12L9.29289 8.70711C9.68342 8.31658 9.68342 7.68342 9.29289 7.29289L6 4',
          stroke: 'currentColor',
        }),
      )
    }

    /** Root-menu row opening one settings pane, matching the Agent Teams row. */
    function SummaryRow({ paneKey, label, value, disabled, onOpen }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          className: 'dsh-nd-summary',
          'data-model-menu-pane': paneKey,
          disabled,
          onClick: onOpen,
        },
        h('span', { className: 'dsh-nd-summaryLabel' }, label),
        h('span', { className: 'dsh-nd-summaryState' }, value),
        h(ChevronIcon, { className: 'dsh-nd-summaryChevron' }),
      )
    }

    /** The primitives switch markup and behavior, under this bundle's classes. */
    function Switch({ checked, label, disabled, describedBy, onChange, autoFocus = true }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          'aria-describedby': describedBy,
          disabled,
          autoFocus,
          className: 'dsh-nd-switch',
          onClick: () => onChange(!checked),
        },
        h('span', { className: 'dsh-nd-thumb' }),
      )
    }

    function PaneFrame({ label, checked, disabled, onChange, description, note }) {
      const descriptionId = React.useId()
      const noteId = React.useId()
      const describedBy = note === undefined || note === null || note === ''
        ? descriptionId
        : `${descriptionId} ${noteId}`
      return h(
        'div',
        { className: 'dsh-nd-pane' },
        h(
          'div',
          { className: 'dsh-nd-switchRow' },
          h('span', { className: 'dsh-nd-switchLabel' }, label),
          h(Switch, {
            checked,
            label,
            disabled,
            describedBy,
            onChange,
          }),
        ),
        h('p', { id: descriptionId, className: 'dsh-nd-description' }, description),
        note === undefined || note === null || note === ''
          ? null
          : h('p', { id: noteId, className: 'dsh-nd-note', role: 'status', 'aria-live': 'polite' }, note),
      )
    }

    function OptionRows(props) {
      const { sessionId, locked, openPane, t } = props
      const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
      const listedChild = props.useSessions(state => state.byId[sessionId]?.origin === 'subagent')
      const prefs = usePrefs(sessionId)
      if (addressedChild || listedChild) return null
      const notifyState = prefs.notify ? t('state.on') : t('state.off')
      const retryState = prefs.autoContinue ? t('state.on') : t('state.off')
      return h(
        React.Fragment,
        null,
        h(SummaryRow, {
          paneKey: PANE_NOTIFY,
          label: t('notify.label'),
          value: notifyState,
          disabled: locked,
          onOpen: () => openPane({ key: PANE_NOTIFY, title: t('notify.label') }),
        }),
        h(SummaryRow, {
          paneKey: PANE_RETRY,
          label: t('retry.label'),
          value: retryState,
          disabled: locked,
          onOpen: () => openPane({ key: PANE_RETRY, title: t('retry.label') }),
        }),
      )
    }

    function NotifyPane(props) {
      const { sessionId, locked, reportFailure, t } = props
      const prefs = usePrefs(sessionId)
      const permission = usePermission()
      const [pending, setPending] = React.useState(false)

      const change = (next) => {
        if (pending) return
        if (next && notificationPermission() === 'denied' && typeof reportFailure === 'function') {
          reportFailure(t('error.blocked'))
        }
        setPending(true)
        void savePrefs(sessionId, { notify: next }).catch((error) => {
          if (typeof reportFailure === 'function') {
            reportFailure(t('error.save', { message: messageOf(error) }))
          }
        }).finally(() => setPending(false))
      }

      let note
      if (prefs.notify && permission === 'default') note = t('permission.pending')
      else if (prefs.notify && permission === 'denied') note = t('permission.blocked')

      return h(React.Fragment, null, h(PaneFrame, {
        label: t('notify.label'),
        checked: prefs.notify,
        disabled: locked || pending,
        onChange: change,
        description: t('notify.description'),
        note,
      }), h(NotificationActions, { t, sessionId }))
    }

    function NotificationActions({ t, sessionId }) {
      const permission = usePermission()
      const connection = useStreamState()
      const [feedback, setFeedback] = React.useState(null)
      const [pending, setPending] = React.useState(false)
      const secure = window.isSecureContext === true
      const supported = typeof Notification !== 'undefined'
      const fail = (error) => setFeedback(t('system.failure', { message: messageOf(error) }))
      const allow = async () => {
        setFeedback(null)
        setPending(true)
        try {
          // Invoke synchronously in the click's user activation, before awaiting worker work.
          const result = await Notification.requestPermission()
          window.dispatchEvent(new Event('notify-desk:permission'))
          if (result === 'denied') setFeedback(t('permission.blocked'))
          else if (result === 'default') setFeedback(t('permission.pending'))
        } catch (error) { fail(error) }
        finally { setPending(false) }
      }
      const test = async () => {
        setFeedback(null)
        setPending(true)
        try {
          const sent = await showSystemNotification(t('system.testTitle'), t('system.testBody'), sessionId)
          setFeedback(t(sent ? 'system.testSent' : 'permission.pending'))
        } catch (error) { fail(error) }
        finally { setPending(false) }
      }
      return h('div', { className: 'dsh-nd-notificationActions' },
        h('button', {
          type: 'button', role: 'menuitem', className: 'dsh-nd-action',
          disabled: !secure || !supported || pending || permission !== 'default',
          onClick: allow,
        }, t(!supported ? 'system.unsupported' : permission === 'granted' ? 'system.allowed' : permission === 'denied' ? 'system.denied' : 'system.allow')),
        h('button', {
          type: 'button', role: 'menuitem', className: 'dsh-nd-action',
          disabled: !secure || pending || permission !== 'granted', onClick: test,
        }, t('system.test')),
        !secure ? h('p', { className: 'dsh-nd-note', role: 'status' }, t('system.insecure')) : null,
        feedback ? h('p', { className: 'dsh-nd-note', role: 'status', 'aria-live': 'polite' }, feedback) : null,
        h('p', { className: 'dsh-nd-note', role: 'status' }, t(`system.stream.${connection}`)),
        h('p', { className: 'dsh-nd-note' }, t('system.limit')),
      )
    }

    function RetryPane(props) {
      const { sessionId, locked, reportFailure, t } = props
      const prefs = usePrefs(sessionId)
      const [pending, setPending] = React.useState(false)
      const limits = prefs.limits
      const description = t('retry.description', {
        retries: typeof limits?.maxAutoRetries === 'number' ? limits.maxAutoRetries : 5,
        minutes: typeof limits?.autoRetryTimeoutMinutes === 'number' ? limits.autoRetryTimeoutMinutes : 20,
      })
      const change = (next) => {
        if (pending) return
        setPending(true)
        void savePrefs(sessionId, { autoContinue: next }).catch((error) => {
          if (typeof reportFailure === 'function') {
            reportFailure(t('error.save', { message: messageOf(error) }))
          }
        }).finally(() => setPending(false))
      }
      return h(PaneFrame, {
        label: t('retry.label'),
        checked: prefs.autoContinue,
        disabled: locked || pending,
        onChange: change,
        description,
      })
    }

    function NativeRetrySettings({ t }) {
      const [providers, setProviders] = React.useState([])
      const [providerId, setProviderId] = React.useState('')
      const [count, setCount] = React.useState('5')
      const [unlimited, setUnlimited] = React.useState(false)
      const [loading, setLoading] = React.useState(true)
      const [saving, setSaving] = React.useState(false)
      const [executor, setExecutor] = React.useState(false)
      const [status, setStatus] = React.useState(null)
      const [failed, setFailed] = React.useState(false)
      const id = React.useId()
      const applyData = (data, requested) => {
        const rows = Array.isArray(data.providers) ? data.providers : []
        setProviders(rows)
        setExecutor(data.executorAvailable === true)
        const row = rows.find(item => item.id === requested) || rows[0]
        setProviderId(row?.id || '')
        setUnlimited(row?.retries === 'unlimited')
        setCount(row?.retries === 'unlimited' ? '5' : String(row?.retries ?? 5))
      }
      const reload = async (signal) => {
        setLoading(true)
        setFailed(false)
        setStatus(null)
        try {
          const response = await fetch('/plugin/notify-desk/native-retry', { credentials: 'same-origin', signal })
          if (!response.ok) throw new Error('load failed')
          const data = await response.json()
          if (!signal?.aborted) applyData(data, providerId)
        } catch {
          if (!signal?.aborted) { setFailed(true); setStatus('native.failed') }
        } finally { if (!signal?.aborted) setLoading(false) }
      }
      React.useEffect(() => {
        const abort = new AbortController()
        void reload(abort.signal)
        return () => abort.abort()
      }, [])
      const choose = (value) => {
        const row = providers.find(item => item.id === value)
        setProviderId(value)
        setUnlimited(row?.retries === 'unlimited')
        setCount(row?.retries === 'unlimited' ? '5' : String(row?.retries ?? 5))
        setStatus(null)
      }
      const save = async (event) => {
        event.preventDefault()
        if (saving) return
        if (!unlimited && (!/^\d+$/.test(count) || !Number.isSafeInteger(Number(count)) || Number(count) < 1)) {
          setStatus('native.invalid')
          return
        }
        setSaving(true)
        setStatus(null)
        try {
          const response = await fetch('/plugin/notify-desk/native-retry', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ providerId, retries: unlimited ? 'unlimited' : Number(count) }),
          })
          if (!response.ok) throw new Error('save failed')
          applyData(await response.json(), providerId)
          setStatus('native.saved')
        } catch { setStatus('native.failed') }
        finally { setSaving(false) }
      }
      return h('section', { className: 'dsh-nd-settings' },
        h('h3', null, t('native.title')),
        h('p', { className: 'dsh-nd-settings-description' }, t('native.description')),
        loading ? h('p', { role: 'status' }, t('native.loading')) : null,
        !loading && !failed && !executor ? h('p', { role: 'status' }, t('native.executor')) : null,
        !loading && !failed && !providers.length ? h('p', { role: 'status' }, t('native.empty')) : null,
        providers.length ? h('form', { onSubmit: save },
          h('fieldset', { disabled: loading || saving || failed || !executor },
            h('label', { htmlFor: id + '-provider' }, t('native.provider')),
            h('select', { id: id + '-provider', value: providerId, onChange: event => choose(event.target.value) },
              ...providers.map(row => h('option', { key: row.id, value: row.id }, row.label))),
            h('label', { htmlFor: id + '-mode' }, t('native.count')),
            h('select', { id: id + '-mode', value: unlimited ? 'unlimited' : 'finite', onChange: event => { setUnlimited(event.target.value === 'unlimited'); setStatus(null) } },
              h('option', { value: 'finite' }, t('native.finite')),
              h('option', { value: 'unlimited' }, t('native.unlimited'))),
            !unlimited ? h('input', { type: 'number', min: 1, max: Number.MAX_SAFE_INTEGER, step: 1,
              'aria-label': t('native.count'), value: count, onChange: event => { setCount(event.target.value); setStatus(null) } }) : null,
            unlimited ? h('p', { className: 'dsh-nd-settings-warning' }, t('native.warning')) : null,
            h('p', { className: 'dsh-nd-settings-description' }, t('native.help')),
            h('button', { type: 'submit', className: 'dsh-nd-action' }, t(saving ? 'native.saving' : 'native.save')),
          )) : null,
        status ? h('p', { role: 'status', 'aria-live': 'polite' }, t(status)) : null,
        failed ? h('button', { type: 'button', className: 'dsh-nd-action', disabled: loading, onClick: () => { void reload() } }, t('native.retry')) : null,
      )
    }

    function AutoCompactionSettings({ t }) {
      const [enabled, setEnabled] = React.useState(false)
      const [unit, setUnit] = React.useState('steps')
      const [interval, setIntervalValue] = React.useState('20')
      const [scope, setScope] = React.useState('global')
      const [provider, setProvider] = React.useState('')
      const [model, setModel] = React.useState('')
      const [routes, setRoutes] = React.useState([])
      const [available, setAvailable] = React.useState(false)
      const [loading, setLoading] = React.useState(true)
      const [saving, setSaving] = React.useState(false)
      const [status, setStatus] = React.useState(null)
      const id = React.useId()
      const load = React.useCallback(async (signal) => {
        setLoading(true)
        try {
          const [response, routesResponse] = await Promise.all([
            fetch('/plugin/notify-desk/auto-compaction', { credentials: 'same-origin', signal }),
            fetch('/plugin/notify-desk/auto-compaction/routes', { credentials: 'same-origin', signal }),
          ])
          if (!response.ok) throw new Error('load')
          const value = await response.json()
          const routeValue = routesResponse.ok ? await routesResponse.json() : { routes: [] }
          if (signal?.aborted) return
          setRoutes(Array.isArray(routeValue.routes) ? routeValue.routes : [])
          setEnabled(value.enabled === true)
          setUnit(value.unit === 'turns' ? 'turns' : 'steps')
          setIntervalValue(String(value.interval ?? 20))
          setScope(value.scope ?? 'global')
          setProvider(value.provider ?? '')
          setModel(value.model ?? '')
          setAvailable(value.available === true)
          setStatus(null)
        } catch {
          if (!signal?.aborted) setStatus('auto.failed')
        } finally { if (!signal?.aborted) setLoading(false) }
      }, [])
      React.useEffect(() => {
        const controller = new AbortController()
        void load(controller.signal)
        return () => controller.abort()
      }, [load])
      const save = async (event) => {
        event.preventDefault()
        if (saving || !/^[1-9]\d*$/.test(interval) || !Number.isSafeInteger(Number(interval))) {
          setStatus('auto.failed')
          return
        }
        setSaving(true); setStatus(null)
        try {
          const response = await fetch('/plugin/notify-desk/auto-compaction', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ enabled, unit, interval: Number(interval), scope, provider, model }),
          })
          const value = await response.json().catch(() => null)
          if (!response.ok) throw new Error(value?.message ?? 'save')
          setEnabled(value.enabled === true)
          setUnit(value.unit)
          setIntervalValue(String(value.interval))
          setScope(value.scope ?? scope)
          setProvider(value.provider ?? provider)
          setModel(value.model ?? model)
          setAvailable(value.available === true)
          setStatus('auto.saved')
        } catch { setStatus('auto.failed') }
        finally { setSaving(false) }
      }
      const fieldDisabled = loading || saving || (enabled && !available)
      const providers = [...new Set(routes.map(route => route.provider).filter(Boolean))]
      const models = [...new Set(routes.filter(route => route.provider === provider).map(route => route.model).filter(Boolean))]
      return h('section', { className: 'dsh-nd-settings' },
        h('h3', null, t('auto.title')),
        h('p', { className: 'dsh-nd-settings-description' }, t('auto.description')),
        h('div', { className: 'dsh-nd-switchRow' },
          h('span', { className: 'dsh-nd-switchLabel' }, t('auto.enable')),
          h(Switch, { checked: enabled, label: t('auto.enable'), disabled: loading || saving || (!available && !enabled), onChange: value => setEnabled(value), autoFocus: false }),
        ),
        !available && !loading ? h('p', { className: 'dsh-nd-settings-warning' }, t('auto.unavailable')) : null,
        h('form', { className: 'dsh-nd-auto-form', onSubmit: save },
          h('label', { htmlFor: `${id}-unit` }, t('auto.unit')),
          h('select', { id: `${id}-unit`, value: unit, disabled: fieldDisabled, onChange: event => setUnit(event.target.value) },
            h('option', { value: 'steps' }, t('auto.steps')),
            h('option', { value: 'turns' }, t('auto.turns'))),
          h('label', { htmlFor: `${id}-interval` }, `${t('auto.interval')} ${t(`auto.${unit}`)}`),
          h('input', { id: `${id}-interval`, type: 'number', min: 1, step: 1, value: interval, disabled: fieldDisabled,
            onChange: event => setIntervalValue(event.target.value) }),
          h('label', { htmlFor: `${id}-scope` }, t('auto.scope')),
          h('select', { id: `${id}-scope`, value: scope, disabled: fieldDisabled, onChange: event => setScope(event.target.value) },
            h('option', { value: 'global' }, t('auto.global')),
            h('option', { value: 'provider' }, t('auto.provider')),
            h('option', { value: 'model' }, t('auto.model'))),
          scope !== 'global' ? h(React.Fragment, null,
            h('label', { htmlFor: `${id}-provider` }, t('native.provider')),
            h('select', { id: `${id}-provider`, value: provider, disabled: fieldDisabled || providers.length === 0,
              onChange: event => { setProvider(event.target.value); setModel('') } },
              h('option', { value: '' }, t('auto.chooseProvider')),
              provider && !providers.includes(provider) ? h('option', { value: provider }, provider) : null,
              ...providers.map(item => h('option', { key: item, value: item }, item))),
          ) : null,
          scope === 'model' ? h(React.Fragment, null,
            h('label', { htmlFor: `${id}-model` }, t('auto.chooseModel')),
            h('select', { id: `${id}-model`, value: model, disabled: fieldDisabled || !provider || models.length === 0,
              onChange: event => setModel(event.target.value) },
              h('option', { value: '' }, t('auto.chooseModel')),
              model && !models.includes(model) ? h('option', { value: model }, model) : null,
              ...models.map(item => h('option', { key: item, value: item }, item))),
          ) : null,
          scope !== 'global' && routes.length === 0 ? h('p', { className: 'dsh-nd-settings-description' }, t('auto.routeHelp')) : null,
          h('button', { type: 'submit', className: 'dsh-nd-action', disabled: fieldDisabled }, t('auto.save')),
        ),
        status ? h('p', { role: 'status', 'aria-live': 'polite' }, t(status)) : null,
      )
    }

    function AutoCompactionStats({ useProjection, t }) {
      const stats = useProjection('notifyDeskAutoCompaction')
      const [open, setOpen] = React.useState(false)
      const [tooltip, setTooltip] = React.useState(false)
      const rootRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const labelRef = React.useRef(null)
      const timerRef = React.useRef(null)
      const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
      const anchorName = `--nd-stat-${id}`
      const panelId = `nd-stat-panel-${id}`
      const tooltipId = `nd-stat-tooltip-${id}`
      const hideTooltip = () => {
        clearTimeout(timerRef.current)
        setTooltip(false)
      }
      const showTooltip = () => {
        clearTimeout(timerRef.current)
        const label = labelRef.current
        if (!open && label && label.scrollWidth > label.clientWidth) {
          timerRef.current = setTimeout(() => setTooltip(true), 200)
        }
      }
      React.useEffect(() => () => clearTimeout(timerRef.current), [])
      React.useEffect(() => {
        if (!open) return
        const dismissOutside = event => {
          if (event.target instanceof Node && !rootRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) setOpen(false)
        }
        const dismissEscape = event => {
          if (event.key === 'Escape') {
            setOpen(false)
            rootRef.current?.querySelector('button')?.focus()
          }
        }
        document.addEventListener('pointerdown', dismissOutside, true)
        document.addEventListener('click', dismissOutside, true)
        document.addEventListener('keydown', dismissEscape)
        return () => {
          document.removeEventListener('pointerdown', dismissOutside, true)
          document.removeEventListener('click', dismissOutside, true)
          document.removeEventListener('keydown', dismissEscape)
        }
      }, [open])
      if (!stats) return null
      const hasData = stats.stepsSinceCompaction > 0 || stats.turnsSinceCompaction > 0 || stats.totalCompactions > 0 || stats.lastCompactionFailed
      if (!hasData) return null
      const label = t('auto.countSteps', { count: stats.stepsSinceCompaction })
      const icon = h('svg', { className: 'dsh-nd-stat-icon', viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
        h('path', { d: 'M4 3h16M4 21h16M12 4v6m-3-3 3 3 3-3M12 20v-6m-3 3 3-3 3 3M5 12h14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round' }))
      const rows = [
        h('dt', { key: 'steps' }, t('auto.stats.sinceSteps')), h('dd', { key: 'steps-v' }, stats.stepsSinceCompaction),
        h('dt', { key: 'turns' }, t('auto.stats.sinceTurns')), h('dd', { key: 'turns-v' }, stats.turnsSinceCompaction),
        h('dt', { key: 'total' }, t('auto.stats.total')), h('dd', { key: 'total-v' }, stats.totalCompactions),
      ]
      if (stats.lastCompactionFailed) rows.push(h(React.Fragment, { key: 'failed' }, h('dt', { className: 'dsh-nd-stat-failure' }, t('auto.stats.failure')), h('dd', null, t('auto.stats.failureValue'))))
      return h('span', { ref: rootRef, style: { anchorName }, className: 'dsh-nd-stat-root', 'data-composer-stat': 'auto-compaction' },
        h('button', { type: 'button', className: 'dsh-nd-stat-pill', 'aria-expanded': open,
          'aria-haspopup': 'dialog', 'aria-controls': open ? panelId : undefined,
          'aria-describedby': tooltip && !open ? tooltipId : undefined,
          'aria-label': `${t('auto.stats.title')} · ${label}`,
          onMouseEnter: showTooltip, onMouseLeave: hideTooltip, onFocus: showTooltip, onBlur: hideTooltip,
          onClick: () => { hideTooltip(); setOpen(value => !value) } },
          icon, h('span', { ref: labelRef }, label)),
        tooltip && !open ? createPortal(h('div', { id: tooltipId, role: 'tooltip', className: 'dsh-nd-stat-tooltip', style: { positionAnchor: anchorName } }, label), document.body) : null,
        open ? createPortal(h('div', { ref: panelRef, id: panelId, className: 'dsh-nd-stat-details', role: 'dialog', 'aria-label': t('auto.stats.title'), style: { positionAnchor: anchorName } },
          h('div', { className: 'dsh-nd-stat-title' },
            h('span', { className: 'dsh-nd-stat-title-label' }, icon, t('auto.stats.title')),
            h('span', { className: 'dsh-nd-stat-title-value' }, label)),
          h('div', { className: 'dsh-nd-stat-rule', 'aria-hidden': true }),
          h('dl', null, ...rows)), document.body) : null,
      )
    }

    /** Models page footer: native retry counts plus the provider YAML block. */
    function ModelsFooterSettings(props) {
      return h(React.Fragment, null,
        h(AutoCompactionSettings, props),
        h(NativeRetrySettings, props),
        h(ModelsYamlPanel, props),
      )
    }

    // A new editor session owns its initial text, comparison and undo stack.
    // React only receives draft changes; it never rewrites the document per keystroke.
    function YamlEditor({ session, label, busy, onChange, onCounts, onError }) {
      const root = React.useRef(null)
      const instance = React.useRef(null)
      React.useLayoutEffect(() => {
        const parent = root.current
        try {
          const view = session.editor.mount(parent, {
            value: session.value, original: session.original, label,
            readOnly: busy || !session.revealed, onChange,
          })
          instance.current = view
          onCounts(view.counts)
          if (session.original !== null) parent.scrollIntoView({ block: 'nearest' })
        } catch {
          instance.current?.destroy()
          instance.current = null
          parent.replaceChildren()
          onError()
        }
        return () => {
          instance.current?.destroy()
          instance.current = null
        }
      }, [session])
      React.useLayoutEffect(() => {
        instance.current?.setReadOnly(busy || !session.revealed)
      }, [session, busy])
      return h('div', { ref: root, className: 'dsh-nd-yaml-editor' })
    }

    // Keep editor text and the transport document separate. Hidden-mode previews
    // must never become the document submitted to the credential-aware merger.
    function editorSession(editor, draft, revealed) {
      const visible = value => revealed ? value : editor.withoutKeys(value)
      return {
        editor, revealed, value: visible(draft.document),
        original: draft.previous ? visible(draft.previous.document) : null,
      }
    }

    function yamlPayload(draft) {
      return { document: draft.document, mode: 'merge', includeCredentials: draft.withKeys }
    }

    async function readModels(secrets) {
      const response = await fetch(`${MODELS_YAML_URL}?credentials=${secrets ? '1' : '0'}`, { credentials: 'same-origin' })
      const data = await response.json().catch(() => null)
      if (!response.ok || typeof data?.yaml !== 'string') throw new Error(data?.message ?? `HTTP ${response.status}`)
      return {
        document: data.yaml, withKeys: secrets, dirty: false,
        ids: Array.isArray(data.ids) ? data.ids : [],
        unresolved: Array.isArray(data.unresolved) ? data.unresolved : [],
      }
    }

    function ModelsYamlPanel({ t }) {
      const [open, setOpen] = React.useState(false)
      const [session, setSession] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [counts, setCounts] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [pending, setPending] = React.useState(false)
      const [transferring, setTransferring] = React.useState(false)
      const [status, setStatus] = React.useState(null)
      const [editorFailed, setEditorFailed] = React.useState(false)
      const id = React.useId()
      const busy = loading || pending || transferring
      const showSecrets = session?.revealed === true
      const pullingDraft = !!draft?.previous
      const fail = error => setStatus({ key: 'my.failed', values: { message: messageOf(error) } })
      const editorError = () => {
        setEditorFailed(true)
        setStatus({ key: 'my.editorError' })
      }
      const display = (editor, next, reveal) => {
        let view
        try { view = editorSession(editor, next, reveal) }
        catch { throw new Error(t('my.invalidPreview')) }
        setEditorFailed(false)
        setSession(view)
        setCounts(null)
        setDraft(next)
        setStatus(null)
      }
      const load = async (secrets) => {
        setLoading(true)
        setStatus(null)
        try {
          let editor
          try { editor = await require.async('./client.yaml.js') }
          catch { editorError(); return false }
          const next = await readModels(secrets)
          display(editor, next, secrets)
          return true
        } catch (error) { fail(error); return false }
        finally { setLoading(false) }
      }
      const toggleOpen = next => {
        if (busy) return
        setOpen(next)
        setStatus(null)
        if (next) void load(false)
        else { setSession(null); setDraft(null); setCounts(null) }
      }
      const toggleSecrets = async next => {
        if (busy || !session) return
        if (!next) {
          // Never leave a plaintext editor or undo stack mounted while hiding.
          // An incomplete edit may not parse; retain it only in the draft.
          try { display(session.editor, draft, false) }
          catch {
            setSession({ editor: session.editor, revealed: false, concealed: true })
            setCounts(null)
            setStatus({ key: 'my.hiddenDraft' })
          }
          return
        }
        if (!draft.dirty && !pullingDraft) { await load(true); return }
        setPending(true)
        try {
          // Only an explicit reveal can fetch the full local comparison side.
          // Keep the original draft intact when it has unsaved changes.
          let updated = draft
          if (draft.previous && !draft.previous.withKeys && !draft.previous.dirty) {
            const baseline = await readModels(true)
            // Do not silently change the comparison or the undo target if
            // another session saved changes after our initial read.
            if (session.editor.withoutKeys(baseline.document) === session.editor.withoutKeys(draft.previous.document)) {
              updated = { ...draft, previous: baseline }
            }
          }
          display(session.editor, updated, true)
        } catch { setStatus({ key: 'my.failed', values: { message: t('my.revealFailed') } }) }
        finally { setPending(false) }
      }
      const handlePull = document => {
        if (document === draft.document) { setStatus({ key: 'webdav.restoreIdentical' }); return }
        display(session.editor, { ...draft, previous: draft, document, withKeys: true, dirty: true }, showSecrets)
        setStatus({ key: 'webdav.staged' })
      }
      const discardPull = () => {
        try {
          display(session.editor, draft.previous, showSecrets)
          setStatus({ key: 'webdav.restoreDiscarded' })
        } catch (error) { fail(error) }
      }
      const apply = async () => {
        if (busy || !draft || editorFailed || session?.concealed) return
        setPending(true)
        setStatus(null)
        try {
          const response = await fetch(MODELS_YAML_URL, {
            method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(yamlPayload(draft)),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok || !data) throw new Error(data?.message ?? `HTTP ${response.status}`)
          const failed = Array.isArray(data.failures) ? data.failures : []
          const skipped = Array.isArray(data.skipped) ? data.skipped : []
          const detail = [...failed.map(item => `${item.id} (${item.code})`), ...skipped.map(item => `${item} (${t('my.unmatched')})`)]
          if (!detail.length && !await load(showSecrets)) {
            setStatus({ key: 'my.refreshFailed' })
            return
          }
          setStatus({
            key: detail.length ? 'my.partial' : 'my.applied',
            values: {
              applied: Array.isArray(data.applied) ? data.applied.length : 0,
              credentials: Array.isArray(data.credentials) ? data.credentials.length : 0,
              detail: detail.join(', '),
            },
          })
        } catch (error) { fail(error) }
        finally { setPending(false) }
      }

      return h('section', { className: 'dsh-nd-settings' },
        h('div', { className: 'dsh-nd-switchRow' },
          h('span', { className: 'dsh-nd-switchLabel' }, t('my.mode')),
          h(Switch, { checked: open, label: t('my.mode'), disabled: busy, describedBy: `${id}-desc`, onChange: toggleOpen, autoFocus: false }),
        ),
        h('p', { id: `${id}-desc`, className: 'dsh-nd-settings-description' }, t('my.description')),
        !open ? null : h(React.Fragment, null,
          h('div', { className: 'dsh-nd-switchRow' },
            h('span', { className: 'dsh-nd-switchLabel' }, t('my.showSecrets')),
            h(Switch, { checked: showSecrets, label: t('my.showSecrets'), disabled: busy || !session, onChange: toggleSecrets, autoFocus: false }),
          ),
          loading ? h('p', { role: 'status' }, t('my.loading')) : null,
          session && draft ? h(React.Fragment, null,
            !draft.ids.length ? h('p', { role: 'status' }, t('my.empty')) : null,
            !showSecrets && !session.concealed ? h('p', { className: 'dsh-nd-settings-warning' }, t(pullingDraft ? 'webdav.hiddenKeys' : 'my.hidden')) : null,
            !pullingDraft && showSecrets && draft.unresolved.length > 0
              ? h('p', { className: 'dsh-nd-settings-warning' }, `${draft.unresolved.length} unresolved: ${draft.unresolved.join(', ')}`) : null,
            pullingDraft && counts ? h('p', { className: 'dsh-nd-yaml-summary' },
              !showSecrets && !counts.added && !counts.removed ? t('webdav.noVisibleDiff') : t('webdav.diffSummary', counts)) : null,
            !editorFailed && !session.concealed ? h(YamlEditor, {
              session, label: t('my.editor'), busy, onCounts: setCounts, onError: editorError,
              onChange: (document, changes) => {
                setDraft(current => ({ ...current, document, dirty: true, withKeys: true }))
                setCounts(changes)
                setStatus(null)
              },
            }) : null,
            pullingDraft ? h('p', { className: 'dsh-nd-settings-description' }, t('webdav.mergeNote')) : null,
          ) : null,
          h('div', { className: 'dsh-nd-catalog-actions' },
            draft ? h('button', { type: 'button', className: 'dsh-nd-action', disabled: busy || editorFailed || session?.concealed || !draft.ids.length, onClick: apply }, t('my.apply')) : null,
            pullingDraft ? h('button', { type: 'button', className: 'dsh-nd-action', disabled: busy, onClick: discardPull }, t('webdav.diffDiscard')) : null,
            h('button', { type: 'button', className: 'dsh-nd-action', disabled: busy, onClick: () => { void load(showSecrets) } }, t('my.reload')),
          ),
          status !== null ? h('p', { role: 'status', 'aria-live': 'polite' }, t(status.key, status.values ?? {})) : null,
          session ? h(WebdavPanel, { t, disabled: busy || pullingDraft || editorFailed || session.concealed, onPull: handlePull, onBusy: setTransferring }) : null,
        ),
      )
    }

    /** Backups include credentials; pulls only stage a draft for Apply YAML. */
    function WebdavPanel({ t, disabled, onPull, onBusy }) {
      const [settings, setSettings] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [password, setPassword] = React.useState('')
      const [pending, setPending] = React.useState(false)
      const [status, setStatus] = React.useState(null)
      const id = React.useId()

      const load = React.useCallback(async () => {
        try {
          const response = await fetch(WEBDAV_SETTINGS_URL, { credentials: 'same-origin' })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(data?.message ?? `HTTP ${response.status}`)
          setSettings(data)
          setDraft({ url: data.url ?? '', username: data.username ?? '', directory: data.directory ?? '', filename: data.filename ?? '' })
        } catch (error) { setStatus({ key: 'webdav.failed', values: { message: messageOf(error) } }) }
      }, [])

      React.useEffect(() => { void load() }, [load])

      // Persist the draft (and a newly typed password) so backup/restore work
      // in one click. `silent` keeps the explicit "saved" line for the button.
      const save = async (silent = false) => {
        if (pending || draft === null) return false
        setPending(true)
        if (!silent) setStatus(null)
        try {
          const response = await fetch(WEBDAV_SETTINGS_URL, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            // The Host settings contract uses the config field names.
            body: JSON.stringify({
              webdavUrl: draft.url ?? '', webdavUsername: draft.username ?? '',
              webdavDirectory: draft.directory ?? '', webdavFilename: draft.filename ?? '',
            }),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(data?.message ?? `HTTP ${response.status}`)
          if (password !== '') {
            const stored = await fetch(WEBDAV_CREDENTIAL_URL, {
              method: 'POST', credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ password }),
            })
            const storedData = await stored.json().catch(() => null)
            if (!stored.ok) throw new Error(storedData?.message ?? `HTTP ${stored.status}`)
            setPassword('')
          }
          await load()
          if (!silent) setStatus({ key: 'webdav.saved' })
          return true
        } catch (error) {
          setStatus({ key: 'webdav.failed', values: { message: messageOf(error) } })
          return false
        } finally { setPending(false) }
      }

      // Only hit the settings route when the draft actually differs from the
      // saved view or a password was typed.
      const ensureSaved = async () => {
        if (draft === null) return false
        const changed = password !== ''
          || ['url', 'username', 'directory', 'filename']
            .some(key => (draft[key] ?? '').trim() !== String(settings?.[key] ?? ''))
        if (!changed) return true
        return save(true)
      }

      const backup = async () => {
        if (pending || disabled) return
        if (draft === null || draft.url.trim() === '') { setStatus({ key: 'webdav.needUrl' }); return }
        if (!window.confirm(t('webdav.backupConfirm'))) return
        onBusy(true)
        setStatus({ key: 'webdav.backingUp' })
        try {
          if (!await ensureSaved()) return
          setPending(true)
          const response = await fetch(WEBDAV_BACKUP_URL, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            // Backups always carry the plaintext keys; the visibility switch
            // only controls whether the editor shows them.
            body: JSON.stringify({ includeCredentials: true }),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(data?.message ?? `HTTP ${response.status}`)
          await load()
          setStatus({ key: data?.verifiedAfterError ? 'webdav.backupVerified' : 'webdav.backupDone', values: { bytes: data?.bytes ?? 0, path: data?.path ?? '' } })
        } catch (error) { setStatus({ key: 'webdav.failed', values: { message: messageOf(error) } }) }
        finally { setPending(false); onBusy(false) }
      }

      const restore = async () => {
        if (pending || disabled) return
        if (draft === null || draft.url.trim() === '') { setStatus({ key: 'webdav.needUrl' }); return }
        onBusy(true)
        setStatus({ key: 'webdav.pulling' })
        try {
          if (!await ensureSaved()) return
          setPending(true)
          const response = await fetch(WEBDAV_RESTORE_URL, { credentials: 'same-origin' })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(data?.message ?? `HTTP ${response.status}`)
          if (typeof data?.yaml !== 'string' || !data.yaml.trim()) throw new Error(t('my.empty'))
          onPull(data.yaml)
          setStatus(null)
          await load()
        } catch (error) { setStatus({ key: 'webdav.failed', values: { message: messageOf(error) } }) }
        finally { setPending(false); onBusy(false) }
      }

      const field = (key, labelKey, props = {}) => h('label', { htmlFor: `${id}-${key}` }, t(labelKey),
        h('input', {
          id: `${id}-${key}`, value: draft?.[key] ?? '', disabled: pending || disabled,
          onChange: event => setDraft(current => ({ ...current, [key]: event.target.value })), ...props,
        }))

      return h('details', { className: 'dsh-nd-webdav' },
        h('summary', null, t('webdav.title')),
        h('p', { className: 'dsh-nd-settings-description' }, t('webdav.description')),
        draft === null
          ? null
          : h(React.Fragment, null,
            field('url', 'webdav.url', { type: 'url', placeholder: 'https://dav.example.com/remote.php/dav/files/user', spellCheck: false }),
            field('username', 'webdav.username', { autoComplete: 'off', spellCheck: false }),
            h('label', { htmlFor: `${id}-password` }, t('webdav.password')),
            h('input', {
              id: `${id}-password`, type: 'password', value: password, autoComplete: 'new-password',
              disabled: pending || disabled, onChange: event => setPassword(event.target.value),
            }),
            h('p', { className: 'dsh-nd-settings-description' }, t(settings?.credentialStored ? 'webdav.credentialStored' : 'webdav.credentialEmpty')),
            field('directory', 'webdav.directory', { placeholder: 'dsh-backup', spellCheck: false }),
            field('filename', 'webdav.filename', { spellCheck: false }),
            settings?.lastBackup !== '' && settings?.lastBackup !== undefined
              ? h('p', { className: 'dsh-nd-settings-description' }, t('webdav.lastBackup', { filename: settings.lastBackup, time: settings.lastBackupAt }))
              : null,
            settings?.lastRestoreAt !== '' && settings?.lastRestoreAt !== undefined
              ? h('p', { className: 'dsh-nd-settings-description' }, t('webdav.lastRestore', { time: settings.lastRestoreAt }))
              : null,
            h('p', { className: 'dsh-nd-settings-warning' }, t('webdav.warning')),
            h('div', { className: 'dsh-nd-catalog-actions' },
              h('button', { type: 'button', className: 'dsh-nd-action', disabled: pending || disabled, onClick: () => { void save() } }, t('webdav.save')),
              h('button', { type: 'button', className: 'dsh-nd-action', disabled: pending || disabled, onClick: backup }, t('webdav.backup')),
              h('button', { type: 'button', className: 'dsh-nd-action', disabled: pending || disabled, onClick: restore }, t('webdav.restore')),
            ),
          ),
        status !== null ? h('p', { role: 'status', 'aria-live': 'polite' }, t(status.key, status.values ?? {})) : null,
      )
    }

    function Notifier(props) {
      const { t, openSession } = props
      const tRef = React.useRef(t)
      tRef.current = t
      const [toast, setToast] = React.useState(null)
      const timerRef = React.useRef(0)

      React.useEffect(() => {
        let disposed = false

        const present = async (payload) => {
          if (disposed) return
          const { title, body } = notificationCopy(payload, tRef.current)
          const open = () => {
            if (typeof openSession === 'function' && typeof payload.sessionId === 'string') {
              try {
                openSession(payload.sessionId)
              } catch {
                // Opening the Session is best effort.
              }
            }
            try {
              window.focus()
            } catch {
              // Focusing is best effort.
            }
          }
          try {
            if (await deliverOutcome(title, body, payload, open, () => !disposed)) return
          } catch {
            // Permission granted but delivery failed: keep the result visible in the app.
          }
          if (disposed) return
          setToast({ id: payload.id, title, body, open })
          window.clearTimeout(timerRef.current)
          timerRef.current = window.setTimeout(() => {
            if (!disposed) setToast(null)
          }, 8000)
        }

        let disconnect = () => {}
        try {
          disconnect = subscribeNotifications(payload => { void present(payload) }, updateStreamState)
        } catch {
          updateStreamState('reconnecting')
        }

        const openRequestedSession = (sessionId) => {
          if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) return
          openSession?.(sessionId)
          window.focus()
        }
        const workerMessage = (event) => {
          if (event.data?.type === 'notify-desk:open-session') openRequestedSession(event.data.sessionId)
        }
        navigator.serviceWorker?.addEventListener('message', workerMessage)
        const prefix = '#notify-desk-session='
        if (window.location.hash.startsWith(prefix)) {
          try {
            const sessionId = decodeURIComponent(window.location.hash.slice(prefix.length))
            history.replaceState(null, '', window.location.pathname + window.location.search)
            openRequestedSession(sessionId)
          } catch { /* Malformed external fragment: do not navigate. */ }
        }

        return () => {
          disposed = true
          navigator.serviceWorker?.removeEventListener('message', workerMessage)
          disconnect()
          window.clearTimeout(timerRef.current)
        }
      }, [])

      if (toast === null) return null
      return h(
        'div',
        { className: 'dsh-nd-toast', role: 'status', 'aria-live': 'polite', onClick: toast.open },
        h('div', { className: 'dsh-nd-toastTitle' }, toast.title),
        h('div', { className: 'dsh-nd-toastBody' }, toast.body),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'notify-desk: dictionaries')
        ctx.effect(() => ensureStyles(), 'notify-desk: styles')

        // Declared seat at the bottom of Settings → Models; absent on older DSH builds.
        ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
          name: 'settings.models.footer', id: 'notify-desk.models-settings', order: 100, locale: NS,
        }, ModelsFooterSettings))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'notify-desk.auto-compaction-stats', order: 2, locale: NS,
        }, AutoCompactionStats))
        ctx.effect(function* () {
          yield ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
            name: 'conversation.input.model.options',
            id: 'notify-desk.options',
            order: -1,
            locale: NS,
          }, OptionRows))
          yield ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
            name: 'conversation.input.model.pane',
            key: PANE_NOTIFY,
            locale: NS,
          }, NotifyPane))
          yield ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
            name: 'conversation.input.model.pane',
            key: PANE_RETRY,
            locale: NS,
          }, RetryPane))
          yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'notify-desk.notifier',
            locale: NS,
            inject: () => ({
              openSession: (sessionId) => {
                try {
                  ctx.get('uiWorkspace')?.openSession(sessionId)
                } catch {
                  // Navigation is optional; the notification still dismisses.
                }
              },
            }),
          }, Notifier))
        }, 'notify-desk: slots')
      },
    }
  },
})
