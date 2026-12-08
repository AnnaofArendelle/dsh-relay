# Notify desk

Browser completion notifications and automatic continuation for DeepSeek Harness Sessions.

## Install on a fresh DSH

The bundle declares no `engines.dsh` and no DSH peer dependencies, so any DSH release may load it. Features that need a newer API hide themselves instead of failing: the model-menu switches need the model-menu option slots, the plugin-details retry form needs the bundle configuration seat, and model import/export needs the Models footer seat plus the profile configuration editor. Notification and auto-continuation code paths only need the agent registry and a Web server. Older releases are best effort and were not verified here; the version used for development was `0.2.2-rc.5`. The plugin is plain JavaScript: no build step or npm publishing is required.

### Web UI

1. Open **Plugins → Add plugin** in the DSH instance you want to use.
2. Enter this public Git repository address:

   ```text
   https://github.com/AnnaofArendelle/dsh-notify-desk.git
   ```

3. Review the source and install it. Enable **Notify desk** / **通知台** if the result offers **Enable now**. Installation affects the current profile.
4. Follow any restart message; otherwise refresh the browser if the new controls have not appeared.
5. Open **Model → Notify when done → Allow system notifications**, grant permission, and choose **Send test notification**. Confirm **Automatic notifications: connected** before testing a real task or question.

The repository is public; installation does not require a GitHub token. The DSH server must be able to reach GitHub. Switching npm registries alone does not fix GitHub connectivity.

### CLI alternative

Run this on the machine running DSH, using the profile that serves your Web UI (usually `web`):

```sh
dsh plugin --profile web add https://github.com/AnnaofArendelle/dsh-notify-desk.git
```

If `dsh` is not on your PATH, use your installation's normal DSH launcher with the same arguments. If the CLI reports that a restart is required, restart that DSH instance, then refresh its page.

If Git installation is unavailable but the repository can be downloaded, clone it on the **DSH server** into a persistent directory:

```sh
git clone https://github.com/AnnaofArendelle/dsh-notify-desk.git /path/to/dsh-notify-desk
```

Then enter that directory's **absolute server path** in **Add plugin**. Keep the directory in place while the linked plugin is installed. A path on the phone or Windows browser machine is not a path on a remote DSH server.

For system notifications, use trusted HTTPS (or local `localhost`/loopback), allow notifications in both browser and OS settings, and keep the page/PWA connected. PWA installation is optional and supplied by DSH itself. The default is notifications **on**, automatic retries **off**. There is no closed-app Web Push.

## What it does

- **Notify when done** raises a browser notification when a root Session finishes, fails, is stopped, or waits for input. It is on by default for every Session. Completion notifications show the final reply text, with the Session name in the title.
- **Input required** sends a reminder as soon as an interactive question opens, without waiting for the turn to end. The notification contains the question and option labels; clicking returns to DSH to answer. It follows the same notification switch and never submits an answer.
- **Auto-retry on error** queues one follow-up turn when a turn ends in an error, an output-token limit, or a non-user interruption. It is off until you enable it.

Both switches live in the composer's model menu, below **Model** and **Effort**; open a row to see its switch and description. The values are stored per Session in the running host, so a new Session starts from the configured defaults and a host restart returns every Session to them. Clicking a notification opens the Session that finished.

## Limits and caveats

- Reply/question previews are plain text capped at 1,200 Unicode characters; the OS may fold or truncate them further. Click to read the full response. Reasoning, tool results, question details and submitted answers are excluded. Recognizable token/private-key formats are redacted, but this is not a general secret detector. Previews may be visible on the lock screen; use OS notification privacy settings or disable the Session's notifications if needed.

- Notifications arrive while a DSH page or its built-in PWA is open and connected. Android may suspend background pages/apps; closing the app stops new delivery. There is no Web Push subscription.
- DSH already supplies its own PWA manifest and installation support. Use your browser's **Install app** / **Add to Home screen** menu; this plugin adds no installation button or duplicate manifest.
- Open **Model → Notify when done → Allow system notifications** to grant permission manually. Then choose **Send test notification** and check Android's notification shade or Windows' notification center. OS notification settings and Do Not Disturb can affect display.
- The same pane shows **Automatic notifications: connected** when the server event stream is open. The test button checks local display only; task outcomes arrive over that stream. Each page connects independently, and only display is briefly coordinated across tabs, so a dormant or old tab cannot indefinitely block a new subscriber.
- The plugin uses `ServiceWorkerRegistration.showNotification()` for Android, with a desktop `Notification` fallback. Its worker is limited to `/plugin/notify-desk/`; it never intercepts requests, caches pages, or replaces the DSH root worker.
- A trusted HTTPS connection is required. If permission is unavailable or display fails, a notice appears inside the page. Click a system notification to return to the corresponding Session; already displayed worker notifications can reopen DSH even after its page closes.
- Runtime errors without a recorded `turn/end` also produce failure notifications. When both runtime and durable error events describe the same failure, only one alert is sent. If auto-retry is enabled, intermediate failures stay silent; exhausting retries or being unable to start a continuation sends a final notice.
- Automatic continuation never overrides a human stop: pressing Stop ends the episode. It also stops on a completed turn, a blocked turn, the retry limit, or the wall-clock timeout.
- Subagent Sessions neither notify nor auto-retry; their parent Session owns the outcome.

