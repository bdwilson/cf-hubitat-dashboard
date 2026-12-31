# CLAUDE.md — Hubitat Dashboard (Cloudflare Worker)

This file gives future Claude sessions enough context to be useful immediately. **Read this before making any changes.**

## What this is

A Smartly-style replacement dashboard for Hubitat Elevation, hosted on a Cloudflare Worker with config persisted in KV. Designed for locks, garage doors, presence sensors, virtual image devices, mode/HSM controls, and dashboard links. Smartly is no longer supported; Hubitat's native dashboard is too rigid; Hestia is room-based rather than security-panel-based.

The dashboard is a single static HTML file (`src/assets/index.html`) served by the Worker via Cloudflare Workers Assets. All interactivity is vanilla JS — no build step for the HTML, no React. The Worker is TypeScript and uses Wrangler.

## Architecture

```
  Browser   ────────HTTPS (CF Access)────────►  Cloudflare Worker
  (phone,                                              │
   iPad,                                               │
   desktop)                                            │
                                                       ├─► KV (CONFIG)
                                                       │     - registered-hub-id      (singleton — no prefix)
                                                       │     - {hubId}:hub-connection        {baseUrl, appId, token}
                                                       │     - {hubId}:dashboard-config      {title, pollSec, slots, layout, gridCols, tileH}
                                                       │     - {hubId}:dynamic-config        {hidden, order, overrides}
                                                       │     - {hubId}:custom-dashboards     Record<string, CustomDashboard>
                                                       │     - {hubId}:dashboards-visible    Record<string, boolean>
                                                       │     - {hubId}:dashboards-order      string[]
                                                       │     - {hubId}:status-bar-presence-devices: Record<deviceId, {label, kind}>
                                                       │
                                                       └─► Hubitat hub  (via Cloud Maker API or
                                                            Cloudflare Tunnel — configurable)
                                                            ├─ REST: /apps/api/... (polling, 5s default)
                                                            └─ WS:   /eventsocket (LAN/tunnel only, real-time)
```

**Why a Worker instead of hosting on the hub itself**: cross-device config sync (KV is the source of truth), public access via CF Access without exposing the hub to the internet, no localStorage drift between phone/iPad/desktop, and no CORS gymnastics.

**Where the hub token actually lives**: in the primary UI flow ("Save to Browser & Test"), the token is stored in the browser's `localStorage` and sent to the Worker per-request via the `X-Hub-Token` header — it is **never** written to KV by the settings UI (`save-cfg` handler explicitly omits it from the PUT payload). `hub-proxy.ts`'s `resolveHubConnection()` checks these request headers first. KV-stored credentials (`{hubId}:hub-connection` with a `token` field, set via `wrangler kv key put` from the CLI) are a secondary, legacy path the Worker falls back to only when the browser sends no `X-Hub-Token` header — useful for a shared kiosk display where you don't want the token in any browser's storage. `GET /api/config?include_secrets=1` exists to let the settings UI read back a CLI-set KV token for display; it is not how the token gets into KV in the normal flow.

## File layout

```
hubitat-dashboard/
├── CLAUDE.md                  ← you are here
├── README.md                  ← end-user setup
├── wrangler.toml              ← Worker config; KV binding lives here (gitignored — use wrangler.toml.example)
├── wrangler.toml.example      ← template for new deployments
├── package.json               ← npm scripts and deps
├── tsconfig.json
├── .dev.vars.example          ← template for local dev secrets
├── .gitignore
└── src/
    ├── index.ts               ← Worker entry; route dispatch
    ├── types.ts               ← TypeScript types (SlotKind, DashboardConfig, etc.)
    ├── handlers/
    │   ├── config.ts          ← /api/config GET/PUT/DELETE — KV-backed
    │   └── hub-proxy.ts       ← /api/hub/* — proxy to Hubitat, injects token
    └── assets/
        └── index.html         ← The entire UI — vanilla JS + HTML. No build step.
```

Workers Assets ([assets] in wrangler.toml) serves `src/assets/index.html` at `/` automatically.

## Key conventions

### Tile slots (main dashboard)
Tile layout is hardcoded in `index.html` (`LAYOUT` const and `LAYOUT_DEFAULTS`) — three rows of 3-up status tiles, a cameras section + right column, plus three bottom toggles. Slot IDs (`s1`–`s9`, `cam1`–`cam6`, `r1`–`r9`, `b1`–`b3`) are **stable identifiers keyed in KV**. **Never renumber them.** To add new tiles, append new IDs.

### Tile kinds
All valid kinds are the union type in `src/types.ts`:

```
switch | bulb | lock | garage | contact | presence | mode | hsm
image | dashboard-link | text | water | valve | shade | thermostat | fan | momentary | spacer | hidden
```

