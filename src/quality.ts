const presets = [
  { label: "低", scale: 0.75, limit: 1280, shadow: 80, grass: false, bloom: false, ao: false, ssr: false },
  { label: "中", scale: 1, limit: 1600, shadow: 130, grass: true, bloom: true, ao: false, ssr: false },
  { label: "高", scale: 1.5, limit: 2048, shadow: 190, grass: true, bloom: true, ao: true, ssr: true },
];
export type Preset = typeof presets[number];

export function pixelRatio(preset: Preset, width: number, height: number) {
  return Math.min(devicePixelRatio, preset.scale, preset.limit / Math.max(width, height));
}

const budget = 1000 / 30;
const switches = ["grass", "bloom", "ao", "ssr"] as const;
const selectors = ["scale", "shadow"] as const;
const valid = (value: unknown): value is number => typeof value === "number" && !!presets[value];

function restore(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!valid(saved?.level)) return;
    const options = presets.map((base, i) => {
      const option = saved.options?.[i];
      const result = { ...base };
      for (const k of selectors) if (presets.some(p => p[k] === option?.[k])) result[k] = option[k];
      for (const k of switches) if (typeof option?.[k] === "boolean") result[k] = option[k];
      return result;
    });
    return { options, level: Number(saved.level), limit: valid(saved.limit) || saved.limit === -1 ? Number(saved.limit) : null };
  } catch { return; }
}

export function graphics(gpu: boolean, resize: () => void) {
  const key = "dlut.graphics.v1." + (gpu ? "gpu" : "gl");
  const saved = restore(key);
  const options = saved?.options ?? presets.map(p => ({ ...p }));
  let level = saved?.level ?? 1;
  let limit = saved?.limit ?? null;
  let testing = !saved;
  let persistent = true;
  let sampleFrom = 0, last = 0, cost = 0;
  const frames: number[] = [];
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const panel = dialog.querySelector<HTMLElement>("#quality")!;
  const help = panel.querySelector<HTMLButtonElement>("#loadHelp")!;
  const note = panel.querySelector<HTMLElement>("#loadNote")!;
  help.onclick = () => {
    note.hidden = !note.hidden;
    help.setAttribute("aria-expanded", String(!note.hidden));
  };
  const choices = (key: typeof selectors[number]) => panel.querySelectorAll<HTMLButtonElement>("#" + key + " button");
  const levels = panel.querySelectorAll<HTMLButtonElement>("#levels button");
  const test = dialog.querySelector<HTMLButtonElement>("#testQuality")!;
  const usage = dialog.querySelector<HTMLMeterElement>("#usage")!;
  dialog.querySelector("#backend")!.textContent = gpu ? "WebGPU" : "WebGL2";

  function display() {
    const p = options[level];
    levels.forEach((button, i) => button.setAttribute("aria-pressed", String(i === level)));
    for (const k of switches) dialog.querySelector<HTMLInputElement>("#" + k)!.checked = p[k];
    for (const k of selectors) {
      choices(k).forEach((button, i) => button.setAttribute("aria-pressed", String(p[k] === presets[i][k])));
    }
    report();
  }
  function report() {
    const p = options[level];
    usage.value = cost / budget;
    usage.setAttribute("aria-valuetext", Math.round(cost / budget * 100) + "%");
    usage.parentElement!.classList.toggle("over", cost > budget);
    dialog.querySelector("#load")!.textContent = cost
      ? Math.round(cost / budget * 100) + "% · " + cost.toFixed(1) + " 毫秒" : "采样中…";
    let capacity = limit === null ? "待检测" : limit < 0 ? "低档仍超预算" : options[limit].label + "档";
    if (cost && cost <= budget && (limit === null || level > limit)) {
      capacity = level === 2 ? "高档" : "至少" + p.label + "档";
    }
    if (cost > budget && (limit === null || level <= limit)) {
      capacity = level === 0 ? "低档仍超预算" : "低于" + p.label + "档";
    }
    dialog.querySelector("#capacity")!.textContent = testing ? "检测中…" : capacity;
    dialog.querySelector("#qualityStatus")!.textContent = testing ? "正在测试" + p.label + "档" :
      !persistent ? "仅本次生效" : cost > budget ? "当前场景超出预算" : "已保存到本机";
    test.disabled = testing;
  }
  function reset() {
    sampleFrom = last = cost = 0;
    frames.length = 0;
    display();
  }
  function apply(next: number, calibrate = false) {
    level = next;
    testing = calibrate;
    if (!testing) {
      try {
        localStorage.setItem(key, JSON.stringify({ level, limit, options }));
        persistent = true;
      } catch { persistent = false; }
    }
    reset();
    resize();
  }
  levels.forEach((button, i) => button.onclick = () => apply(i));
  test.onclick = () => apply(1, true);
  dialog.querySelector<HTMLButtonElement>("#defaults")!.onclick = () => {
    options[level] = { ...presets[level] };
    limit = null;
    apply(level);
  };
  function customize(change: Partial<Preset>) {
    options[level] = { ...options[level], ...change };
    limit = null;
    apply(level);
  }
  for (const k of switches) {
    const input = panel.querySelector<HTMLInputElement>("#" + k)!;
    input.onchange = () => customize({ [k]: input.checked });
  }
  for (const k of selectors) {
    choices(k).forEach((button, i) => button.onclick = () => customize({ [k]: presets[i][k] }));
  }
  dialog.addEventListener("toggle", report);
  document.querySelector("#atlas")!.addEventListener("close", reset);
  display();
  return {
    get preset() { return options[level]; },
    reset,
    sample(now: number) {
      if (!sampleFrom) sampleFrom = now + 1000;
      const delta = now - last;
      last = now;
      // Skip compilation, resource uploads and the first frame after a pause.
      if (now < sampleFrom || delta <= 0) return;
      frames.push(delta);
      const elapsed = now - sampleFrom;
      if (elapsed < 600 || frames.length < 6 || (frames.length < 24 && elapsed < 1500)) return;
      sampleFrom = now;
      frames.sort((a, b) => a - b);
      cost = frames[Math.floor(frames.length * 0.65)];
      frames.length = 0;
      if (!testing) {
        if (dialog.open) report();
        return;
      }
      if (level === 1) {
        apply(cost <= budget ? 2 : 0, true);
      } else {
        limit = cost <= budget ? level : level - 1;
        apply(Math.max(0, limit));
      }
    },
  };
}
