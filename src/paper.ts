// Keep the fold geometry independent of the printed map's coordinate system.
export function foldedMap(atlas: HTMLDialogElement) {
  const paper = atlas.querySelector<HTMLElement>("#paper")!;
  const directory = paper.querySelector<HTMLButtonElement>("#directory")!;
  const guide = paper.querySelector<HTMLElement>("#guide")!;
  const portrait = matchMedia("(max-width: 650px) and (orientation: portrait)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let x = 0, y = 0;
  let dragged = false;
  let drag: { id: number; startX: number; startY: number; x: number; y: number } | undefined;

  function place(dx: number, dy: number) {
    const width = paper.offsetWidth;
    const limit = Math.max(0, (width - atlas.clientWidth) / 2 + 16);
    const vertical = Math.max(0, (atlas.clientHeight - paper.offsetHeight) / 2 - 24);
    x = portrait.matches ? Math.max(-limit, Math.min(limit, dx)) : 0;
    y = portrait.matches ? Math.max(-vertical, Math.min(vertical, dy)) : 0;
    paper.style.setProperty("--x", x + "px");
    paper.style.setProperty("--y", y + "px");
    const expanded = portrait.matches && x > 0;
    guide.inert = portrait.matches && x < width / 6 - atlas.clientWidth / 2;
    paper.classList.toggle("directory", expanded);
    directory.setAttribute("aria-expanded", String(expanded));
    directory.textContent = expanded ? "地图" : "目录";
    const margin = atlas.clientWidth / 2 - 16;
    paper.style.setProperty("--indent", Math.max(0, width / 6 - x - margin) + "px");
    paper.style.setProperty("--inset", Math.max(0, width / 2 + x - margin) + "px");
  }
  function center() { place(-paper.offsetWidth / 6, 0); }
  directory.onclick = () => x > 0 ? center() : place(paper.offsetWidth / 2, 0);
  addEventListener("resize", () => { if (atlas.open) center(); });

  paper.onpointerdown = e => {
    if (!portrait.matches || !e.isPrimary || e.button !== 0) return;
    dragged = false;
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x, y };
  };
  paper.onpointermove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!dragged) {
      if (Math.hypot(dx, dy) < 8) return;
      dragged = true;
      paper.setPointerCapture(e.pointerId);
      paper.classList.add("dragging");
    }
    place(drag.x + dx, drag.y + dy);
  };
  function release(e: PointerEvent) {
    if (drag?.id !== e.pointerId) return;
    drag = undefined;
    paper.classList.remove("dragging");
  }
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  atlas.addEventListener("click", e => {
    if (dragged && e.detail) {
      e.stopImmediatePropagation();
      e.preventDefault();
      dragged = false;
    }
  }, true);
  atlas.addEventListener("pointerdown", e => { if (e.isPrimary) dragged = false; }, true);

  // Turn the previous right leaf over to reveal the next map's left leaf (or vice versa).
  function turn(from: HTMLCanvasElement, to: HTMLCanvasElement, redraw: () => void) {
    if (reduced.matches) return redraw();
    const forward = from.parentElement!.classList.contains("east");
    const sheet = document.createElement("div");
    sheet.className = "turn" + (forward ? "" : " reverse");
    function print(source: HTMLCanvasElement) {
      const face = document.createElement("canvas");
      face.width = source.width;
      face.height = source.height;
      face.getContext("2d")!.drawImage(source, 0, 0);
      sheet.append(face);
    }
    print(from);
    redraw();
    print(to);
    paper.querySelector(".turn")?.remove();
    paper.append(sheet);
    sheet.onanimationend = () => sheet.remove();
  }
  async function fold() {
    if (reduced.matches) return;
    // Capture the visible pose even when a player closes halfway through opening.
    const east = paper.querySelector<HTMLElement>(".east")!;
    const pose = (node: HTMLElement) => ({ transform: getComputedStyle(node).transform });
    const start = { ...pose(paper), translate: getComputedStyle(paper).translate };
    const hinge = (leaf: HTMLElement, angle: number, delay: number) =>
      leaf.animate([pose(leaf), { transform: `rotateY(${angle}deg)` }], {
        duration: 320, delay, easing: "cubic-bezier(.4,0,.35,1)", fill: "both",
      });
    const closed = { ...start, translate: "0px 0px" };
    const motion = [
      hinge(east, 178, 0),
      hinge(guide, 177, 90),
      paper.animate([
        start,
        { ...closed, offset: 0.55, easing: "ease-in" },
        { transform: "translateY(115dvh) rotateX(35deg) rotateZ(-10deg)", translate: closed.translate },
      ], { duration: 680, fill: "both" }),
    ];
    await Promise.allSettled(motion.map(animation => animation.finished));
    for (const animation of motion) animation.cancel();
  }
  return { center, turn, fold };
}
