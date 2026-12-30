<p align="center">
  <img src="icon.svg" width="96" alt="DSH Relay">
</p>

<h1 align="center">DSH Relay</h1>

<p align="center">
  <strong>Session utilities for DeepSeek Harness</strong><br>
  Notifications · automatic continuation · native request retries · scheduled context compaction · model configuration management
</p>

<p align="center">
  <a href="https://github.com/AnnaofArendelle/dsh-relay/actions/workflows/ci.yml"><img src="https://github.com/AnnaofArendelle/dsh-relay/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/AnnaofArendelle/dsh-relay/releases"><img src="https://img.shields.io/github/package-json/v/AnnaofArendelle/dsh-relay?label=version" alt="version"></a>
  <img src="https://img.shields.io/badge/DSH-0.2.2--rc.5-blue" alt="DSH 0.2.2-rc.5">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

**DSH Relay** is an installable plugin bundle for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) that keeps long-running Agent tasks under control: it raises notifications when sessions finish or need input, retries failed model requests, continues failed turns, compacts context on a schedule you define, and manages model configuration — including WebDAV backup.

> **Naming note**: the repository is `dsh-relay`. For compatibility with existing installs, the internal package name `@local/notify-desk`, the plugin id `notify-desk`, and the route prefix `/plugin/notify-desk/` are unchanged.

## Table of Contents

