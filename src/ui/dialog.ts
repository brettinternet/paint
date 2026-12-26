// Shared Win98 modal dialog chrome: navy gradient title bar, crisp pixel close button,
// keyboard isolation from canvas shortcuts, and dismissal on backdrop click or room change.

const CLOSE_GLYPH = [
  "kk....kk",
  ".kk..kk.",
  "..kkkk..",
  "...kk...",
  "..kkkk..",
  ".kk..kk.",
  "kk....kk",
];

function closeIconUrl(): string {
  let rects = "";
  CLOSE_GLYPH.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "k") rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="#000"/>`;
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="7" viewBox="0 0 8 7" shape-rendering="crispEdges">${rects}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const CLOSE_ICON = closeIconUrl();

/** Builds and attaches a Win98 dialog; returns the `<dialog>` element and its content container. */
export function createDialog(title: string): { dialog: HTMLDialogElement; body: HTMLElement } {
  const dialog = document.createElement("dialog");
  dialog.className = "dialog";
  dialog.ariaLabel = title;

  const caption = document.createElement("span");
  caption.textContent = title;

  const close = document.createElement("button");
  close.type = "button";
  close.className = "dialog-close";
  close.ariaLabel = "Close";
  const xImg = document.createElement("img");
  xImg.className = "dialog-close-icon";
  xImg.src = CLOSE_ICON;
  xImg.alt = "";
  xImg.draggable = false;
  close.append(xImg);
  close.addEventListener("click", () => dialog.close());

  const titlebar = document.createElement("div");
  titlebar.className = "dialog-title";
  titlebar.append(caption, close);

  const body = document.createElement("div");
  body.className = "dialog-body";
  dialog.append(titlebar, body);

  // Keys stay in the dialog rather than reaching the canvas shortcuts behind it.
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  // Back and forward can change rooms under it; room-bound content would be stale.
  addEventListener("hashchange", () => dialog.close());
  document.body.append(dialog);
  return { dialog, body };
}
