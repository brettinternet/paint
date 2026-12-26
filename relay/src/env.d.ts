declare namespace Cloudflare {
  interface Env {
    ROOM: DurableObjectNamespace<import("./index").Room>;
    PAGES_ORIGIN: string;
    PATH_PREFIX: string;
    /** "true" under `task relay:dev`: also accept http://localhost origins. */
    DEV?: string;
  }
  interface GlobalProps {
    mainModule: typeof import("./index");
    durableNamespaces: "Room";
  }
}
