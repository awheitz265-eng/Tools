// Gleiche Vektorsymbole in Tageskarten, Liste und Canvas; keine externen Dateien.
const CLOUD = 'M10 28a8 8 0 0 1 0-16 11 11 0 0 1 21-2 9 9 0 1 1 5 18Z';
const SUN = 'M24 3v4M24 37v4M5 22h4M39 22h4M10 8l3 3M35 33l3 3M10 36l3-3M35 11l3-3M32 22a8 8 0 1 1-16 0 8 8 0 0 1 16 0';
const FLAKE = 'M24 30v14M18 33l12 8M18 41l12-8';
const RAIN = 'M14 34l-3 6M25 34l-3 6M36 34l-3 6';
const BOLT = 'M27 28l-8 10h7l-4 8 14-14h-9l4-4';
const ICE = 'M24 5l15 9v18l-15 9-15-9V14ZM9 14l15 9 15-9M24 23v18M24 5v9';
const MOON = 'M32 6a17 17 0 1 0 10 28A20 20 0 0 1 32 6Z';
const ICONS = {
  night: [MOON, '#cfdfef'], partlyNight: [CLOUD, '#d4e6f0', 'M16 3a8 8 0 0 0-10 10M16 3a8 8 0 0 0 4 7', '#cfdfef'],
  clear: [SUN, '#f7ca72'], partly: [CLOUD, '#d4e6f0', 'M11 3v3M3 10l3 2M20 3l-2 3M5 19H2', '#f7ca72'],
  cloudy: [CLOUD, '#d4e6f0'], rain: [CLOUD, '#c3d9e9', RAIN, '#83cfee'],
  snow: [CLOUD, '#d4e6f0', FLAKE, '#aee9f5'], sleet: [CLOUD, '#d4e6f0', 'M13 34l-3 6M35 34l-3 6'+FLAKE, '#aee9f5'],
  thunder: [CLOUD, '#bfcae7', BOLT, '#f7ca72'], freezing: [ICE, '#aee9f5'],
  frost: ['M24 4v40M7 14l34 20M7 34l34-20M18 7l6 5 6-5M18 41l6-5 6 5M8 22l7-3-1-8M34 37l-1-8 7-3M8 26l7 3-1 8M34 11l-1 8 7 3', '#aee9f5'],
  fog: [CLOUD, '#b9ccda', 'M7 35h34M12 42h24', '#b9ccda'],
  warning: ['M24 5L3 41h42ZM24 18v11M24 34v1', '#f7ca72'],
  wind: ['M5 16h24a6 6 0 1 0-6-6M5 24h33a5 5 0 1 1-5 5M5 32h15a5 5 0 1 1-5 5', '#c3d9e9'],
  heat: ['M19 28V10a5 5 0 0 1 10 0v18a9 9 0 1 1-10 0M24 15v21M34 10h6M34 18h4', '#f7ca72'],
  unknown: ['M17 16a7 7 0 1 1 11 6c-4 2-4 3-4 7M24 36v1', '#b9ccda'],
};
const ALIASES = { '☀️':'clear', '⛅':'partly', '☁️':'cloudy', '🌫️':'fog', '🌧️':'rain', '🌨️':'snow', '🧊':'freezing', '⛈️':'thunder', '⚡':'thunder', '⚠️':'warning', '❄️':'frost', '❔':'unknown', '💨':'wind', '🌡️':'heat' };
const paths = (kind) => ICONS[ALIASES[kind] ?? kind] ?? ICONS.unknown;
const cached = new Map();

export function primaryIcon(hour, night = false) {
  const kind = hour.kind === 'thunder' && ['rain','snow','sleet','freezing'].includes(hour.precipType) ? hour.precipType : hour.kind;
  return night ? ({clear:'night',partly:'partlyNight'})[kind] ?? kind : kind;
}

export function weatherIcon(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('class', 'weather-icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = paths(kind);
  for (let i = 0; i < shape.length; i += 2) {
    const p = document.createElementNS(ns, 'path');
    for (const [key, value] of Object.entries({d:shape[i],stroke:shape[i+1],fill:'none','stroke-width':'2.3','stroke-linecap':'round','stroke-linejoin':'round'})) p.setAttribute(key,value);
    svg.append(p);
  }
  return svg;
}

export function paintWeatherIcon(ctx, kind, x, y, size) {
  const shape = paths(kind);
  ctx.save(); ctx.translate(x,y); ctx.scale(size/48,size/48);
  ctx.lineWidth=2.3; ctx.lineCap='round'; ctx.lineJoin='round';
  for (let i=0;i<shape.length;i+=2) {
    if (!cached.has(shape[i])) cached.set(shape[i],new Path2D(shape[i]));
    ctx.strokeStyle=shape[i+1]; ctx.stroke(cached.get(shape[i]));
  }
  ctx.restore();
}
