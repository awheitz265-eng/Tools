import test from 'node:test';
import assert from 'node:assert/strict';
import { fromWmo, fromMetSymbol, fromBrightSky, describeWeather, eventWindows } from '../js/weather.js';
import { combineHour, buildForecast, visualState, warnings, dailySummary } from '../js/ensemble.js';
import { summarize } from '../js/scene.js';
import { SOURCES } from '../js/sources.js';

const H = 3600e3;
const entry = (code, t = 2, p = 1) => ({ t, p, cc: 90, ...fromWmo(code) });
const combined = (...entries) => ({ ms: 10 * H, ...combineHour(entries) });

test('Schneecodes bleiben bei Plusgraden Schnee, Eisregencodes bei Frost Eisregen', () => {
  for (const code of [71, 73, 75, 77, 85, 86]) {
    const h = combined(entry(code));
    assert.equal(h.kind, 'snow');
    assert.equal(h.phaseEstimated, false);
    assert.ok(visualState(h).snow > 0);
  }
  for (const code of [56, 57, 66, 67]) {
    const h = combined(entry(code, -2));
    assert.equal(h.kind, 'freezing');
    assert.equal(visualState(h).snow, 0);
    assert.equal(visualState(h).ice, 1);
    assert.ok(describeWeather(h).some((l) => l.text === 'Glatteis möglich'));
  }
});

test('Gewitter ohne Niederschlag erzeugt weder Regenpartikel noch nasse Stunden', () => {
  const h = combined(entry(95, 18, 0));
  assert.equal(h.events.thunder, true);
  assert.deepEqual(describeWeather(h).map((x) => x.text), ['Gewitter möglich']);
  assert.equal(visualState(h).rain, 0);
  assert.equal(visualState(h).thunder, 1);
  assert.equal(dailySummary([h])[0].wetHours, 0);
  assert.equal(summarize([h]).wet, 0);
});

test('Schnee und Gewitter bleiben gleichzeitig erhalten', () => {
  const h = combined({ ...entry(73), th: true });
  assert.equal(h.kind, 'snow');
  assert.equal(visualState(h).thunder, 1);
  assert.ok(visualState(h).snow > 0);
  assert.equal(visualState(h).rain, 0);
  assert.deepEqual(describeWeather(h).map((l) => l.text), ['Schnee', 'Gewitter möglich']);
  assert.ok(warnings([h]).some((w) => w.title.startsWith('Schneefall')));
  assert.ok(warnings([h]).some((w) => w.title === 'Gewitter möglich'));
});

test('Hagel unabhängig von Gewitter; nicht jeder Gewittercode verneint Hagel', () => {
  const hail = combined(entry(99, 20, 4));
  assert.equal(hail.events.hail, true);
  assert.equal(visualState(hail).hail, 1);
  assert.equal(fromWmo(95).hl, null);
  assert.equal(fromBrightSky('hail').hl, true);
  assert.equal(fromBrightSky('thunderstorm').hl, null);
});

test('MET-Schneeregen mit Gewitter ergibt gemischte Partikel und beide Beschriftungen', () => {
  const h = combined({ t: 1, p: 1, cc: 90, ...fromMetSymbol('sleetshowersandthunder_day') });
  assert.equal(h.precipType, 'sleet');
  assert.ok(visualState(h).rain > 0 && visualState(h).snow > 0 && visualState(h).thunder === 1);
  assert.equal(fromMetSymbol('lightssnowshowersandthunder_night').pt, 'snow');
});

test('Unbekannte Codes/Symbole werden nicht als sichere Entwarnung gewertet', () => {
  for (const flags of [fromWmo(null), fromWmo(1000), fromMetSymbol('unknown'), fromBrightSky(null)]) {
    assert.equal(flags.pt, null);
    assert.equal(flags.th, null);
    assert.equal(flags.fr, null);
  }
  const h = combined({ t: -1, p: null, cc: null });
  assert.equal(h.events.thunder, null);
  assert.equal(h.events.freezingRain, null);
  assert.equal(h.precipKnown, false);
  assert.equal(h.snowCm, null);
  assert.equal(h.eventSources.phase, 0);
});

test('Temperatur-Faustregel wird gekennzeichnet, explizite Codes haben Vorrang', () => {
  const estimated = combined({ t: -2, p: 1 });
  assert.ok(describeWeather(estimated)[0].text.includes('geschätzt'));
  assert.equal(combined(entry(61, -2)).kind, 'rain');
  assert.equal(combined(entry(73, 3)).kind, 'snow');
});