- [Features](#features)
- [Quick Start](#quick-start)
- [Installation](#installation)
- [Usage](#usage)
- [Configuration](#configuration)
- [Privacy and Limits](#privacy-and-limits)
- [FAQ](#faq)
- [Project Structure](#project-structure)
- [Contributing](#contributing)
- [License](#license)

## Features

- 🔔 **Session notifications** — get notified when a root session finishes, fails, stops, or needs input; click to jump back.
- 🔁 **Auto-retry on error** — queue a bounded follow-up turn after eligible failures (off by default).
- 🚦 **Native request retries** — configure each provider's DSH request-level retry policy, persisted across restarts.
- 🗜️ **Scheduled context compaction** — compact at a step or turn threshold, inside the running Agent, without canceling the turn.
- 📊 **Compaction statistics** — a pill in the composer dock shows steps/turns since the last successful compaction.
- 📦 **Model configuration YAML** — view, copy, and apply provider configuration as one YAML block.
- ☁️ **WebDAV backup** — back the YAML up to your own WebDAV server and pull it back for review.

### Three mechanisms, three different jobs

- **Native request retries** retry a failed model request — no new chat turn.
- **Auto-retry on error** starts a new turn with a plugin-added follow-up message.
- **Scheduled compaction** waits at a safe boundary inside the original turn, compacts, and lets the same Agent loop continue — no cancellation, no synthetic messages.

## Quick Start

1. In DSH, open **Plugins → Add plugin** and paste:

   ```text
   https://github.com/AnnaofArendelle/dsh-relay.git
   ```

2. Review and install; enable **DSH Relay** if offered.
3. Open the composer's model menu → **Notify when done**, grant notifications, and send a test notification.

Full options and configuration live in [Installation](#installation) and [Configuration](#configuration). CLI and local-directory installs are described there too.

## Installation

### Requirements

- A DSH Web GUI whose **server** can reach GitHub. The public repository needs no token.
- Developed and verified against **DSH `0.2.2-rc.5`**; other versions are unverified. The bundle declares no `engines.dsh` range — **being installable is not a compatibility guarantee**.
- System notifications need trusted HTTPS (or loopback) plus browser and OS permission.
- No build step or npm publishing for installation. The bundled YAML editor loads on demand from the DSH server, not a CDN.

### Web GUI

1. **Plugins → Add plugin** and enter the repository URL above.
2. Review the source, install, and enable **DSH Relay** (older releases may show *Notify desk / 通知台*).
3. Follow any restart notice; otherwise refresh the page if controls are missing.
4. In the model menu → **Notify when done**, allow system notifications and send a test one.

### CLI

On the machine running DSH, for the profile that serves the Web GUI (usually `web`):

```sh
dsh plugin --profile web add https://github.com/AnnaofArendelle/dsh-relay.git
```

### Local directory

Clone on the **DSH server**, then add the absolute server-side path in **Add plugin**:

```sh
git clone https://github.com/AnnaofArendelle/dsh-relay.git /path/to/dsh-relay
```

Keep the directory in place while the linked plugin is installed. Installation and configuration affect the current DSH profile.

## Usage

### Session notifications and auto-continuation

Both switches live in the composer's model menu. Defaults: notifications **on**, auto-continue **off**. Completion notifications carry the final reply preview; interactive questions notify immediately with the question and option labels (never an answer). Clicking a notification returns to that session; the panel shows **Automatic notifications: connected** when the server stream is open. Session switches live in Host memory — new sessions start from the configured defaults, and a restart restores them. Auto-continuation ends on completion, input, a human stop, the retry limit, or the timeout. Subagent sessions neither notify nor auto-retry; their parent owns the outcome.

### Scheduled context compaction

Enable it in **Settings → Models**, then choose the unit, threshold, and scope.

- **Steps** awaits native `compactRegion` before the next model step, inside the same open turn; a final step is handled by the awaited `agent/turn-stopping` hook.
- **Turns** checks the closing turn in that hook and compacts before the normal end commits — no manufactured turn, no double counting.
- **Failure handling**: with no safe history prefix or a failed summary, the existing history is kept and the run continues; the same boundary is never retried twice.
- **Scope only gates triggering.** The counters cover the whole session since the last successful compaction — they are not per-provider counters. Counts reset only after a successful compaction (manual or automatic).

> **Native policy trade-off**: the install patch enables `dsh-compaction-basic` with `auto: false`, so the scheduled thresholds stay authoritative. Since 1.7.0 the plugin re-adds step-pressure fallback (non-matching routes) and context-overflow recovery (all routes); only the native model-switch pre-check remains unavailable — a failed switch self-heals through overflow recovery. Switching the schedule off does not undo the patch. Review [cordis.patch.yml](cordis.patch.yml) before adopting this policy.

### Native model request retries

In **Settings → Models → Model request retries**, pick a provider, then **Limited** (a positive whole number) or **Unlimited**, and save. Counts are extra attempts after the initial request. Finite mode edits `retryPolicy.maxRetries`, preserving eligible codes and backoff; unlimited uses DSH's `always` mode, which retries **every** failure — including invalid credentials — until success or cancellation. Settings persist in the profile; in-flight requests may keep their captured policy. Supported: recognized pi-ai, DeepSeek API key, and DeepSeek account configurations; expression-based configs are never rewritten.

**Unlimited retries can incur sustained request charges.** It is not a fault-repair mechanism.

### Model configuration YAML and WebDAV backup

**Settings → Models → YAML mode** renders every configured provider as one YAML block:

- **Show keys in plaintext** reloads the block with resolved `apiKey` values; masked is the default and read-only.
- **Apply YAML** stores pasted keys into DSH's credential store first, then writes the configuration via `configEditor`.
- **Reload** re-reads the profile and discards unsaved text.

Inside YAML mode, the collapsible **WebDAV backup** section proxies your own WebDAV server through owner-authenticated Host routes (browsers cannot call WebDAV directly — no CORS headers):

- **Backups always include plaintext API keys** (with a confirmation); the plaintext switch only controls whether the editor displays them.
- File names support `{timestamp}` for dated snapshots; the last concrete file name is remembered as the default pull target.
- **Pull from WebDAV** stages the backup directly in the syntax-highlighted YAML editor. Green `+` lines are additions; red `−` lines are read-only comparisons. Enable **Show keys in plaintext** to edit in place and see the diff update. One click on **Apply YAML** writes the draft and its credentials. **Undo pull** restores your previous draft.
- The masked view is read-only and omits `apiKey` values. Identical visible content can still hide key changes. Red lines describe text differences, not forced deletions: Apply merges objects, preserves omitted object fields and replaces arrays.
- **Interrupted upload responses**: since 1.9.1, a PUT timeout/connection error triggers one fresh, read-only GET (15-second deadline, 512 KiB streaming limit). Only a full HTTP 200 response with bytes identical to the uploaded YAML confirms success and updates the last-backup time. A missing/different/unreadable file yields `webdav-upload-unconfirmed`, leaves the last successful time unchanged, and never blindly retries PUT. DNS, TLS, timeout, and network failures have sanitized classifications; no raw credential-bearing diagnostics are returned.
- Server address must be `https://` (loopback http allowed), inline `user:pass` URLs are refused, and the WebDAV password lives in DSH's credential store — never in configuration, never echoed back.

> **Careful with backups**: a plaintext backup means your API keys leave this machine and live on the WebDAV server. Check that server's trust and access control first, and never paste plaintext YAML into public issues or Git.

## Configuration

Configuration lives under the profile's `notify-desk` entry; edit it through DSH's configuration surfaces. Do not copy server credentials into the repository.

| Key | Default | Meaning |
| --- | --- | --- |
| `notifyByDefault` | `true` | Notification state for new Sessions |
| `autoContinueByDefault` | `false` | Auto-retry state for new Sessions |
| `maxAutoRetries` | `5` | Follow-up turns per continuation episode |
| `autoRetryTimeoutMinutes` | `20` | Wall-clock limit per continuation episode |
| `autoRetryDelayMs` | `1500` | Delay before queueing a continuation |
| `autoCompactionEnabled` | `false` | Scheduled compaction master switch |
| `autoCompactionUnit` | `steps` | `steps` or `turns` |
| `autoCompactionInterval` | `20` | Positive integer threshold |
| `autoCompactionScope` | `global` | `global`, `provider`, or `model` |
| `autoCompactionProvider` | `''` | Provider id for scoped schedules |
| `autoCompactionModel` | `''` | Model id for exact-model scopes |
| `webdavUrl` / `webdavUsername` / `webdavDirectory` / `webdavFilename` | see [webdav-settings.js](webdav-settings.js) | WebDAV target; the password is a credential record, never configuration |

Scheduled-compaction and WebDAV settings persist through DSH's configuration editor — unlike the in-memory session switches. The route picker has a known limitation with some configuration structures; an empty list does not prove DSH has no models.

## Privacy and Limits

- Previews are plain text capped at 1,200 Unicode characters; no reasoning, tool results, or submitted answers. Recognizable token/key formats are redacted — **this is not a general secret detector**. Lock-screen visibility is an OS concern.
- Notifications need an open page or the DSH PWA; Android may suspend background pages. **No closed-app Web Push.** PWA installation is DSH's own.
- The notification Service Worker is scoped to `/plugin/notify-desk/`; it never intercepts requests or caches pages.
- Sensitive Host routes require owner authentication on both carrier contracts; the anonymous worker serves no session data.

## FAQ

**Why does the plugin disable the compaction backend's automatic listeners?**
So the scheduled step/turn thresholds stay the actual trigger — native pressure compaction would usually fire first and reset the counters. Since 1.7.0 the plugin re-adds pressure fallback and overflow recovery; see the [trade-off note](#scheduled-context-compaction).

**Is the compaction counter per provider or model?**
No. It counts the whole session since the last successful compaction. A scoped schedule only decides *where* triggering is allowed.

**Do WebDAV backups include my API keys?**
Yes — always, after an explicit confirmation, because that is what makes a backup restorable. The visibility switch only affects the editor. Restored documents are applied manually and keys land in DSH's credential store.

**Which platforms are supported?**
The regression suite and real Web API checks pass on Linux s390x (local installs) and Linux x86-64 (official npm DSH, CI, and Codespaces). Other DSH versions and platforms are unverified.

**Is there closed-app Web Push?**
No. See [Privacy and Limits](#privacy-and-limits).

## Project Structure

| File | Role |
| --- | --- |
| [index.js](index.js) | Host entry: session outcomes, notification stream, auto-continuation |
| [client.js](client.js) | Client slots, settings UI, statistics popover, notification display |
| [auto-compaction.js](auto-compaction.js) | Scheduled compaction, in-turn native compaction, durable statistics projection |
| [native-retry-settings.js](native-retry-settings.js) | Provider request-level retry configuration |
| [config-file-settings.js](config-file-settings.js) | Model configuration and credential import/export |
| [webdav-settings.js](webdav-settings.js) | WebDAV backup/restore proxy for the YAML view |
| [notification-content.js](notification-content.js) | Notification text extraction, trimming, known-secret redaction |
| [sw.js](sw.js) | System notification display and click navigation |
| [web-auth.js](web-auth.js) | Owner authentication adapter for new and published Web route contracts |
| [config.js](config.js) | Plugin configuration schema |
| [runtime-schema.js](runtime-schema.js) | Runtime library resolution from plugin dependencies or the DSH installation |
| [cordis.patch.yml](cordis.patch.yml) | Install entry, defaults, and compaction backend policy |
| [package.json](package.json) | Manifest, client declaration, test scripts |

## Contributing

Bug reports, documentation improvements, and focused pull requests are welcome. When reporting, please include:

1. DSH version, plugin commit, and browser/device information.
2. Reproduction steps, schedule scope, and expected behavior.
3. Redacted error or session-event snippets — never full sessions, API keys, or plaintext YAML.

Tests run with `npm test`; `npm run test:integration` installs this checkout into an isolated temporary profile and exercises the real Web APIs (redacted evidence, no model credentials). The [CI workflow](.github/workflows/ci.yml) runs both on Linux x86-64 against the official npm DSH release.

Editor development: after changing the [CodeMirror source](editor/index.js), run `npm --prefix editor ci --ignore-scripts`, `npm --prefix editor run build` and `npm --prefix editor run check`. Commit the generated [editor chunk](client.yaml.js) and [third-party notices](editor/THIRD-PARTY.txt). CI checks client bindings, editor state and bundle reproducibility. API checks do not replace in-browser interaction and theme verification.

## License

Released under the [GNU Affero General Public License v3.0](LICENSE). AGPL-3.0 is a strong copyleft license: if you modify DSH Relay and let users interact with it over a network, section 13 requires offering them the Corresponding Source of your version.