- **`bulb`**: dimmer/light. Tapping opens a level picker (25/50/75/100% + Off). Rendered with lightbulb icon + level %.
- **`spacer`**: invisible placeholder tile for layout gaps. Shows a dashed outline in edit mode only.
- **`image`**: Virtual Image device or static URL. Renders full-bleed with `<img>` + cache-busted URL. Tapping opens a lightbox. Works on both main dashboard and custom dashboards. `imageFit` (`'cover'` default, or `'contain'`) is a per-tile setting in the tile editor controlling the `<img>`'s `object-fit`: `cover` fills the tile and crops overflow (best for camera feeds), `contain` shows the whole image letterboxed (best for charts/graphics with a fixed aspect ratio, e.g. a weather forecast screenshot that would otherwise get cropped on a narrow tile). Applied inline (not via CSS class) so it can update live without a full tile rebuild — see the `imgEl.style.objectFit` line in `renderTile()` and the inline `style="object-fit:..."` in `renderCustomDashboard()`.
- **`text`**: shows an arbitrary device attribute as text. Attribute is configurable in the tile editor.
- **`thermostat`**: shows current temperature + a mode icon (fire/snowflake/thermostat) on the tile, with the active setpoint as a small badge. Tapping opens `showThermostatPicker()` — a control modal (`#thermostat-modal`) with heat/cool setpoint steppers (±1°, sent via `setHeatingSetpoint`/`setCoolingSetpoint`), a mode picker (`setThermostatMode`), and — when the device reports `supportedThermostatFanModes` — a fan mode picker (`setThermostatFanMode`). The modal stays open and re-renders in place after each command (`renderThermostatBody()`) rather than closing, so multiple adjustments don't require reopening it. Mode/fan buttons are filtered to what the device actually supports via `supportedThermostatModes`/`supportedThermostatFanModes` (JSON-array attribute strings), falling back to a default mode list if absent. Detected in `dynKindForDevice()` via the `Thermostat` capability or a `thermostatMode` attribute; auto-added to the "Thermostats" dynamic dashboard group.
- **`valve`**: open/close valve. `valveTimer` swaps the direct toggle for a duration picker (5/30/60/90 min) via `showValveTimerPicker()`. **The commands sent are per-tile configurable** (`openCommand`/`closeCommand`, defaulting to `open`/`close`) with autocomplete from the device's own `commands` array (`populateValveCommandDropdowns()`). This exists because of a real Hubitat/Maker API limitation, not as a nicety: a driver that declares `command 'open', ['number']` alongside `capability 'Valve'` (which already defines a no-argument `open()`) ends up with two commands sharing one name. The Hubitat **device page dispatches it fine** — it renders an `Open(number)` field that works — but **Maker API cannot resolve which `open` to call** and answers `/devices/{id}/open/{minutes}` with a generic `{"error":true,"type":"java.lang.Exception","message":"An unexpected error occurred."}`. No dashboard-side change fixes that (the URL shape is already correct and identical to what the momentary tile sends); the resolution is to give the driver's timed variant a distinct name (e.g. `openFor`) and point the tile's Open command at it. Confirmed against the Sonoff ZF2 dual valve child driver. The timer picker sends the minutes as the open command's single argument; the failure alert names the command it tried and points at the tile setting.
- **`fan`**: ceiling/exhaust fan on Hubitat's `FanControl` capability, which exposes a `speed` ENUM and `setSpeed()` — **not** on/off, which is the whole reason it can't ride on `switch`. Tapping opens `showFanPicker()` (`#fan-modal`), built on the same in-place pattern as the thermostat modal: it re-renders via `renderFanBody()` after each command and stays open, so speed and light can be adjusted in one visit. Speed buttons come from the device's own **`supportedFanSpeeds`** (a JSON-array attribute) and fall back to Off/Low/Medium/High (`FAN_SPEED_FALLBACK`) when the device hasn't published one. **Don't fall back to the full enum**: Bond fans report `supportedFanSpeeds: null` until they first report state, so identical 3-speed fans showed different button sets. The tile shows the speed name plus a `fan-speed-1/2/3` icon chosen by `fanSpeedIcon()`, and counts as `active` for any speed except `off`.
  - **Fan + light fixtures** get a combined modal with a Light section below the speeds. Two wiring styles are handled, and `fanLightDevice()` is deliberately conservative about telling them apart. **Same device**: detection requires a *dimmer* (`SwitchLevel`/`level`), **not** merely a `switch` — plenty of fan-only drivers expose `switch` alongside `speed` for fan on/off, so treating any `switch` as a light would put a Light section on the modal that actually turns the fan off. Fans use `speed`, lights use `level`. **Separate devices** (common on Hubitat, where a fixture exposes fan and light as sibling children) are paired explicitly with the tile's `lightDeviceId` (editor field `te-fan-light`, populated by `populateFanLightDropdown()`), which always wins. Failing that, **`-F`/`-L` names pair automatically** (`fanLightByName()`): Bond names the halves of a fixture "Guest Ceiling fan-F" and "Guest Ceiling fan-L". Only the suffix may differ, and an ambiguous match pairs nothing. The brightness stepper appears only when the light **reports a `level`**; Bond exposes every fan light as a `SwitchLevel` dimmer even when no dim command was learned. Dynamic-dashboard tiles have no per-tile config, so any other split fixture gets no light section there.
  - **`FanControl` is checked BEFORE `bulb`/`switch` in `dynKindForDevice()`** and this ordering is load-bearing: a fan with a light reports `Switch` and `SwitchLevel` too, so the bulb rule would otherwise claim it and the speeds would be unreachable. Existing fans move out of Switches/Lights into Fans on upgrade; `dynamicOverrides` moves one back.
