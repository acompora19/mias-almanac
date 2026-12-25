// almanac-core.js: the weather math shared by the app (index.html) and the notifier (notify/notify.mjs).
// Pure functions only: no page, no network.
const HOUR = 3600000, DAY = 86400000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r0 = v => Math.round(v);
function LT(t, off) { return new Date(t + off * 1000); } // read with getUTC*
function fmtHour(t, off) { const d = LT(t, off); let h = d.getUTCHours(); const ap = h < 12 ? "a" : "p"; h = h % 12 || 12; return h + ap; }
function fmtClock(t, off) { const d = LT(t, off); let h = d.getUTCHours(); const m = d.getUTCMinutes(); const ap = h < 12 ? "AM" : "PM"; h = h % 12 || 12; return `${h}:${String(m).padStart(2,"0")} ${ap}`; }
const DN = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
function dayName(t, off) { return DN[LT(t, off).getUTCDay()]; }
function dayKey(t, off) { const d = LT(t, off); return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`; }
function compass(deg) { return ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"][Math.round(((deg % 360) + 360) % 360 / 22.5) % 16]; }
function fmtIn(v) { return v < 0.95 ? v.toFixed(1).replace(/^0/, "") : v.toFixed(v < 10 ? 1 : 0); }

function sunTimes(localMidnightT, lat, lon) {
  const rad = Math.PI / 180;
  const Jnoon = (localMidnightT + 12 * HOUR) / DAY + 2440587.5;
  const n = Math.round(Jnoon - 2451545.0008);
  const Js = n - lon / 360;
  const M = (357.5291 + 0.98560028 * Js) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lam = (M + C + 180 + 102.9372) % 360;
  const Jt = 2451545 + Js + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lam * rad);
  const dec = Math.asin(Math.sin(lam * rad) * Math.sin(23.44 * rad));
  const cw = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
  if (cw < -1 || cw > 1) return null;
  const w = Math.acos(cw) / rad;
  const toT = J => (J - 2440587.5) * DAY;
  return { rise: toT(Jt - w / 360), set: toT(Jt + w / 360) };
}
function moon(t) {
  const P = 29.530588853;
  const age = (((t - Date.UTC(2000, 0, 6, 18, 14)) / DAY) % P + P) % P;
  const illum = (1 - Math.cos(2 * Math.PI * age / P)) / 2;
  const names = ["New moon","Waxing crescent","First quarter","Waxing gibbous","Full moon","Waning gibbous","Last quarter","Waning crescent"];
  const idx = Math.floor(((age / P) * 8) + 0.5) % 8;
  const toFull = ((P / 2 - age) % P + P) % P, toNew = P - age;
  return { age, illum, name: names[idx], waxing: age < P / 2, toFull, toNew, P };
}
function parseLocal(s, off) { const [d, tm = "00:00"] = s.split("T"); const [y, mo, da] = d.split("-").map(Number); const [h, mi] = tm.split(":").map(Number); return Date.UTC(y, mo - 1, da, h, mi) - off * 1000; }
function derive(fc) {
  const now = Date.now();
  const startIdx = Math.max(0, fc.hours.findIndex(h => h.t + HOUR > now));
  const cur = fc.hours[startIdx];
  const next48 = fc.hours.slice(startIdx, startIdx + 48);
  const next72 = fc.hours.slice(startIdx, startIdx + 72);
  // days
  const byDay = new Map();
  for (const h of fc.hours) {
    if (h.t < now - 12 * HOUR && dayKey(h.t, fc.off) !== dayKey(now, fc.off)) continue;
    const k = dayKey(h.t, fc.off);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(h);
  }
  const days = [...byDay.values()].filter(a => a.length >= 12).slice(0, 10).map(a => {
    const hi = Math.max(...a.map(h => h.temp)), lo = Math.min(...a.map(h => h.temp));
    const pop = Math.max(...a.map(h => h.pop)), precip = a.reduce((s, h) => s + h.precip, 0), snow = a.reduce((s, h) => s + h.snow, 0);
    let code;
    if (snow >= 0.1) code = snow > 2 ? 73 : 71;
    else if (a.some(h => h.code >= 95)) code = 95;
    else if (precip >= 0.1) code = 63;
    else if (precip >= 0.02) code = 61;
    else { const d = a.filter(h => { const hr = LT(h.t, fc.off).getUTCHours(); return hr >= 9 && hr <= 17; }).map(h => Math.min(h.code, 3)); code = d.length ? Math.round(d.reduce((s, x) => s + x, 0) / d.length) : 2; }
    return { t: a[0].t, hi, lo, pop, precip, snow, code, gust: Math.max(...a.map(h => h.gust)) };
  });
  // pressure trend: now vs 3h ago
  const p3 = fc.hours[startIdx - 3]?.pres ?? cur.pres;
  const dp = cur.pres - p3;
  const trend = dp <= -0.06 ? ["down","Falling fast","↓↓"] : dp <= -0.02 ? ["down","Falling","↓"] : dp >= 0.06 ? ["up","Rising fast","↑↑"] : dp >= 0.02 ? ["up","Rising","↑"] : ["flat","Steady","→"];
  // snow
  const model72 = next72.reduce((s, h) => s + h.snow, 0);
  const nws = fc.nwsSnow72 != null ? fc.nwsSnow72 : (fc.sampleNws ? model72 * 1.25 : null);
  const bins = [];
  for (let b = 0; b < 12; b++) { const seg = next72.slice(b * 6, b * 6 + 6); bins.push({ t: seg[0]?.t, v: seg.reduce((s, h) => s + h.snow, 0) }); }
  const firstSnow = next72.find(h => h.snow >= 0.02);
  return { now, startIdx, cur, next48, days, dp, trend, model72, nws, bins, firstSnow };
}

// Tony's "Beaver Weather Gear": pick the outfit for the current hour.
const GEAR = {
  extreme: "Bitter cold: heavy coat & goggles", snowy: "Cold: warm coat, trapper hat & scarf",
  rainy: "Rainy: rain jacket, hood up", windy: "Windy: windbreaker & cap",
  hot: "Hot: tank top, sun hat & water", sunny: "Sunny & warm: sun hat & shades",
  fall: "Cool: flannel & beanie", spring: "Jacket weather: jacket & cap",
};
// How cold it feels while you're out: the coldest "feels like" from now through 8 PM (from 7 AM on).
// Dressing goes by this, not the afternoon high, so a cold morning still means a coat.
function dressTemp(h, off, hrs) {
  const out = hrs.filter(x => x.t >= h.t - HOUR / 2 && LT(x.t, off).getUTCHours() >= 7 && LT(x.t, off).getUTCHours() <= 20);
  return Math.min(h.feels ?? h.temp, ...out.map(x => x.feels ?? x.temp));
}
// Dress Beavy for the whole day, not just this hour: "ahead" is all of the day's hours.
// Any hour with a 20%+ rain chance (the same number the 10-day list shows) means rain gear.
//   feels 15° or colder: bitter cold gear     40° or colder (or snow): warm coat and hat
//   41–52°: jacket                            53° and up: long sleeves; t-shirt on warm, sunny days
function gearFor(h, off, ahead = []) {
  const hrs = [h, ...ahead];
  const snowingNow = (h.code >= 71 && h.code <= 77) || h.code === 85 || h.code === 86;
  const rainingNow = !snowingNow && h.code >= 51;
  const snowAhead = hrs.reduce((a, x) => a + (x.snow || 0), 0) >= 0.2;
  const rainAhead = hrs.some(x => x.pop >= 20);
  const gustAhead = Math.max(...hrs.map(x => x.gust || 0));
  const hiAhead = Math.max(...hrs.map(x => x.temp));
  const feel = dressTemp(h, off, hrs);
  if (feel <= 15) return "extreme";
  if (snowingNow || snowAhead || feel <= 40) return "snowy";
  if (rainingNow || rainAhead) return "rainy";
  if (feel <= 52) return "spring";                   // the jacket picture
  if (h.gust >= 28 || h.wind >= 18 || gustAhead >= 32) return "windy";
  if (hiAhead >= 86) return "hot";
  if (hiAhead >= 75 || (hiAhead >= 70 && feel >= 62 && h.code <= 2)) return "sunny";
  return "fall";                                      // long sleeves
}
function moonAlt(t, lat, lon) {
  const rad = Math.PI / 180, d = t / DAY + 2440587.5 - 2451545;
  const Lm = (218.316 + 13.176396 * d) * rad, Mm = (134.963 + 13.064993 * d) * rad, F = (93.272 + 13.229350 * d) * rad;
  const l = Lm + 6.289 * rad * Math.sin(Mm), b = 5.128 * rad * Math.sin(F), e = 23.4397 * rad;
  const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
  const H = (280.16 + 360.9856235 * d) * rad + lon * rad - ra, phi = lat * rad;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / rad;
}
function solunar(start, lat, lon) {
  const step = 10 * 60000, pts = [];
  for (let t = start - step; t <= start + DAY + step; t += step) pts.push([t, moonAlt(t, lat, lon)]);
  const majors = [], minors = [];
  for (let k = 1; k < pts.length - 1; k++) {
    const [t, a] = pts[k], a0 = pts[k - 1][1], a1 = pts[k + 1][1];
    if (a > a0 && a >= a1) majors.push({ t, kind: "overhead" });
    if (a < a0 && a <= a1) majors.push({ t, kind: "underfoot" });
    if ((a0 <= 0) !== (a <= 0)) { const f = a0 / (a0 - a); minors.push({ t: pts[k - 1][0] + f * step, kind: a > 0 ? "rises" : "sets" }); }
  }
  const inDay = e => e.t >= start && e.t < start + DAY;
  return { majors: majors.filter(inDay), minors: minors.filter(inDay) };
}

const FIRST_HR = 5, LAST_HR = 21;
function fishHour(fc, i, sun, sol, mphase) {
  const h = fc.hours[i], mid = h.t + 30 * 60000;
  if (h.code >= 95) return { s: 5, thunder: true };
  let s = 36, f = {};
  const p3 = fc.hours[i - 3]?.pres, p12 = fc.hours[i - 12]?.pres;
  const dp = p3 != null ? h.pres - p3 : 0;
  if (dp <= -0.06) { s += 6; f.pres = "downfast"; }
  else if (dp <= -0.02) { s += 12; f.pres = "down"; }
  else if (dp >= 0.05) { s -= 15; f.pres = "upfast"; }
  else if (dp >= 0.02) { s -= 3; f.pres = "up"; }
  else { s += 4; f.pres = "flat"; }
  if (p12 != null && h.pres - p12 >= 0.12) { s -= 10; f.postfront = true; }
  const w = h.wind;
  s += w < 5 ? 0 : w <= 12 ? 8 : w <= 18 ? -6 : w <= 25 ? -20 : -40;
  if (sun && (Math.abs(mid - sun.rise) <= 75 * 60000 || Math.abs(mid - sun.set) <= 75 * 60000)) { s += 12; f.lowlight = true; }
  else if (h.code === 2 || h.code === 3) s += 4;
  else if (h.code <= 1 && h.isDay) { const hr = LT(h.t, fc.off).getUTCHours(); if (hr >= 11 && hr <= 16) s -= 6; }
  if (sol.majors.some(e => Math.abs(mid - e.t) <= 60 * 60000)) { s += 15; f.major = true; }
  else if (sol.minors.some(e => Math.abs(mid - e.t) <= 40 * 60000)) { s += 8; f.minor = true; }
  if (mphase) s += 4;
  if (h.precip > 0.08) s -= 10; else if (h.precip > 0) s += 3;
  const prev = fc.hours[i - 24]?.temp;
  if (prev != null && prev - h.temp > 12) s -= 6;
  return { s: clamp(Math.round(s), 0, 100), f };
}
function fishDay(d, fc, now) {
  const off = fc.off;
  const midnight = d.t - LT(d.t, off).getUTCHours() * HOUR - LT(d.t, off).getUTCMinutes() * 60000;
  const sun = fc.suns.find(s => s && s.rise >= midnight - HOUR && s.rise < midnight + DAY) || null;
  const sol = solunar(midnight, fc.lat, fc.lon);
  const m = moon(midnight + 12 * HOUR);
  const mphase = Math.min(m.age, m.P - m.age) < 2.5 || Math.abs(m.age - m.P / 2) < 2.5;
  const t0 = fc.hours[0].t, hrs = [];
  for (let hr = FIRST_HR; hr <= LAST_HR; hr++) {
    const t = midnight + hr * HOUR, i = Math.round((t - t0) / HOUR);
    if (i < 0 || i >= fc.hours.length) continue;
    if (sun && (t + HOUR < sun.rise - HOUR || t > sun.set + HOUR)) continue; // daylight fishing, with an hour on each end
    hrs.push({ t, i, past: t + HOUR <= now, ...fishHour(fc, i, sun, sol, mphase) });
  }
  const live = hrs.filter(h => !h.past);
  const pool = live.length >= 2 ? live : hrs;
  if (!pool.length) return null;
  const top = [...pool].sort((a, b) => b.s - a.s);
  const score = top.slice(0, 4).reduce((a, h) => a + h.s, 0) / Math.min(4, top.length);
  const rating = score >= 72 ? 5 : score >= 60 ? 4 : score >= 48 ? 3 : score >= 35 ? 2 : 1;
  // best windows: runs near the top score
  const thr = Math.max(top[0].s - 8, 50), runs = [];
  let cur = null;
  for (const h of pool) {
    if (h.s >= thr) { if (cur && h.i === cur.end.i + 1) { cur.end = h; cur.hs.push(h); } else { cur = { start: h, end: h, hs: [h] }; runs.push(cur); } }
    else cur = null;
  }
  const windows = runs.map(r => ({ ...r, mean: r.hs.reduce((a, h) => a + h.s, 0) / r.hs.length }))
    .sort((a, b) => b.mean - a.mean).slice(0, 2).sort((a, b) => a.start.t - b.start.t);
  // reasons, in plain words
  const reasons = [];
  const best = top[0];
  if (pool.some(h => h.thunder)) reasons.push(["b", "Lightning in the forecast. Stay off the water while storms are around."]);
  const pr = best.f?.pres;
  if (pr === "down") reasons.push(["g", "Pressure is easing down ahead of a change. Fish often feed hard before a front."]);
  else if (pr === "downfast") reasons.push(["n", "Pressure is dropping fast. The bite can be good early, then shut off when the front hits."]);
  else if (pr === "flat") reasons.push(["g", "Steady pressure. Fish should be on their usual patterns."]);
  else if (pr === "upfast" || pool.some(h => h.f?.postfront)) reasons.push(["b", "Clear, rising pressure behind a cold front. Fish tend to go tight-lipped for a day or so."]);
  else if (pr === "up") reasons.push(["n", "Pressure creeping up. Usually a so-so bite."]);
  const winds = pool.map(h => fc.hours[h.i].wind), wAvg = winds.reduce((a, v) => a + v, 0) / winds.length, wMax = Math.max(...pool.map(h => fc.hours[h.i].gust));
  if (wAvg > 25 || wMax > 35) reasons.push(["b", `Dangerous wind for small boats, gusting to ${r0(wMax)} mph.`]);
  else if (wAvg > 18) reasons.push(["b", `Windy (around ${r0(wAvg)} mph). Rough water and tough boat control.`]);
  else if (wAvg > 12) reasons.push(["n", `Breezy (around ${r0(wAvg)} mph). Try the wind-blown banks.`]);
  else if (wAvg >= 5) reasons.push(["g", `Light breeze (around ${r0(wAvg)} mph) puts a good chop on the water.`]);
  else reasons.push(["n", "Calm, glassy water. Fish can spook, so low light is your friend."]);
  const maj = sol.majors.filter(e => { const hr = (e.t - midnight) / HOUR; return hr >= FIRST_HR && hr <= LAST_HR + 1; });
  if (maj.length) reasons.push(["g", `Moon ${maj[0].kind} at ${fmtClock(maj[0].t, off)}, a major solunar period.`]);
  if (mphase) reasons.push(["g", `${m.illum > 0.5 ? "Full" : "New"} moon week. Solunar periods tend to run stronger.`]);
  if (sun) reasons.push(["n", `Low light: sunrise ${fmtClock(sun.rise, off)}, sunset ${fmtClock(sun.set, off)}.`]);
  return { midnight, score, rating, windows, reasons, hrs, sol, sun };
}
const VERDICT = { 5: ["Great day to fish", "", "Great"], 4: ["Good day to fish", "", "Good"], 3: ["Fair, worth a try", "", "Fair"], 2: ["Slow day", "", "Slow"], 1: ["Better stay home", "", "Poor"] };
// Turn an Open-Meteo forecast response into the hours/sun list the app works with.
function parseOpenMeteo(om, now = Date.now()) {
  const off = om.utc_offset_seconds, H = om.hourly;
  const hours = H.time.map((s, i) => ({
    t: parseLocal(s, off), temp: H.temperature_2m[i], feels: H.apparent_temperature[i],
    pop: H.precipitation_probability[i] ?? 0, precip: H.precipitation[i] ?? 0, snow: H.snowfall[i] ?? 0,
    code: H.weather_code[i], wind: H.wind_speed_10m[i], gust: H.wind_gusts_10m[i], dir: H.wind_direction_10m[i],
    pres: (H.surface_pressure[i] ?? 0) * 0.02953, uv: H.uv_index[i] ?? 0, isDay: !!H.is_day[i], cloud: H.cloud_cover?.[i] ?? null
  })).filter(h => h.temp != null);
  const dIdx = om.daily.time.map((s, i) => i);
  const suns = dIdx.map(i => ({ rise: parseLocal(om.daily.sunrise[i], off), set: parseLocal(om.daily.sunset[i], off) }))
    .filter(s => s.set > now - DAY).slice(0, 10);
  return { off, hours, suns };
}

// "Beavy says to wear…": a kid-friendly outfit line that matches her gear, plus one heads-up for later today.
const WEAR = {
  extreme: "her biggest puffy coat, a warm hat, mittens, and boots. Brrr, stay cozy!",
  snowy: "a winter coat, hat, mittens, and snow boots.",
  rainy: "a raincoat and rain boots. Puddle jumping allowed!",
  windy: "a zipped-up jacket. Hold on to your hat, it's breezy!",
  hot: "shorts, a t-shirt, sunscreen, and lots of water.",
  sunny: "a t-shirt and sunglasses. Don't forget sunscreen!",
  fall: "long sleeves and a cozy sweatshirt.",
  spring: "a jacket. It's a little chilly!",
};
function wearFor(gear, fc, now = Date.now()) {
  const i0 = Math.max(0, fc.hours.findIndex(h => h.t + HOUR > now));
  const next = fc.hours.slice(i0, i0 + 12);
  let line = WEAR[gear] || WEAR.fall;
  if (!next.length) return line;
  const cur = next[0];
  const feel = dressTemp(cur, fc.off ?? 0, fc.hours.filter(h => dayKey(h.t, fc.off ?? 0) === dayKey(cur.t, fc.off ?? 0)));
  const snowToday = next.some(h => h.snow >= 0.1);
  if (gear === "snowy") line = feel <= 32 ? "a winter coat, a warm hat, and mittens." : "a warm coat and a hat. It's cold out there!";
  if (gear === "snowy" && snowToday) line += " Snow boots too!";
  if (gear === "spring") line = feel <= 46 ? "a warm jacket. It's chilly out there!" : "a jacket. It's a little chilly!";
  if (gear === "rainy" && feel <= 50) line += " It's cold too, so wear something warm underneath.";
  const wetLater = next.slice(2).some(h => h.pop >= 20);
  const snowLater = next.slice(2).some(h => h.snow >= 0.1);
  const lowLater = Math.min(...next.map(h => h.temp));
  const uv = Math.max(...next.map(h => h.uv || 0));
  if (snowLater && gear !== "snowy" && gear !== "extreme") line += " Snow is coming later, so bring boots!";
  else if (wetLater && gear !== "rainy") line += " Rain later, so pack the rain boots.";
  else if (cur.temp - lowLater >= 15 && lowLater < 55 && gear !== "snowy" && gear !== "extreme") line += " It gets chilly later, so grab a jacket.";
  else if (uv >= 7 && gear !== "sunny" && gear !== "hot") line += " Strong sun today: sunscreen!";
  return line;
}

// ---------- holidays: Beavy's special outfits and greetings ----------
// Holiday pictures that exist (holiday-<key>.webp in the site, notify/img/holiday-<key>.jpg for notifications).
// Until a picture is drawn for a holiday, Beavy keeps his weather outfit and just says the greeting.
const HOLIDAY_ART = ["christmas", "thanksgiving", "july4", "halloween", "easter", "stpatrick", "valentine", "newyear"];
function easter(y) {   // Western Easter (anonymous Gregorian algorithm): [month 0-11, day]
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31);
  return [mo - 1, ((h + l - 7 * m + 114) % 31) + 1];
}
// Beavy wears the holiday outfit for two weeks: the week before and the week of the holiday, up to the day itself.
// On the day he says the greeting; before that, he counts down. If two overlap, the next one coming up wins.
function holidayFor(t, off, artOnly = false) {   // artOnly: nearest holiday Beavy has an outfit for
  const d = LT(t, off), y = d.getUTCFullYear(), today = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  const dates = yr => {
    const [em, ed] = easter(yr), nov1 = new Date(Date.UTC(yr, 10, 1)).getUTCDay(), tg = 1 + ((4 - nov1 + 7) % 7) + 21;
    return [
      [0, 1, "newyear", "New Year's Day", "Happy New Year from Beavy! 🎉"],
      [1, 14, "valentine", "Valentine's Day", "Happy Valentine's Day from Beavy! ❤️"],
      [2, 17, "stpatrick", "St. Patrick's Day", "Happy St. Patrick's Day! Beavy's wearing green. ☘️"],
      [em, ed, "easter", "Easter", "Happy Easter from Beavy! 🐣"],
      [6, 4, "july4", "the Fourth of July", "Happy Fourth of July from Beavy! 🎆"],
      [9, 25, "birthday", "Mia's birthday", "Happy birthday, Mia! 🎂"],
      [9, 31, "halloween", "Halloween", "Happy Halloween! Beavy's ready for trick-or-treating. 🎃"],
      [10, tg, "thanksgiving", "Thanksgiving", "Happy Thanksgiving from Beavy! 🦃"],
      [11, 24, "christmas", "Christmas Eve", "Merry Christmas Eve from Beavy! 🎄"],
      [11, 25, "christmas", "Christmas", "Merry Christmas from Beavy! 🎄"],
      [11, 31, "newyear", "New Year's Eve", "Happy New Year's Eve from Beavy! 🎉"],
    ].map(([m, dd, key, name, greet]) => ({ key, name, greet, days: Math.round((Date.UTC(yr, m, dd) - today) / DAY) }));
  };
  const next = [...dates(y), ...dates(y + 1)].filter(h => h.days >= 0 && h.days <= 13 && (h.days === 0 || !/Eve$/.test(h.name)) && (!artOnly || HOLIDAY_ART.includes(h.key)))
    .sort((a, b) => a.days - b.days)[0];   // count down to the day itself; the Eve only gets its greeting
  if (!next) return null;
  const emoji = next.greet.match(/\S+$/)[0];
  return { ...next, today: next.days === 0, art: HOLIDAY_ART.includes(next.key),
    line: next.days === 0 ? next.greet : next.days === 1 ? `Tomorrow is ${next.name}! ${emoji}` : `Beavy's getting ready for ${next.name}: ${next.days} days to go! ${emoji}` };
}

