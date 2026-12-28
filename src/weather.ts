import fields from "../server/weather-fields.json";
import locations from "../server/campuses.json";

type Wind = { x: number; z: number };
type Weather = {
  time: number; interval?: number; temperature_2m: number; weather_code: number; cloud_cover: number;
  air?: { time: number; pm2_5?: number; aerosol_optical_depth?: number; dust?: number };
  hourly?: { time: number[]; temperature_2m: (number | null)[] };
  daily?: { sunrise: number[]; sunset: number[]; moon_phase: number[] };
} & Partial<Record<
  | "wind_speed_10m" | "wind_direction_10m" | "snow_depth"
  | "wind_gusts_10m" | "visibility" | "relative_humidity_2m"
  | "dew_point_2m" | "wet_bulb_temperature_2m" | "cloud_cover_low"
  | "cloud_cover_mid" | "cloud_cover_high" | "wind_speed_80m"
  | "wind_direction_80m" | "wind_speed_120m" | "wind_direction_120m"
  | "wind_speed_180m" | "wind_direction_180m" | "precipitation"
  | "rain" | "showers" | "snowfall"
  | "soil_moisture_0_to_1cm" | "soil_temperature_0cm" | "direct_normal_irradiance_instant"
  | "diffuse_radiation_instant" | "shortwave_radiation_instant" | "cape"
  | "boundary_layer_height", number>>;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
function reading(value: number | undefined, fallback = 0, min = 0, max = Infinity) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

