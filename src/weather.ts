import locations from "../server/campuses.json";

type Weather = { time: number; temperature_2m: number; weather_code: number; cloud_cover: number };

function describe(code: number) {
  if (code >= 95) return "雷雨";
  if (code === 85 || code === 86) return "阵雪";
  if (code >= 80) return "阵雨";
  if (code >= 70) return "雪";
  if (code >= 66 || code === 56 || code === 57) return "冻雨";
  if (code >= 60) return "雨";
  if (code >= 50) return "毛毛雨";
  if (code >= 45) return "雾";
  return ["晴", "晴间多云", "多云", "阴"][code];
}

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
  precipitation?: "rain" | "snow";
};

export function observeWeather(id: keyof typeof locations, multiplayer: boolean, preview: string | null,
  update: (state: SkyState) => void) {
  const { latitude, longitude } = locations[id];
  const url = multiplayer ? `/api/game/${id}/weather` :
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code,cloud_cover&timeformat=unixtime`;
  const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const display = document.querySelector("#conditions")!;
  document.querySelector("#mode")!.textContent = multiplayer ? "多人模式" : "单人模式";
  let weather: Weather | undefined;
  let offset = 0;
  let loading = true;

  function show() {
    const date = new Date(Date.now() + offset);
    if (weather && date.getTime() - weather.time * 1000 >= 3600000) weather = undefined;
    const label = weather && describe(weather.weather_code);
    const summary = weather ? `${label}  ${Math.round(weather.temperature_2m)}°C` : loading ? "天气加载中" : "天气暂不可用";
    display.textContent = `${clock.format(date)}   ${summary}`;
    const sun = solarPosition(date, latitude, longitude);
    const night = preview === "night" || (preview !== "day" && sun.y < -0.06);
    update({
      sun, night, clouds: weather ? weather.cloud_cover / 100 : 0.39, fog: label === "雾",
      precipitation: label?.includes("雪") ? "snow" : label?.includes("雨") ? "rain" : undefined,
    });
    clearTimeout(tick);
    tick = window.setTimeout(show, 60000 - date.getTime() % 60000);
  }

  async function refresh() {
    let delay = 60000;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000), cache: "no-store" });
      const server = Date.parse(response.headers.get("Date") ?? "");
      if (multiplayer && Number.isFinite(server)) offset = server - Date.now();
      if (!response.ok) return;
      const w = (await response.json())?.current;
      const age = Date.now() + offset - w?.time * 1000;
      if (!Number.isInteger(w?.time) || age < -900000 || age >= 3600000 ||
          !Number.isFinite(w.temperature_2m) || !Number.isInteger(w.cloud_cover) || w.cloud_cover < 0 || w.cloud_cover > 100 ||
          !Number.isInteger(w.weather_code) || !describe(w.weather_code) || w.weather_code > 99) return;
      weather = w;
      delay = Math.max(60000, Math.min(900000, 1800000 - age));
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
}