- **`momentary`**: sends an arbitrary, stateless Hubitat command — either the `Momentary` capability's `push()` (e.g. a virtual button wired to a custom automation/scene), or any other zero/one-argument custom command a driver exposes (e.g. a vacuum driver's `dock`, `pause`, `start`, `cleanRoomSlot1`). The tile editor's "Command to send" field (`te-command`, `populateCommandDropdown()`) defaults to `push` and offers an autocomplete list built from the selected device's `commands` array (`deviceCommands()` — Maker API lists names only, no argument metadata), but stays free-text since a device may accept a command Maker API doesn't happen to list. An optional single "Argument" field (`te-command-arg`) covers commands that take one value (e.g. a room name) — Maker API's command endpoint only supports one path-segment argument, so that's the ceiling regardless of UI. One tile = one command; a device with many custom commands (like the vacuum example) needs one tile per command, each with its own `command`/`commandArg`. Tapping sends the configured command immediately and flashes the tile via `flashPressed()` (blue outline, 300ms) as the only feedback, since there's nothing to reconcile via `refreshAll()` — the tile never gets an `active` class and `setTimeout(refreshAll, 400)` is skipped after a successful press (contrast with switch/lock/garage/valve, which do run it). The tile label shows the configured command name (falling back to "Press" if unset) rather than a generic label, since multiple momentary tiles on one device need to be visually distinguishable. `requireConfirm` is supported (opt-in, unlike lock/garage where it defaults on) since a button press isn't inherently safety-critical. Detected in `dynKindForDevice()` via the `Momentary` capability alone (no attribute fallback exists for it, and dynamic-dashboard tiles have no per-tile `command`/`commandArg` config — only `push`-only Momentary devices make sense there); auto-added to the "Buttons" dynamic dashboard group. Not to be confused with Hubitat's separate `PushableButton` capability (multi-numbered-button devices like Pico remotes) — that's a different capability with a `push(buttonNumber)` command and isn't what this kind targets.

Each kind has a render branch in `renderTile()` (main dashboard), `dynValueForDevice()` (dynamic dashboards), and `renderCustomDashboard()` (custom dashboards). Click handlers: `onTileClick()`, `onDynTileClick()`, `onCustomTileClick()`.

### Mode and HSM
**Never cycle on tap.** Both open a picker modal. Cycling was rejected as too easy to accidentally skip past the intended state.

### Hub proxy paths
Browser calls `/api/hub/devices/all`. Worker rewrites to `${baseUrl}/apps/api/${appId}/devices/all?access_token=${token}` and forwards. Browser never sees the token.

For Hubitat Cloud Maker API the base URL is `https://cloud.hubitat.com/api/{hub-uid}`. The app path becomes `/apps/{app_id}` (no `/api`). For local LAN via Tunnel it's the hub IP. Both are handled by `buildHubUrl()` in `hub-proxy.ts`.

### Real-time updates (WebSocket)
`GET /api/hub/events` (with an `Upgrade: websocket` header) is handled separately in `hub-proxy.ts` (`handleWebSocketProxy()`), not by `buildHubUrl()`. The Worker opens a second WebSocket to the hub's own `ws://{host}/eventsocket` (unauthenticated on LAN) and bridges messages both ways — this only works for LAN/Tunnel hub URLs. For Hubitat Cloud base URLs the Worker returns `501` immediately (the cloud API has no eventsocket) and the browser falls back to polling. `hubBaseUrl` is passed as a `?hubBaseUrl=` query param on the upgrade so browser-only mode works without KV; tunnels behind CF Access are supported via the `CF_ACCESS_CLIENT_ID`/`CF_ACCESS_CLIENT_SECRET` service-token secrets.

Browser side (`index.html`): `connectWebSocket()` opens the socket on boot (after hub creds are confirmed) and again after a successful save of hub connection settings. `startDeviceListSync()` additionally re-fetches the full device list every 5 minutes, because `handleHubEvent()` only patches attributes of already-known devices — without it, devices added on the hub mid-session never appear until reload.

