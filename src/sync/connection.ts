// The one connection state the UI shows (SPEC "Networking"), derived from what the network layer
// can observe right now.

export type ConnectionInputs = {
  /** `navigator.onLine`. */
  online: boolean;
  /** Signaling relay sockets that are open. */
  relays: number;
  /** The relay Worker's encrypted room log is connected and caught up (never required). */
  relayLog: boolean;
  /** Peers with a live connection. */
  peers: number;
  /** People present through the relay log (headless agents). */
  relayPeople: number;
  /** Every relay failed (`relay-failed`) and none has opened since. */
  relayFailed: boolean;
  /** A peer could not be reached (`peer-connect-failed`) and has not connected since. */
  unreachable: boolean;
};

export type ConnectionState =
  | { kind: "offline" }
  | { kind: "connecting" }
  | { kind: "alone" }
  /** `count` includes this tab. */
  | { kind: "connected"; count: number }
  | { kind: "failed"; reason: "relay" | "peer" };

export function connectionState(inputs: ConnectionInputs): ConnectionState {
  if (!inputs.online) return { kind: "offline" };
  if (inputs.unreachable) return { kind: "failed", reason: "peer" };
  const others = inputs.peers + inputs.relayPeople;
  if (others > 0) return { kind: "connected", count: others + 1 };
  if (inputs.relays > 0 || inputs.relayLog) return { kind: "alone" };
  if (inputs.relayFailed) return { kind: "failed", reason: "relay" };
  return { kind: "connecting" };
}
