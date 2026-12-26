export type OptionValue = string | number;

export type State = {
  readonly tool: string;
  /** Palette indices. */
  readonly primary: number;
  readonly secondary: number;
  /** Per-tool option values, keyed by tool id, then option key. */
  readonly options: Readonly<Record<string, Readonly<Record<string, OptionValue>>>>;
  /** Selected shape ids. */
  readonly selection: readonly string[];
};

let state: State = { tool: "", primary: 0, secondary: 8, options: {}, selection: [] };
const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

export function setState(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setToolOption(tool: string, key: string, value: OptionValue): void {
  setState({ options: { ...state.options, [tool]: { ...state.options[tool], [key]: value } } });
}

export function swapColors(): void {
  setState({ primary: state.secondary, secondary: state.primary });
}
