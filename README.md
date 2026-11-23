# Notify desk

Browser completion notifications and automatic continuation for DeepSeek Harness Sessions.

## What it does

- **Notify when done** raises a browser notification when a root Session finishes, fails, is stopped, or waits for input. It is on by default for every Session.
- **Auto-retry on error** queues one follow-up turn when a turn ends in an error, an output-token limit, or a non-user interruption. It is off until you enable it.

Both switches live in the composer's model menu, below **Model** and **Effort**; open a row to see its switch and description. The values are stored per Session in the running host, so a new Session starts from the configured defaults and a host restart returns every Session to them. Clicking a notification opens the Session that finished.

## Limits and caveats

- Notifications arrive while a DSH page or its built-in PWA is open and connected. Android may suspend background pages/apps; closing the app stops new delivery. There is no Web Push subscription.
- DSH already supplies its own PWA manifest and installation support. Use your browser's **Install app** / **Add to Home screen** menu; this plugin adds no installation button or duplicate manifest.
- Open **Model → Notify when done → Allow system notifications** to grant permission manually. Then choose **Send test notification** and check Android's notification shade or Windows' notification center. OS notification settings and Do Not Disturb can affect display.
- The same pane shows **Automatic notifications: connected** when the server event stream is open. The test button checks local display only; task outcomes arrive over that stream. Each page connects independently, and only display is briefly coordinated across tabs, so a dormant or old tab cannot indefinitely block a new subscriber.
- The plugin uses `ServiceWorkerRegistration.showNotification()` for Android, with a desktop `Notification` fallback. Its worker is limited to `/plugin/notify-desk/`; it never intercepts requests, caches pages, or replaces the DSH root worker.
- A trusted HTTPS connection is required. If permission is unavailable or display fails, a notice appears inside the page. Click a system notification to return to the corresponding Session; already displayed worker notifications can reopen DSH even after its page closes.
- Automatic continuation never overrides a human stop: pressing Stop ends the episode. It also stops on a completed turn, a blocked turn, the retry limit, or the wall-clock timeout.
- Subagent Sessions neither notify nor auto-retry; their parent Session owns the outcome.

## Configuration

Change these values in the profile's `cordis.patch.yml` under the `notify-desk` entry:

| Key | Default | Meaning |
|---|---|---|
| `notifyByDefault` | `true` | Notification state for a Session without a stored choice. |
| `autoContinueByDefault` | `false` | Auto-retry state for a Session without a stored choice. |
| `maxAutoRetries` | `5` | Follow-up turns queued in one continuation episode. |
| `autoRetryTimeoutMinutes` | `20` | Wall-clock limit for one continuation episode. |
| `autoRetryDelayMs` | `1500` | Delay before queueing a continuation, so the failed driver can settle. |

## Routes

The Host half registers two owner-authenticated routes under `/plugin/notify-desk/`: `state` (GET/POST JSON) and `events` (SSE), plus the anonymous `sw.js` (GET/HEAD JavaScript only) used for notification display and clicks. The worker serves no Session data and receives no push messages. These routes exist only in profiles with a Web server.

## Validation

Run `npm test` (or `node --test tests/*.test.mjs`) for worker-click, route, permission, mobile delivery, fallback and disposal tests. Real OS notification delivery requires an authorized browser/device and is not established by unit tests alone.
