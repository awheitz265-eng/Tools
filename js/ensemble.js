import { wetType, eventsOf, eventWindows } from './weather.js';

// Kombiniert die Quellen zu einer Konsens-Vorhersage.
// Bewusst einfach und nachvollziehbar gehalten; die Konfidenz ist eine
// Faustregel aus der Streuung der Quellen, keine kalibrierte Wahrscheinlichkeit.

const H = 3600e3;
const WET_MM = 0.1; // ab dieser Menge gilt eine Stunde als «nass»
// Gewitter sind örtlich und schwer vorherzusagen: schon wenn Quellen mit zusammen 30 %
// des Gewichts eines melden, wird es angezeigt. Nebel braucht die Mehrheit.
const THUNDER_SHARE = 0.3;
const FOG_SHARE = 0.5;

export const hasPrecip = (h) => h.precipKnown !== false && h.precip >= WET_MM;

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Gewichteter Median: der Wert, bei dem die Hälfte des Gesamtgewichts erreicht ist.
// pairs = [[Wert, Gewicht], ...]
export function weightedMedian(pairs) {
  if (!pairs.length) return null;
  const s = [...pairs].sort((a, b) => a[0] - b[0]);
  const half = s.reduce((sum, [, w]) => sum + w, 0) / 2;
  let acc = 0;
  for (let i = 0; i < s.length; i++) {
    acc += s[i][1];
    if (Math.abs(acc - half) < 1e-9 && i + 1 < s.length) return (s[i][0] + s[i + 1][0]) / 2;
    if (acc > half) return s[i][0];
  }
  return s[s.length - 1][0];
}

const wsum = (pairs) => pairs.reduce((sum, [, w]) => sum + w, 0);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

