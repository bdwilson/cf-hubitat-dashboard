/**
 * Shared types for the dashboard Worker.
 *
 * Keep this file as the single source of truth for KV schema. When the schema
 * changes, update here and add a default value in the relevant handler so old
 * configs still load.
 */

export interface Env {
  /** KV namespace for all persisted config */
  CONFIG: KVNamespace;
  /** Static asset binding (serves src/assets/) */
  ASSETS: Fetcher;
  /** Optional override for the email used in local dev */
  DEV_USER_EMAIL?: string;
  /**
   * Set to "true" to allow multiple hubs to share one Worker deployment.
   * Requires Cloudflare Access in front of this Worker — without it, any
   * caller can read/write any hub's config. Defaults to false (single-hub).
   */
  MULTI_HUB?: string;
  /**
   * CF Access service token for authenticating outbound Worker → tunnel requests.
   * Required when the Hubitat Cloudflare Tunnel is protected by CF Access.
   * Create in Zero Trust → Access → Service Auth → Service Tokens.
   * Add via: wrangler secret put CF_ACCESS_CLIENT_ID
   */
  CF_ACCESS_CLIENT_ID?: string;
  /**
   * Paired secret for CF_ACCESS_CLIENT_ID.
   * Add via: wrangler secret put CF_ACCESS_CLIENT_SECRET
   */
  CF_ACCESS_CLIENT_SECRET?: string;
}

/** Hub connection details — stored server-side in KV. */
export interface HubConnection {
  /** Base URL. Either `https://cloud.hubitat.com/api/<hub-uid>` or `https://your-tunnel.example.com` */
  baseUrl: string;
  /** Maker API app ID — the number after /apps/api/ or /apps/ in the URL */
  appId: string;
  /** Maker API access token */
  token: string;
  /** Whether this is a Hubitat cloud URL (changes path shape) — autodetected if omitted */
  isCloud?: boolean;
}

/** One tile's configuration. */
export interface SlotConfig {
  label: string;
  kind: SlotKind;
  deviceId?: string;
  attribute?: string;
  url?: string;
  urlNewTab?: boolean;
  style?: 'auto' | 'dark' | 'flat' | 'info';
  /** Show a confirmation modal before toggling a switch */
  requireConfirm?: boolean;
  /** Show timer picker for valves instead of direct toggle */
  valveTimer?: boolean;
  /** Portrait images span 2 rows in the cameras grid */
  imageOrientation?: 'landscape' | 'portrait';
  /** How the image fills its tile box. 'cover' (default) fills the tile and crops overflow — best for camera feeds. 'contain' shows the whole image letterboxed — best for charts/graphics with a fixed aspect ratio. */
  imageFit?: 'cover' | 'contain';
  /** For `momentary` kind: the Hubitat command to send (default 'push' if unset). Lets one device with many custom commands (e.g. a vacuum driver's cleanRoomSlot1/dock/pause/start) get a separate tile per command. */
  command?: string;
  /** For `momentary` kind: an optional single argument passed to `command` (Maker API's command endpoint only supports one). */
  commandArg?: string;
  /** For `valve` kind: command sent to open (default 'open'). Overridable because Maker API cannot reliably dispatch a timed `open` on drivers that declare `command 'open', ['number']` alongside `capability 'Valve'` — the duplicate name makes the hub return a generic error even though the same command works from the Hubitat device page. */
  openCommand?: string;
  /** For `valve` kind: command sent to close (default 'close'). */
  closeCommand?: string;
  /** For `fan` kind: device id of the fixture's light, when the light is a SEPARATE device (common on Hubitat, where a ceiling fan exposes fan and light as sibling children). A fixture whose light lives on the fan device itself is detected automatically and needs no value here. */
  lightDeviceId?: string;
  /** How many grid columns this tile spans (default 1; 0.5 = half column) */
  colSpan?: 0.5 | 1 | 2 | 3;
  /** How many grid rows this tile spans (default 1) */
  rowSpan?: 1 | 2;
  /** Manual icon override (MDI icon name). Falls back to the kind's default icon when unset. */
  icon?: string;
  /** Icon override for the "on"/"open"/"locked" state of binary-state kinds (switch, lock, garage, valve, shade). Falls back to `icon`, then the kind's default. */
  iconOn?: string;
  /** Icon override for the "off"/"closed"/"unlocked" state of binary-state kinds. Falls back to `icon`, then the kind's default. */
  iconOff?: string;
  /** For `text` kind: render the attribute's value as sanitized HTML instead of plain escaped text. Some drivers (e.g. Device Watchdog) emit HTML-formatted attribute values meant to be rendered, not read as literal markup. */
  renderHtml?: boolean;
}

