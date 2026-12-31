// Paint mixing (Kubelka-Munk style, per channel), shared by the game and tools/select.js.
// s is tinting strength: how much one drop counts in a mix.
const PIG = {
  W: { name: 'White', hex: '#F7F4EA', s: 8 },
  IV: { name: 'Ivory', hex: '#EBDDBB', s: 7 },
  L: { name: 'Lemon', hex: '#F2D83B', s: 1 },
  CY: { name: 'Cadmium', hex: '#F0B429', s: 1 },
  O: { name: 'Ochre', hex: '#D9A441', s: 1 },
  RS: { name: 'Sienna', hex: '#BC7A32', s: 1 },
  V: { name: 'Vermilion', hex: '#D9432F', s: 1 },
  SC: { name: 'Scarlet', hex: '#D83538', s: 1 },
  R: { name: 'Crimson', hex: '#A61E3C', s: 1 },
  RM: { name: 'Madder', hex: '#B8345A', s: 1 },
  U: { name: 'Umber', hex: '#5A3E28', s: 1 },
  BS: { name: 'Russet', hex: '#7A4426', s: 1 },
  G: { name: 'Viridian', hex: '#1F7A63', s: 1 },
  SG: { name: 'Sap Green', hex: '#3E7F3A', s: 1 },
  C: { name: 'Cobalt', hex: '#2B4FB8', s: 1 },
  CE: { name: 'Cerulean', hex: '#2D6CB6', s: 1 },
  K: { name: 'Black', hex: '#1C1B1F', s: 0.5 },
  IN: { name: 'Indigo', hex: '#2B3440', s: 0.6 },
};
// Each painting's five pigments are joined on the palette by these look-alikes: close, but noticeably off.
const SIBLING = { W: 'IV', L: 'CY', O: 'RS', V: 'SC', R: 'RM', U: 'BS', G: 'SG', C: 'CE', K: 'IN' };
function hexToRgb(h) { return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255); }
function rgbToHex(c) { return '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase(); }
function mixRecipe(rec) {
  let tot = 0; const ks = [0, 0, 0];
  for (const k in rec) {
    const n = rec[k]; if (!n) continue;
    const p = PIG[k], rgb = hexToRgb(p.hex), w = n * p.s; tot += w;
    for (let i = 0; i < 3; i++) { const r = Math.max(0.02, rgb[i]); ks[i] += w * (1 - r) * (1 - r) / (2 * r); }
  }
  if (!tot) return null;
  return rgbToHex(ks.map(v => { const a = v / tot; return 1 + a - Math.sqrt(a * a + 2 * a); }));
}
function labRgb(rgb) {
  let [r, g, b] = rgb.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047, y = r * 0.2126 + g * 0.7152 + b * 0.0722, z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function lab(hex) { return labRgb(hexToRgb(hex)); }
function deltaE(a, b) { const A = lab(a), B = lab(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); }
// The score for a colour difference (Lab distance). Close matches are judged as before: 95% at a distance of 2.5 and
// 90% at 5. Past that the score falls away faster, to 75% at 10, 50% at 16 and nothing at 32, so a colour that is
// plainly a different colour cannot pass even the easiest mark.
const SCORE_CURVE = [[0, 100], [5, 90], [10, 75], [16, 50], [32, 0]];
function scoreFor(dE) {
  for (let n = 1; n < SCORE_CURVE.length; n++) {
    const a = SCORE_CURVE[n - 1], b = SCORE_CURVE[n];
    if (dE <= b[0]) return a[1] + (b[1] - a[1]) * (dE - a[0]) / (b[0] - a[0]);
  }
  return 0;
}
// slack: how close the palette's pigments can come to colour b at best. A difference that small cannot be seen and
// cannot be improved on, so it is not counted against the player.
function matchPct(a, b, slack) { return Math.max(0, Math.round(scoreFor(Math.max(0, deltaE(a, b) - (slack || 0))))); }
if (typeof module !== 'undefined') module.exports = { PIG, SIBLING, hexToRgb, rgbToHex, mixRecipe, deltaE, matchPct, scoreFor, lab, labRgb };