test('Gleich viele Regen- und Schneemeldungen bedeuten Unsicherheit, nicht Schneeregen', () => {
  const h = combined(entry(61), entry(73));
  assert.equal(h.precipType, 'unknown');
  assert.equal(h.phaseConflict, true);
  assert.equal(visualState(h).snow, 0);
});

test('Frost allein erzeugt kein Glatteis; Nässe und Frost erzeugen nur einen Risikohinweis', () => {
  const source = (list) => [{ ok: true, hours: new Map(list.map((h, i) => [i * H, h])) }];
  const dry = buildForecast(source([entry(0, -2, 0)]), 0, 1).hours[0];
  assert.equal(dry.events.iceRisk, false);
  const seq = [entry(61, 3, 1), ...Array.from({ length: 4 }, () => entry(0, -2, 0))];
  const h = buildForecast(source(seq), 0, 5).hours;
  assert.equal(h[1].events.iceRisk, true);
  assert.equal(h[3].events.iceRisk, true);
  assert.equal(h[4].events.iceRisk, false);
});

test('Unterbrochene Ereignisse bleiben getrennt, Stundenintervalle enden am Zeitstempel', () => {
  const h = [0, 1, 4].map((i) => ({ ...combined(entry(95)), ms: (10 + i) * H }));
  const windows = eventWindows(h);
  assert.deepEqual(windows.map((w) => [w.from / H, w.to / H]), [[9, 11], [13, 14]]);
  assert.equal(warnings(h).filter((w) => w.title === 'Gewitter möglich').length, 2);
  assert.equal(summarize(h).eventRows.find((e) => e.label === 'Gewitter möglich').windows.length, 2);
});

test('Eine einzelne Schneestunde erscheint auch in der Tagesübersicht und im Schlussbild', () => {
  const h = [combined(entry(73)), { ...combined(entry(0, 5, 0)), ms: 11 * H }];
  assert.equal(dailySummary(h)[0].kind, 'snow');
  assert.ok(summarize(h).eventRows.some((e) => e.label === 'Schnee'));
});

test('Open-Meteo-Adapter erhält Codes, Mengen und gemischten Niederschlag', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ hourly: {
    time: [0, 3600, 7200], temperature_2m: [2, -2, 1], precipitation: [1, 1, 2],
    weather_code: [73, 66, 73], snowfall: [0.7, 0.2, 0.5], rain: [0, 0.5, 1],
  } }) }));
  const r = await SOURCES[0].load(47, 8);
  assert.equal(r.hours.get(0).weatherCode, 73);
  assert.equal(r.hours.get(0).snowCm, 0.7);
  assert.equal(r.hours.get(0).pt, 'snow');
  assert.equal(r.hours.get(H).pt, 'freezing');
  assert.equal(r.hours.get(2 * H).pt, 'sleet');
});

test('Nicht unterstützte Zusatzfelder lassen die Basisquelle verfügbar', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return url.includes(',snowfall,rain') ? { ok: false, status: 400 } : { ok: true, json: async () => ({ hourly: {
      time: [0], temperature_2m: [-2], precipitation: [1], weather_code: [66],
    } }) };
  });
  const r = await SOURCES[0].load(47, 8);
  assert.equal(urls.length, 2);
  assert.equal(r.hours.get(0).pt, 'freezing');
  assert.equal(r.hours.get(0).snowCm, null);
});

test('MET-Niederschlagsart folgt derselben Zeitverschiebung wie seine Niederschlagsmenge', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ properties: { timeseries: [
    { time: '2026-11-30T10:00:00Z', data: { instant: { details: { air_temperature: 1 } },
      next_1_hours: { summary: { symbol_code: 'sleet' }, details: { precipitation_amount: 1 } } } },
    { time: '2026-11-30T11:00:00Z', data: { instant: { details: { air_temperature: 2 } } } },
  ] } }) }));
  const r = await SOURCES.find((s) => s.id === 'metno').load(47, 8);
  assert.equal(r.hours.get(Date.parse('2026-11-30T11:00:00Z')).pt, 'sleet');
  assert.equal(r.hours.get(Date.parse('2026-11-30T10:00:00Z')).pt, null);
});


test('Mitternacht: Niederschlagsintervall gehört zum Tag seines Beginns', () => {
  const h = { ...combined(entry(73)), ms: Date.UTC(2026, 10, 30, 23) };
  const d = dailySummary([h], 3600)[0];
  assert.equal(d.from, h.ms - H);
  assert.equal(d.to, h.ms);
  const windows = eventWindows([h]);
  assert.equal(windows[0].from, d.from);
  assert.equal(windows[0].to, d.to);
});
