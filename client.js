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
      'notify.label': 'Notify when done',
      'notify.description': 'Send a browser notification when this Session finishes, fails, is stopped, or waits for your input. Each Session has its own switch and starts on; notifications need this page open and browser permission.',
      'retry.label': 'Auto-retry on error',
      'retry.description': 'When a turn ends in an error or interruption, add one follow-up turn so the task continues instead of idling. It stops on completion, a blocked turn, a manual stop, {retries} retries, or {minutes} minutes.',
      'state.on': 'On',
      'state.off': 'Off',
      'permission.pending': 'The first click in this page asks for browser notification permission.',
      'permission.blocked': 'Browser notifications are blocked for this site. An in-page notice still appears; allow notifications in the site settings to use system notifications.',
      'sessionFallback': 'A Session',
      'error.blocked': 'Browser notifications are blocked. Allow notifications for this site in the browser settings.',
      'error.save': 'Could not save the setting: {message}',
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
      'notify.label': '完成后通知',
      'notify.description': '本会话完成、失败、被停止或等待输入时发送浏览器通知。每个会话各自开关，默认开启；通知需要保持页面打开并允许浏览器通知权限。',
      'retry.label': '报错自动重试',
      'retry.description': '回合因报错或中断结束时自动追加一轮继续任务，而不是待机等待输入。任务完成、等待输入、手动停止、达到 {retries} 次重试或 {minutes} 分钟后停止。',
      'state.on': '开启',
      'state.off': '关闭',
      'permission.pending': '首次点击页面时会请求浏览器通知权限。',
      'permission.blocked': '浏览器已阻止本站点通知。页面内仍会显示提示条；如需系统通知，请在站点设置中允许通知。',
      'sessionFallback': '一个会话',
      'error.blocked': '浏览器通知已被阻止，请在浏览器的站点设置中允许通知。',
      'error.save': '无法保存设置：{message}',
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

    function requestPermission() {
      if (typeof Notification === 'undefined') return
      if (notificationPermission() !== 'default') return
      try {
        const pending = Notification.requestPermission()
        if (pending !== undefined && typeof pending.catch === 'function') pending.catch(() => {})
      } catch {
        // A browser may refuse outside a user gesture; the next gesture retries.
      }
    }

    /** Ask on the first gesture only while notifications are believed to be wanted. */
    function requestPermissionIfWanted() {
      if (cache.size === 0) {
        requestPermission()
        return
      }
      for (const value of cache.values()) {
        if (value.notify) {
          requestPermission()
          return
        }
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
        let status
        try {
          const query = navigator.permissions?.query?.({ name: 'notifications' })
          if (query !== undefined) {
            void query.then((result) => {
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
        if (next) requestPermission()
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

      return h(PaneFrame, {
        label: t('notify.label'),
        checked: prefs.notify,
        disabled: locked || pending,
        onChange: change,
        description: t('notify.description'),
        note,
      })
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
        let source
        const controller = typeof AbortController === 'function' ? new AbortController() : undefined

        const present = (payload) => {
          const translate = tRef.current
          const kind = typeof payload.kind === 'string' ? payload.kind : 'completed'
          const detail = typeof payload.detail === 'string' ? payload.detail : ''
          const sessionTitle = typeof payload.sessionTitle === 'string' && payload.sessionTitle !== ''
            ? payload.sessionTitle
            : translate('sessionFallback')
          const title = translate(`notify.title.${kind}`)
          const body = translate(`notify.body.${kind}`, { title: sessionTitle, detail })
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
          if (notificationPermission() === 'granted') {
            try {
              const note = new Notification(title, {
                body,
                tag: `notify-desk:${payload.sessionId ?? ''}`,
              })
              note.onclick = () => {
                open()
                note.close()
              }
              return
            } catch {
              // Fall through to the in-page notice.
            }
          }
          if (disposed) return
          setToast({ id: payload.id, title, body, open })
          window.clearTimeout(timerRef.current)
          timerRef.current = window.setTimeout(() => {
            if (!disposed) setToast(null)
          }, 8000)
        }

        const connect = () => {
          if (disposed) return
          try {
            source = new EventSource(EVENTS_URL)
          } catch {
            return
          }
          source.onmessage = (event) => {
            if (typeof event.data !== 'string') return
            let payload
            try {
              payload = JSON.parse(event.data)
            } catch {
              return
            }
            if (payload !== null && typeof payload === 'object') present(payload)
          }
        }

        if (typeof navigator !== 'undefined' && navigator.locks?.request) {
          // One tab raises each notification; another tab takes over when it closes.
          navigator.locks.request('notify-desk.notifier', { signal: controller?.signal }, () => {
            connect()
            return new Promise(() => {})
          }).catch(() => {})
        } else {
          connect()
        }

        // Browsers require a user gesture for the permission prompt; default-on
        // notifications therefore ask on the first interaction in the page.
        const gesture = () => {
          requestPermissionIfWanted()
        }
        document.addEventListener('pointerdown', gesture, { capture: true, once: true })
        document.addEventListener('keydown', gesture, { capture: true, once: true })

        return () => {
          disposed = true
          document.removeEventListener('pointerdown', gesture, true)
          document.removeEventListener('keydown', gesture, true)
          controller?.abort()
          source?.close()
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
