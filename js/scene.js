// Animierte Wettersequenz: spielt die Vorhersage als kurzen «Film» auf einem Canvas ab.
import { sunElevation, visualState, hasPrecip } from './ensemble.js';
import { describeWeather, eventsOf, eventWindows, formatWindows } from './weather.js';
import { paintWeatherIcon, primaryIcon } from './icons.js';

const MS_PER_HOUR = 800; // Abspieltempo: so lange dauert eine Vorhersagestunde
const INTRO = 0.06; // Anteil Titelbild am Anfang
const OUTRO = 0.92; // ab hier Zusammenfassung

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

const lerp = (a, b, f) => a + (b - a) * f;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smoothRange = (from, to, x) => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (c1, c2, f) => c1.map((v, i) => Math.round(lerp(v, c2[i], f)));
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// feste Pseudozufallszahlen, damit die Szene nicht flackert
function seeded(n, seed = 7) {
  const out = [];
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647;
    out.push(s / 2147483647);
  }
  return out;
}
const R = seeded(600);


// Mondphase: 0 = Neumond, 0.5 = Vollmond (Näherung über die mittlere Lunation)
function moonPhase(ms) {
  const lunation = 29.530588853 * 86400e3;
  return (((ms - 947182440000) % lunation) + lunation) % lunation / lunation;
}

// Höhenprofil einer Bergkette (Werte 0..1), aus überlagerten Wellen plus Zacken
function makeRidge(seed, waves, jag) {
  const n = 160;
  const out = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= n; i++) {
    let v = 0;
    waves.forEach(([freq, amp], k) => {
      v += amp * Math.sin((i / n) * freq * Math.PI * 2 + R[seed + k] * 20);
    });
    v += jag * (R[(seed + i * 3) % 600] - 0.5);
    out.push(v);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return out.map((v) => (v - lo) / (hi - lo));
}

// ---------------------------------------------------------------------------------
// Wolken: ein Wolkenfeld aus Rauschen statt einzelner Ballen. Aus demselben Rauschen
// entstehen Bilder für verschiedene Bedeckungsgrade; mehr Bedeckung enthält immer
// die Wolken der geringeren, so lassen sich die Stufen weich überblenden.
// ---------------------------------------------------------------------------------
const CW = 512;
const CH = 256;
const CLOUD_LEVELS = [0.1, 0.3, 0.5, 0.7, 0.9, 1];

function newCanvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

