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
    const h = React.createElement

    /** Client locale namespace owned by this bundle. */
    const NS = 'notifyDesk'
    /** Authenticated Host route holding the two Session toggles. */
    const STATE_URL = '/plugin/notify-desk/state'
    /** Authenticated Host SSE route carrying final outcomes. */
    const EVENTS_URL = '/plugin/notify-desk/events'
    /** Root-menu pane key for the notification settings. */
    const PANE_NOTIFY = 'notify-desk.notify'
    /** Root-menu pane key for the continuation settings. */
    const PANE_RETRY = 'notify-desk.retry'
    /** Shared defaults; the Host owns the durable copy. */
    const DEFAULTS = { notify: true, autoContinue: false, limits: null }

    const en = {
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
      const kinds = ['completed', 'failed', 'stopped', 'blocked', 'retry-stopped', 'input-required']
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
    function Switch({ checked, label, disabled, describedBy, onChange }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          'aria-describedby': describedBy,
          disabled,
          autoFocus: true,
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
