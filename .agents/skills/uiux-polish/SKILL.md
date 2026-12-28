---
name: uiux-polish
description: Design, implement, and review DLUT Online game interfaces in the campus map's clean, white-led style. Use for HUD controls, settings, dialogs, responsive layouts, and interaction polish.
---

# UI/UX Polish

Read the [UI architecture](../../../spec/ui.md) before choosing how to render a feature. Trace input and state changes through the affected controls and scene.

## 1. Follow the campus map's visual language

Use the [campus guide](../../../src/atlas.css) and the [in-game navigation](../../../src/style.css) as the visual references. Open the map with M to inspect its typography, alignment, line icons, and selection states. Carry those details into new screens. Keep the folded paper and page-turn effects specific to the map.

- Keep the campus visible. Use white line icons and short white labels directly over the scene, with subtle shadows for legibility. Use white or warm-white surfaces and dark ink for panels that need a reading background.
- Establish hierarchy with spacing, aligned text, type weight, and fine rules. Keep default letter spacing. Reserve accent color for meaningful states such as the selected option or a warning.
- **Reject generic HTML form and dashboard styling.** Do not stack tinted rounded cards, pill tabs, status badges, boxed metrics, or oversized solid buttons. Do not ship browser-default checkboxes, selects, or disclosure triangles as the finished game controls. Style semantic controls consistently and preserve keyboard, focus, and touch behavior.
- For graphics settings, make the three quality choices the focal point. Use a simple selection mark like the map's active tab, align values with their labels, and show load and device capacity together. Put technical explanations behind an explicit help action.
- Trace the affected flow from its normal entry point. Keep changes local to that flow.

## 2. Inspect and Fix Concrete Defects

Compare the running interface with the map at desktop and narrow mobile sizes. Inspect the full game frame with the panel open and closed. If the panel still reads like a standalone web form, revise its composition and controls before delivery. Changing the background to white alone is insufficient.

- **Layout & spacing:** visual hierarchy, alignment, consistent rhythm, clipping, or unintended horizontal overflow.
- **Typography & contrast:** readable hierarchy, wrapping, truncation behavior, and sufficient contrast across themes.
- **Interactive states:** empty, loading, error, disabled, hover/active, and success states users can actually reach.
- **Accessibility & keyboard flow:** logical tab order, visible focus indicators, and working keyboard actions when interaction changes.
- When relevant, test text selection, copy and paste, Chinese input, and mobile keyboard behavior. Switch graphics presets and check that text stays sharp and controls keep their hit areas.

## 3. Keep Architecture Clean and Validate Proportionally

- Place reusable visual decisions in shared tokens or components; keep one-off exceptions local to the affected surface.
- Validate visually via the rendered page for styling changes, and via targeted behavior checks for interaction changes. Do not add standalone tests that merely mirror styling.
- Capture screenshots when they help review a meaningful change; check them for sensitive user or environment data before sharing.
- Report what changed, how it was verified, and any state or viewport that could not be verified.