export function combineHour(entries) {
  // [Wert, Gewicht] je Quelle; ohne Angabe zählt jede Quelle gleich (Gewicht 1)
  // Niederschlag hat ein eigenes Gewicht (wp), falls vorhanden
  const pick = (key, weight = (e) => e.w ?? 1) =>
    entries.filter((e) => e[key] !== null && e[key] !== undefined).map((e) => [e[key], weight(e)]);
  const rainWeight = (e) => e.wp ?? e.w ?? 1;
  const tw = pick('t');
  if (!tw.length) return null;
  const t = tw.map(([v]) => v);
  const p = pick('p', rainWeight);
  const pp = pick('pp', rainWeight);
  const cc = pick('cc');

  const temp = weightedMedian(tw);
  const tMin = Math.min(...t);
  const tMax = Math.max(...t);
  const precip = p.length ? weightedMedian(p) : 0;
  const wetShare = p.length ? wsum(p.filter(([v]) => v >= WET_MM)) / wsum(p) : 0;
  // Risiko = gewichteter Anteil der Quellen mit Niederschlag, gemittelt mit deren
  // eigenen Wahrscheinlichkeitsangaben (falls vorhanden).
  const ppMean = pp.length ? pp.reduce((sum, [v, w]) => sum + v * w, 0) / wsum(pp) : null;
  const prob = ppMean !== null ? (wetShare + ppMean / 100) / 2 : wetShare;
  const cloud = cc.length ? weightedMedian(cc) : null;

  const ws = pick('ws');
  const wg = pick('wg');
  const wind = ws.length ? weightedMedian(ws) : null;
  const gust = wg.length ? Math.max(weightedMedian(wg), wind ?? 0) : null;
  // gewichteter Anteil der Quellen, die Gewitter bzw. Nebel melden
  const share = (key) => {
    const flags = pick(key);
    return flags.length ? wsum(flags.filter(([v]) => v)) / wsum(flags) : null;
  };
  const thunder = share('th');
  const fog = share('fg');

  const freezing = share('fr');
  const hail = share('hl');
  const phaseVotes = pick('pt', rainWeight);
  const phaseWeights = Object.fromEntries(['none', 'rain', 'snow', 'sleet', 'freezing'].map((k) =>
    [k, wsum(phaseVotes.filter(([v]) => v === k))]));
  const wetVotes = Object.entries(phaseWeights).filter(([k]) => wetType(k));
  const reportedWet = wetVotes.reduce((sum, [, w]) => sum + w, 0);
  const wet = precip >= WET_MM && wetShare >= 0.5;
  let precipType = 'none';
  let phaseEstimated = false;
  let phaseConflict = false;
  if (reportedWet > 0 && reportedWet >= wsum(phaseVotes) * 0.5) {
    const sorted = wetVotes.sort((a, b) => b[1] - a[1]);
    phaseConflict = Math.abs(sorted[0][1] - sorted[1][1]) < 1e-9;
    precipType = phaseConflict ? 'unknown' : sorted[0][0];
  } else if (wet) {
    // Nur ohne jegliche explizite Niederschlagsart bleibt die alte Faustregel.
    phaseEstimated = phaseVotes.length === 0;
    phaseConflict = !phaseEstimated;
    precipType = phaseEstimated ? (temp <= 0.5 ? 'snow' : 'rain') : 'unknown';
  }
  const events = {
    thunder: thunder === null ? null : thunder >= THUNDER_SHARE,
    fog: fog === null ? null : fog >= FOG_SHARE,
    freezingRain: freezing === null ? null : freezing >= THUNDER_SHARE,
    hail: hail === null ? null : hail >= THUNDER_SHARE,
    frost: temp <= 0, frostPossible: temp > 0 && tMin <= 0, iceRisk: false,
  };
  const kind = wetType(precipType) || precipType === 'unknown' ? precipType
    : events.thunder ? 'thunder' : events.fog ? 'fog'
      : cloud === null ? 'partly' : cloud >= 70 ? 'cloudy' : cloud >= 30 ? 'partly' : 'clear';
  const snowfall = pick('snowCm', rainWeight);
  const snowCm = snowfall.length ? weightedMedian(snowfall) : null;

  const agreement = Math.abs(wetShare - 0.5) * 2; // 1 = alle einig, 0 = halb/halb
  let conf = 0.5 * clamp01(1 - (tMax - tMin) / 6) + 0.5 * agreement;
  if (t.length < 3) conf = Math.min(conf, 0.35); // zu wenige Quellen für ein Urteil
  const confLabel = conf >= 0.7 ? 'hoch' : conf >= 0.4 ? 'mittel' : 'tief';

  return { n: t.length, temp, tMin, tMax, precip, precipKnown: p.length > 0, prob, cloud, wind, gust, thunder, fog, kind, conf, confLabel,
    precipType, phaseEstimated, phaseConflict, events, snowCm, snowSources: snowfall.length,
    eventSources: { phase: phaseVotes.length, thunder: pick('th').length, freezing: pick('fr').length, hail: pick('hl').length } };
}

export function buildForecast(results, startMs, count = 24) {
  const ok = results.filter((r) => r.ok);
  const hours = [];
  for (let i = 0; i < count; i++) {
    const ms = startMs + i * H;
    const entries = ok
      .filter((r) => r.hours.has(ms))
      .map((r) => ({ ...r.hours.get(ms), w: r.weight ?? 1, wp: r.weightP ?? r.weight ?? 1 }));
    const combined = combineHour(entries);
    if (combined) hours.push({ ms, ...combined });
  }
  // Heuristischer Hinweis, keine Messung der Strassenoberfläche.
  for (const h of hours) {
    const recentWet = hours.some((p) => p.ms <= h.ms && p.ms >= h.ms - 3 * H
      && hasPrecip(p) && ['rain', 'sleet', 'freezing'].includes(p.precipType));
    h.events.iceRisk = !!h.events.freezingRain || (h.events.frost && recentWet);
  }
  const utcOffset = ok.map((r) => r.utcOffset).find((v) => v !== null && v !== undefined) ?? null;
  return { hours, utcOffset, sourceCount: ok.length };
}

