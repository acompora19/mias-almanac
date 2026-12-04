// sky.js: the night-sky helpers for "Tonight's sky" — visible Space Station passes from a TLE.
// Loaded lazily by the app; the math is in sat-lite.js (a trimmed satellite.js).
import * as S from "./sat-lite.js";

const AU_KM = 149597870.7, RAD = Math.PI / 180;
const jday = t => t / 86400000 + 2440587.5;   // ms since 1970 -> Julian date

// Latest ISS orbit (TLE). Cached for a day; two free sources, either works.
export async function fetchTLE(store) {
  const cached = store?.get("ct.tle", null);
  if (cached && Date.now() - cached.at < 24 * 3600000) return cached;
  const tryFetch = async (url, parse) => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return parse(await r.text()); };
  let tle = null;
  try { tle = await tryFetch("https://api.wheretheiss.at/v1/satellites/25544/tles", t => { const j = JSON.parse(t); return { line1: j.line1, line2: j.line2 }; }); }
  catch { try { tle = await tryFetch("https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=tle", t => { const l = t.trim().split("\n").map(s => s.trim()); return { line1: l[l.length - 2], line2: l[l.length - 1] }; }); } catch {} }
  if (!tle) return cached || null;
  tle.at = Date.now(); store?.set("ct.tle", tle);
  return tle;
}

// Visible passes between from and to (ms): the Station is sunlit while the sky is dark where you stand.
// Each pass: { start, peak, end, maxEl (deg), fromDir, toDir, seconds }
export function issPasses(tle, lat, lon, from, to, { minEl = 10, minPeak = 20, step = 20000 } = {}) {
  const satrec = S.twoline2satrec(tle.line1, tle.line2);
  const obs = { latitude: lat * RAD, longitude: lon * RAD, height: 0.25 };
  const passes = [];
  let run = null;
  const flush = () => { if (run && run.vis.length >= 3 && run.maxEl >= minPeak) passes.push(finish(run)); run = null; };
  for (let t = from; t <= to; t += step) {
    const d = new Date(t), pv = S.propagate(satrec, d);
    if (!pv?.position) continue;
    const gmst = S.gstime(d), ecf = S.eciToEcf(pv.position, gmst);
    const look = S.ecfToLookAngles(obs, ecf), el = look.elevation / RAD;
    if (el < minEl) { flush(); continue; }
    const sun = S.sunPos(jday(t)), sunKm = { x: sun.rsun.x * AU_KM, y: sun.rsun.y * AU_KM, z: sun.rsun.z * AU_KM };
    const sunEl = S.ecfToLookAngles(obs, S.eciToEcf(sunKm, gmst)).elevation / RAD;
    const lit = S.shadowFraction(sun.rsun, pv.position) < 0.5;
    const visible = sunEl < -6 && lit;
    if (!run) run = { vis: [], maxEl: 0 };
    if (visible) {
      run.vis.push({ t, el, az: look.azimuth / RAD });
      if (el > run.maxEl) { run.maxEl = el; run.peak = { t, el, az: look.azimuth / RAD }; }
    }
  }
  flush();
  return passes;
  function finish(r) {
    const a = r.vis[0], b = r.vis[r.vis.length - 1];
    return { start: a.t, end: b.t + step, peak: r.peak, maxEl: Math.round(r.maxEl), fromDir: compass16(a.az), toDir: compass16(b.az), seconds: Math.round((b.t + step - a.t) / 1000) };
  }
}
function compass16(deg) {
  const names = ["north", "north-northeast", "northeast", "east-northeast", "east", "east-southeast", "southeast", "south-southeast", "south", "south-southwest", "southwest", "west-southwest", "west", "west-northwest", "northwest", "north-northwest"];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
// Meteor shower peak nights (evening of). Dates drift a day or so year to year.
export const SHOWERS = [
  { name: "Quadrantid", m: 0, d: 3, rate: 100, when: "best in the hours before dawn" },
  { name: "Lyrid", m: 3, d: 22, rate: 18, when: "best after midnight" },
  { name: "Eta Aquariid", m: 4, d: 5, rate: 30, when: "best in the hour or two before dawn" },
  { name: "Perseid", m: 7, d: 12, rate: 100, when: "best after midnight, with some from about 10 PM" },
  { name: "Orionid", m: 9, d: 21, rate: 20, when: "best after midnight" },
  { name: "Leonid", m: 10, d: 17, rate: 15, when: "best after midnight" },
  { name: "Geminid", m: 11, d: 13, rate: 120, when: "good from about 9 PM on, best around 2 AM" },
];
