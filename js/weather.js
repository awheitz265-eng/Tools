// Gemeinsame Ereignisse für Datenadapter, Liste und Animation.
// null = unbekannt, false = explizit nicht gemeldet. Keine Wahrscheinlichkeit.
export const KIND = {
  clear: ['☀️', 'Klar'], partly: ['⛅', 'Teils bewölkt'], cloudy: ['☁️', 'Bewölkt'],
  fog: ['🌫️', 'Nebel'], rain: ['🌧️', 'Regen'], snow: ['🌨️', 'Schnee'],
  sleet: ['🌨️', 'Schneeregen'], freezing: ['🧊', 'Gefrierender Regen/Niesel'],
  thunder: ['⛈️', 'Gewitter möglich'], unknown: ['❔', 'Wetterart unbekannt'],
};
export const wetType = (type) => ['rain', 'snow', 'sleet', 'freezing'].includes(type);

export function fromWmo(code) {
  const known = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97, 99].includes(code);
  if (!known) return { pt: null, th: null, fg: null, fr: null, hl: null };
  const th = code >= 95;
  const fr = [56, 57, 66, 67].includes(code);
  const pt = fr ? 'freezing' : [71, 73, 75, 77, 85, 86].includes(code) ? 'snow'
    : [51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code) ? 'rain' : th ? null : 'none';
  // Ein Gewittercode ohne Hagelzusatz schliesst Hagel nicht aus.
  return { pt, th, fg: code === 45 || code === 48, fr, hl: [96, 99].includes(code) ? true : th ? null : false };
}

export function fromMetSymbol(symbol) {
  if (typeof symbol !== 'string') return { pt: null, th: null, fg: null, fr: null, hl: null };
  const base = symbol.replace(/_(day|night|polartwilight)$/, '');
  const known = /^(clearsky|fair|partlycloudy|cloudy|fog)$/.test(base)
    || /^(light|heavy)?(rain|sleet|snow)(showers)?(andthunder)?$/.test(base)
    || /^(light|heavy)?(rain|sleet|snow)showersandthunder$/.test(base)
    || /^lightssleetshowersandthunder$|^lightssnowshowersandthunder$/.test(base);
  if (!known) return { pt: null, th: null, fg: null, fr: null, hl: null };
  return { pt: base.includes('sleet') ? 'sleet' : base.includes('snow') ? 'snow' : base.includes('rain') ? 'rain' : 'none',
    th: base.includes('thunder'), fg: base === 'fog', fr: null, hl: null };
}

export function fromBrightSky(condition, icon) {
  const pt = ({ dry: 'none', rain: 'rain', sleet: 'sleet', snow: 'snow' })[condition] ?? null;
  const known = ['dry', 'fog', 'rain', 'sleet', 'snow', 'hail', 'thunderstorm'].includes(condition);
  return { pt: condition === 'fog' ? 'none' : pt, th: known ? condition === 'thunderstorm' : null,
    fg: known ? condition === 'fog' || icon === 'fog' : null, fr: null,
    hl: condition === 'hail' ? true : condition === 'thunderstorm' ? null : known ? false : null };
}

export function eventsOf(h) {
  return h.events ?? { thunder: h.kind === 'thunder', fog: h.kind === 'fog', hail: null,
    freezingRain: h.kind === 'freezing', frost: h.temp <= 0,
    frostPossible: h.temp > 0 && h.tMin <= 0, iceRisk: false };
}

export function describeWeather(h) {
  const e = eventsOf(h);
  const primary = h.kind === 'thunder' && wetType(h.precipType) ? h.precipType : h.kind;
  const [icon, name] = KIND[primary] ?? KIND.unknown;
  const labels = [{ icon, text: name }];
  if (h.phaseEstimated) labels[0].text += ' (geschätzt)';
  if (e.thunder && primary !== 'thunder') labels.push({ icon: '⚡', text: 'Gewitter möglich' });
  if (e.hail) labels.push({ icon: '🧊', text: 'Hagel möglich' });
  if (e.freezingRain && primary !== 'freezing') labels.push({ icon: '🧊', text: 'Gefrierender Regen möglich' });
  if (e.iceRisk || e.freezingRain) labels.push({ icon: '⚠️', text: 'Glatteis möglich' });
  if (e.frost) labels.push({ icon: '❄️', text: 'Frost' });
  else if (e.frostPossible) labels.push({ icon: '❄️', text: 'Frost möglich' });
  if (e.fog && primary !== 'fog') labels.push({ icon: '🌫️', text: 'Nebel möglich' });
  return labels;
}

// Zeitstempel bezeichnen das Ende der Niederschlagsstunde: 12:00 = 11–12 Uhr.
export function eventWindows(hours, predicate = () => true) {
  const list = hours.filter(predicate).slice().sort((a, b) => a.ms - b.ms);
  const out = [];
  for (const hour of list) {
    const last = out.at(-1);
    if (last && hour.ms === last.to + 3600e3) { last.to = hour.ms; last.hours.push(hour); }
    else out.push({ from: hour.ms - 3600e3, to: hour.ms, hours: [hour] });
  }
  return out;
}

export function formatWindows(windows, utcOffset = 0) {
  const time = (ms) => {
    const d = new Date(ms + utcOffset * 1000);
    return `${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
  };
  return windows.map((w) => `${time(w.from)}–${time(w.to)}`).join(', ');
}