// ---------- the crew: Mia's other favorite animals stop by now and then ----------
// Each visitor has the weather outfits (sunny, rainy, snowy, windy) plus the holidays listed; other holidays get weather clothes.
const CREW = {
  turkey: { name: "Gobble", line: "Gobble is visiting today! Gobble gobble!", fact: "Turkey", holidays: ["christmas", "thanksgiving", "halloween", "easter", "newyear"] },
  dolphin: { name: "the Dolphin", line: "The Dolphin swam over to visit today! Splash!", fact: "Dolphin", holidays: ["christmas", "thanksgiving", "halloween", "easter", "newyear"] },
  turtle: { name: "the Turtle", line: "The Turtle made it over to visit today. Slow and steady!", fact: "Turtle", holidays: ["christmas", "thanksgiving", "halloween", "easter", "newyear"] },
  porcupine: { name: "the Porcupine", line: "The Porcupine is visiting today! Careful with the hugs.", fact: "Porcupine", holidays: ["christmas", "thanksgiving", "halloween", "easter", "july4", "stpatrick", "valentine", "newyear"] },
  teddy: { name: "Teddy Beavy", line: "Teddy Beavy is visiting today! Two beavies, double the dam-building.", fact: "Beaver", holidays: ["christmas", "thanksgiving", "halloween", "easter", "july4", "stpatrick", "valentine", "newyear"] },
  donkey: { name: "Nee Haw", line: "Nee Haw the donkey trotted over to visit today! Hee-haw!", fact: "Donkey", holidays: ["christmas", "thanksgiving", "halloween", "easter", "july4", "stpatrick", "valentine", "newyear"] },
};
const CREW_OUTFIT = { sunny: "sunny", hot: "sunny", rainy: "rainy", snowy: "snowy", extreme: "snowy", windy: "windy", spring: "windy", fall: "windy" };
function dayHash(n, salt = 0) {
  let x = (Math.imul(n + 1, 0x9e3779b1) + Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d) >>> 0; x ^= x >>> 12; x = Math.imul(x, 0x297a2d39) >>> 0; x ^= x >>> 15;
  return x >>> 0;
}
// Someone visits every day. From Dec 4, 2026 the six take turns in a fixed order, round and round.
// Gobble always comes for Thanksgiving, and SPECIAL_VISITS can pin an animal to a date (local date -> animal).
const SPECIAL_VISITS = {};
const VISIT_ORDER = ["teddy", "donkey", "turtle", "turkey", "dolphin", "porcupine"];
const ORDER_FROM = Math.floor(Date.UTC(2026, 11, 4) / DAY);   // day number of Dec 4, 2026: Teddy's first day
const dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);
function visitorFor(t, off, gear, hol = null) {
  const n = Math.floor((t + off * 1000) / DAY), order = VISIT_ORDER.length;
  const key = SPECIAL_VISITS[dayStr(n)] || (hol?.key === "thanksgiving" && hol.today ? "turkey" : VISIT_ORDER[(((n - ORDER_FROM) % order) + order) % order]);
  const c = CREW[key];
  const outfit = hol && c.holidays.includes(hol.key) ? hol.key : (CREW_OUTFIT[gear] || "windy");   // weather clothes on a holiday this one has no outfit for
  return { key, ...c, outfit, img: `crew-${key}-${outfit}`,
    line: hol?.key === "thanksgiving" && hol.today ? "Gobble is visiting for Thanksgiving! Gobble gobble!" : c.line };
}
// On a holiday itself (not the Eve), the whole crew comes over. Returns the six dressed for it, or null.
function partyFor(t, off, gear, hol = null, outfitHol = hol) {
  if (!hol?.today || /Eve$/.test(hol.name)) return null;
  const guests = Object.keys(CREW).map(key => {
    const c = CREW[key], outfit = outfitHol && c.holidays.includes(outfitHol.key) ? outfitHol.key : (CREW_OUTFIT[gear] || "windy");
    return { key, ...c, outfit, img: `crew-${key}-${outfit}` };
  });
  const what = hol.name.replace(/^the /, "");
  return { guests, holiday: hol, line: `Everyone came over for ${what}! ${hol.greet.match(/\S+$/)[0]}` };
}
// The next visit in the coming week, for "the Turkey is coming on Wednesday!" on the page.
const CREW_EMOJI = { turkey: "🦃", dolphin: "🐬", turtle: "🐢", porcupine: "🦔", teddy: "🦫", donkey: "🫏" };
function nextVisit(t, off) {
  for (let d = 1; d <= 1; d++) {
    const tt = t + d * DAY, v = visitorFor(tt, off, "fall", holidayFor(tt, off));
    if (!v) continue;
    const weekday = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][LT(tt, off).getUTCDay()];
    const Name = v.name.replace(/^the /, "The ");
    return { ...v, days: d, weekday, line: d === 1 ? `${Name} is coming to visit tomorrow! ${CREW_EMOJI[v.key]}` : `${Name} is coming to visit on ${weekday}! ${CREW_EMOJI[v.key]}` };
  }
  return null;
}

