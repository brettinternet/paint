/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The relay Worker's WebSocket base URL, such as `wss://brett.cloud/paint-relay`. Unset: P2P only. */
  readonly VITE_RELAY_URL?: string;
  /** Short Git commit SHA injected at build/dev time by Vite. */
  readonly VITE_APP_VERSION?: string;
}