export type SlotKind =
  | 'switch'
  | 'bulb'
  | 'lock'
  | 'garage'
  | 'contact'
  | 'presence'
  | 'mode'
  | 'hsm'
  | 'image'
  | 'dashboard-link'
  | 'text'
  | 'water'
  | 'valve'
  | 'shade'
  | 'thermostat'
  | 'fan'
  | 'momentary'
  | 'spacer'
  | 'hidden';

/** The dashboard config — safe to expose to the browser. */
export interface DashboardConfig {
  title: string;
  pollSec: number;
  slots: Record<string, SlotConfig>;
  /** Ordered slot IDs per section. If omitted, LAYOUT_DEFAULTS is used. */
  layout?: Record<string, string[]>;
  /** Number of grid columns per section (2–6). Default 3. */
  gridCols?: number;
  /** Tile row height in pixels. Default 80. */
  tileH?: number;
  /** Global icon size multiplier (0.5-2.5). Default 1. */
  iconScale?: number;
  /** URL opened by the topbar's external-link button (e.g. the hub's own admin UI). Opens in a new tab. */
  hubExternalUrl?: string;
  /** Accent color (hex) for the Main chip and custom dashboard nav chips. Default #2d7fbf. */
  chipAccent?: string;
  /** Accent color (hex) for auto-generated (dynamic) dashboard nav chips. Default #2d7fbf. */
  chipAccentDynamic?: string;
  /** Color theme. 'auto' switches between light/dark based on local time of day. Default 'auto'. */
  theme?: 'auto' | 'light' | 'dark';
}

/** Dynamic dashboard visibility — hidden[deviceId] = true means hidden */
export interface DynamicConfig {
  hidden: Record<string, boolean>;
  /** Per-group device order for drag-to-reorder (array of deviceId strings) */
  order?: Record<string, string[]>;
}

/** One tile on a custom dashboard */
export interface CustomTile {
  slotId: string;
  deviceId: string;
  kind: SlotKind;
  label: string;
  colSpan?: 1 | 2 | 3;
  rowSpan?: 1 | 2;
  /** Manual icon override (MDI icon name). Falls back to the kind's default icon when unset. */
  icon?: string;
  /** Icon override for the "on"/"open"/"locked" state of binary-state kinds (switch, lock, garage, valve, shade). Falls back to `icon`, then the kind's default. */
  iconOn?: string;
  /** Icon override for the "off"/"closed"/"unlocked" state of binary-state kinds. Falls back to `icon`, then the kind's default. */
  iconOff?: string;
  /** For `text` kind: render the attribute's value as sanitized HTML instead of plain escaped text. Some drivers (e.g. Device Watchdog) emit HTML-formatted attribute values meant to be rendered, not read as literal markup. */
  renderHtml?: boolean;
  /** Portrait images span 2 rows */
  imageOrientation?: 'landscape' | 'portrait';
  /** How the image fills its tile box. 'cover' (default) fills the tile and crops overflow — best for camera feeds. 'contain' shows the whole image letterboxed — best for charts/graphics with a fixed aspect ratio. */
  imageFit?: 'cover' | 'contain';
  /** For `momentary` kind: the Hubitat command to send (default 'push' if unset). */
  command?: string;
  /** For `momentary` kind: an optional single argument passed to `command` (Maker API's command endpoint only supports one). */
  commandArg?: string;
  /** For `valve` kind: command sent to open (default 'open'). Overridable because Maker API cannot reliably dispatch a timed `open` on drivers that declare `command 'open', ['number']` alongside `capability 'Valve'` — the duplicate name makes the hub return a generic error even though the same command works from the Hubitat device page. */
  openCommand?: string;
  /** For `valve` kind: command sent to close (default 'close'). */
  closeCommand?: string;
  /** For `fan` kind: device id of the fixture's light, when the light is a SEPARATE device (common on Hubitat, where a ceiling fan exposes fan and light as sibling children). A fixture whose light lives on the fan device itself is detected automatically and needs no value here. */
  lightDeviceId?: string;
}

/** A user-created custom dashboard */
export interface CustomDashboard {
  title: string;
  tiles: CustomTile[];
  /** Column count override for this dashboard (2–6). Omit for auto. */
  gridCols?: number;
}

/** The full config blob returned by /api/config when include_secrets=1. */
export interface FullConfig {
  hub: HubConnection;
  dashboard: DashboardConfig;
  dynamic?: DynamicConfig;
  custom?: Record<string, CustomDashboard>;
  dashboardsVisible?: Record<string, boolean>;
  dashboardsOrder?: string[];
  statusBarPresenceDevices?: Record<string, unknown>;
}

/** What /api/config returns by default (no secrets). */
export interface PublicConfig {
  hub: Omit<HubConnection, 'token'> & { hasToken: boolean };
  dashboard: DashboardConfig;
  dynamic?: DynamicConfig;
  custom?: Record<string, CustomDashboard>;
  dashboardsVisible?: Record<string, boolean>;
  dashboardsOrder?: string[];
  statusBarPresenceDevices?: Record<string, unknown>;
}