**Polling always runs at the full `pollSec` rate, WebSocket or not. Do not add a `stopPolling()` or a back-off when the socket connects.** This is the single most important invariant in this file, and it was violated once with real consequences: the `open` handler used to call `stopPolling()` to "switch from polling to push." The Worker proxies the eventsocket from a plain `fetch` handler — no Durable Object, no `ctx.waitUntil` — so that proxy can be torn down (Worker eviction, tunnel idle timeout, CF Access session expiry) **without a `close` frame ever reaching the browser**. `readyState` stays `OPEN`, `setWsDot(true)` keeps the dot lit, no events arrive, and nothing restarts the poll. The dashboard then freezes indefinitely on hub-originated changes (a lock locked from elsewhere, a presence sensor going away) while still *looking* connected, and pull-to-refresh "fixes" it only because it's a fresh user-triggered fetch. Full-rate polling alongside the socket costs nothing a cloud-connected setup isn't already paying, and the 5s floor in the gotchas is a Hubitat **Cloud** rate limit that doesn't apply to the LAN/tunnel hubs the socket exists for.

Mechanically: `pollTick()` is the interval callback (not `refreshAll` directly). Each tick re-checks socket health via `wsIsLive()` (`readyState === OPEN`, not "did we see an `open` event"), tears down and reconnects a socket that died without closing — throttled to `WS_RECONNECT_MS` so a hub refusing the eventsocket isn't hammered once per tick — and guards against overlapping `/devices/all` calls with `pollInFlight` so a slow hub can't pile up requests. The `#ws-dot` tooltip (`updateWsDotTitle()`) reports transport, poll interval, and last-data/last-event ages, so a stale dashboard can be diagnosed by hovering instead of opening a console.

**Outbound hub socket: always `fetch()` + `Upgrade`, never `new WebSocket()`.** Both work in Workers, but only `fetch()` exposes the upstream HTTP response when the hub *refuses* the upgrade — `new WebSocket()` emits an opaque error event, which surfaced as a bare "Hub WebSocket error" with no way to distinguish a down hub from a tunnel sitting behind CF Access. `fetch()` is also the only one that can attach the CF Access service-token headers. `redirect: 'manual'` is required, or an Access login redirect gets followed into an HTML login page and reads as a generic failure instead of a 302. When the upgrade is refused with a 301/302/403 and no service-token secrets are set, the error names CF Access and the fix explicitly — that's by far the most common cause of "real-time updates never work on my tunnel."