// Symbolische Animation: Niederschlagsart und Begleitereignisse bleiben getrennt.
// Die Partikelstärke ist visuell skaliert; sie ist keine zusätzliche Wettermenge.
export function visualState(hour) {
  const c = Math.max(0, Math.min(1, (hour.cloud ?? 50) / 100));
  const events = eventsOf(hour);
  const type = hour.precipType ?? (wetType(hour.kind) ? hour.kind : 'none');
  const strength = wetType(type) ? Math.max(hour.precip ?? 0, 0.3) : 0;
  const out = { cover: c, rain: 0, snow: 0, fog: events.fog ? 1 : 0,
    thunder: events.thunder ? 1 : 0, hail: events.hail ? 1 : 0,
    ice: events.freezingRain || events.iceRisk ? 1 : 0, frost: events.frost ? 1 : 0 };
  if (type === 'snow') out.snow = strength;
  if (type === 'rain' || type === 'freezing') out.rain = strength;
  if (type === 'sleet') { out.snow = strength * 0.5; out.rain = strength * 0.5; }
  if (wetType(type) || events.thunder || events.hail) out.cover = Math.max(c, 0.96);
  else if (events.fog) out.cover = Math.max(c, 0.9);
  else if (hour.kind === 'cloudy') out.cover = Math.max(0.84, c);
  else if (hour.kind === 'partly') out.cover = Math.max(0.3, Math.min(0.6, c));
  else if (hour.kind === 'clear') out.cover = Math.min(c, 0.1);
  return out;
}

// Sonnenhöhe in Grad (Näherung, für Tag/Nacht in der Animation).
export function sunElevation(ms, lat, lon) {
  const rad = Math.PI / 180;
  const d = ms / 86400e3 - 10957.5; // Tage seit 1.1.2000 12:00 UTC
  const g = (357.529 + 0.98560028 * d) * rad;
  const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = 18.697374558 + 24.06570982441908 * d;
  const ha = (gmst * 15 + lon) * rad - ra;
  const la = lat * rad;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) / rad;
}

// ---------------------------------------------------------------------------------
// Tagesübersicht: eine Zusammenfassung pro Kalendertag am Ort (utcOffset in Sekunden)
// ---------------------------------------------------------------------------------
export function dailySummary(hours, utcOffset = 0) {
  const days = new Map();
  for (const h of hours) {
    const day = Math.floor((h.ms - 1 + utcOffset * 1000) / 86400e3);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(h);
  }
  return [...days.values()].map((list) => {
    const count = (kind) => list.filter((h) => h.kind === kind).length;
    const wet = list.filter(hasPrecip);
    const gusts = list.map((h) => h.gust ?? h.wind).filter((v) => v !== null && v !== undefined);
    // Winterereignisse bleiben auch bei kurzer Dauer sichtbar; Begleitereignisse
    // werden separat zusammengefasst und nicht durch die Hauptwetterlage verdrängt.
    let kind;
    if (list.some((h) => eventsOf(h).freezingRain)) kind = 'freezing';
    else if (count('snow')) kind = 'snow';
    else if (count('sleet')) kind = 'sleet';
    else if (list.some((h) => eventsOf(h).thunder)) kind = 'thunder';
    else if (count('unknown')) kind = 'unknown';
    else if (wet.length >= 2) kind = 'rain';
    else if (count('fog') >= 3) kind = 'fog';
    else kind = ['cloudy', 'partly', 'clear'].reduce((best, k) => (count(k) > count(best) ? k : best), 'cloudy');
    return {
      from: list[0].ms - H,
      to: list[list.length - 1].ms,
      hours: list.length,
      kind,
      phaseEstimated: list.some((h) => h.kind === kind && h.phaseEstimated),
      events: Object.fromEntries(['thunder', 'hail', 'freezingRain', 'frost', 'frostPossible', 'iceRisk', 'fog'].map((key) =>
        [key, list.some((h) => eventsOf(h)[key] === true)])),
      precipKnown: list.every((h) => h.precipKnown !== false),
      lo: Math.min(...list.map((h) => h.temp)),
      hi: Math.max(...list.map((h) => h.temp)),
      precip: wet.reduce((sum, h) => sum + h.precip, 0),
      wetHours: wet.length,
      maxGust: gusts.length ? Math.max(...gusts) : null,
    };
  });
}