// ---------- Grizzy, Mia's dog: on the page every day with a ball-throwing report (he lives for his ball) ----------
const GRIZZY_OUTFIT = CREW_OUTFIT;   // same weather outfits as the crew: sunny, rainy, snowy, windy
const GRIZZY_HOLIDAYS = ["christmas", "thanksgiving", "halloween", "easter", "july4", "stpatrick", "valentine", "newyear"];
function grizzyFor(gear, hol = null) {
  const outfit = hol && GRIZZY_HOLIDAYS.includes(hol.key) ? hol.key : (GRIZZY_OUTFIT[gear] || "windy");
  return { outfit, img: `grizzy-${outfit}` };
}
// How good an hour is for playing ball outside, 0 to 5 balls.
function ballScore(h) {
  let s = 5;
  if (h.code >= 95) s -= 5;
  else if (h.pop >= 50 || h.precip >= 0.02 || h.code >= 51) s -= 3;
  else if (h.pop >= 30) s -= 1;
  if (h.temp >= 88) s -= 3; else if (h.temp >= 82) s -= 2; else if (h.temp >= 76) s -= 1;
  const f = h.feels ?? h.temp;
  if (f <= 10) s -= 3; else if (f <= 20) s -= 2; else if (f <= 32) s -= 1;
  if (h.gust >= 30) s -= 1;
  return clamp(s, 0, 5);
}
// Ball report for one day: dayHours are that day's hours, now is "from when" (the rest of today, or tomorrow from 7 AM).
function ballReport(dayHours, off, now) {
  const hr = h => LT(h.t, off).getUTCHours();
  const rest = dayHours.filter(h => h.t + HOUR > now && hr(h) >= 7 && hr(h) <= 20);
  if (!rest.length) return null;
  const scores = rest.map(ballScore), balls = Math.max(...scores);
  // best stretch: the longest run of top-scoring hours (earliest wins a tie)
  let best = null, run = null;
  rest.forEach((h, i) => {
    if (scores[i] === balls) { if (run && run.end.t + HOUR === h.t) run.end = h; else run = { start: h, end: h }; if (!best || (run.end.t - run.start.t) > (best.end.t - best.start.t)) best = run; }
    else run = null;
  });
  const when = `${fmtHour(best.start.t, off)}–${fmtHour(best.end.t + HOUR, off)}`.replace(/a/g, " AM").replace(/p/g, " PM");
  const allGreat = scores.every(x => x >= 4);
  const cur = rest[0], wet = h => h.pop >= 50 || h.precip >= 0.02 || h.code >= 51;
  const storm = rest.find(h => h.code >= 95 && h.t < now + 4 * HOUR);
  const hot = Math.max(...rest.map(h => h.temp)), cold = Math.min(...rest.map(h => h.feels ?? h.temp)), gust = Math.max(...rest.map(h => h.gust || 0));
  let line, rainLine = false;
  if (storm) line = "Storms around. Ball stays inside today.";
  else if (wet(cur)) { rainLine = true; const dry = rest.find(h => !wet(h)); line = dry ? `Raining now, but it should dry up around ${fmtHour(dry.t, off).replace("a", " AM").replace("p", " PM")}.` : "Rainy all day. Indoor ball only, or a muddy dog!"; }
  else if (rest.some(wet)) { rainLine = true; const w = rest.find(wet); line = `Dry until about ${fmtHour(w.t, off).replace("a", " AM").replace("p", " PM")}, so play before then.`; }
  else if (cur.temp >= 82) line = "Hot right now. Wait for the evening, and bring his water bowl.";
  else if (hot >= 82) line = "Hot this afternoon, so throw early or after dinner. Bring water.";
  else if ((cur.feels ?? cur.temp) <= 20) line = "Bitter cold out there. A few quick throws, then back inside.";
  else if ((cur.feels ?? cur.temp) <= 32) line = "Cold out. A short game, then warm paws inside." + (best.start.t > cur.t + HOUR ? ` Warmer from ${fmtHour(best.start.t, off).replace("a", " AM").replace("p", " PM")}.` : "");
  else if (cold <= 32) line = "It gets cold later, so play earlier.";
  else if (gust >= 30) line = "Windy today. The ball won't go where you throw it!";
  else line = allGreat ? "Perfect ball weather all day!" : "Good ball weather.";
  const partial = best.start.t !== rest[0].t || best.end.t !== rest[rest.length - 1].t;   // only worth saying if it's not "all day"
  if (partial && !allGreat && !storm && !rainLine && balls >= 2) line += ` Best time: ${when}.`;
  return { balls, line, best };
}

