import locations from "../server/campuses.json";

type Weather = {
  time: number; temperature_2m: number; weather_code: number; cloud_cover: number;
  wind_speed_10m?: number; wind_direction_10m?: number; snow_depth?: number;
};

function windVelocity(weather?: Weather) {
  const { wind_speed_10m: speed, wind_direction_10m: direction } = weather ?? {};
  if (speed === undefined || !Number.isFinite(speed) || speed < 0 ||
      direction === undefined || !Number.isFinite(direction) || direction < 0 || direction > 360) {
    return { x: 0, z: 0 };
  }
  // Bearings describe where wind comes from. East is +X, south is +Z.
  const from = direction * Math.PI / 180;
  return { x: -Math.sin(from) * speed, z: Math.cos(from) * speed };
}

const descriptions: Record<number, string> = {
  0: "晴", 1: "晴间多云", 2: "多云", 3: "阴", 45: "雾", 48: "雾",
  51: "毛毛雨", 53: "毛毛雨", 55: "毛毛雨", 56: "冻雨", 57: "冻雨",
  61: "雨", 63: "雨", 65: "雨", 66: "冻雨", 67: "冻雨",
  71: "雪", 73: "雪", 75: "雪", 77: "雪", 80: "阵雨", 81: "阵雨", 82: "阵雨",
  85: "阵雪", 86: "阵雪", 95: "雷雨", 96: "雷雨", 99: "雷雨",
};

function solarPosition(date: Date, latitude: number, longitude: number) {
  const rad = Math.PI / 180;
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000;
  const angle = (day - 81) * 2 * Math.PI / 365;
  const declination = 23.44 * rad * Math.sin(angle);
  const correction = 9.87 * Math.sin(2 * angle) - 7.53 * Math.cos(angle) - 1.5 * Math.sin(angle);
  const hour = (date.getUTCHours() * 15 + (date.getUTCMinutes() + correction) / 4 + longitude - 180) * rad;
  const lat = latitude * rad;
  const equator = Math.cos(declination) * Math.cos(hour);
  return {
    x: -Math.cos(declination) * Math.sin(hour),
    y: Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * equator,
    z: Math.sin(lat) * equator - Math.cos(lat) * Math.sin(declination),
  };
}

export type SkyState = {
  sun: ReturnType<typeof solarPosition>;
  night: boolean;
  clouds: number;
  fog: boolean;
  wind: { x: number; z: number };
  snowDepth: number;
  precipitation?: "rain" | "snow";
};

export function observeWeather(id: keyof typeof locations, multiplayer: boolean, preview: string | null,
  update: (state: SkyState) => void) {
  const { latitude, longitude } = locations[id];
  const url = multiplayer ? `/api/game/${id}/weather` :
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,snow_depth&wind_speed_unit=ms&timeformat=unixtime`;
  const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const display = document.querySelector("#conditions")!;
  document.querySelector("#mode")!.textContent = multiplayer ? "多人模式" : "单人模式";
  let weather: Weather | undefined;
  let offset = 0;
  let loading = true;

  const minutes = document.querySelector<HTMLInputElement>("#minutes")!;
  const hour = document.querySelector("output#hour")!;
  const live = document.querySelector<HTMLButtonElement>("#liveTime")!;
  const presets = document.querySelectorAll<HTMLButtonElement>("#presets button");
  let preset = 0;
  let fixed: number | undefined;
  let timePreview: "night" | "day" | undefined;
  if (!multiplayer) {
    if (preview === "night") fixed = 21 * 60;
    if (preview === "day") fixed = 12 * 60;
    minutes.oninput = () => { fixed = minutes.valueAsNumber; show(); };
    live.onclick = () => { fixed = undefined; show(); };
    document.querySelector<HTMLButtonElement>("#restore")!.onclick = () => {
      fixed = undefined;
      preset = 0;
      show();
    };
    presets.forEach((button, i) => {
      button.onclick = () => { preset = i; show(); };
    });
  }

  function show() {
    const now = Date.now() + offset;
    if (weather && now - weather.time * 1000 >= 3600000) weather = undefined;
    // Keep the campus calendar day even if the browser uses another time zone.
    const midnight = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
    const date = new Date(fixed === undefined ? now : midnight + fixed * 60000);
    const time = clock.format(date);
    const selected = preset ? presets[preset] : undefined;
    const code = selected ? Number(selected.dataset.code) : weather?.weather_code;
    const label = code === undefined ? undefined : descriptions[code];
    const summary = selected ? label : weather ? `${label}  ${Math.round(weather.temperature_2m)}°C`
      : loading ? "天气加载中" : "天气暂不可用";
    display.textContent = `${time}   ${summary}`;
    if (!multiplayer) {
      minutes.valueAsNumber = fixed ?? Math.floor((now - midnight) / 60000);
      minutes.setAttribute("aria-valuetext", time);
      hour.textContent = time;
      live.setAttribute("aria-pressed", String(fixed === undefined));
      presets.forEach((button, i) => button.setAttribute("aria-pressed", String(i === preset)));
    }
    const sun = solarPosition(date, latitude, longitude);
    const snow = code !== undefined && ((code >= 71 && code <= 77) || code === 85 || code === 86);
    const night = sun.y < -0.06;
    const depth = weather?.snow_depth ?? 0;
    timePreview = fixed === undefined ? undefined : night ? "night" : "day";
    update({
      sun, night, wind: windVelocity(weather),
      snowDepth: Number.isFinite(depth) ? Math.max(0, depth) : 0,
      clouds: selected ? Number(selected.dataset.clouds) : weather ? weather.cloud_cover / 100 : 0.39,
      fog: code === 45 || code === 48,
      precipitation: snow ? "snow" : code !== undefined && code >= 51 ? "rain" : undefined,
    });
    clearTimeout(tick);
    tick = window.setTimeout(show, 60000 - now % 60000);
  }

  async function refresh() {
    let delay = 60000;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000), cache: "no-store" });
      const server = Date.parse(response.headers.get("Date") ?? "");
      if (multiplayer && Number.isFinite(server)) offset = server - Date.now();
      if (!response.ok) return;
      const data = await response.json();
      const w = data?.current;
      const age = Date.now() + offset - w?.time * 1000;
      if (!Number.isInteger(w?.time) || age < -900000 || age >= 3600000 ||
          !Number.isFinite(w.temperature_2m) || !Number.isInteger(w.cloud_cover) || w.cloud_cover < 0 || w.cloud_cover > 100 ||
          !Number.isInteger(w.weather_code) || !descriptions[w.weather_code]) return;
      weather = w;
      delay = multiplayer && Number.isFinite(data.refreshAt)
        ? Math.max(1000, Math.min(900000, data.refreshAt - (Date.now() + offset) + 1000))
        : Math.max(60000, Math.min(900000, 1800000 - age));
    } catch {
      // Retain the last observation until it expires.
    } finally {
      loading = false;
      show();
      window.setTimeout(refresh, delay);
    }
  }

  let tick: number;
  show();
  void refresh();
  return () => timePreview;
}
