import "./tools/stubs";
import { mountShell } from "./ui/shell";
import { getState } from "./ui/store";

// iOS Safari ignores touch-action for pinch zoom; cancel its gesture events.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

mountShell(document.getElementById("app") as HTMLElement);

if (import.meta.env.DEV) Object.assign(window, { paint: { getState } });