// ---------- where to fish around central Ohio, and tips for the day's weather ----------
const WATERS = [
  { name: "Hoover Reservoir", kind: "big", fish: "saugeye, crappie, bass, catfish", note: "big open water; the dam end and the causeways fish well from shore" },
  { name: "Buckeye Lake", kind: "big", shallow: true, fish: "saugeye, crappie, bass, catfish", note: "shallow, so it warms up fast but gets rough and muddy in wind" },
  { name: "the Scioto River", kind: "river", fish: "smallmouth, saugeye, catfish", note: "saugeye stack up below the dams in the cold months" },
  { name: "Three Creeks", kind: "river", fish: "smallmouth, saugeye, catfish", note: "where Alum, Big Walnut and Blacklick meet; wade or fish the bank" },
  { name: "Walnut Woods", kind: "pond", fish: "bass, bluegill, catfish", note: "sheltered ponds close to home" },
  { name: "Pickerington Ponds", kind: "pond", fish: "bass, bluegill, catfish", note: "sheltered ponds close to home" },
  { name: "Howe Pond", kind: "pond", fish: "bass and bluegill", note: "a quick trip when time is short" },
  { name: "the Canal Winchester ponds", kind: "pond", fish: "bass and bluegill", note: "a quick trip after work" },
];
const CENTRAL_OHIO = { lat: 39.96, lon: -82.99, miles: 45 };
function milesBetween(a, b) {
  const R = 3959, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// F is a fishDay() result for one day. Returns { local, pick, alts, tips, cond } (pick/alts only near central Ohio).
function fishWhere(F, fc) {
  const off = fc.off, mo = LT(F.midnight + 12 * HOUR, off).getUTCMonth();
  const pool = F.hrs.filter(h => !h.past).length >= 2 ? F.hrs.filter(h => !h.past) : F.hrs;
  const H = pool.map(h => fc.hours[h.i]);
  const wAvg = H.reduce((a, h) => a + h.wind, 0) / H.length, wMax = Math.max(...H.map(h => h.gust));
  const hi = Math.max(...H.map(h => h.temp)), feelsLo = Math.min(...H.map(h => h.feels ?? h.temp));
  const rain48 = fc.hours.filter(h => h.t >= F.midnight - 2 * DAY && h.t < F.midnight).reduce((a, h) => a + (h.precip || 0), 0);
  const rainToday = H.some(h => h.pop >= 50 || h.precip >= 0.02);
  const best = [...pool].sort((a, b) => b.s - a.s)[0], pr = best?.f?.pres, post = pr === "upfast" || pool.some(h => h.f?.postfront), pre = pr === "down" || pr === "downfast";
  const season = mo >= 10 || mo <= 2 ? "cold" : mo <= 4 ? "spring" : mo <= 7 ? "summer" : "fall";
  const windy = wAvg > 12 || wMax > 22, calm = wAvg < 5, muddy = rain48 >= 0.6, highish = rain48 >= 0.25, hot = hi >= 85, bitter = feelsLo <= 25;
  const cond = { season, windy, calm, muddy, highish, hot, bitter, post, pre, rain48, wAvg, wMax, rainToday };
  const local = milesBetween(fc, CENTRAL_OHIO) <= CENTRAL_OHIO.miles;

  // score each water for today; "why" is what's biting there plus the condition that helps it
  const scored = WATERS.map(w => {
    let sc = 0, bad = false; const what = [], helps = [];
    const big = w.kind === "big", river = w.kind === "river", pond = w.kind === "pond";
    if (season === "cold") { if (big) { sc += 2; what.push("saugeye time on the big water"); } if (river) { sc += 2; what.push("saugeye stack up below the dams"); } if (pond) sc -= 2; if (bitter && river) sc += 1; }
    if (season === "spring") { if (pond) { sc += 2; what.push("ponds warm up first, so the bass and bluegill wake up there"); } if (big) { sc += 1; what.push("crappie moving shallow"); } if (river) { sc += 1; what.push("smallmouth and saugeye in the moving water"); } }
    if (season === "summer") { if (river && !muddy && !highish) { sc += 2; what.push("low, clear flow is smallmouth weather"); } if (big) { sc += 1; what.push("catfish and bass early and late"); } if (hot && pond) sc -= 1; if (pond) what.push("bass and bluegill at first and last light"); }
    if (season === "fall") { if (big) { sc += 2; what.push("the fall feed: saugeye and bass chasing shad"); } if (river) { sc += 1; what.push("smallmouth feeding up for winter"); } if (pond) { sc += 1; what.push("bass feeding up before winter"); } }
    if (windy) { if (big) { sc -= w.shallow ? 3 : 2; if (w.shallow) bad = true; } else { sc += 1; helps.push(river ? "it's out of the wind down in the valley" : "it's sheltered from the wind"); } }
    if (muddy) { if (river) { sc -= 3; bad = true; } else if (w.shallow) sc -= 1; else { sc += 1; helps.push("it clears up faster than the rivers after rain"); } }
    else if (highish && river) sc -= 1;
    if (post) { if (pond) { sc += 1; helps.push("it's easier to pick apart cover on a tough post-front day"); } if (big) sc -= 1; }
    if (pre && big) { sc += 1; helps.push("falling pressure gets the big-water bite going"); }
    if (pond && w.note.includes("quick")) sc -= 0.5;   // break ties toward the metro parks
    const why = [what[0], helps[0]].filter(Boolean).join(", and ") || w.note;
    return { ...w, sc, bad, why };
  }).sort((a, b) => b.sc - a.sc);
  const pick = local ? scored[0] : null;
  // alternates: a different kind of water first (a river or a pond to go with a lake), then the next best
  const okay = local ? scored.slice(1).filter(w => !w.bad && w.sc >= 0) : [];
  const alts = []; for (const w of okay) { if (alts.length < 2 && !alts.some(x => x.kind === w.kind) && w.kind !== pick.kind) alts.push(w); }
  for (const w of okay) { if (alts.length < 2 && !alts.includes(w)) alts.push(w); }
  alts.sort((a, b) => b.sc - a.sc);

  // tips, most important first
  const tips = [];
  if (pool.some(h => h.thunder)) tips.push("Lightning around: a graphite rod is a lightning rod. Wait it out in the truck.");
  if (muddy) tips.push("Muddy water: go dark and loud. Black-and-blue jigs, a chatterbait, or anything with a rattle.");
  if (post) tips.push("Behind a front, slow way down: small jigs, a drop shot, or a jig and twister crawled tight to cover.");
  else if (pre) tips.push("Falling pressure: cover water fast before it changes. Crankbaits, blade baits, or a chatterbait.");
  if (windy) tips.push("Fish the bank the wind is blowing into. It pushes the bait in, and the fish follow.");
  else if (calm) tips.push("Flat calm: fish spook easy. Downsize, lighten the line, and lean on the low-light windows.");
  if (season === "cold") tips.push("Saugeye: a 1/4 to 3/8 oz jig with a twister tail or a blade bait, worked slow. The last hour of light into dark is prime.");
  if (season === "spring") tips.push("A sunny afternoon warms the north bank first, and the bass and crappie follow it in. Small jigs under a float for crappie.");
  if (season === "summer") tips.push(hot ? "Hot: first light and last light only. Topwater early, then slide out to the deep weed edges." : "Topwater at first light, then work the deeper weed edges and shade.");
  if (season === "summer" && !muddy) tips.push("Catfish after dark on cut shad at Hoover or Buckeye.");
  if (season === "fall") tips.push("Find the shad and you find the fish. Points and creek mouths, and watch for birds working.");
  if (bitter) tips.push("Bitter cold: watch for ice along the bank and keep the trips short.");
  if (F.sol.majors.length) tips.push("Try to be set up and fishing through the major moon windows marked above.");
  return { local, pick, alts, tips: tips.slice(0, 3), cond };
}

// ---------- place search ----------
// The place search (Open-Meteo geocoding) only matches a town's name, so "Byron Georgia" or "Byron, GA" finds nothing.
// splitPlace pulls a trailing US state off what was typed: { town: "Byron", state: "Georgia" }, or null when there isn't one.
const US_STATES = {Alabama:"AL",Alaska:"AK",Arizona:"AZ",Arkansas:"AR",California:"CA",Colorado:"CO",Connecticut:"CT",Delaware:"DE",Florida:"FL",Georgia:"GA",Hawaii:"HI",Idaho:"ID",Illinois:"IL",Indiana:"IN",Iowa:"IA",Kansas:"KS",Kentucky:"KY",Louisiana:"LA",Maine:"ME",Maryland:"MD",Massachusetts:"MA",Michigan:"MI",Minnesota:"MN",Mississippi:"MS",Missouri:"MO",Montana:"MT",Nebraska:"NE",Nevada:"NV","New Hampshire":"NH","New Jersey":"NJ","New Mexico":"NM","New York":"NY","North Carolina":"NC","North Dakota":"ND",Ohio:"OH",Oklahoma:"OK",Oregon:"OR",Pennsylvania:"PA","Rhode Island":"RI","South Carolina":"SC","South Dakota":"SD",Tennessee:"TN",Texas:"TX",Utah:"UT",Vermont:"VT",Virginia:"VA",Washington:"WA","West Virginia":"WV",Wisconsin:"WI",Wyoming:"WY"};
function splitPlace(q) {
  const words = String(q || "").replace(/,+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (/^(usa?|u\.s\.a?\.?)$/i.test(words.slice(-1)[0] || "") && words.length > 1) words.pop();
  const names = Object.keys(US_STATES), low = w => w.join(" ").toLowerCase().replace(/\./g, "");
  if (words.length < 2 || names.some(s => s.toLowerCase() === low(words))) return null;   // one word, or just a state's own name
  // longest state name first, so "Charleston West Virginia" is West Virginia, not Virginia
  for (const n of [2, 1]) {
    if (words.length <= n) continue;
    const tail = low(words.slice(-n));
    const state = names.find(s => s.toLowerCase() === tail) || (n === 1 && names.find(s => US_STATES[s].toLowerCase() === tail));
    if (state) return { town: words.slice(0, -n).join(" "), state };
  }
  return null;
}

export { partyFor, fishWhere, grizzyFor, ballReport, CREW, visitorFor, nextVisit, holidayFor, HOLIDAY_ART, WEAR, wearFor, DAY, DN, FIRST_HR, GEAR, HOUR, LAST_HR, LT, VERDICT, clamp, compass, dayKey, dayName, derive, fishDay, fishHour, fmtClock, fmtHour, fmtIn, gearFor, moon, moonAlt, parseLocal, parseOpenMeteo, r0, solunar, sunTimes, US_STATES, splitPlace };