// ---------------------------------------------------------------------------------
// Hinweise auf markantes Wetter. Das sind Hinweise der App aus den Vorhersagedaten,
// KEINE amtlichen Warnungen. Schwellen: Böen nach Beaufort (50 = Stärke 7, 62 = 8,
// 75 = 9, 89 = 10), Starkregen ab 15 mm pro Stunde, Hitze ab 30 Grad.
// ---------------------------------------------------------------------------------
export function warnings(hours) {
  const out = [];
  const add = (predicate, level, icon, title) => {
    for (const window of eventWindows(hours, predicate)) {
      const list = window.hours;
      const info = typeof title === 'function' ? title(list) : { title, level };
      out.push({ level: info.level ?? level, icon, title: info.title, from: window.from, to: window.to, hours: list.length });
    }
  };
  const gustOf = (h) => h.gust ?? h.wind ?? 0;
  add((h) => eventsOf(h).thunder, 'warn', '⛈️', 'Gewitter möglich');
  add((h) => eventsOf(h).hail, 'warn', '🧊', 'Hagel möglich');
  add((h) => eventsOf(h).freezingRain, 'warn', '🧊', 'Gefrierender Regen/Niesel möglich · Glatteisgefahr');
  add((h) => eventsOf(h).iceRisk && !eventsOf(h).freezingRain, 'warn', '⚠️', 'Glatteis möglich (Nässe + Frost, Schätzung)');
  add((h) => gustOf(h) >= 50, 'info', '💨', (list) => {
    const max = Math.max(...list.map(gustOf));
    const name = max >= 89 ? 'Schwere Sturmböen' : max >= 75 ? 'Sturmböen' : max >= 62 ? 'Stürmische Böen' : 'Starke Böen';
    return { level: max >= 62 ? 'warn' : 'info', title: `${name} bis ${Math.round(max)} km/h` };
  });
  add((h) => ['rain', 'freezing'].includes(h.precipType ?? h.kind) && hasPrecip(h) && h.precip >= 5
    || h.kind === 'thunder' && h.precip >= 5, 'info', '🌧️', (list) => {
    const max = Math.max(...list.map((h) => h.precip));
    return { level: max >= 15 ? 'warn' : 'info', title: `${max >= 15 ? 'Starkregen' : 'Kräftiger Regen'} bis ${max.toFixed(1)} mm pro Stunde` };
  });
  for (const [kind, name] of [['snow', 'Schneefall'], ['sleet', 'Schneeregen']]) {
    add((h) => (h.precipType ?? h.kind) === kind, 'info', '🌨️', (list) => ({
      title: `${name}${list.some((h) => h.phaseEstimated) ? ' (Art geschätzt)' : ''}, ` +
        (list.every((h) => h.precipKnown !== false) ? `${list.reduce((s, h) => s + h.precip, 0).toFixed(1)} mm Niederschlag` : 'Menge teilweise unbekannt'),
    }));
  }
  add((h) => eventsOf(h).frost, 'info', '❄️', (list) => ({ title: `Frost bis ${Math.round(Math.min(...list.map((h) => h.temp)))}°` }));
  add((h) => eventsOf(h).frostPossible, 'info', '❄️', (list) => ({ title: `Frost nicht ausgeschlossen (kälteste Quelle ${Math.round(Math.min(...list.map((h) => h.tMin)))}°)` }));
  add((h) => h.temp >= 30, 'warn', '🌡️', (list) => ({ title: `Hitze bis ${Math.round(Math.max(...list.map((h) => h.temp)))}°` }));
  add((h) => eventsOf(h).fog, 'info', '🌫️', 'Nebel');
  return out.sort((a, b) => (a.level === b.level ? a.from - b.from : a.level === 'warn' ? -1 : 1));
}