function windVelocity(w: Weather | undefined, height: 10 | 80 | 120 | 180, fallback: Wind) {
  const speed = reading(w?.[`wind_speed_${height}m`], -1, 0, 120);
  const direction = reading(w?.[`wind_direction_${height}m`], -1, 0, 360);
  if (speed < 0 || direction < 0) return fallback;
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

function solarPosition(date: Date, latitude: number, longitude: number, orbit = 0) {
  const rad = Math.PI / 180;
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000;
  const angle = (day - 81) * 2 * Math.PI / 365;
  const declination = 23.44 * rad * Math.sin(angle + orbit * 2 * Math.PI);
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

// Visual freeze/thaw index in degree-days. Integrate in order so a warm
// spell can melt existing ice but cannot store heat before the first freeze.
function lakeIce(weather?: Weather) {
  if (!weather?.hourly) return 0;
  const { time, temperature_2m: readings } = weather.hourly;
  if (!Array.isArray(time) || !Array.isArray(readings) || time.length !== readings.length) return 0;
  const end = Math.floor(weather.time / 3600) * 3600;
  let cold = 0, valid = 0;
  for (let i = 1; i < time.length; i++) {
    if (!Number.isInteger(time[i]) || time[i] <= time[i - 1]) return 0;
    if (time[i] <= end - 96 * 3600 || time[i] > end || time[i] !== time[i - 1] + 3600) continue;
    const start = readings[i - 1], finish = readings[i];
    if (typeof start !== "number" || typeof finish !== "number" ||
        !Number.isFinite(start + finish) || Math.abs(start) > 70 || Math.abs(finish) > 70) continue;
    const mean = (start + finish) / 2;
    cold = Math.max(0, cold - mean * (mean > 0 ? 1.8 : 1) / 24);
    valid++;
  }
  return valid >= 72 ? clamp((cold - 3) / 30) : 0;
}

export type SkyState = ReturnType<typeof atmosphere>;

function atmosphere(date: Date, latitude: number, longitude: number, weather: Weather | undefined,
  fixed: boolean, selected?: HTMLButtonElement) {
  const sun = solarPosition(date, latitude, longitude);
  const w = selected ? undefined : weather;
  const code = selected ? Number(selected.dataset.code) : w?.weather_code ?? 0;
  const clouds = selected ? Number(selected.dataset.clouds) : w ? w.cloud_cover / 100 : 0.39;
  const fog = code === 45 || code === 48;
  const snowy = (code >= 71 && code <= 77) || code === 85 || code === 86;
  const storm = code >= 95;
  const wind = windVelocity(weather, 10, { x: 0, z: 0 });
  const speed = Math.hypot(wind.x, wind.z);
  const gust = reading(weather?.wind_gusts_10m, speed, 0, 120);
  const layers = [w?.cloud_cover_low, w?.cloud_cover_mid, w?.cloud_cover_high]
    .map((v, i) => reading(v, clouds * [90, 72, 48][i], 0, 100) / 100);
  const currents = ([80, 120, 180] as const).map(h => windVelocity(weather, h, wind));

  // Current precipitation is accumulated over the preceding interval. Snowfall is in cm.
  const perHour = 3600 / reading(w?.interval, 900, 60, 3600);
  const liquid = (reading(w?.rain) + reading(w?.showers)) * perHour;
  const frozen = reading(w?.snowfall) * perHour;
  const total = reading(w?.precipitation) * perHour;
  const inferredSnow = !liquid && !frozen && !snowy && code < 51 && reading(w?.wet_bulb_temperature_2m, 10, -80, 65) < 0;
  const fallbackRain = storm || code === 82 || code === 65 ? 0.95 : code < 60 ? 0.18 : code === 80 ? 0.38 : 0.64;
  const rain = liquid ? clamp(Math.sqrt(liquid / 9)) : snowy || inferredSnow || frozen ? 0 :
    total ? clamp(Math.sqrt(total / 9)) : code >= 51 ? fallbackRain : 0;
  const snow = frozen ? clamp(Math.sqrt(frozen / 2)) : snowy || (inferredSnow && total > 0) ? (code === 75 ? 1 : 0.65) : 0;
  const humidity = reading(w?.relative_humidity_2m, 55, 0, 100) / 100;
  const dew = w ? clamp(1 - (w.temperature_2m - reading(w.dew_point_2m, -100, -100, 65)) / 4) : 0;
  const moisture = clamp((reading(w?.soil_moisture_0_to_1cm, 0.18, 0, 1) - 0.13) * 3);
  const ice = clamp(-reading(w?.soil_temperature_0cm, 10, -80, 80) / 4);
  const air = w?.air;
  const haze = clamp(reading(air?.aerosol_optical_depth) * 0.85 + reading(air?.pm2_5) / 220 + reading(air?.dust) / 350);
  const trapped = clamp(1 - reading(w?.boundary_layer_height, 1200) / 1200);
  const visibility = reading(w?.visibility, fog ? 270 : 28000);
  const extinction = Math.max(2.45 / Math.max(90, visibility), fog ? 0.006 : 0,
    0.00064 + 0.00038 * clamp(1 - visibility / 50000) + clouds * 0.00038 + (rain + snow) * 0.002 + haze * (0.001 + trapped * 0.001) + dew * humidity * 0.001);

  const campusDay = (seconds: number) => Math.floor((seconds + 8 * 3600) / 86400);
  const seconds = date.getTime() / 1000;
  const daily = weather && campusDay(seconds) === campusDay(weather.time) ? weather.daily : undefined;
  const phase = reading(daily?.moon_phase?.[0], ((date.getTime() / 86400000 - 10962.76) / 29.53059) % 1, 0, 1);
  const moon = solarPosition(date, latitude, longitude - phase * 360, phase);
  const rise = reading(daily?.sunrise?.[0]), set = reading(daily?.sunset?.[0]);
  const twilight = rise && set && campusDay(seconds) === campusDay(rise) && campusDay(seconds) === campusDay(set)
    ? clamp(0.5 + Math.min(seconds - rise, set - seconds) / 4200) : clamp((sun.y + 0.12) / 0.22);
  const radiation = fixed ? undefined : w;
  const direct = reading(radiation?.direct_normal_irradiance_instant, 780 * (1 - clouds * 0.88));
  const diffuse = reading(radiation?.diffuse_radiation_instant, 110);
  const flux = reading(radiation?.shortwave_radiation_instant, 450);
  return {
    sun, moon, phase, twilight, clouds, layers, currents, wind, rain, snow, haze, extinction, moisture,
    gust: speed > 0 ? Math.max(0, gust - speed) : 0,
    ice: selected && snowy ? 1 : lakeIce(weather),
    snowDepth: Math.max(reading(weather?.snow_depth), selected && snowy ? 0.055 : 0),
    wetness: clamp(rain * 1.65 + dew * humidity * 0.24 + moisture * ice * 0.16),
    direct: clamp(direct / 850), diffuse: clamp(diffuse / 330), flux: clamp(flux / 1000),
    convection: storm ? 1 : clamp(reading(w?.cape) / 1800),
    night: sun.y < -0.06,
  };
}

export function observeWeather(id: keyof typeof locations, multiplayer: boolean, preview: string | null,
  update: (state: SkyState) => void, restored?: { fixed?: number; preset: number }) {
  const { latitude, longitude } = locations[id];
  const query = `?latitude=${latitude}&longitude=${longitude}&timeformat=unixtime&current=`;
  const url = multiplayer ? `/api/game/${id}/weather` :
    `https://api.open-meteo.com/v1/forecast${query}${fields.current}&wind_speed_unit=ms&timezone=Asia/Shanghai&forecast_days=1&daily=${fields.daily}&${fields.history}`;
  const airURL = `https://air-quality-api.open-meteo.com/v1/air-quality${query}${fields.air}`;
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
    if (restored && Number.isInteger(restored.preset) && presets[restored.preset] &&
        (restored.fixed === undefined || (Number.isInteger(restored.fixed) && restored.fixed >= 0 && restored.fixed < 1440))) {
      preset = restored.preset;
      fixed = restored.fixed;
    }
    minutes.oninput = () => { fixed = minutes.valueAsNumber; show(); };
    live.onclick = () => {
      fixed = undefined;
      show();
      minutes.focus();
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
      live.hidden = fixed === undefined;
      presets.forEach((button, i) => button.setAttribute("aria-pressed", String(i === preset)));
    }
    const state = atmosphere(date, latitude, longitude, weather, fixed !== undefined, selected);
    timePreview = fixed === undefined ? undefined : state.night ? "night" : "day";
    update(state);
    clearTimeout(tick);
    tick = window.setTimeout(show, 60000 - now % 60000);
  }

  async function refresh() {
    let delay = 60000;
    try {
      const [response, air] = await Promise.all([
        fetch(url, { signal: AbortSignal.timeout(10000), cache: "no-store" }),
        multiplayer ? undefined : fetch(airURL, { signal: AbortSignal.timeout(2500) })
          .then(r => r.ok ? r.json() : undefined).then(data => data?.current).catch(() => undefined),
      ]);
      const server = Date.parse(response.headers.get("Date") ?? "");
      if (multiplayer && Number.isFinite(server)) offset = server - Date.now();
      if (!response.ok) return;
      const data = await response.json();
      const w = data?.current;
      const age = Date.now() + offset - w?.time * 1000;
      if (!Number.isInteger(w?.time) || age < -900000 || age >= 3600000 ||
          !Number.isFinite(w.temperature_2m) || !Number.isInteger(w.cloud_cover) || w.cloud_cover < 0 || w.cloud_cover > 100 ||
          !Number.isInteger(w.weather_code) || !descriptions[w.weather_code]) return;
      if (!multiplayer) {
        w.daily = data.daily;
        w.hourly = data.hourly;
        if (Number.isInteger(air?.time) && air.time >= w.time - 3600 && air.time <= w.time + 900) w.air = air;
      }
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
  return { timePreview: () => timePreview, snapshot: () => ({ fixed, preset }) };
}
