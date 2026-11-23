# Notify desk

Browser completion notifications and automatic continuation for DeepSeek Harness Sessions.

## What it does

- **Notify when done** raises a browser notification when a root Session finishes, fails, is stopped, or waits for input. It is on by default for every Session.
- **Auto-retry on error** queues one follow-up turn when a turn ends in an error, an output-token limit, or a non-user interruption. It is off until you enable it.

Both switches live in the composer's model menu, below **Model** and **Effort**; open a row to see its switch and description. The values are stored per Session in the running host, so a new Session starts from the configured defaults and a host restart returns every Session to them. Clicking a notification opens the Session that finished.

## Limits and caveats

- Notifications arrive in an open DSH page. Closing the page stops them; there is no service worker or push subscription.
- Browsers require a secure context for system notifications. On a plain HTTP origin, a browser may refuse them; the plugin then shows an in-page notice in the top-right corner.
- The first user gesture in the page asks for notification permission when it is still undecided.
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

The Host half registers two owner-authenticated routes under `/plugin/notify-desk/`: `state` (GET/POST JSON) and `events` (SSE). They exist only in profiles with a Web server.
