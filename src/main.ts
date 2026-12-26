// iOS Safari ignores touch-action for pinch zoom; cancel its gesture events.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}
