---
id: PAINT-8
title: Win95/98 CSS chrome, menu bar, status bar, and 16-color palette
status: draft
labels: [ui]
milestone: m-3
blocked_by: [PAINT-4]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Build pure DOM + CSS Win95/98 chrome (#c0c0c0 face, 2px outset/inset bevels, navy title bar), left toolbox + options well, bottom 16-color Win95 palette with left-click primary and right-click secondary swatches, File/Edit/View/Room menus (including Join Public Canvas, Copy link, set name), status bar (cursor coords, peer count), and custom 16x16 pixel-art SVG icons in public/icons/.

## Acceptance criteria

- [ ] Layout matches Paint: menu bar, left toolbox with options well, bottom 16-color palette, and status bar
- [ ] Left-click sets primary color and right-click sets secondary color across all 16 Win95 palette colors
- [ ] Custom 16x16 pixel-art SVG icons exist in public/icons/ for all tools
- [ ] Menus expose File (New room, Export), Edit (Undo, Redo, Delete), View (Retro/Smooth, Zoom), and Room (Copy link, Join Public Canvas, Set name)
- [ ] Status bar displays live world cursor coordinates and connected peer count

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
