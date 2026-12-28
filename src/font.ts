const stylesheet = document.createElement("link");
stylesheet.rel = "stylesheet";
stylesheet.href = "https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&display=swap";
const loaded = new Promise<boolean>(resolve => {
  stylesheet.onload = () => resolve(true);
  stylesheet.onerror = () => resolve(false);
});
document.head.append(stylesheet);

// Canvas keeps its original pixels when the web font replaces the system font.
export function canvasFont(size: number, text: string, redraw: () => void) {
  const font = `bold ${size}px ${getComputedStyle(document.documentElement).fontFamily}`;
  loaded.then(async available => {
    if (!available) return;
    const faces = await document.fonts.load(font, text).catch(() => []);
    if (faces.length) redraw();
  });
  return font;
}