// Wertrauschen in fünf Oktaven, in x-Richtung nahtlos kachelbar, Werte 0..1
function cloudNoise() {
  const out = new Float32Array(CW * CH);
  let state = 20261112;
  const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647;
  let amp = 1;
  let total = 0;
  for (let o = 0; o < 5; o++) {
    const cx = 6 << o; // Zellen quer
    const cy = Math.max(2, Math.round(((cx * CH) / CW) * 1.5)); // Wolken sind eher breit als hoch
    const grid = new Float32Array(cx * (cy + 1));
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    for (let y = 0; y < CH; y++) {
      const gy = (y / CH) * cy;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < CW; x++) {
        const gx = (x / CW) * cx;
        const x0 = Math.floor(gx);
        const fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const x1 = (x0 + 1) % cx;
        const a = grid[y0 * cx + x0];
        const b = grid[y0 * cx + x1];
        const c = grid[(y0 + 1) * cx + x0];
        const d = grid[(y0 + 1) * cx + x1];
        out[y * CW + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

// Je Bedeckungsgrad zwei Bilder: «body» = wo Wolke ist, «light» = wie hell sie dort ist
// (Oberseiten hell, Unterseiten und dicke Kerne dunkler). Eingefärbt wird später.
function makeCloudTextures() {
  const n = cloudNoise();
  const sorted = Float32Array.from(n).sort();
  return CLOUD_LEVELS.map((cover) => {
    const full = cover >= 1;
    // Schwelle so, dass genau der gewünschte Anteil des Himmels bedeckt ist
    const t = full ? -1 : sorted[Math.floor((1 - cover) * (sorted.length - 1))];
    const body = new ImageData(CW, CH);
    const light = new ImageData(CW, CH);
    for (let y = 0; y < CH; y++) {
      const edge = Math.min(1, y / 28, (CH - 1 - y) / 28); // oben und unten auslaufen, keine Kante
      for (let x = 0; x < CW; x++) {
        const i = y * CW + x;
        const v = n[i];
        const e = clamp01((v - t + 0.015) / 0.11);
        const a = (full ? 1 : e * e * (3 - 2 * e)) * edge;
        const below = n[Math.min(CH - 1, y + 5) * CW + x];
        const shade = clamp01(0.6 + (below - v) * 7 - (full ? 0.2 : clamp01((v - t) / 0.35) * 0.25));
        body.data.set([255, 255, 255, Math.round(a * 255)], i * 4);
        light.data.set([255, 255, 255, Math.round(a * shade * 255)], i * 4);
      }
    }
    const toCanvas = (img) => {
      const c = newCanvas(CW, CH);
      c.getContext('2d').putImageData(img, 0, 0);
      return c;
    };
    return { body: toCanvas(body), light: toCanvas(light) };
  });
}

// Mehrere eigenständige Volumenwolken, keine vervielfältigte Vektorsilhouette.
// Positive Dichte aus leicht überlappenden Zellen, mit kleinen unregelmässigen
// Rändern, nahezu horizontaler Basis und tiefer liegendem Kernschatten.
function cloudDetail(x, y, seed) {
  function hash(i, j) {
    let v = Math.imul(i + seed * 31, 374761393) ^ Math.imul(j + seed * 17, 668265263);
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967295;
  }
  const i = Math.floor(x), j = Math.floor(y);
  const sx = smoothRange(0, 1, x - i), sy = smoothRange(0, 1, y - j);
  return lerp(lerp(hash(i, j), hash(i + 1, j), sx),
    lerp(hash(i, j + 1), hash(i + 1, j + 1), sx), sy);
}

function makeCumulusAtlas() {
  const cw = 176, ch = 112;
  return Array.from({ length: 10 }, (_, variant) => {
    const seed = 127 + variant * 53;
    const rnd = seeded(52, seed * 7919);
    const cells = [];
    // Das Dach folgt je nach Wolke einer anderen, asymmetrischen Wölbung.
    const crown = 0.29 + rnd[0] * 0.41;
    const height = 0.29 + rnd[1] * 0.23;
    for (let i = 0; i < 7; i++) {
      const px = 0.15 + i * 0.115 + (rnd[2 + i * 5] - 0.5) * 0.11;
      const rise = height * Math.exp(-((px - crown) ** 2) / (0.04 + rnd[3 + i * 5] * 0.04));
      const ry = 0.10 + rise * (0.43 + rnd[4 + i * 5] * 0.32);
      cells.push([px, 0.70 - rise * 0.54, 0.097 + rnd[5 + i * 5] * 0.068, ry]);
      if (i > 0 && i < 6 && rnd[6 + i * 5] > 0.17) {
        cells.push([px - 0.027, 0.705 - rise * 0.91 - ry * 0.25, 0.051 + rnd[2 + i * 5] * 0.046, ry * 0.54]);
      }
    }
    const alpha = new ImageData(cw, ch), highlight = new ImageData(cw, ch);
    const density = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const fx = x / (cw - 1), fy = y / (ch - 1);
      const macro = cloudDetail(fx * 10, fy * 8, seed);
      const edge = (macro - 0.5) * 0.30 + (cloudDetail(fx * 28, fy * 21, seed + 1) - 0.5) * 0.15
        + (cloudDetail(fx * 76, fy * 53, seed + 2) - 0.5) * 0.055;
      let d = 0;
      for (const [px, py, rx, ry] of cells) {
        const f = 1 - ((fx - px + edge * 0.034) / rx) ** 2 - ((fy - py + edge * 0.029) / ry) ** 2;
        d = d + Math.max(0, f) * (1 - 0.77 * d);
      }
      const base = 0.79 + (cloudDetail(fx * 9, 0.63, seed + 4) - 0.5) * 0.043;
      const bottom = 1 - smoothRange(base - 0.045, base + 0.07, fy);
      const margin = smoothRange(0, 0.08, fx) * (1 - smoothRange(0.92, 1, fx)) * smoothRange(0, 0.12, fy);
      density[y * cw + x] = clamp01(d + edge - 0.11) * bottom * margin;
    }
    const sample = (x, y) => density[Math.max(0, Math.min(ch - 1, y)) * cw + Math.max(0, Math.min(cw - 1, x))];
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const d = sample(x, y), fy = y / ch;
      const opacity = 1 - Math.exp(-6.1 * d);
      // Licht dringt eher durch dünne Ränder als durch dichte Wolkenkerne.
      const above = sample(x, y - 5) * 0.58 + sample(x, y - 13) * 0.42;
      const lit = clamp01(0.92 - above * 0.45 - smoothRange(0.44, 0.82, fy) * 0.32
        + (sample(x + 2, y + 3) - sample(x - 2, y - 3)) * 0.19);
      const i = (y * cw + x) * 4;
      alpha.data.set([255, 255, 255, Math.round(255 * opacity)], i);
      highlight.data.set([255, 255, 255, Math.round(255 * lit)], i);
    }
    const toCanvas = (data) => {
      const c = newCanvas(cw, ch);
      c.getContext('2d').putImageData(data, 0, 0);
      return c;
    };
    return { body: toCanvas(alpha), light: toCanvas(highlight) };
  });
}

// Lichtfarbe und Dichte getrennt komponieren, damit die Wolke beim Einfärben
// ihre Kontur und Deckkraft behält. Träger werden im Lichtschlüssel gecacht.
function tintCloud(texture, shade, lit, layered = false) {
  const { width, height } = texture.body;
  const c = newCanvas(width, height);
  const g = c.getContext('2d');
  if (layered) {
    g.fillStyle = rgb(lit);
    g.fillRect(0, 0, width, height);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(texture.light, 0, 0);
    g.globalCompositeOperation = 'destination-over';
    g.fillStyle = rgb(shade);
    g.fillRect(0, 0, width, height);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(texture.body, 0, 0);
  } else {
    g.drawImage(texture.body, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = rgb(shade);
    g.fillRect(0, 0, width, height);
    g.globalCompositeOperation = 'source-atop';
    const light = newCanvas(width, height);
    const lg = light.getContext('2d');
    lg.drawImage(texture.light, 0, 0);
    lg.globalCompositeOperation = 'source-in';
    lg.fillStyle = rgb(lit);
    lg.fillRect(0, 0, width, height);
    g.drawImage(light, 0, 0);
  }
  g.globalCompositeOperation = 'source-over';
  return c;
}

// ---------------------------------------------------------------------------------
// Gebirge: zwei Ketten mit Schattenflanken und Schnee. Wird zwischengespeichert.
// ---------------------------------------------------------------------------------
// Geometrie hängt nur von der Bildgrösse ab, nicht von Uhrzeit oder Wetter.
function mountainPaths(w, h, u, horizon, ridges) {
  function range(ridge, base, amp, snowLine) {
    const n = ridge.length - 1;
    const X = (i) => (w * i) / n;
    const Y = (i) => base - amp * ridge[i];
    const body = new Path2D();
    body.moveTo(0, h);
    for (let i = 0; i <= n; i++) body.lineTo(X(i), Y(i));
    body.lineTo(w, h);
    body.closePath();
    const snow = new Path2D();
    snow.moveTo(0, 0);
    snow.lineTo(w, 0);
    for (let i = n; i >= 0; i -= 2) snow.lineTo(X(i), snowLine + amp * 0.2 * (R[(i * 5 + 300) % 600] - 0.5));
    snow.closePath();
    const foot = base + u * 4;
    const slopes = [-1, 1].map((dir) => {
      const path = new Path2D();
      for (let i = 6; i < n - 6; i++) {
        let top = 0;
        let low = 1;
        for (let k = -12; k <= 12; k++) {
          const v = ridge[i + k < 0 ? 0 : i + k > n ? n : i + k];
          if (Math.abs(k) <= 5) top = Math.max(top, v);
          low = Math.min(low, v);
        }
        if (ridge[i] < top || ridge[i] - low < 0.1) continue;
        let j = i;
        while (j + dir > 0 && j + dir < n && ridge[j + dir] <= ridge[j] + 0.01 && Math.abs(j - i) < 45) j += dir;
        if (Math.abs(j - i) < 4) continue;
        path.moveTo(X(i), Y(i));
        for (let k = i; k !== j + dir; k += dir) path.lineTo(X(k), Y(k));
        path.lineTo(X(j) + dir * (foot - Y(j)) * 0.2, foot);
        path.lineTo(X(i) + dir * (foot - Y(i)) * 0.5, foot);
        path.closePath();
        i += 5;
      }
      return path;
    });
    return { body, snow, slopes, top: base - amp, foot };
  }
  return [
    range(ridges[3], horizon + u, u * 17, horizon - u * 6.5),
    range(ridges[0], horizon + u * 2, u * 21, horizon - u * 8.5),
  ];
}

function paintMountains(g, ranges, L) {
  const stone = mix([49, 56, 81], [84, 98, 124], L.day);
  for (const [i, range] of ranges.entries()) {
    const rock = mix(stone, L.low, i === 0 ? 0.62 + L.gloom * 0.2 : 0.36 + L.gloom * 0.3);
    const body = g.createLinearGradient(0, range.top, 0, range.foot);
    body.addColorStop(0, rgb(rock));
    body.addColorStop(1, rgb(mix(rock, L.low, 0.45)));
    g.fillStyle = body;
    g.fill(range.body);
    g.save();
    g.clip(range.body);
    g.fillStyle = rgb(L.snowColor, i === 0 ? 0.61 * (1 - L.gloom * 0.45) : 0.82 * (1 - L.gloom * 0.36));
    g.fill(range.snow);
    const dark = 0.34 - L.gloom * 0.18;
    const shade = g.createLinearGradient(0, range.top, 0, range.foot);
    shade.addColorStop(0, rgb([10, 14, 36], dark));
    shade.addColorStop(1, rgb([10, 14, 36], dark * 0.25));
    g.fillStyle = shade;
    // Beide Reliefseiten bleiben gleich; nur das Licht wandert.
    for (const [j, weight] of [1 - L.sunLeft, L.sunLeft].entries()) {
      if (weight <= 0) continue;
      g.globalAlpha = weight;
      g.fill(range.slopes[j], 'evenodd');
    }
    g.restore();
  }
}

// ---------------------------------------------------------------------------------
// Statische Landschaft
// ---------------------------------------------------------------------------------
// Statische Landschaft: bewaldeter Höhenzug, Wiese, Dorf. Gibt die Lage der Kamine
// zurück (für den Rauch). L = Lichtverhältnisse, siehe Aufruf.
// ---------------------------------------------------------------------------------
const HOUSES = [
  // x-Anteil, Tiefe (0 hinten .. 1 vorn), Breite, Höhe, Dach, Wand, Fenster
  [0.47, 0.12, 3.4, 2.5, 0, 0, 2], [0.515, 0.42, 4.2, 3.0, 1, 1, 3], [0.555, 0.06, 3.0, 2.3, 2, 2, 2],
  [0.59, 0.66, 4.8, 3.3, 0, 3, 3], [0.615, 0.26, 3.6, 2.7, 1, 0, 2], [0.725, 0.1, 3.2, 2.4, 0, 1, 2],
  [0.745, 0.5, 4.2, 3.0, 2, 0, 3], [0.79, 0.24, 3.6, 2.7, 1, 3, 2], [0.815, 0.78, 5.0, 3.4, 0, 1, 4],
  [0.86, 0.38, 3.9, 2.9, 2, 2, 3], [0.905, 0.62, 4.4, 3.1, 1, 0, 3], [0.69, 0.92, 5.2, 3.5, 2, 1, 4],
  [0.54, 0.95, 4.6, 3.2, 0, 2, 3],
];
const CHURCH = [0.665, 0.34];
const TREES = [[0.49, 0.3], [0.57, 0.5], [0.635, 0.55], [0.705, 0.3], [0.765, 0.7], [0.835, 0.2], [0.88, 0.85], [0.93, 0.3], [0.61, 0.98], [0.76, 0.98]];
const ROOFS = [[152, 76, 58], [96, 88, 90], [124, 90, 66]];
const WALLS = [[238, 230, 214], [246, 242, 234], [216, 198, 172], [156, 116, 86]];

function paintGround(g, w, h, u, horizon, ridges, L) {
  const ridgeY = (ridge, base, amp, x) => {
    const pos = clamp01(x / w) * (ridge.length - 1);
    const i = Math.min(Math.floor(pos), ridge.length - 2);
    return base - amp * lerp(ridge[i], ridge[i + 1], pos - i);
  };
  const ridgePath = (ridge, base, amp) => {
    g.beginPath();
    g.moveTo(0, h);
    ridge.forEach((v, i) => g.lineTo((w * i) / (ridge.length - 1), base - amp * v));
    g.lineTo(w, h);
    g.closePath();
  };
  const tri = (x1, y1, x2, y2, x3, y3) => {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.fill();
  };
  const SNOW = [232, 238, 246];
  // Farbe bei diesem Licht: nachts dunkler und bläulich (Mondlicht), bei trübem Wetter grauer
  const lit = (c) => {
    const night = mix(mix(c, [40, 56, 96], 0.55), [0, 0, 0], 0.3);
    const grey = (c[0] + c[1] + c[2]) / 3;
    const light = mix(mix(night, c, L.day), [grey, grey, grey], L.gloom * 0.25);
    return mix(light, [219, 157, 108], L.dusk * L.day * (1 - L.gloom) * 0.2);
  };
  const snowy = (c, amount = 1) => mix(c, lit(SNOW), L.snow * amount);

  const conifer = (x, base, ht, tiers, body, shade, trunk) => {
    const half = ht * 0.3;
    if (trunk) {
      g.fillStyle = trunk;
      g.fillRect(x - ht * 0.03, base - ht * 0.14, ht * 0.06, ht * 0.14);
    }
    for (let t = tiers - 1; t >= 0; t--) {
      const top = base - ht + (ht * 0.78 * t) / tiers;
      const bot = Math.min(base - ht * 0.06, top + ((ht * 0.78) / tiers) * 1.75);
      const hw = half * (0.35 + (0.65 * (t + 1)) / tiers);
      g.fillStyle = body;
      g.beginPath();
      g.moveTo(x, top);
      g.bezierCurveTo(x + hw * 0.16, top + (bot-top)*0.5, x + hw * 0.64, bot - ht*0.1, x + hw, bot);
      g.quadraticCurveTo(x, bot - ht*0.07, x - hw, bot);
      g.bezierCurveTo(x - hw * 0.64, bot - ht*0.1, x - hw * 0.16, top + (bot-top)*0.5, x, top);
      g.fill();
      g.fillStyle = shade; // Schattenseite
      tri(x, top, x, bot, x - hw, bot);
      if (L.snow > 0.1) {
        g.fillStyle = rgb(lit(SNOW), L.snow * 0.9);
        tri(x, top, x + hw * 0.55, top + (bot - top) * 0.5, x - hw * 0.55, top + (bot - top) * 0.5);
      }
    }
  };

  // ---- bewaldeter Höhenzug ----
  const midBase = horizon + u * 4;
  const midAmp = u * 8;
  const nearBase = horizon + u * 9;
  const nearAmp = u * 3;
  let forest = lit([44, 82, 66]);
  forest = mix(forest, L.low, 0.14 + L.wet * 0.2);
  const forestBody = rgb(snowy(forest, 0.35));
  const forestShade = rgb(mix(snowy(forest, 0.2), [0, 0, 0], 0.3));
  const trunk = rgb(lit([70, 52, 40]));
  for (let i = 0; i < 130; i++) {
    // Baumreihe auf der Kante
    const x = (w * (i + R[i + 420])) / 130;
    const y = ridgeY(ridges[1], midBase, midAmp, x) + u * 0.5;
    conifer(x, y, u * (1.8 + R[i + 440] * 2.4), 2, forestBody, forestShade);
  }
  ridgePath(ridges[1], midBase, midAmp);
  const slope = g.createLinearGradient(0, midBase - midAmp, 0, nearBase);
  slope.addColorStop(0, forestBody);
  slope.addColorStop(1, forestShade);
  g.fillStyle = slope;
  g.fill();
  // Bäume am Hang, nach unten hin grösser (näher); rechts lichter, dort liegt das Dorf
  const stand = [];
  for (let i = 0; i < 230; i++) {
    const x = R[(i * 3) % 600] * w;
    const top = ridgeY(ridges[1], midBase, midAmp, x);
    const bottom = ridgeY(ridges[2], nearBase, nearAmp, x) + u * 0.6;
    if (bottom - top < u * 1.5) continue;
    const depth = R[(i * 3 + 1) % 600];
    if (x > w * 0.44 && depth > 0.55 && R[(i * 3 + 2) % 600] < 0.8) continue;
    stand.push([x, top + (0.12 + 0.88 * depth) * (bottom - top), u * (2.2 + depth * 3 + R[(i * 3 + 2) % 600] * 1.4)]);
  }
  stand.sort((a, b) => a[1] - b[1]);
  for (const [x, y, ht] of stand) conifer(x, y, ht, 3, forestBody, forestShade, trunk);

  // ---- Wiese ----
  const meadowColor = { spring: [113, 156, 104], summer: [101, 143, 91], autumn: [151, 143, 94], winter: [116, 136, 119] }[L.season];
  let grassTop = snowy(lit(meadowColor));
  let grassLow = snowy(lit(mix(meadowColor, [28, 69, 61], 0.5)), 0.9);
  ridgePath(ridges[2], nearBase, nearAmp);
  const meadow = g.createLinearGradient(0, nearBase - nearAmp, 0, h);
  meadow.addColorStop(0, rgb(grassTop));
  meadow.addColorStop(1, rgb(grassLow));
  g.fillStyle = meadow;
  g.fill();
  g.save();
  g.clip();
  // Felder und Wiesenstücke
  for (let i = 0; i < 9; i++) {
    const x = R[i + 500] * w;
    const y = ridgeY(ridges[2], nearBase, nearAmp, x) + u * (2 + R[i + 510] * 16);
    g.fillStyle = rgb(i % 2 ? [255, 255, 220] : [0, 20, 0], 0.07);
    g.beginPath();
    g.ellipse(x, y, u * (9 + R[i + 520] * 12), u * (1.2 + R[i + 530] * 1.6), -0.08, 0, Math.PI * 2);
    g.fill();
  }
  // Grasbüschel und Unebenheiten, nach vorn hin grösser
  for (let i = 0; i < 520; i++) {
    const x = R[(i * 7) % 600] * w;
    const depth = R[(i * 7 + 3) % 600] ** 1.6;
    const y = ridgeY(ridges[2], nearBase, nearAmp, x) + u * (0.4 + depth * 30);
    const len = u * (0.25 + depth * 0.9);
    g.strokeStyle = rgb(i % 3 ? [0, 24, 0] : [240, 255, 200], 0.1 + depth * 0.08);
    g.lineWidth = Math.max(1, u * (0.12 + depth * 0.14));
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len * 0.3, y - len);
    g.moveTo(x + len * 0.5, y);
    g.lineTo(x + len * 0.2, y - len * 0.8);
    g.stroke();
  }
  if (L.sheen > 0) {
    g.fillStyle = rgb(L.low, 0.08 + L.sheen * 0.12); // nasser Boden spiegelt den Himmel
    g.fillRect(0, 0, w, h);
  }
  // Strasse vom Dorf nach vorn
  const road = rgb(snowy(lit([190, 180, 158]), 0.8));
  for (let k = 0; k < 70; k++) {
    const f = k / 70;
    const x = w * (0.66 - f * f * 0.5 + Math.sin(f * 5) * 0.03);
    const y = ridgeY(ridges[2], nearBase, nearAmp, w * 0.66) + u * (3 + f * 24);
    g.fillStyle = road;
    g.beginPath();
    g.ellipse(x, y, u * (1.2 + f * 3.4), u * (0.5 + f * 0.9), -0.5, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();

  // Flacher Bach im Tal: Spiegelungen bleiben auf der Wasserfläche begrenzt.
  const waterY = horizon + u * 15;
  g.save();
  g.beginPath();
  g.moveTo(w * 0.17, waterY - u * 2);
  g.bezierCurveTo(w * 0.5, waterY - u * 5, w * 0.2, waterY + u * 8, w * 0.43, h);
  g.lineTo(w * 0.56, h);
  g.bezierCurveTo(w * 0.29, waterY + u * 7, w * 0.57, waterY - u * 5, w * 0.17, waterY - u * 2);
  const water = g.createLinearGradient(0, waterY, 0, h);
  water.addColorStop(0, rgb(mix(lit([86, 131, 143]), L.low, 0.45)));
  water.addColorStop(1, rgb(lit([49, 100, 116])));
  g.fillStyle = water; g.fill(); g.clip();
  g.strokeStyle = rgb(L.low, 0.4); g.lineWidth = Math.max(1, u * 0.16);
  for (let i = 0; i < 38; i++) {
    const y = waterY + R[i + 350] * (h - waterY);
    const x = w * (0.2 + R[i + 390] * 0.4);
    g.beginPath(); g.moveTo(x,y); g.lineTo(x + u * (2 + R[i + 410] * 12),y); g.stroke();
  }
  g.restore();

  // ---- Dorf ----
  const vu = u * Math.min(1.4, Math.max(1, w / (u * 100))); // auf breiten Bildschirmen grösser
  const lights = clamp01(1 - L.day / 0.45); // wie stark die Fenster leuchten
  const ground = (fx, depth) => ridgeY(ridges[2], nearBase, nearAmp, w * fx) + u * (1.2 + depth * 9.5);
  const chimneys = [];
  const items = [];

  HOUSES.forEach(([fx, depth, bw, bh, roof, wall, wins], n) => {
    items.push([depth, () => {
      const k = vu * (0.78 + depth * 0.42);
      const x = w * fx;
      const y = ground(fx, depth);
      const ww = bw * k;
      const wh = bh * k;
      const rh = ww * 0.42;
      const wallC = lit(WALLS[wall]);
      const roofC = snowy(lit(ROOFS[roof]), 0.95);
      // Bodenschatten verankern die Häuser im Gelände.
      g.fillStyle = rgb([10, 30, 33], 0.12 + L.day * 0.1);
      g.beginPath(); g.ellipse(x + ww * 0.12, y, ww * 0.7, k * 0.55, -0.12, 0, Math.PI * 2); g.fill();
      // Kamin (hinter dem Dach)
      const cx = x + ww * 0.24;
      g.fillStyle = rgb(mix(wallC, [0, 0, 0], 0.35));
      g.fillRect(cx - k * 0.28, y - wh - rh * 0.95, k * 0.56, rh * 0.8);
      if (n % 3 !== 2) chimneys.push([cx, y - wh - rh * 0.95]);
      // Wand mit Schattenseite
      g.fillStyle = rgb(wallC);
      g.fillRect(x - ww / 2, y - wh, ww, wh);
      g.fillStyle = rgb([0, 0, 0], 0.16);
      g.fillRect(x - ww / 2, y - wh, ww * 0.22, wh);
      // Giebeldach mit Überstand
      g.fillStyle = rgb(roofC);
      tri(x - ww * 0.6, y - wh + k * 0.1, x, y - wh - rh, x + ww * 0.6, y - wh + k * 0.1);
      g.fillStyle = rgb([0, 0, 0], 0.18);
      tri(x - ww * 0.6, y - wh + k * 0.1, x, y - wh - rh, x, y - wh + k * 0.1);
      // Schmale Lichtkante am Dach statt harter, flacher Dreiecke.
      g.strokeStyle = rgb(L.snow > 0.1 || L.frost > 0.1 ? SNOW : [255, 215, 163], 0.3 + Math.max(L.snow,L.frost) * 0.4);
      g.lineWidth = Math.max(1, k * 0.15);
      g.beginPath(); g.moveTo(x, y - wh - rh); g.lineTo(x + ww * 0.6, y - wh + k * 0.1); g.stroke();
      // Tür
      g.fillStyle = rgb(lit([92, 62, 44]));
      g.fillRect(x - ww * 0.42, y - wh * 0.5, ww * 0.14, wh * 0.5);
      // Fenster, nachts teils erleuchtet
      const fw = ww * 0.11;
      const fh = wh * 0.3;
      for (let i = 0; i < wins; i++) {
        const fxw = x - ww * 0.2 + (i * ww * 0.62) / Math.max(1, wins - 1) - fw / 2;
        const fy = y - wh * 0.72;
        const on = lights > 0 && R[(n * 17 + i * 5) % 600] < 0.72;
        if (on) {
          const glow = g.createRadialGradient(fxw + fw / 2, fy + fh / 2, 0, fxw + fw / 2, fy + fh / 2, k * 2.2);
          glow.addColorStop(0, `rgba(255,200,120,${0.4 * lights})`);
          glow.addColorStop(1, 'rgba(255,200,120,0)');
          g.fillStyle = glow;
          g.fillRect(fxw - k * 2.2, fy - k * 2.2, fw + k * 4.4, fh + k * 4.4);
        }
        g.fillStyle = on ? `rgba(255,218,140,${0.55 + lights * 0.45})` : rgb(lit([86, 108, 132]));
        g.fillRect(fxw, fy, fw, fh);
      }
    }]);
  });

  // Kirche mit Turm
  items.push([CHURCH[1], () => {
    const k = vu * 0.95;
    const x = w * CHURCH[0];
    const y = ground(CHURCH[0], CHURCH[1]);
    const wallC = lit([244, 240, 232]);
    const roofC = snowy(lit([88, 82, 86]), 0.95);
    // Schiff
    g.fillStyle = rgb(wallC);
    g.fillRect(x, y - k * 3.6, k * 7, k * 3.6);
    g.fillStyle = rgb(roofC);
    tri(x - k * 0.3, y - k * 3.5, x + k * 3.5, y - k * 6, x + k * 7.3, y - k * 3.5);
    // Turm
    g.fillStyle = rgb(wallC);
    g.fillRect(x - k * 1.3, y - k * 9, k * 2.6, k * 9);
    g.fillStyle = rgb([0, 0, 0], 0.15);
    g.fillRect(x - k * 1.3, y - k * 9, k * 0.6, k * 9);
    g.fillStyle = rgb(roofC);
    tri(x - k * 1.6, y - k * 9, x, y - k * 14, x + k * 1.6, y - k * 9);
    g.fillRect(x - k * 0.08, y - k * 15, k * 0.16, k * 1.2);
    g.fillRect(x - k * 0.4, y - k * 14.6, k * 0.8, k * 0.16);
    // Turmuhr, Schallfenster, Kirchenfenster
    g.fillStyle = rgb(lit([228, 206, 150]));
    g.beginPath();
    g.arc(x, y - k * 7.6, k * 0.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = rgb(lit([60, 66, 80]));
    g.fillRect(x - k * 0.4, y - k * 6.4, k * 0.8, k * 1.1);
    for (let i = 0; i < 3; i++) {
      g.fillStyle = lights > 0 ? `rgba(255,214,140,${0.45 + lights * 0.4})` : rgb(lit([86, 108, 132]));
      g.fillRect(x + k * (1.9 + i * 1.6), y - k * 2.7, k * 0.6, k * 1.5);
    }
  }]);

  // Laubbäume zwischen den Häusern, je nach Jahreszeit
  const leaf = { spring: [126, 172, 84], summer: [78, 128, 66], autumn: [186, 128, 56], winter: null }[L.season];
  TREES.forEach(([fx, depth], n) => {
    items.push([depth + 0.01, () => {
      const k = vu * (0.75 + depth * 0.45);
      const x = w * fx;
      const y = ground(fx, depth);
      g.strokeStyle = rgb(lit([74, 54, 40]));
      g.lineWidth = Math.max(1, k * 0.32);
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y - k * 2.2);
      if (!leaf) {
        // kahle Krone im Winter
        for (let b = 0; b < 5; b++) {
          const a = -Math.PI / 2 + (b - 2) * 0.42;
          g.moveTo(x, y - k * (1.4 + (b % 2) * 0.5));
          g.lineTo(x + Math.cos(a) * k * 1.7, y - k * 1.8 + Math.sin(a) * k * 1.7);
        }
      }
      g.stroke();
      if (leaf) {
        const crown = snowy(lit(leaf), 0.6);
        [[0, -3.1, 1.5], [-1, -2.5, 1.2], [1, -2.5, 1.2], [0, -2.1, 1.3]].forEach(([dx, dy, r], i) => {
          g.fillStyle = rgb(i === 1 ? mix(crown, [0, 0, 0], 0.22) : crown);
          g.beginPath();
          g.arc(x + dx * k + (R[n + 590] - 0.5) * k * 0.3, y + dy * k, r * k, 0, Math.PI * 2);
          g.fill();
        });
      } else if (L.snow > 0.1) {
        g.fillStyle = rgb(lit(SNOW), L.snow * 0.8);
        g.beginPath();
        g.ellipse(x, y - k * 2.6, k * 1.2, k * 0.35, 0, 0, Math.PI * 2);
        g.fill();
      }
    }]);
  });

  items.sort((a, b) => a[0] - b[0]);
  for (const [, paint] of items) paint();

  // ---- grosse Tannen am Bildrand als Rahmen ----
  [[0.035, 13, 17], [0.1, 15.5, 13], [-0.01, 18, 21], [0.975, 14, 16], [1.02, 18.5, 20]].forEach(([fx, dy, ht]) => {
    conifer(w * fx, horizon + u * dy, u * ht, 6, forestBody, forestShade, trunk);
  });

  return { chimneys };
}

export class Scene {
  constructor(canvas, onProgress) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onProgress = onProgress || (() => {});
    this.progress = 0;
    this.playing = false;
    this.data = null;
    this.last = 0;
    this.clock = 0;
    this.drift = 0;
    this.speed = 1; // Abspieltempo (0.5 bis 4)
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.groundKey = '';
    this.tick = this.tick.bind(this);
    this.ridges = [
      makeRidge(500, [[1.3, 1], [3.1, 0.55], [7.3, 0.28], [15, 0.14], [31, 0.06]], 0.05), // Hauptkette der Alpen
      makeRidge(520, [[1.1, 1], [2.7, 0.4], [6.1, 0.15]], 0.04), // bewaldeter Höhenzug
      makeRidge(540, [[0.8, 1], [2.2, 0.3]], 0), // Wiese im Vordergrund
    ];
    this.ridges.push(makeRidge(560, [[1.7, 1], [4.3, 0.5], [9.1, 0.25], [19, 0.12], [37, 0.05]], 0.04)); // hintere Kette
    this.clouds = makeCloudTextures();
    this.cloudTint = { key: '', map: new Map() };
    this.cloudAtlas = null; // erst anlegen, wenn tatsächlich Quellwolken gezeichnet werden
    // feines Korn, damit die Flächen nicht wie am Computer gezeichnet wirken
    const grain = newCanvas(128, 128);
    const gi = new ImageData(128, 128);
    let grainState = 4711;
    for (let i = 0; i < 128 * 128; i++) {
      grainState = (grainState * 16807) % 2147483647;
      const v = grainState % 256;
      gi.data.set([v, v, v, 255], i * 4);
    }
    grain.getContext('2d').putImageData(gi, 0, 0);
    this.grain = this.ctx.createPattern(grain, 'repeat');
    this.dataVersion = 0;
    this.vis = null; // geglättete Licht- und Wetterwerte des Bildes
    this.frameDt = null;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    // Maximal 1.6 Mio. Pixel: Retina-Schärfe, ohne auf Tablets riesige Layer zu malen.
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1600000 / (width * height)));
    const cw = Math.round(width * dpr);
    const ch = Math.round(height * dpr);
    // nur bei echter Grössenänderung neu aufbauen (das Setzen leert die Zeichenfläche)
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.draw();
  }

  setData(forecast, place) {
    this.data = { ...forecast, place, summary: summarize(forecast.hours) };
    this.dataVersion += 1;
    this.progress = 0;
    if (this.reducedMotion) { this.pause(); this.seek(INTRO); }
    else this.play();
  }

  play() {
    if (!this.data) return;
    if (this.progress >= 1) this.progress = 0;
    if (this.playing) return;
    this.playing = true;
    this.last = performance.now();
    cancelAnimationFrame(this.frame); // nie zwei Schleifen gleichzeitig
    this.frame = requestAnimationFrame(this.tick);
  }

  pause() {
    this.playing = false;
    this.onProgress(this.progress, false);
  }

  toggle() {
    this.playing ? this.pause() : this.play();
  }

  seek(f) {
    this.progress = clamp01(f);
    this.draw();
    this.onProgress(this.progress, this.playing);
  }

  tick(now) {
    if (!this.playing) return;
    const dt = Math.max(0, Math.min(now - this.last, 100)); // rAF-Zeit kann vor dem Startzeitpunkt liegen
    this.frameDt = dt; // sagt draw(), dass dies ein fortlaufendes Bild ist (für die Trägheit)
    this.last = now;
    this.clock += dt;
    // Wolken und Nebel ziehen mit dem Wind: eigener Zähler, damit nichts springt
    const windNow = this.stateAt(clamp01((this.progress - INTRO) / (OUTRO - INTRO))).wind;
    this.drift += dt * this.speed * (0.5 + windNow / 18);
    this.progress += (dt * this.speed) / (this.data.hours.length * MS_PER_HOUR + 6000);
    if (this.progress >= 1) {
      this.progress = 1;
      this.playing = false;
    }
    this.draw();
    this.onProgress(this.progress, this.playing);
    if (this.playing) this.frame = requestAnimationFrame(this.tick);
  }

  // Zustand zum Zeitpunkt f (0..1), zwischen den Stunden interpoliert
  stateAt(f) {
    const hrs = this.data.hours;
    const pos = f * (hrs.length - 1);
    const i = Math.max(0, Math.min(Math.floor(pos), hrs.length - 2));
    const a = hrs[i];
    const b = hrs[Math.min(i + 1, hrs.length - 1)];
    const k = pos - i;
    const near = k < 0.5 ? a : b;
    // Das Bild geht über fast die ganze Stunde weich von einer Wetterlage in die nächste
    // über; die Beschriftung wechselt in der Mitte dieses Übergangs
    const e = clamp01((k - 0.08) / 0.84);
    const ease = e * e * (3 - 2 * e);
    const va = visualState(a);
    const vb = visualState(b);
    return {
      ms: lerp(a.ms, b.ms, k),
      temp: lerp(a.temp, b.temp, k),
      precip: lerp(a.precip, b.precip, k),
      prob: lerp(a.prob, b.prob, k),
      cover: lerp(va.cover, vb.cover, ease),
      rain: lerp(va.rain, vb.rain, ease),
      snow: lerp(va.snow, vb.snow, ease),
      fog: lerp(va.fog, vb.fog, ease),
      thunder: lerp(va.thunder, vb.thunder, ease),
      hail: lerp(va.hail, vb.hail, ease),
      ice: lerp(va.ice, vb.ice, ease),
      frost: lerp(va.frost, vb.frost, ease),
      wind: lerp(a.wind ?? 0, b.wind ?? 0, k),
      gust: lerp(a.gust ?? a.wind ?? 0, b.gust ?? b.wind ?? 0, k),
      hasWind: near.wind !== null && near.wind !== undefined,
      hasGust: near.gust !== null && near.gust !== undefined,
      hour: near, // die Stunde, deren Werte als Text angezeigt werden
      kind: near.kind,
      confLabel: near.confLabel,
      n: near.n,
    };
  }

  draw() {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return;
    const u = Math.min(w, h * 0.8) / 100; // Grundeinheit für Grössen
    ctx.clearRect(0, 0, w, h);

    if (!this.data || !this.data.hours.length) {
      ctx.fillStyle = '#16233b';
      ctx.fillRect(0, 0, w, h);
      return;
    }

    const main = clamp01((this.progress - INTRO) / (OUTRO - INTRO)); // Anteil der 24 Stunden
    const s = this.stateAt(main);
    const { place } = this.data;
    const elev = sunElevation(s.ms, place.lat, place.lon);

    // Licht und Wetter im Bild folgen den Zielwerten mit etwas Trägheit. So wirken
    // Wechsel (hell/dunkel, heiter/bedeckt, Regen an/aus) nicht abrupt, auch wenn eine
    // Vorhersagestunde im Film nur einen Augenblick dauert.
    const target = {
      day: clamp01((elev + 9) / 18), // 0 = Nacht, 1 = Tag; Dämmerung von -9 bis +9 Grad Sonnenhöhe
      dusk: clamp01(1 - Math.abs(elev) / 10), // Sonne nahe am Horizont
      // Die Trägheit hinkt nach; darum zielt das Bild auf das Wetter eine knappe halbe
      // Stunde voraus. So liegt die Mitte des Übergangs wieder beim Wechsel der Beschriftung.
      ...(({ cover, rain, snow, fog, thunder, hail, ice, frost }) => ({ cover, rain, snow, fog, thunder, hail, ice, frost }))(
        this.frameDt === null ? s : this.stateAt(clamp01(main + 0.45 / Math.max(1, this.data.hours.length - 1))),
      ),
    };
    if (!this.vis || this.frameDt === null) this.vis = target; // Sprung (Regler, Start): sofort übernehmen
    else {
      const follow = 1 - Math.exp(-this.frameDt / (650 / Math.sqrt(this.speed)));
      for (const key of Object.keys(target)) this.vis[key] += (target[key] - this.vis[key]) * follow;
    }
    this.frameDt = null;
    Object.assign(s, { cover: this.vis.cover, rain: this.vis.rain, snow: this.vis.snow, fog: this.vis.fog, thunder: this.vis.thunder, hail: this.vis.hail, ice: this.vis.ice, frost: this.vis.frost });
    // Die Stundenmarke bleibt exakt. Die Illustration übernimmt dagegen nur
    // geglättete Werte; sonst springt z. B. beim Regenbeginn die Wolkendecke.
    const day = this.vis.day;
    const cover = s.cover;
    // Horizont so, dass zwischen ihm und der Zeitleiste Platz für Wald und Dorf bleibt
    const horizon = Math.max(h * 0.45, h - u * 62);

    // ---------- Licht und Stimmung ----------
    const dusk = this.vis.dusk;
    const wetAmt = clamp01((s.rain + s.snow) / 2);
    const falling = clamp01((s.rain + s.snow) / 0.3); // 1 = es regnet oder schneit
    const gloom = clamp01(cover ** 1.5 * 1.2 + falling * 0.2 + s.thunder * 0.3); // wie trüb der Himmel ist
    const blow = clamp01(Math.max(s.wind, s.gust * 0.6) / 60); // 0 = windstill, 1 = Sturm
    // Wie stark Sonne, Mond und Sterne durchkommen: ab dichter Decke gar nicht mehr
    const c = clamp01((cover - 0.5) / 0.38);
    const clearSky = (1 - c * c * (3 - 2 * c)) * (1 - falling) * (1 - s.fog);
    const clock = this.clock;

    // ---------- Himmel ----------
    let zenith = mix([12, 21, 40], [52, 119, 170], day);
    let middle = mix([28, 42, 68], [114, 167, 203], day);
    let low = mix([61, 72, 99], [211, 226, 232], day);
    low = mix(low, [255, 183, 120], dusk * 0.66);
    middle = mix(middle, [199, 154, 170], dusk * 0.48);
    const greyHi = mix([44, 50, 66], [108, 118, 132], day);
    const greyLo = mix([66, 74, 94], [178, 186, 196], day);
    zenith = mix(zenith, greyHi, gloom);
    middle = mix(middle, mix(greyHi, greyLo, 0.5), gloom);
    low = mix(low, greyLo, gloom * 0.9);
    const sky = ctx.createLinearGradient(0, 0, 0, horizon + u * 4);
    sky.addColorStop(0, rgb(zenith));
    sky.addColorStop(0.55, rgb(middle));
    sky.addColorStop(1, rgb(low));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Sterne
    const starAlpha = (1 - day) * clearSky * (1 - cover * 0.5);
    if (starAlpha > 0.05) {
      for (let i = 0; i < 110; i++) {
        const tw = 0.84 + 0.16 * Math.sin(clock / (670 + R[i + 30] * 750) + i);
        const size = u * (0.06 + R[i + 150] * 0.16);
        ctx.fillStyle = `rgba(255,${240 + R[i] * 15},${220 + R[i + 60] * 35},${starAlpha * tw * (0.4 + R[i + 90] * 0.6)})`;
        ctx.beginPath();
        ctx.arc(R[i] * w, R[i + 100] * horizon * 0.92, size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Mond mit echter Phase
    const moonAlpha = clamp01(1 - day / 0.6) * clearSky;
    if (moonAlpha > 0.03) {
      const x = w * 0.78;
      const y = horizon * 0.22;
      const r = u * 2.45;
      const glow = ctx.createRadialGradient(x, y, r, x, y, r * 6);
      glow.addColorStop(0, `rgba(200,214,255,${0.28 * moonAlpha})`);
      glow.addColorStop(1, 'rgba(200,214,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - r * 6, y - r * 6, r * 12, r * 12);
      ctx.fillStyle = `rgba(236,238,246,${moonAlpha})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      const ph = moonPhase(s.ms);
      const k = Math.cos(ph * 2 * Math.PI); // 1 = Neumond, -1 = Vollmond
      const waxing = ph < 0.5;
      ctx.fillStyle = rgb(zenith, 0.93 * moonAlpha);
      ctx.beginPath();
      ctx.arc(x, y, r * 1.02, -Math.PI / 2, Math.PI / 2, waxing); // dunkle Seite
      ctx.ellipse(x, y, Math.abs(k) * r * 1.02, r * 1.02, 0, Math.PI / 2, -Math.PI / 2, waxing ? k > 0 : k < 0);
      ctx.fill();
    }

    // Sonne: weicher Lichthof, nahe am Horizont rötlich
    const solarTime = ((s.ms / 3600e3 + place.lon / 15) % 24 + 24) % 24; // wahre Ortszeit
    const sunX = w * (0.08 + 0.84 * clamp01((solarTime - 5) / 14));
    const sunY = horizon - Math.min(elev / 60, 1) * horizon * 0.75;
    if (elev > -8) {
      const x = sunX;
      const y = sunY;
      const power = clearSky * (1 - cover * 0.35);
      const tint = mix([255, 150, 70], [255, 244, 214], clamp01(elev / 14));
      const halo = ctx.createRadialGradient(x, y, 0, x, y, u * 46);
      // hinter dichten Wolken bleibt nur ein schwacher heller Fleck, bei Niederschlag nichts
      const diffuse = 0.08 * (1 - falling) * smoothRange(-8, 1, elev);
      halo.addColorStop(0, rgb(tint, 0.85 * power + diffuse));
      halo.addColorStop(0.12, rgb(tint, 0.42 * power + diffuse * 0.5));
      halo.addColorStop(0.45, rgb(tint, 0.12 * power));
      halo.addColorStop(1, rgb(tint, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(x - u * 46, y - u * 46, u * 92, u * 92);
      if (power > 0.08) {
        const disc = ctx.createRadialGradient(x, y, 0, x, y, u * 2.8);
        disc.addColorStop(0, `rgba(255,255,250,${power})`);
        disc.addColorStop(0.8, rgb(tint, power));
        disc.addColorStop(1, rgb(tint, 0));
        ctx.fillStyle = disc;
        ctx.beginPath();
        ctx.arc(x, y, u * 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ---------- Wolken ----------
    // Wolken sind eine Illustration der Bewölkung, keine Vorhersage ihrer Position.
    const tintKey = `${Math.round(day * 30)}|${Math.round(gloom * 16)}|${Math.round(dusk * 10)}`;
    if (this.cloudTint.key !== tintKey) this.cloudTint = { key: tintKey, map: new Map() };
    let cloudLight = mix([117, 132, 157], [249, 250, 245], day);
    cloudLight = mix(cloudLight, [245, 180, 141], dusk * day * (1 - gloom) * 0.48);
    cloudLight = mix(cloudLight, mix([95, 106, 126], [193, 201, 208], day), gloom * 0.68);
    const cloudShade = mix(mix([47, 58, 82], [128, 147, 169], day),
      mix([42, 49, 64], [102, 117, 135], day), gloom * 0.79);
    const tinted = (level, volume = false) => {
      const key = volume ? 10 + level : level;
      let tex = this.cloudTint.map.get(key);
      if (!tex) {
        tex = tintCloud(volume ? this.cloudAtlas[level] : this.clouds[level], cloudShade, cloudLight, volume);
        this.cloudTint.map.set(key, tex);
      }
      return tex;
    };
    const wrap = (x, size) => ((x % size) + size) % size;
    const span = Math.max(w, u * 100);
    const deck = smoothRange(0.43, 0.92, cover);
    const veil = ctx.createLinearGradient(0, 0, 0, horizon + u * 6);
    veil.addColorStop(0, rgb(greyHi, deck * (0.37 + falling * 0.25)));
    veil.addColorStop(1, rgb(greyLo, deck * 0.28));
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, w, horizon + u * 6);

    // Grosse, diffuse Muster für ausgedehnte Decken. Mustergrenzen bleiben
    // ausserhalb desselben Ausschnitts; ferne und nahe Schicht driften verschieden.
    const cloudSheet = (lo, hi, opacity, tile, top, height, offset) => {
      if (opacity < 0.002) return;
      const draw = (level, alpha, shift) => {
        if (alpha < 0.002) return;
        ctx.globalAlpha = alpha;
        const tex = tinted(level);
        for (let x = -wrap(offset + shift, tile); x < w; x += tile) {
          ctx.drawImage(tex, x, top, tile + 0.5, height);
        }
      };
      draw(lo, opacity, 0);
      draw(hi, opacity * deck * 0.36, tile * 0.41);
      ctx.globalAlpha = 1;
    };
    cloudSheet(1, 2, smoothRange(0.11, 0.79, cover) * 0.28, span * 3.4,
      horizon * 0.23, horizon * 0.72, this.drift * 0.0007 * u + span * 0.8);
    cloudSheet(3, 5, deck * (0.58 + falling * 0.16), span * 3.75,
      -horizon * 0.28, horizon * 1.31, this.drift * 0.00135 * u + span * 0.24);

    // Fern kleine flachere Silhouetten, näher grössere aufgelockerte Quellwolken.
    // Verdeckte Umbruchzone verhindert, dass Wolken am Bildschirmrand aufspringen.
    const puff = smoothRange(0.055, 0.28, cover) * (1 - smoothRange(0.52, 0.92, cover));
    if (puff > 0.003) {
      this.cloudAtlas ??= makeCumulusAtlas();
      const anchors = [[0.08,0.44,0.20],[0.44,0.47,0.16],[0.79,0.48,0.23],
        [0.20,0.31,0.34],[0.67,0.29,0.31],[0.45,0.17,0.39],[-0.22,0.19,0.36],
        [0.95,0.15,0.34],[0.30,0.08,0.51],[0.77,0.05,0.43]];
      for (const [i, [x, y, size]] of anchors.entries()) {
        const depth = smoothRange(0.15, 0.51, size);
        const width = span * size, height = width * lerp(0.49, 0.76, R[290 + i]);
        const period = w + span * 1.45;
        const at = wrap(x * w + span * 0.73 + this.drift * u * lerp(0.00063, 0.00163, depth), period) - span * 0.73;
        const gate = i < 5 ? smoothRange(0.06 + i * 0.024, 0.28 + i * 0.035, cover)
          : smoothRange(0.21 + (i % 5) * 0.04, 0.49 + (i % 5) * 0.04, cover);
        const opacity = puff * gate * lerp(0.58, 0.98, depth);
        if (at + width <= 0 || at >= w || opacity < 0.003) continue;
        ctx.globalAlpha = opacity;
        ctx.drawImage(tinted(i, true), at, y * horizon - height * 0.43, width, height);
      }
      ctx.globalAlpha = 1;
    }

    // Gewitter: Blitz im Himmel (die Berge verdecken sein unteres Ende)
    let flash = 0;
    if (s.thunder > 0.3 && !this.reducedMotion) {
      if (!this.thunderActive) this.thunderSince = clock;
      const elapsed = clock - this.thunderSince;
      const period = 3600;
      const idx = Math.floor(elapsed / period);
      const since = elapsed - idx * period;
      if (since >= 0 && since < 460) {
        flash = Math.sin(Math.PI * since / 460) * 0.43;
        if (since < 240) {
          let x = w * (0.15 + R[(idx * 29) % 600] * 0.7);
          ctx.strokeStyle = 'rgba(245,248,255,0.95)';
          ctx.shadowColor = 'rgba(170,200,255,0.9)';
          ctx.shadowBlur = u * 1.7;
          ctx.lineWidth = Math.max(1, u * 0.4);
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(x, horizon * 0.2);
          for (let j = 1; j <= 9; j++) {
            x += (R[(idx * 7 + j * 11) % 600] - 0.5) * u * 9;
            ctx.lineTo(x, horizon * (0.2 + j * 0.085));
            if (j === 4) {
              // Seitenast
              ctx.lineTo(x + u * 7, horizon * (0.2 + (j + 1.6) * 0.085));
              ctx.moveTo(x, horizon * (0.2 + j * 0.085));
            }
          }
          ctx.stroke();
          ctx.shadowBlur = 0;
        }
      }
    }

    this.thunderActive = s.thunder > 0.3;

    // ---------- Landschaft ----------
    const snowGround = clamp01(s.snow / 0.3) * 0.85;
    const ridgePath = (ridge, base, amp) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      ridge.forEach((v, i) => ctx.lineTo((w * i) / (ridge.length - 1), base - amp * v));
      ctx.lineTo(w, h);
      ctx.closePath();
    };
    const ridgeY = (ridge, base, amp, x) => {
      const pos = clamp01(x / w) * (ridge.length - 1);
      const i = Math.min(Math.floor(pos), ridge.length - 2);
      return base - amp * lerp(ridge[i], ridge[i + 1], pos - i);
    };

    // Feste Bergpfade. Keine gestuften Lichtwerte und kein Seitenwechsel per Schalter.
    const sizeKey = `${w}x${h}`;
    if (this.mountainKey !== sizeKey) {
      this.mountainKey = sizeKey;
      this.mountains = mountainPaths(w, h, u, horizon, this.ridges);
    }
    const sunLocal = ((s.ms / 3600e3 + place.lon / 15) % 24 + 24) % 24;
    const sunLeft = day * (1 - smoothRange(10, 14, sunLocal));
    const snowColor = mix(mix([156, 168, 202], [250, 252, 255], day), [255, 214, 190], dusk * 0.5);
    paintMountains(ctx, this.mountains, { day, gloom, low, sunLeft, snowColor });

    // Dunst und Niederschlagsschleier vor den Bergen
    const haze = ctx.createLinearGradient(0, horizon - u * 22, 0, horizon + u * 6);
    haze.addColorStop(0, rgb(low, 0));
    haze.addColorStop(1, rgb(low, 0.15 + wetAmt * 0.46 + cover * 0.12));
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizon - u * 22, w, u * 28);

    // Wald, Wiese und Dorf: aufwendig zu zeichnen, darum nur neu, wenn sich Licht,
    // Schnee, Nässe, Jahreszeit oder die Grösse merklich ändern
    const nearBase = horizon + u * 9;
    const month = new Date(s.ms).getUTCMonth();
    const season = month <= 1 || month === 11 ? 'winter' : month <= 4 ? 'spring' : month <= 7 ? 'summer' : 'autumn';
    const light = {
      day: Math.round(day * 28) / 28,
      gloom: Math.round(gloom * 8) / 8,
      dusk: Math.round(dusk * 5) / 5,
      snow: Math.round(snowGround * 5) / 5,
      wet: Math.round(wetAmt * 3) / 3,
      sheen: Math.round(clamp01(s.rain / 3) * 3) / 3,
      frost: Math.round(s.frost * 3) / 3,
      season,
    };
    const groundKey = `${w}x${h}|${Object.values(light).join('|')}`;
    if (this.groundKey !== groundKey) {
      this.groundKey = groundKey;
      this.ground ??= document.createElement('canvas');
      this.ground.width = w;
      this.ground.height = h;
      this.village = paintGround(this.ground.getContext('2d'), w, h, u, horizon, this.ridges, { ...light, low });
    }
    ctx.drawImage(this.ground, 0, 0);
    // Symbolische Frost-/Eisreflexe im Vordergrund, keine bestätigte Strassenvereisung.
    if (s.ice > 0.02 || s.frost > 0.02) {
      const alpha = Math.max(s.ice * 0.12, s.frost * 0.05);
      const sheen = ctx.createLinearGradient(0, horizon, 0, h);
      sheen.addColorStop(0, 'rgba(190,225,250,0)');
      sheen.addColorStop(1, `rgba(190,225,250,${alpha})`);
      ctx.fillStyle = sheen;
      ctx.fillRect(0, horizon, w, h - horizon);
      ctx.strokeStyle = `rgba(215,240,255,${Math.max(s.ice * 0.18,s.frost * 0.13)})`;
      ctx.lineWidth = Math.max(1, u * 0.2);
      for (let i = 0; i < 18; i++) {
        const x = R[i + 110] * w;
        const y = horizon + (h - horizon) * (0.39 + R[i + 145] * 0.42);
        ctx.beginPath();
        ctx.ellipse(x, y, u * (1 + R[i] * 4), u * 0.24, -0.08, 0, Math.PI * 1.5);
        ctx.stroke();
      }
    }

    // Rauch aus den Kaminen, wenn geheizt wird; der Wind biegt ihn um
    if (s.temp < 12) {
      const smoke = mix([120, 126, 140], [226, 228, 232], day);
      for (const [cx, cy] of this.village.chimneys) {
        for (let j = 0; j < 6; j++) {
          const phase = (clock / 3200 + j / 6 + cx * 0.37) % 1;
          ctx.fillStyle = rgb(smoke, (1 - phase) * 0.34);
          ctx.beginPath();
          ctx.arc(
            cx - phase * u * (1 + blow * 12) + Math.sin(clock / 900 + j) * u * 0.25,
            cy - phase * u * (6 - blow * 3.5),
            u * (0.35 + phase * 1.2), 0, Math.PI * 2,
          );
          ctx.fill();
        }
      }
    }

    // ---------- Niederschlag in drei Tiefenebenen ----------
    const t = clock / 1000;
    const rainOpacity = smoothRange(0.025, 0.18, s.rain);
    if (rainOpacity > 0) {
      const power = 0.25 + clamp01(s.rain / 3) * 0.75;
      const tone = mix([150, 170, 205], [214, 228, 246], day);
      [[130, 1.8, 0.13, 0.2, 0.7], [80, 3.2, 0.19, 0.35, 1], [32, 5.6, 0.28, 0.48, 1.35]].forEach(
        ([count, len, width, alpha, speed], layer) => {
          ctx.strokeStyle = rgb(tone, alpha * rainOpacity);
          ctx.lineWidth = Math.max(1, u * width);
          ctx.beginPath();
          const n = Math.round(count * power);
          for (let i = 0; i < n; i++) {
            const k = (i * 7 + layer * 131) % 600;
            const y = ((R[(k + 211) % 600] + t * speed * (0.9 + R[(k + 97) % 600] * 0.2)) % 1) * (h + u * 8) - u * 4;
            const x = ((R[k]*w*1.2 - y*(0.12+blow*0.75) - this.drift*u*0.006) % (w*1.2) + w*1.2) % (w*1.2);
            ctx.moveTo(x, y);
            ctx.lineTo(x - u * len * (0.12 + blow * 0.75), y + u * len);
          }
          ctx.stroke();
        },
      );
      // Spritzer am Boden
      ctx.strokeStyle = rgb(tone, 0.45 * rainOpacity);
      ctx.lineWidth = Math.max(1, u * 0.22);
      for (let i = 0; i < Math.round(18 * power); i++) {
        const phase = (clock / 600 + R[i + 440]) % 1;
        const x = R[i + 460] * w;
        const y = nearBase + u * (1 + R[i + 480] * 12);
        ctx.globalAlpha = 1 - phase;
        ctx.beginPath();
        ctx.ellipse(x, y, u * (0.4 + phase * 1.8), u * (0.15 + phase * 0.5), 0, 0, Math.PI * 2);
        ctx.stroke();
        if (phase < 0.55) {
          const lift = Math.sin(phase / 0.55 * Math.PI) * u * 0.7;
          ctx.beginPath();
          ctx.moveTo(x-u*phase,y-lift); ctx.lineTo(x-u*phase-u*0.25,y-lift-u*0.3);
          ctx.moveTo(x+u*phase,y-lift); ctx.lineTo(x+u*phase+u*0.25,y-lift-u*0.3);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
    const snowOpacity = smoothRange(0.025, 0.16, s.snow);
    if (snowOpacity > 0) {
      const power = 0.3 + clamp01(s.snow / 2) * 0.7;
      [[125, 0.25, 0.45, 0.045], [75, 0.45, 0.7, 0.07], [26, 0.85, 0.85, 0.1]].forEach(([count, size, alpha, speed], layer) => {
        ctx.fillStyle = `rgba(255,255,255,${alpha * snowOpacity})`;
        const n = Math.round(count * power);
        for (let i = 0; i < n; i++) {
          const k = (i * 7 + layer * 131) % 600;
          const y = ((R[(k + 211) % 600] + t * speed * (0.8 + R[(k + 97) % 600] * 0.4)) % 1) * h;
          const side = (((R[k] - t * blow * 0.12 * (1 + layer * 0.4)) % 1) + 1) % 1; // Wind treibt den Schnee seitwärts
          const x = side * w * 1.1 - w * 0.05 + Math.sin(t * 0.8 + k) * u * (1.5 + layer);
          ctx.beginPath();
          ctx.arc(x, y, u * size * (0.7 + R[(k + 50) % 600] * 0.6), 0, Math.PI * 2);
          ctx.fill();
          if (layer === 2 && i % 3 === 0) {
            ctx.strokeStyle = `rgba(243,251,255,${alpha * snowOpacity * 0.75})`;
            ctx.lineWidth = Math.max(0.6,u*0.12);
            const r = u * size * 1.7;
            ctx.beginPath();
            for(let arm=0;arm<3;arm++) {
              const a = t * 0.35 + i + arm * Math.PI / 3;
              ctx.moveTo(x-Math.cos(a)*r,y-Math.sin(a)*r);
              ctx.lineTo(x+Math.cos(a)*r,y+Math.sin(a)*r);
            }
            ctx.stroke();
          }
        }
      });
    }

    if (s.hail > 0.03) {
      ctx.fillStyle = `rgba(225,242,255,${0.9 * s.hail})`;
      ctx.strokeStyle = `rgba(130,170,210,${s.hail})`;
      ctx.lineWidth = Math.max(1, u * 0.12);
      for (let i = 0; i < 60; i++) {
        const phase = (R[i + 200] + t * (0.7 + R[i] * 0.4)) % 1;
        const x = ((R[i + 80] - t * blow * 0.08) % 1 + 1) % 1 * w;
        const y = phase < 0.8 ? phase / 0.8 * h * 0.85 : h * 0.85 - Math.sin((phase - 0.8) / 0.2 * Math.PI) * u * 6;
        ctx.beginPath(); ctx.arc(x, y, u * (0.35 + R[i + 30] * 0.45), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }

    // ---------- Nebel: verschluckt Berge und Wald, zieht in Schwaden über die Wiese ----------
    if (s.fog > 0.02) {
      const fogColor = mix([78, 84, 100], [208, 212, 218], day);
      // am Boden dicht, nach oben dünner: die Wolkendecke darüber bleibt erkennbar
      const veil = ctx.createLinearGradient(0, 0, 0, h);
      veil.addColorStop(0, rgb(fogColor, 0.22 * s.fog));
      veil.addColorStop((horizon * 0.55) / h, rgb(fogColor, 0.5 * s.fog));
      veil.addColorStop(horizon / h, rgb(fogColor, 0.88 * s.fog));
      veil.addColorStop(1, rgb(fogColor, 0.5 * s.fog));
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, w, h);
      // ungleichmässige, langsam ziehende Nebelschichten über dem ganzen Bild
      ctx.globalAlpha = 0.19 * s.fog;
      const tile = Math.max(w, u * 100) * 1.7;
      for (let x = -((this.drift * 0.0012 * u) % tile); x < w; x += tile) {
        ctx.drawImage(tinted(3), x, horizon * 0.57, tile + 1, h - horizon * 0.42);
      }
      ctx.globalAlpha = 1;
      // die Sonne scheint als heller Fleck durch
      if (elev > 0) {
        const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, u * 30);
        glow.addColorStop(0, `rgba(255,250,236,${0.5 * s.fog * day})`);
        glow.addColorStop(0.15, `rgba(255,250,236,${0.28 * s.fog * day})`);
        glow.addColorStop(1, 'rgba(255,250,236,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(sunX - u * 30, sunY - u * 30, u * 60, u * 60);
      }
      // Schwaden am Boden: weiche, flache Flecken ohne Kanten
      for (let i = 0; i < 7; i++) {
        const bw = u * (90 + R[i + 560] * 80);
        const span = w + bw;
        const cx = ((R[i + 570] * span + this.drift * 0.004 * u * (0.6 + R[i + 580])) % span) - bw / 2;
        ctx.save();
        ctx.translate(cx, horizon + u * (-6 + i * 4.5));
        ctx.scale(1, 0.14);
        const bank = ctx.createRadialGradient(0, 0, 0, 0, 0, bw / 2);
        bank.addColorStop(0, rgb(fogColor, 0.38 * s.fog));
        bank.addColorStop(1, rgb(fogColor, 0));
        ctx.fillStyle = bank;
        ctx.beginPath();
        ctx.arc(0, 0, bw / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Wetterleuchten: der Blitz erhellt kurz die ganze Szene
    if (flash > 0) {
      ctx.fillStyle = `rgba(214,226,255,${0.16 * flash})`;
      ctx.fillRect(0, 0, w, h);
    }

    // ---------- Bildwirkung: Randabdunklung, Lesehilfe für den Text, feines Korn ----------
    // Ändert sich nie, darum einmal je Grösse vorbereitet und als ein Bild aufgelegt
    const finishKey = `${w}x${h}`;
    if (this.finishKey !== finishKey) {
      this.finishKey = finishKey;
      this.finish ??= newCanvas(1, 1);
      this.finish.width = w;
      this.finish.height = h;
      const g = this.finish.getContext('2d');
      const vignette = g.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.35, w / 2, h * 0.45, Math.max(w, h) * 0.8);
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(1, 'rgba(0,0,0,0.18)');
      g.fillStyle = vignette;
      g.fillRect(0, 0, w, h);
      // Abdunklung hinter dem Text: läuft nach allen Seiten weich aus, ohne Kante
      const scrim = g.createRadialGradient(w * 0.1, horizon * 0.3, 0, w * 0.1, horizon * 0.3, Math.max(w * 0.8, horizon * 0.62));
      scrim.addColorStop(0, 'rgba(0,0,0,0.19)');
      scrim.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = scrim;
      g.fillRect(0, 0, w, h);
      // feines Korn, damit die Flächen nicht wie am Computer gezeichnet wirken
      g.globalAlpha = 0.03;
      g.fillStyle = this.grain;
      g.fillRect(0, 0, w, h);
    }
    ctx.drawImage(this.finish, 0, 0);

    // Texte: zeigen die Werte der aktuellen Stunde und wechseln nur beim Stundenwechsel.
    // (Laufend mitgerechnete Zwischenwerte änderten sich bis zu 30-mal pro Sekunde
    // und liessen die Zahlen flimmern.) Gezeichnet wird nur bei einer Änderung.
    const pad = u * 6;
    const hr = s.hour;
    const off = this.data.utcOffset ?? -new Date(hr.ms).getTimezoneOffset() * 60;
    const local = new Date(hr.ms + off * 1000);
    const lines = [
      place.name,
      `${WEEKDAYS[local.getUTCDay()]} ${String(local.getUTCHours()).padStart(2, '0')}:00`,
      `${Math.round(hr.temp)}°`,
      describeWeather(hr).map((x) => x.text),
      hr.precipKnown === false ? 'Niederschlagsmenge unbekannt' : `Niederschlag ${hr.precip.toFixed(1)} mm · Niederschlagsrisiko ${Math.round(hr.prob * 100)} %`,
      hr.wind === null || hr.wind === undefined
        ? 'Wind: keine Angabe'
        : `Wind ${Math.round(hr.wind)} km/h` + (hr.gust === null || hr.gust === undefined ? '' : ` · Böen ${Math.round(hr.gust)} km/h`),
      `Konfidenz ${hr.confLabel} · ${hr.n} Quellen`,
      primaryIcon(hr, sunElevation(hr.ms, place.lat, place.lon) < 0),
    ];
    const textKey = `${w}x${h}|${lines.join('|')}`;
    if (this.textKey !== textKey) {
      this.textKey = textKey;
      this.textLayer ??= newCanvas(1, 1);
      this.textLayer.width = w;
      this.textLayer.height = Math.ceil(pad + u * 86);
      paintText(this.textLayer.getContext('2d'), w, u, pad, lines);
    }
    ctx.drawImage(this.textLayer, 0, 0);

    this.drawTimeline(w, h, u, pad, main);
    this.drawIntroOutro(w, h, u, pad);
  }

  // Titelbild am Anfang, Zusammenfassung am Schluss
  drawIntroOutro(w, h, u, pad) {
    const { ctx } = this;
    const { place, summary, hours, sourceCount } = this.data;
    const p = this.progress;
    const off = this.data.utcOffset ?? -new Date(hours[0].ms).getTimezoneOffset() * 60;
    const span = (windows) => windows.length > 1
      ? `${windows.length} getrennte Phasen · ${windows.reduce((n, w) => n + w.hours.length, 0)} Std.`
      : formatWindows(windows, off);

    const intro = clamp01(1 - (p - INTRO * 0.6) / (INTRO * 0.4));
    if (p < INTRO && intro > 0) {
      ctx.fillStyle = `rgba(10,16,30,${0.88 * intro})`;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = intro;
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = `800 ${u * 10}px system-ui, sans-serif`;
      ctx.fillText(place.name, w / 2, h * 0.42, w - pad * 2);
      ctx.font = `500 ${u * 4.6}px system-ui, sans-serif`;
      const date = new Date(hours[0].ms + off * 1000).toLocaleDateString('de-CH', {
        weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
      });
      ctx.fillText(date, w / 2, h * 0.42 + u * 8, w - pad * 2);
      ctx.fillStyle = '#f2c27c';
      ctx.fillText(`Die nächsten ${hours.length} Stunden · ${sourceCount ?? '–'} Quellen`, w / 2, h * 0.42 + u * 15, w - pad * 2);
      ctx.globalAlpha = 1;
    }

    const outro = clamp01((p - OUTRO) / 0.03);
    if (outro > 0) {
      const lines = [
        ['Temperatur', `${Math.round(summary.lo)}° bis ${Math.round(summary.hi)}°`],
        ['Niederschlag', !summary.precipKnown ? 'Menge lückenhaft' : summary.wet ? `${summary.total.toFixed(1)} mm in ${summary.wet} Std.` : 'keiner erwartet'],
        ['Nass', summary.wet ? span(summary.wetWindows) : '–'],
        ['Wind', summary.maxGust === null ? 'keine Angabe' : `Böen bis ${Math.round(summary.maxGust)} km/h`],
      ];
      for (const event of summary.eventRows) lines.push([event.label, span(event.windows)]);
      lines.push(['Konfidenz', summary.confText]);
      const bw = Math.min(w - pad * 2, u * 88);
      const gap = Math.min(8.5, (h / u - 24) / Math.max(1, lines.length));
      const bh = u * (16 + lines.length * gap);
      const bx = (w - bw) / 2;
      const by = Math.max(pad, (h - bh) / 2);
      ctx.globalAlpha = outro;
      ctx.fillStyle = 'rgba(9,28,41,0.97)';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, u * 4);
      ctx.fill();
      ctx.fillStyle = '#f2c27c';
      ctx.textAlign = 'left';
      ctx.font = `700 ${u * 5.4}px system-ui, sans-serif`;
      ctx.fillText('Zusammenfassung', bx + u * 6, by + u * 10);
      lines.forEach(([label, value], i) => {
        const y = by + u * (19 + i * gap);
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.textAlign = 'left';
        ctx.font = `500 ${u * 3.5}px system-ui, sans-serif`;
        ctx.fillText(label, bx + u * 4, y, bw * 0.35);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'right';
        ctx.font = `700 ${u * 3.5}px system-ui, sans-serif`;
        ctx.fillText(value, bx + bw - u * 4, y, bw * 0.55);
      });
      ctx.globalAlpha = 1;
    }
  }

  // Zeitleiste: Tag/Nacht, Streuung der Quellen, Temperaturkurve, Niederschlag, Uhrzeiten
  drawTimeline(w, h, u, pad, main) {
    const { ctx } = this;
    const top = Math.floor(h - u * 46); // der Streifen, in dem die Zeitleiste liegt
    const key = `${w}x${h}|${this.dataVersion}`;
    if (this.lineKey !== key) {
      this.lineKey = key;
      this.lineLayer ??= newCanvas(1, 1);
      this.lineLayer.width = w;
      this.lineLayer.height = h - top;
      const g = this.lineLayer.getContext('2d');
      g.translate(0, -top);
      this.lineGeo = this.paintTimeline(g, w, h, u, pad);
    }
    ctx.drawImage(this.lineLayer, 0, top);

    // Abspielmarke mit Punkt auf der Kurve
    const { x0, x1, y0, y1, ys } = this.lineGeo;
    const px = lerp(x0, x1, main);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = Math.max(1.5, u * 0.4);
    ctx.beginPath();
    ctx.moveTo(px, y0 - u);
    ctx.lineTo(px, y1 + u);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(px, ys(this.stateAt(main).temp), u * 1.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fester Teil der Zeitleiste; gibt die Masse für die Abspielmarke zurück
  paintTimeline(ctx, w, h, u, pad) {
    const hrs = this.data.hours;
    const { place } = this.data;
    const x0 = pad;
    const x1 = w - pad;
    const y1 = h - pad * 0.9 - u * 5;
    const y0 = y1 - Math.min(h * 0.16, u * 22);
    const xs = (i) => (hrs.length > 1 ? lerp(x0, x1, i / (hrs.length - 1)) : (x0 + x1) / 2);
    const step = hrs.length > 1 ? (x1 - x0) / (hrs.length - 1) : 0;
    ctx.fillStyle = 'rgba(8,25,39,0.84)';
    ctx.beginPath();
    ctx.roundRect(x0 - u * 3, y0 - u * 7, x1 - x0 + u * 6, y1 - y0 + u * 16, u * 3);
    ctx.fill();

    // Nachtstunden abdunkeln
    ctx.fillStyle = 'rgba(0,0,10,0.35)';
    hrs.forEach((x, i) => {
      if (sunElevation(x.ms, place.lat, place.lon) >= 0) return;
      const a = Math.max(x0, xs(i) - step / 2);
      const b = Math.min(x1, xs(i) + step / 2);
      ctx.fillRect(a, y0 - u, b - a, y1 - y0 + u * 2);
    });

    const lo = Math.min(...hrs.map((x) => x.tMin ?? x.temp));
    const hi = Math.max(...hrs.map((x) => x.tMax ?? x.temp));
    const ys = (t) => (hi - lo < 0.5 ? (y0 + y1) / 2 : lerp(y1 - u * 2, y0 + u * 2, (t - lo) / (hi - lo)));

    // Niederschlag
    const barW = Math.max(2, step * 0.55);
    hrs.forEach((x, i) => {
      if (!hasPrecip(x)) return;
      const bh = clamp01(x.precip / 4) * (y1 - y0) * 0.9 + u;
      ctx.fillStyle = `rgba(110,180,255,${0.35 + 0.5 * clamp01(x.prob)})`;
      const left = Math.max(x0, xs(i) - barW / 2);
      ctx.fillRect(left, y1 - bh, Math.min(x1, xs(i) + barW / 2) - left, bh);
    });

    // Streuung der Quellen (kälteste bis wärmste)
    ctx.fillStyle = 'rgba(255,179,71,0.22)';
    ctx.beginPath();
    hrs.forEach((x, i) => (i ? ctx.lineTo(xs(i), ys(x.tMax ?? x.temp)) : ctx.moveTo(xs(i), ys(x.tMax ?? x.temp))));
    for (let i = hrs.length - 1; i >= 0; i--) ctx.lineTo(xs(i), ys(hrs[i].tMin ?? hrs[i].temp));
    ctx.fill();

    ctx.strokeStyle = '#f2c27c';
    ctx.lineWidth = Math.max(2, u * 0.7);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    hrs.forEach((x, i) => (i ? ctx.lineTo(xs(i), ys(x.temp)) : ctx.moveTo(xs(i), ys(x.temp))));
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `500 ${u * 3.2}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(`Temperatur mit Streuung der Quellen`, x0, y0 - u * 2.2, (x1 - x0) * 0.62);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(140,195,255,0.95)';
    ctx.fillText('Niederschlag', x1, y0 - u * 2.2);

    // Uhrzeiten
    const off = this.data.utcOffset ?? -new Date(hrs[0].ms).getTimezoneOffset() * 60;
    const wide = w / u > 110;
    const every = hrs.length > 30 ? (wide ? 3 : 6) : wide ? 2 : 3;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.textAlign = 'center';
    ctx.font = `500 ${u * 2.9}px system-ui, sans-serif`;
    hrs.forEach((x, i) => {
      const local = new Date(x.ms + off * 1000);
      const hour = local.getUTCHours();
      if (hour === 0 && i > 0) {
        // Tageswechsel: Trennlinie mit Wochentag
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(xs(i) - u * 0.12, y0 - u, u * 0.24, y1 - y0 + u * 2);
        ctx.textAlign = 'left';
        ctx.fillText(WEEKDAYS[local.getUTCDay()], xs(i) + u * 1, y0 + u * 2.2);
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
      }
      if (hour % every) return;
      ctx.fillText(String(hour).padStart(2, '0'), xs(i), y1 + u * 5);
      ctx.fillRect(xs(i) - u * 0.1, y1 + u * 0.6, u * 0.2, u * 1.2);
    });

    return { x0, x1, y0, y1, ys };
  }
}

// Zeichnet die Textzeilen. Ziffern bekommen alle dieselbe Breite, damit der Text
// daneben nicht hin- und herrückt, wenn sich eine Zahl ändert.
function paintText(g, w, u, pad, [place, time, temp, kind, rain, wind, conf, icon]) {
  const row = (text, x, y, { right = false, max = Infinity, fixed = true } = {}) => {
    const cell = Math.max(...'0123456789'.split('').map((d) => g.measureText(d).width));
    const parts = (fixed ? text.split(/(\d)/).filter(Boolean) : [text]).map((t) => ({ t, wd: /^\d$/.test(t) ? cell : g.measureText(t).width }));
    const total = parts.reduce((sum, p) => sum + p.wd, 0);
    const squeeze = Math.min(1, max / total); // zu lange Zeilen leicht stauchen
    g.save();
    g.translate(right ? x - total * squeeze : x, y);
    g.scale(squeeze, 1);
    g.textAlign = 'center';
    g.shadowColor = 'rgba(3,14,24,0.83)';
    g.shadowBlur = u * 0.48;
    g.shadowOffsetY = u * 0.27;
    let cx = 0;
    for (const p of parts) {
      g.fillText(p.t, cx + p.wd / 2, 0);
      cx += p.wd;
    }
    g.restore();
  };
  g.textBaseline = 'alphabetic';
  const box = (x, y, width, height, radius, fill, stroke = 'rgba(225,240,248,0.16)') => {
    g.fillStyle = fill; g.strokeStyle = stroke; g.lineWidth = Math.max(1, u * 0.18);
    g.beginPath(); g.roundRect(x,y,width,height,radius); g.fill(); g.stroke();
  };
  const usable = w - pad * 2;
  const wide = w / u > 115;
  // Ruhiger Verlauf statt Textschatten über dem gesamten Landschaftsbild.
  const panel = g.createLinearGradient(0,0,0,pad + u * 43);
  panel.addColorStop(0,'rgba(8,25,39,0.56)');
  panel.addColorStop(0.73,'rgba(8,25,39,0.26)');
  panel.addColorStop(1,'rgba(8,25,39,0)');
  g.fillStyle = panel; g.fillRect(0,0,w,pad + u * 43);
  g.fillStyle = '#d7e7ed';
  g.font = `600 ${u * 3.8}px system-ui, sans-serif`;
  row(place, pad, pad + u * 3, { max: usable - u * 29 });
  g.font = `600 ${u * 3.8}px system-ui, sans-serif`;
  row(time, w - pad, pad + u * 3, { right: true });
  g.fillStyle = '#fff';
  g.font = `500 ${u * 19}px system-ui, sans-serif`;
  row(temp, pad - u * 0.8, pad + u * 22, { fixed: false });
  paintWeatherIcon(g, icon, wide ? pad + u * 34 : w - pad - u * 17, pad + u * 7, u * 16);
  g.font = `600 ${u * 4.7}px system-ui, sans-serif`;
  row(kind[0], pad, pad + u * 30, { max: wide ? w * 0.5 - pad : usable });
  let y = pad + u * 34;
  // Zusätzliche Ereignisse umbrechen, ohne Text zu übermalen oder abzuschneiden.
  let x = pad;
  g.font = `600 ${u * 3.2}px system-ui, sans-serif`;
  for (const label of kind.slice(1)) {
    const width = Math.min(usable, g.measureText(label).width + u * 4);
    if (x > pad && x + width > w - pad) { x = pad; y += u * 6.5; }
    box(x,y,width,u * 5.4,u * 2.7,'rgba(17,40,55,0.88)');
    g.fillStyle = /Frost|Glatteis|Gefrier/.test(label) ? '#bcecf5' : '#f7cf92';
    row(label,x + u * 2,y + u * 3.7,{max:width-u*4,fixed:false});
    x += width + u;
  }
  if (kind.length > 1) y += u * 7;
  const mx = wide ? w * 0.55 : pad;
  const my = wide ? pad + u * 10 : y;
  const mw = w - pad - mx;
  box(mx,my,mw,u * 17.5,u * 2.8,'rgba(10,29,43,0.8)');
  g.fillStyle = '#e2edf1';
  g.font = `500 ${u * 3.2}px system-ui, sans-serif`;
  row(rain.replace('Niederschlagsrisiko', 'Risiko'),mx + u * 3,my + u * 4.6,{max:mw-u*6});
  row(wind,mx + u * 3,my + u * 9.6,{max:mw-u*6});
  g.fillStyle = '#b5cedb';
  row(conf,mx + u * 3,my + u * 14.6,{max:mw-u*6});

}

// Kennzahlen für die Zusammenfassung am Schluss
export function summarize(hours) {
  const wetHours = hours.filter(hasPrecip);
  const gusts = hours.map((x) => x.gust ?? x.wind).filter((v) => v !== null && v !== undefined);
  const count = (label) => hours.filter((x) => x.confLabel === label).length;
  const [hoch, mittel, tief] = [count('hoch'), count('mittel'), count('tief')];
  const top = Math.max(hoch, mittel, tief);
  const main = top === hoch ? 'hoch' : top === mittel ? 'mittel' : 'tief';
  return {
    lo: Math.min(...hours.map((x) => x.temp)),
    hi: Math.max(...hours.map((x) => x.temp)),
    total: wetHours.reduce((sum, x) => sum + x.precip, 0),
    wet: wetHours.length,
    precipKnown: hours.every((h) => h.precipKnown !== false),
    wetWindows: eventWindows(hours, hasPrecip),
    eventRows: [
      ['Schnee', (h) => (h.precipType ?? h.kind) === 'snow'],
      ['Schneeregen', (h) => (h.precipType ?? h.kind) === 'sleet'],
      ['Eisregen möglich', (h) => eventsOf(h).freezingRain],
      ['Glatteis möglich', (h) => eventsOf(h).iceRisk || eventsOf(h).freezingRain],
      ['Frost', (h) => eventsOf(h).frost],
      ['Frost möglich', (h) => eventsOf(h).frostPossible],
      ['Gewitter möglich', (h) => eventsOf(h).thunder],
      ['Hagel möglich', (h) => eventsOf(h).hail],
      ['Nebel', (h) => eventsOf(h).fog],
    ].map(([label, predicate]) => ({ label, windows: eventWindows(hours, predicate) })).filter((e) => e.windows.length),
    maxGust: gusts.length ? Math.max(...gusts) : null,
    confText: `meist ${main} (${top}/${hours.length} Std.)`,
  };
}