**Gotcha: a WebSocket close reason is capped at 123 *bytes* by the protocol.** Exceeding it produces an invalid frame, so the browser gets an abnormal 1006 close with *no* reason at all — strictly worse than saying less. `truncateCloseReason()` clamps by UTF-8 byte length (trimming to a whole character so a multi-byte sequence can't be split); the full message still goes to `console.error` for `wrangler tail`. This bit once, when the CF Access hint above pushed the reason to 126 bytes.

**Tunnel verification matrix** (fake hub + real Worker over `wrangler dev`; scripts are throwaway, not in the repo). This is the configuration the maintainer actually runs — a Cloudflare Tunnel, not the cloud URL:

| Hub setup | Worker `CF_ACCESS_*` secrets | Result |
|---|---|---|
| Tunnel, no CF Access | set or unset | **PASS** — event delivered end-to-end in ~410ms |
| Tunnel behind CF Access | set | **PASS** — ~420ms |
| Tunnel behind CF Access | unset | Clean `1011` naming CF Access → browser falls back to polling |
| Hub unreachable | n/a | Clean `1011` → polling |

The key point for debugging a live install: **a tunnel behind CF Access with no service-token secrets can never get real-time push.** It fails cleanly and silently drops to `pollSec` polling — which is now actually reliable, but is not push.

### Optimistic tile updates + visibility-triggered catch-up
Tapping a switch/lock/garage/valve (direct-toggle path, not the timer/picker flows) patches the tapped device's attribute in the local `devices` array and re-renders immediately via `applyDeviceAttrUpdate(deviceId, attrName, value)` — *before* `sendCommand()` is awaited — so the tile flips state instantly instead of waiting on a full network round-trip. The existing `setTimeout(refreshAll, 400)` afterward reconciles with the hub's real state either way; on a command failure the `catch` block does the same corrective `refreshAll` (before `flashErr`, not after — see gotcha below) so a wrong optimistic flip doesn't linger. `applyDeviceAttrUpdate()` is shared with `handleHubEvent()` (real WebSocket events use the same patch-and-rerender path), defined once and used by all three tile-click handlers (`onTileClick`, `onDynTileClick`, `onCustomTileClick`).

Separately, `document.addEventListener('visibilitychange', ...)` forces an immediate `refreshAll(true)` whenever the tab/PWA becomes visible again. iOS throttles (and can fully suspend) `setInterval`/`setTimeout` timers for a backgrounded PWA with no error of its own — the periodic poll can silently stop firing for minutes, which is what actually causes the "I have to pull-to-refresh to see it updated" complaint (pull-to-refresh isn't special, it's just a fresh user-triggered fetch when the stalled timer isn't). This is why `api()`'s `fetch()` also explicitly passes `cache: 'no-store'`, belt-and-suspenders alongside the Worker's own `Cache-Control: no-store` header, since iOS Safari has a history of serving disk-cached fetch responses in standalone/home-screen mode regardless of response headers.

**Gotcha**: `e.currentTarget` inside an `async` event handler is only valid during the synchronous dispatch phase — once the handler crosses its first `await`, the browser nulls it out. `onTileClick` captures `const tileEl = e.currentTarget` on the very first line for this reason; using `e.currentTarget` later (e.g. in a `catch` block after multiple `await`s) throws instead of doing what you meant, silently skipping whatever code follows it in that block.

### KV keys

All config keys are prefixed with the hub ID (`{hubId}:key`). The hub ID is
extracted from the cloud base URL (the hub UID segment) or a browser-generated
UUID for LAN/tunnel users — sent as the `X-Hub-Id` request header. One
singleton key is unprefixed:

| Key | Contents |
|-----|----------|
| `registered-hub-id` | Hub UID locked in single-hub mode (no prefix) |
| `{hubId}:hub-connection` | `{baseUrl, appId, token, isCloud?}` — server-side only |
| `{hubId}:dashboard-config` | `{title, pollSec, slots, layout?, gridCols?, tileH?}` — safe to expose |
| `{hubId}:dynamic-config` | `{hidden, order?, overrides?}` — hide/show and device-kind overrides |
| `{hubId}:custom-dashboards` | `Record<string, CustomDashboard>` |
| `{hubId}:dashboards-visible` | `Record<string, boolean>` — nav chip visibility |
| `{hubId}:dashboards-order` | `string[]` — nav chip ordering |
| `{hubId}:status-bar-presence-devices` | `Record<deviceId, {label, kind}>` — presence devices pinned to the status bar |

**Migration from flat keys**: on first access after deploying, each `load*`
function checks the prefixed key and, if absent, reads the legacy flat key and
migrates it automatically. No manual step required.

**Never rename the `registered-hub-id` key or the `{hubId}:` prefix scheme.**

### Dynamic dashboards
Auto-generated from Hubitat device capabilities. Nine groups:

```js
const DYNAMIC_GROUPS = [
  { key:'switches', label:'Switches',        match: d => dynKindForDevice(d) === 'switch' },
  { key:'lights',   label:'Lights',          match: d => dynKindForDevice(d) === 'bulb' },
  { key:'fans',     label:'Fans',            match: d => dynKindForDevice(d) === 'fan' },
  { key:'locks',    label:'Locks',           match: d => dynKindForDevice(d) === 'lock' },
  { key:'battery',  label:'Battery',         match: d => getAttr(d,'battery') != null },
  { key:'presence', label:'Presence',        match: d => dynKindForDevice(d) === 'presence' },
  { key:'contact',  label:'Contact Sensors', match: d => dynKindForDevice(d) === 'contact' },
  { key:'shades',   label:'Shades',          match: d => dynKindForDevice(d) === 'shade' },
  { key:'thermostats', label:'Thermostats',  match: d => dynKindForDevice(d) === 'thermostat' },
  { key:'buttons',  label:'Buttons',         match: d => dynKindForDevice(d) === 'momentary' },
];
```

Groups use **kind-based exclusive matching** — a dimmer only appears in Lights, not Switches. Battery is attribute-based and can overlap.

To add a new auto-generated group, append an entry to `DYNAMIC_GROUPS`. It will automatically appear in the nav, the "Auto-generated Dashboards" settings checkbox, and the dashboard manager.

**Device reclassification**: `dynamicOverrides = {}` state (keyed by deviceId → kind string, persisted in `dynamic.overrides`) lets users manually move devices between groups. In edit mode, tapping a dynamic tile opens a kind picker (`showDynKindPicker()`). Choosing "Auto-detect" resets to capability detection.

`dynKindForDevice(d)` checks `dynamicOverrides[String(d.id)]` first, then auto-detects from capabilities.

### Custom dashboards
User-created dashboards stored in KV under `custom-dashboards`. Each has a title and an array of `CustomTile` objects (`{slotId, deviceId, kind, label, colSpan?, rowSpan?, ...}`).

Rendered by `renderCustomDashboard(name)`. All tile interactions handled by `onCustomTileClick()`.

**Image tiles in custom dashboards**: rendered with `image-tile` CSS class (same as main dashboard cameras). `aspect-ratio` is unset in `#custom-grid` so tiles fill their assigned grid cells (col/row span controls sizing). The `<img>` has `pointer-events: none; -webkit-user-drag: none` to prevent the browser from hijacking the tile drag with its own image-drag behavior.

### Navigation / routing
URL hash `#custom/pool`, `#dynamic/switches`, `#main` etc. encodes the current view. `readHash()` sets `currentView`. `renderView()` shows/hides the `view-main`, `view-dynamic`, `view-custom` divs. **Both must be called in sequence.** In `boot()`, `renderView()` is called twice — once before config loads (correct section visibility immediately) and once after `applyServerConfig()` (custom dashboard data available).

### Temperature / unit formatting
When displaying text attributes with units, the unit is appended without a space if it starts with `°` (degree symbol), with a space otherwise:
```js
const unit = rawUnit ? (rawUnit.startsWith('°') ? rawUnit : ` ${rawUnit}`) : '';
```
Applied in both `renderTile()` (text kind) and `renderCustomDashboard()`.

### requireConfirm behavior
- Auto-set to `true` when tile kind is changed to `lock` or `garage`.
- **Never auto-cleared** when changing kinds — preserves explicit user choice.
- Must be explicitly read from the tile/slot object when opening the editor and written back on save.

### Tile editor (tile editor modal)
`syncTileEditorVisibility()` shows/hides editor fields based on selected kind. When kind changes, the current device selection is preserved (not cleared). Duplication copies all fields including style, requireConfirm, valveTimer, url, colSpan, rowSpan.

### Spacer tiles
`kind: 'spacer'` — invisible in normal mode (opacity 0, no pointer events), dashed outline in edit mode. Used to hold grid gaps so tiles don't flow-fill empty cells.

### Status bar presence chips
Settings has a presence-device picker (checkbox + custom label per device) that populates `statusBarPresenceDevices`, independent of whether that device also has a tile. This lets a presence sensor's chip stay visible in the top status bar even after its tile is hidden or removed. Chip label resolution order: active slot label → saved `statusBarPresenceDevices[id].label` → device `label`/`name` → device ID.

### Garage door color convention
Garage tiles use inverted active-state coloring vs. every other kind: open renders the `alert` (red) CSS class, closed renders `active` (green) — the opposite of switches/locks where "on"/active state is green. This is intentional (open garage = attention-worthy) and applied identically in `renderTile()`, dynamic tiles, and `renderCustomDashboard()`. Don't unify this with the generic active-state coloring.

## Common commands

```bash
npm install
npm run dev          # → http://localhost:8787, uses .dev.vars
npm run typecheck    # tsc --noEmit — only checks src/*.ts (index.html is untyped JS)
npm run deploy       # deploy to Cloudflare
npx wrangler tail    # tail production logs
# KV keys are now prefixed by hub ID — substitute {HUB-UID} with the actual UID
npx wrangler kv key get "{HUB-UID}:hub-connection" --binding=CONFIG
npx wrangler kv key get "{HUB-UID}:dashboard-config" --binding=CONFIG
npx wrangler kv key get "{HUB-UID}:dynamic-config" --binding=CONFIG
npx wrangler kv key get "{HUB-UID}:custom-dashboards" --binding=CONFIG
npx wrangler kv key get registered-hub-id --binding=CONFIG
npm run kv:backup    # dumps every CONFIG key to kv-backups/<timestamp>.json (see "KV backups" below)
npm run kv:restore -- kv-backups/<file>.json [--key=<single-key>] [--yes]
```

## KV backups

Config lives in KV, and a fresh deploy overwriting it with default data has
happened once already (the fix was recovering the previous config from a
still-open browser tab's `localStorage` cache before it got cleared — not
guaranteed to work twice). Two ways to guard against that; see the
"Automated KV backups" section in README.md for full end-user setup steps —
this is the short version for future Claude sessions:

**GitHub Action** (`.github/workflows/kv-backup.yml`): runs nightly (09:00
UTC, also triggerable via `workflow_dispatch`), backs up every key in the
CONFIG KV namespace to `kv-backups/<timestamp>.json`, and commits it if it
changed. Uses the same `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`/
`KV_NAMESPACE_ID` repo secrets as `deploy.yml`; skips itself (no error) if
`KV_NAMESPACE_ID` is unset, matching browser-only deployments. **Gated off
by default** — the job's `if: vars.KV_BACKUP_ENABLED == 'true'` condition
means it never runs unless that repo variable is explicitly set, because
committing config (even with the hub token redacted) to a public repo's git
history isn't something to do silently. Kept in the repo as a working
example; the maintainer's own live deployment does not have the variable
set, so it stays inert here.

**Self-hosted** (`scripts/backup-kv.js` run from your own machine/server via
cron/systemd/launchd/Task Scheduler instead of GitHub Actions): identical
script, same redaction behavior, but nothing ever touches this repo's git
history — backups land as local JSON files wherever you point it. This is
the option to point people at when they don't want to make their fork
private just to use the GitHub Action. Documented in README.md.

Restore with `npm run kv:restore -- kv-backups/<file>.json` — restores every
key in the file by default, or pass `--key=<name>` for just one; prompts for
confirmation unless `--yes` is passed. Writes directly to the live namespace
the dashboard reads from, so treat it like any other production write.

## Dev workflow

`npm run dev` runs miniflare locally. For HTML/JS changes: edit `src/assets/index.html`, refresh browser, done. No build step. For Worker changes: `npm run dev` hot-reloads. **Do not commit `.dev.vars`** — gitignored. **Do not commit `wrangler.toml`** — gitignored; contains account ID and KV namespace IDs. Use `wrangler.toml.example` as the template.

## Verifying frontend changes

`src/assets/index.html` is untyped vanilla JS with no build step and no test suite — `npm run typecheck` only covers the `.ts` Worker files, not this file. A change here that "looks right" on inspection can still ship a silent runtime bug (this has happened: a bare `deviceId` reference in a click handler that threw on every valve tile tap went unnoticed until a headless-browser test surfaced it).

**When a change touches click handlers, render logic (`renderTile()`, `renderCustomDashboard()`, `dynValueForDevice()`, etc.), or state tied to async config loading** (`boot()`, `applyServerConfig()`, anything gated on `cfg.hubBaseUrl`/`X-Hub-Id`), verify it end-to-end with a headless browser (Playwright) against local `wrangler dev` before calling the work done — don't rely on typecheck or a read-through alone. Route-mock `/api/hub/devices/all` (and any image URLs) rather than depending on a real hub; the app auto-opens Settings on boot when no hub is configured, so set a fake `#cfg-url`/`#cfg-app` first if the flow needs `X-Hub-Id` (most `/api/config` calls 400 without it). Remember the entire script is wrapped in an IIFE (`(() => { 'use strict'; ... })()`), so `page.evaluate()` cannot reach its internal variables or functions directly — drive everything through real DOM interactions (clicks, fills, selects) instead.

**For low-risk changes — copy, CSS, docs, comments — skip the full Playwright pass.** A careful read-through is enough; spinning up a browser for a wording tweak just burns tokens on environment setup (fake hub config, route mocks, settings-modal state) rather than catching anything.

## Security model

- **Auth**: Cloudflare Access in front of the Worker. Worker reads `CF-Access-Authenticated-User-Email`.
- **Hub token**: lives in the browser's `localStorage` by default, sent per-request via the `X-Hub-Token` header — this is the normal flow, not a fallback. Never written to KV by the settings UI. KV-based storage (no token in any browser) is available as a CLI-only advanced option — see "Where the hub token actually lives" above. This repo is public: `scripts/backup-kv.js` redacts `token` out of any `hub-connection` key before writing a backup, since that's the one KV value that can be a real credential (everything else — title, slots, layout, custom dashboards — has no secrets in it). `scripts/restore-kv.js` refuses to restore a redacted token over a live one — see "KV backups" above.
- **CF Access service token** (optional): if `CF_ACCESS_CLIENT_ID`/`CF_ACCESS_CLIENT_SECRET` Worker secrets are set, they're injected as headers on every outbound request to the hub (both regular proxy calls and the WebSocket event stream) so the Worker can authenticate through a CF-Access-protected Cloudflare Tunnel. See `hub-proxy.ts`.
- **Camera image URLs**: the Worker does NOT proxy camera images — the browser fetches them directly. If cameras are on LAN and dashboard is accessed via CF Access, snapshots won't load remotely. Known limitation. Options: (a) Cloudflare Tunnel for cameras, (b) add `/api/image-proxy?url=...` route.
- **Rate limiting**: not enforced. Cloudflare's free tier rate limiting can be added separately.
- **CSP**: not set. Should be added: `default-src 'self'; img-src *; connect-src 'self'`.

## Gotchas

1. **Hubitat Cloud Maker API rate limits.** Don't poll faster than 5s. Default is 5s.
2. **Hubitat Cloud vs LAN URL shape.** LAN: `/apps/api/{id}`. Cloud: `/apps/{id}`. `buildHubUrl()` handles both — don't bypass it.
3. **`image` capability ≠ `ImageUrl`.** Virtual Image devices expose `ImageUrl` with attribute `imageUrl`. Other devices may expose `image` (base64) or `ImageCapture`. Current code handles `imageUrl`, `image`, `imageUri` in `isImageDevice()` and `getImageUrl()`. New drivers may need additional attribute names — extend both functions together. The `refreshRate` attribute from Hubitat's Virtual Image driver is in **seconds** (`SetRefreshRateInSeconds`). Both the main dashboard and custom dashboard multiply by 1000 to get ms.
4. **Mode picker requires modes to be loaded.** If `/api/hub/modes` hasn't returned, picker shows error. Transient on load — refresh handles it.
5. **HSM commands**: `armAway`, `armHome`, `armNight`, `disarm`, `armRules`, `disarmRules`, `cancelAlerts`. Maps to `/hsm/{cmd}`, not `/hsm` with body.
6. **Slot config schema migrations**: always default new fields when reading. Old configs won't have new fields. Don't assume `s.style`, `s.url`, `s.requireConfirm`, etc. exist.
7. **KV writes are eventually consistent.** Don't build retry logic that assumes strict read-after-write consistency.
8. **Image tiles in custom dashboards**: `<img>` must have `pointer-events: none; -webkit-user-drag: none` or the browser hijacks the tile drag with its own image-drag behavior. The drag/resize handles need `z-index: 3` to appear above the image element. The CSS `aspect-ratio` must be unset for `#custom-grid .image-tile` to let row-span control height.
9. **Dynamic dashboard kind-based matching is exclusive**: a device auto-detected as `bulb` won't appear in Switches. The `battery` group overlaps (attribute-based, not kind-based). `dynamicOverrides` lets users manually reclassify devices.
10. **`renderView()` must always be called after `readHash()`**: setting `currentView` alone doesn't change which DOM sections are visible. Boot calls both, `navigate()` calls both. Missing either one causes the wrong view to show.
11. **`types.ts` lags the actual runtime KV shape.** `config.ts` only checks `isObject(body.dynamic)` / `isObject(body.custom)` and writes them through as opaque JSON — it never validates against the `DynamicConfig`/`CustomTile` interfaces. Tile duplication in `index.html` works via `{...tile}` shallow spread, so extra fields survive regardless of what `types.ts` declares. When adding a new tile field, update `types.ts` for documentation's sake, but don't expect the Worker to enforce it — the browser's JS objects are the real schema.
12. **WebSocket real-time updates only work for LAN/Tunnel hub URLs.** Hubitat Cloud base URLs get a `501` from `handleWebSocketProxy()` and always run on polling. Don't assume `connectWebSocket()` succeeding means live push for cloud-connected setups.

## Things to not change without thinking

- The slot ID scheme (`s1`, `s2`, ..., `cam1`, `r1`, `b1`, etc.). Breaks existing KV data.
- The KV key names. Same reason.
- The hub proxy URL shape (`/api/hub/*`). Keeps debugging simple.
- The "Auto" style behavior for switches (green when on). Users build muscle memory around this.
- The "flat / light gray" style for the three bottom toggles. Visually distinct on purpose.
- The `dynKindForDevice()` auto-detection priority order. Changes which group devices land in.
- The garage door inverted color convention (open=red/alert, closed=green/active). Intentional — matches the security-panel mental model.

## Open questions / future work

- [x] ~~WebSocket via Cloudflare Tunnel for real-time updates~~ — **done.** `hubBaseUrl` is passed as a `?hubBaseUrl=` query param on the WS upgrade so browser-only mode works without KV; CF Access service token (`CF_ACCESS_CLIENT_ID`/`CF_ACCESS_CLIENT_SECRET`) is supported via `fetch()`+`Upgrade` header for tunnels behind CF Access. See `hub-proxy.ts`'s `handleWebSocketProxy()`.
- [ ] Image proxy route so remote cameras work behind CF Access (`/api/image-proxy?url=...`)
- [ ] Per-user config isolation (key KV by CF-Access user email)
- [x] ~~Backup/snapshot of KV to git (scheduled GitHub Action)~~ — **done.** See "KV backups" above.
- [x] ~~Custom URL link to the hub's native interface~~ — **done.** `hubExternalUrl` setting + "⎋" icon button on the status row (opens in a new tab; opens Settings when unset).
- [x] ~~Customizable pill color for dashboard nav chips~~ — **done.** Two independent color pickers: `chipAccent` (Main + custom dashboards) and `chipAccentDynamic` (auto-generated dashboards).
- [x] ~~Light/dark mode toggle + auto day/night mode~~ — **done.** `theme` setting (`auto`/`light`/`dark`, default auto = light 7am–7pm local); "◐" topbar button flips light/dark directly, `auto` selectable in Settings; light palette via `html[data-theme="light"]` CSS variable overrides.
- [x] ~~Persistence for the above~~ — **done.** All three persist through the same paths as other settings (localStorage always; KV via Save Config to KV).

## Reference links

- Hubitat Maker API docs: <https://docs2.hubitat.com/en/apps/maker-api>
- Cloudflare Workers Assets: <https://developers.cloudflare.com/workers/static-assets/>
- Cloudflare KV: <https://developers.cloudflare.com/kv/>
- Cloudflare Access setup: <https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/>