## Configuration

### Automatic context compaction

The **Auto context compaction** section at the top of **Settings → Models** offers a hard schedule alongside DSH pressure compaction:

- **Steps** awaits native `compactRegion` before the next model step, inside the same open turn. DSH naturally uses the updated summary for its next request; the plugin never cancels the turn or sends a continuation message. A final step is handled by the awaited `agent/turn-stopping` hook.
- **Turns** checks the closing turn in that same hook, compacts before its normal end commits, and does not manufacture a new turn. A turn already covered by a closing compaction is not counted again.
- **Scope** applies the schedule globally, to one provider, or to one exact provider/model. Matching routes use the scheduled boundary; other routes retain ordinary pressure-based compaction.
- The foldable icon-and-step-count pill beside the existing session-stat pills shows steps/turns since the last successful compaction and the total successful count. Counts come from the durable session log and reset only after a successful compaction (manual or automatic).

If no safe history prefix exists, or summarization fails (including a summary that does not shrink the original), the plugin reports the compaction failure and lets the existing run continue with its unchanged history. It retries only after fresh work or a relevant policy change. Genuine user/parent cancellation still stops the run.

To make hard-limit mode authoritative, this bundle enables `dsh-compaction-basic` with its native `auto` pressure listeners disabled. Notify-desk invokes pressure compaction for routes outside the selected scope. Native overflow-recovery and model-switch pressure listeners are therefore also suppressed by the backend setting; `/compact` remains available for manual use when that command is configured. The compaction backend, token meter and summarization route must be available.



Open **Settings → Models** and find **Model request retries** below the provider rows. Choose the model provider, select **Limited** and enter a positive whole number (1 or higher), or select **Unlimited**, then click **Save**. Counts are extra attempts after the initial request. Provider settings are persisted through DSH's configuration editor and survive restart. Existing requests may keep the policy captured when they began.

Finite mode changes the provider's native `retryPolicy.maxRetries`, preserving its eligible failure codes, backoff and unrelated configuration. Unlimited uses DSH's native `always` mode, which retries **every** model-request failure—including invalid credentials and exhausted quota—until success, cancellation or disposal. Repeated requests can incur charges. Switching back to finite mode restores normal eligibility handling.

This affects the selected provider across the current profile, and is independent of the chat **Auto-retry on error** feature that adds follow-up messages after a turn fails. Existing chat toggles, follow-up retry limits and notifications are unchanged. Supported provider configurations: pi-ai providers, DeepSeek API key and DeepSeek account. A profile configuration editor and enabled DSH LLM retry executor are required. Expression-based provider/policy configurations are not modified by this form.

### YAML mode on the Models page

At the bottom of **Settings → Models**, **YAML mode** shows every configured model provider as one YAML block — the provider blocks, models, endpoints and (when enabled) the resolved API keys — in a textarea you can copy and paste as a whole.

- **Show keys in plaintext** reloads the block with `apiKey:` values filled in. While it is off the block is masked and read-only, so an accidental apply cannot overwrite a key with bullets.
- **Apply YAML** extracts pasted `apiKey` values into DSH's credential store first, removes them from the configuration, then writes the configuration through `configEditor`. The form above refreshes from the saved profile, so YAML edits appear in the form.
- **Reload** re-reads the profile, discarding unsaved text.

Placement note: DSH provides no header seat that knows which settings section is active — `settings.action` renders in the Settings header for every section — so the switch lives in the Models page's own extension area rather than its top-right corner. A true form/YAML mode swap would mean replacing the Models section wholesale; this panel adds to it instead.

### Existing auto-continuation options

Change these values in the profile's `cordis.patch.yml` under the `notify-desk` entry:

| Key | Default | Meaning |
|---|---|---|
| `notifyByDefault` | `true` | Notification state for a Session without a stored choice. |
| `autoContinueByDefault` | `false` | Auto-retry state for a Session without a stored choice. |
| `maxAutoRetries` | `5` | Follow-up turns queued in one continuation episode. |
| `autoRetryTimeoutMinutes` | `20` | Wall-clock limit for one continuation episode. |
| `autoRetryDelayMs` | `1500` | Delay before queueing a continuation, so the failed driver can settle. |

## Routes

The Host also provides owner-authenticated `GET/POST /plugin/notify-desk/native-retry` for reading sanitized native retry settings and saving a selected provider's retry policy. This endpoint never returns credentials.

The Host half registers two owner-authenticated routes under `/plugin/notify-desk/`: `state` (GET/POST JSON) and `events` (SSE), plus the anonymous `sw.js` (GET/HEAD JavaScript only) used for notification display and clicks. The worker serves no Session data and receives no push messages. These routes exist only in profiles with a Web server.

## Validation

Run `npm test` (or `node --test tests/*.test.mjs`) for worker-click, route, permission, mobile delivery, fallback and disposal tests. Real OS notification delivery requires an authorized browser/device and is not established by unit tests alone.
