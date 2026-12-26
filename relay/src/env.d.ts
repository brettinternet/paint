declare namespace Cloudflare {
  interface Env {
    ROOM: DurableObjectNamespace<import("./index").Room>;
    PAGES_ORIGIN: string;
    PATH_PREFIX: string;
    /** "true" under `task relay:dev`: also accept http://localhost origins. */
    DEV?: string;
    /** Cloudflare Realtime TURN key; `/turn` answers 503 without both. */
    TURN_KEY_ID?: string;
    TURN_KEY_API_TOKEN?: string;
    TURN_LIMIT: RateLimit;
  }
  interface GlobalProps {
    mainModule: typeof import("./index");
    durableNamespaces: "Room";
  }
}
