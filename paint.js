// Wet paint on a grid. Each cell holds an amount of every pigment on the palette.
//
// How it behaves:
// - Drops land as flat-topped pools with a wobbly outline. A drop landing on paint lies on top of it: the paint
//   underneath is buried, unmixed, and the new colour shows pure. A finger passing through works the buried paint
//   up into the paint above it.
// - A finger slides deep paint along with it. Thin paint is held by the canvas and drops behind, so paint dragged
//   out of a pool is left as a stroke that thins and breaks up, not carried off as a lump. Paint is never created
//   or lost by stirring.
// - The finger works in lanes, like bristles: neighbouring lanes carry paint slightly different distances,
//   which pulls colours into streaks before they blend, and leaves fine grooves in the surface.
// - That is a quick stroke. A slow stroke does the opposite: it blends the paint and levels it, and the marks it
//   leaves are broad and shallow.
// - The finger holds a little paint. It loads up in thick paint and lays it down on thin or bare canvas. What is
//   still on it when it lifts stays on it for the next touch, as on a real finger.
// - The picture is lit from the top left, so pools, ridges and grooves show. createPaintView draws it on the
//   graphics chip at the screen's own sharpness; render() is the plain drawing used where that is not on offer.
//
// Needs PIG, hexToRgb, labRgb from mix.js.
var PAINT_LIB = (typeof module !== 'undefined' && module.exports) ? require('./mix.js') : { PIG: PIG, hexToRgb: hexToRgb, labRgb: labRgb };

function createPaint(W, H, keys) {
  const L = PAINT_LIB, N = keys.length, size = W * H;
  const FILM = 0.12;        // thickness of paint that stays stuck to the canvas when the rest slides away
  const BLEND = 0.1;        // share of paint that neighbouring cells trade under the finger, per pass. Low, so colours
                            // stay marbled for a few strokes and you watch them fuse
  const LOAD = 0.1;         // how quickly the finger picks paint up from a pool
  const UNLOAD = 0.16;      // how quickly it lays paint down on thinner ground
  const DEEP = 0.5;         // paint this deep slides freely with the finger. Thinner paint is held by the canvas, the
                            // more so the thinner it is, so paint dragged out of a pool is left behind as a smear
                            // instead of riding along to wherever the finger stops
  const SWAP = 0.14;        // how quickly the finger's paint and the paint under it trade colour
  const GROOVE = 4.2;       // width of one of the finger's grooves, in cells. Narrower than about 4 and a slanted
                            // stroke's grooves break into steps, because the grid cannot hold them
  const COAT = 0.08;        // paint this deep hides whatever is buried under it
  const SWELL = 6;          // how far in from its edge a pool of paint rounds over, in cells
  const REACH = SWELL + 3;  // a change to one cell alters the drawing of the cells this far around it
  const DIG = 0.3;          // how quickly a passing finger works buried paint up into the paint on top

  const a = new Float32Array(size * N);     // a[(y * W + x) * N + i] = amount of pigment i in that cell
  const under = new Float32Array(size * N); // paint buried under a later drop, laid out the same way. It stays put
                                            // until a finger digs it up
  const mob = new Float32Array(size * N);   // scratch: the part of each cell that is free to slide
  const inc = new Float32Array(size * N);   // scratch: paint arriving in each cell
  const tex = new Float32Array(size);       // fine grooves left by the finger, -0.5 to 0.5
  const fw = new Float32Array(size);        // scratch: how strongly the finger presses on each cell
  const thick = new Float32Array(size);     // scratch: total paint in each cell
  const hgt = new Float32Array(size), alp = new Float32Array(size), raw = new Float32Array(size), mid = new Float32Array(size);
  const held = new Float32Array(N);         // paint on the finger
  const str = keys.map(k => L.PIG[k].s);
  const ks = keys.map(k => L.hexToRgb(L.PIG[k].hex).map(r => { r = Math.max(0.02, r); return (1 - r) * (1 - r) / (2 * r); }));
  const rgb = [0, 0, 0];
  const vis = new Float32Array(N);          // scratch: the paint that shows at a cell
  const act = [];                           // the pigments in play; every loop over a cell visits only these
  const sumIn = new Float64Array(N), sumOut = new Float64Array(N), keep = new Float64Array(N), change = new Float64Array(N);   // scratch
  const noiseTable = new Float32Array(256);
  for (let i = 0; i < 256; i++) noiseTable[i] = Math.random();
  // Smooth random profile, 0 to 1, used for the lanes across a finger.
  function noise(u) {
    const i = Math.floor(u), t = u - i, s = t * t * (3 - 2 * t);
    return noiseTable[i & 255] * (1 - s) + noiseTable[(i + 1) & 255] * s;
  }
  const smooth = (e0, e1, v) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

  // Colour of a cell (or of any pigment amounts) into rgb[]. Returns false when there is no paint.
  function colourAt(arr, o) {
    let tot = 0, k0 = 0, k1 = 0, k2 = 0;
    for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const w = arr[o + i] * str[i]; if (w > 0) { tot += w; k0 += w * ks[i][0]; k1 += w * ks[i][1]; k2 += w * ks[i][2]; } }
    if (tot < 1e-6) return false;
    k0 /= tot; k1 /= tot; k2 /= tot;
    rgb[0] = 1 + k0 - Math.sqrt(k0 * k0 + 2 * k0); rgb[1] = 1 + k1 - Math.sqrt(k1 * k1 + 2 * k1); rgb[2] = 1 + k2 - Math.sqrt(k2 * k2 + 2 * k2);
    return true;
  }

  // The paint showing at a cell, into vis[]: the paint on top, and what lies buried under it where the top coat is
  // thin. Returns the depth of all the paint there.
  function showing(o) {
    let ha = 0, hu = 0;
    for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { ha += a[o + i]; hu += under[o + i]; }
    const show = hu > 0 ? 1 - smooth(0, COAT, ha) : 0;
    for (let q = 0, i = act[0]; q < act.length; i = act[++q]) vis[i] = a[o + i] + show * under[o + i];
    return ha + hu;
  }

  // The outline of a drop in the direction th, as a share of its radius: two or three waves of the shape's own
  // frequencies and strengths, a stretch along one direction, and the tongues thrown out where it burst.
  function outline(shape, th) {
    const amp = shape.amp == null ? 1 : shape.amp;
    const f1 = shape.f1 || 3, f2 = shape.f2 || 5, a1 = shape.a1 == null ? 0.15 : shape.a1, a2 = shape.a2 == null ? 0.09 : shape.a2, a3 = shape.a3 == null ? 0.05 : shape.a3;
    const spikes = shape.spikes || [];
    let burst = 0;
    for (let k = 0; k < spikes.length; k++) { let d = th - spikes[k].th; d -= 6.2832 * Math.round(d / 6.2832); burst += spikes[k].len * Math.exp(-d * d / (spikes[k].w * spikes[k].w)); }
    return (1 + (shape.stretch || 0) * Math.cos(2 * (th - (shape.turn || 0)))) * (1 + amp * (a1 * Math.sin(f1 * th + shape.p1) + a2 * Math.sin(f2 * th + shape.p2) + a3 * Math.sin(9 * th + (shape.p3 || 0)))) * (1 + amp * burst);
  }

  // Add one splat of pigment i. shape = { p1, p2, p3, amp } sets the wobble of its outline; amp 0 gives a round droplet.
  // Paint of other colours already there is buried as the new paint comes down on it, a full coat burying all of it,
  // so the splat shows as its own colour and covers what it lands on.
  function splat(i, cx, cy, R, volume, shape) {
    const reach = R * (shape.spikes && shape.spikes.length ? 2.2 : 1.5);
    const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(W - 1, Math.ceil(cx + reach));
    const y0 = Math.max(0, Math.floor(cy - reach)), y1 = Math.min(H - 1, Math.ceil(cy + reach));
    const rim = shape.rim == null ? 0.7 : shape.rim;
    // Relief: how far the pool domes toward its middle, and a few slow waves that leave it lumpy, so no two
    // pools catch the light alike.
    const dome = shape.dome || 0, bumps = shape.bumps || [];
    if (act.indexOf(i) < 0) act.push(i);
    let sum = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy;
        const q = Math.hypot(dx, dy) / (R * outline(shape, Math.atan2(dy, dx)));
        let w = smooth(1, rim, q);
        if (w <= 0) continue;
        if (dome) w *= 1 - dome * Math.min(1, (dx * dx + dy * dy) / (R * R));   // measured in the round, so the outline's waves don't crease the dome
        for (let b = 0; b < bumps.length; b++) w *= 1 + bumps[b].amp * Math.sin(bumps[b].kx * dx + bumps[b].ky * dy + bumps[b].ph);
        if (pass === 0) { sum += w; continue; }
        const o = (y * W + x) * N, v = volume * w / sum, t = Math.min(1, v / COAT);
        for (let q = 0, j = act[0]; q < act.length; j = act[++q]) if (j !== i && a[o + j] > 0) { const m = a[o + j] * t; a[o + j] -= m; under[o + j] += m; }
        a[o + i] += v;
      }
      if (!sum) return;
    }
  }

  // Drag a finger from (x0, y0) to (x1, y1). R is its radius in cells; seed fixes the lanes for one stroke.
  // soft runs from 0 (a quick stroke: lanes, streaks and grooves) to 1 (a slow one: paint blends and levels, with broad shallow marks).
  // Returns false, and does nothing, when the move is too short to matter yet.
  function stir(x0, y0, x1, y1, R, seed, soft) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    if (len < 1.5) return false;
    // Short steps, so a stroke is one even sweep and not a row of overlapping prints. `pace` keeps blending, loading
    // and levelling the same per distance travelled, however short the steps are.
    const steps = Math.max(1, Math.ceil(len / (R * 0.2))), pace = Math.min(1, len / steps / (R * 0.27));
    for (let s = 1; s <= steps; s++) stamp(x0 + dx * s / steps, y0 + dy * s / steps, dx / steps, dy / steps, R, seed || 0, soft || 0, pace);
    return true;
  }

  function stamp(cx, cy, mx, my, R, seed, soft, pace) {
    const bx0 = Math.max(0, Math.floor(cx - R)), bx1 = Math.min(W - 1, Math.ceil(cx + R));
    const by0 = Math.max(0, Math.floor(cy - R)), by1 = Math.min(H - 1, Math.ceil(cy + R));
    if (bx0 > bx1 || by0 > by1) return;
    const ml = Math.hypot(mx, my), ux = mx / ml, uy = my / ml;
    const m = Math.ceil(ml * 1.3) + 2;
    const rx0 = Math.max(0, bx0 - m), rx1 = Math.min(W - 1, bx1 + m), ry0 = Math.max(0, by0 - m), ry1 = Math.min(H - 1, by1 + m);

    // 0. Dig. Buried paint under the finger comes up into the paint on top, more in some lanes than in others, so
    // the colour beneath arrives as streaks and every stroke brings up a little more.
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const ddx = x - cx, ddy = y - cy, d2 = (ddx * ddx + ddy * ddy) / (R * R);
      if (d2 >= 1) continue;
      const o = (y * W + x) * N, lane = noise((-ddx * uy + ddy * ux) / 4 + seed * 3.1);
      const t = Math.min(1, DIG * pace * Math.min(1, (1 - d2) * (1 - d2) * 3) * (0.2 + 2.4 * lane * lane));
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const v = under[o + i] * t; if (v > 0) { under[o + i] -= v; a[o + i] += v; } }
    }

    // 1. Carry. Paint above the stuck film slides along the finger's path; each lane slides a little differently.
    for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
      const o = (y * W + x) * N;
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[o + i];
      const free = h > FILM ? 1 - FILM / h : 0;
      thick[y * W + x] = h;
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) mob[o + i] = a[o + i] * free;
    }
    sumIn.fill(0); sumOut.fill(0);
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const c = y * W + x, ddx = x - cx, ddy = y - cy, d2 = (ddx * ddx + ddy * ddy) / (R * R);
      if (d2 >= 1) { fw[c] = 0; continue; }
      const f = (1 - d2) * (1 - d2), across = -ddx * uy + ddy * ux;
      fw[c] = f;
      const g0 = f * ((0.62 + 0.6 * noise(across / 5 + seed)) * (1 - 0.45 * soft) + 0.92 * 0.45 * soft);   // lanes stay, a little gentler, in a smooth stroke
      // How far the paint really follows depends on how much of it is coming: look back along the stroke to the paint
      // about to arrive here. Deep paint rides along; a thin layer is held by the canvas and drops behind.
      // The depth there is read between cells, so paint in neighbouring cells follows by nearly the same amount and
      // a slanted stroke leaves no rungs across its lanes.
      const px = Math.min(rx1, Math.max(rx0, x - mx * g0)), py = Math.min(ry1, Math.max(ry0, y - my * g0));
      const qx = Math.min(rx1 - 1, Math.floor(px)), qy = Math.min(ry1 - 1, Math.floor(py)), tx = px - qx, ty = py - qy, qc = qy * W + qx;
      const ahead = rx1 > rx0 && ry1 > ry0
        ? (thick[qc] * (1 - tx) + thick[qc + 1] * tx) * (1 - ty) + (thick[qc + W] * (1 - tx) + thick[qc + W + 1] * tx) * ty
        : thick[Math.round(py) * W + Math.round(px)];
      const g = g0 * smooth(0.04, DEEP, ahead);
      const sx = x - mx * g, sy = y - my * g, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      const o = c * N, inX = ix >= 0 && ix < W, inX1 = ix + 1 >= 0 && ix + 1 < W;
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) {
        let v = 0;
        if (iy >= 0 && iy < H) {
          if (inX) v += mob[(iy * W + ix) * N + i] * (1 - fx) * (1 - fy);
          if (inX1) v += mob[(iy * W + ix + 1) * N + i] * fx * (1 - fy);
        }
        if (iy + 1 >= 0 && iy + 1 < H) {
          if (inX) v += mob[((iy + 1) * W + ix) * N + i] * (1 - fx) * fy;
          if (inX1) v += mob[((iy + 1) * W + ix + 1) * N + i] * fx * fy;
        }
        inc[o + i] = v; sumIn[i] += v; sumOut[i] += mob[o + i];
      }
      // grooves along the stroke: fine and deep from a quick finger, broad and shallow from a slow one, so smoothed
      // paint still carries soft marks for the light to catch
      tex[c] += ((noise(across / (GROOVE * (1 + 0.8 * soft)) + seed * 7.3) - 0.5) * (1 - 0.62 * soft) - tex[c]) * f * 0.7 * pace;
    }
    // What arrives is scaled to equal what left, pigment by pigment, so the amounts on the canvas never drift.
    for (let i = 0; i < N; i++) keep[i] = sumIn[i] > 1e-9 ? Math.min(2.5, sumOut[i] / sumIn[i]) : 0;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const c = y * W + x;
      if (!fw[c]) continue;
      const o = c * N;
      let h = 0;
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const v = Math.max(0, a[o + i] - mob[o + i] + inc[o + i] * keep[i]); a[o + i] = v; h += v; }
      thick[c] = h;
    }

    // 2. The finger's own paint: it loads from pools, unloads onto thinner ground, and trades colour with what it touches.
    const area = 0.5 * Math.PI * R * R;
    let heldAll = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) heldAll += held[i];
    const onFinger = heldAll / area;
    change.fill(0);
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const c = y * W + x, f = fw[c];
      if (!f) continue;
      const o = c * N; let h = thick[c];
      if (onFinger > h) {
        const v = UNLOAD * pace * Math.min(1, f * 3) * (onFinger - h);   // the whole pad of the finger lays paint, not only its middle
        for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const t = v * held[i] / heldAll; a[o + i] += t; change[i] -= t; }
        h += v;
      } else if (h > FILM) {
        const v = LOAD * pace * f * Math.min(h - onFinger, h - FILM);
        for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const t = v * a[o + i] / h; a[o + i] -= t; change[i] += t; }
        h -= v;
      }
      const v2 = SWAP * pace * f * Math.min(h, onFinger);
      if (v2 > 0) for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const out = v2 * a[o + i] / h, back = v2 * held[i] / heldAll; a[o + i] += back - out; change[i] += out - back; }
      thick[c] = h;
    }
    for (let q = 0, i = act[0]; q < act.length; i = act[++q]) held[i] = Math.max(0, held[i] + change[i]);

    // 3. Level. Under a slow finger, thick paint flows into thinner paint beside it, down to the stuck film.
    if (soft > 0.05) {
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
        const c = y * W + x, f = fw[c];
        if (!f) continue;
        for (let dir = 0; dir < 2; dir++) {
          const c2 = dir ? c + W : c + 1;
          if (dir ? y + 1 > by1 : x + 1 > bx1) continue;
          const h1 = thick[c], h2 = thick[c2];
          if (h1 <= FILM || h2 <= FILM) continue;
          const from = h1 > h2 ? c : c2, to = h1 > h2 ? c2 : c, hf = Math.max(h1, h2);
          const v = Math.min(0.22 * pace * soft * Math.min(f, fw[c2]) * Math.abs(h1 - h2), hf - FILM);
          if (v <= 0) continue;
          for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const t = v * a[from * N + i] / hf; a[from * N + i] -= t; a[to * N + i] += t; }
          thick[from] -= v; thick[to] += v;
        }
      }
    }

    // 4. Blend. Neighbouring cells under the finger trade equal amounts of paint, so colours merge but thickness stays.
    for (let pass = 0; pass < 2; pass++) {
      const gap = pass ? 2 : 1, rate = (pass ? BLEND * 0.5 : BLEND) * (1 + 0.3 * soft) * pace;
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
        const c = y * W + x, f = fw[c], h1 = thick[c];
        if (!f || h1 <= 0) continue;
        for (let dir = 0; dir < 2; dir++) {
          const c2 = dir ? c + gap * W : c + gap;
          if (dir ? y + gap > by1 : x + gap > bx1) continue;
          const h2 = thick[c2], v = rate * Math.min(f, fw[c2]) * Math.min(h1, h2);
          if (v <= 0) continue;
          const o = c * N, o2 = c2 * N;
          for (let q = 0, i = act[0]; q < act.length; i = act[++q]) { const d = v * (a[o2 + i] / h2 - a[o + i] / h1); a[o + i] += d; a[o2 + i] -= d; }
        }
      }
    }
  }

  // Wipe the finger at (cx, cy): whatever paint it is carrying is laid down there. Used before gathering the paint.
  function lift(cx, cy, R) {
    let all = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) all += held[i];
    if (all <= 0) return;
    cx = Math.min(W - 1, Math.max(0, cx)); cy = Math.min(H - 1, Math.max(0, cy));
    const bx0 = Math.max(0, Math.floor(cx - R)), bx1 = Math.min(W - 1, Math.ceil(cx + R));
    const by0 = Math.max(0, Math.floor(cy - R)), by1 = Math.min(H - 1, Math.ceil(cy + R));
    const weight = (x, y) => { const d2 = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (R * R); return d2 >= 1 ? 0 : (1 - d2) * (1 - d2); };
    let sum = 0;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) sum += weight(x, y);
    if (sum > 0) for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const f = weight(x, y) / sum, o = (y * W + x) * N;
      if (f) for (let q = 0, i = act[0]; q < act.length; i = act[++q]) a[o + i] += held[i] * f;
    }
    held.fill(0);
  }

  // Gather: pull all the paint back into one pool in the middle. Every bit of paint keeps its direction from the
  // centre and its place in the queue outward, so streaks stay streaks; the pool is only tidier, not better mixed.
  // gatherStart plans the move, gatherStep(t) shows it part-way (t from 0 to 1), gatherEnd settles it.
  let plan = null;
  function gatherStart(maxRadius) {
    lift(W / 2, H / 2, Math.max(4, maxRadius / 3));
    const cx = W / 2, cy = H / 2, cells = [];
    let volume = 0;
    for (let c = 0; c < size; c++) {
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[c * N + i] + under[c * N + i];
      if (h > 1e-4) { cells.push({ c: c, h: h, d: Math.hypot((c % W) - cx, ((c / W) | 0) - cy) }); volume += h; }
    }
    if (!cells.length) { plan = null; return false; }
    cells.sort((p, q) => p.d - q.d);
    const radius = Math.min(maxRadius, Math.sqrt(volume / (Math.PI * 0.9)));   // a pool a little shallower than one fresh drop
    const p1 = Math.random() * 6.28, p2 = Math.random() * 6.28;
    const idx = new Int32Array(cells.length), tx = new Float32Array(cells.length), ty = new Float32Array(cells.length);
    let before = 0;
    cells.forEach((cell, n) => {
      const x = cell.c % W, y = (cell.c / W) | 0, th = Math.atan2(y - cy, x - cx);
      const out = radius * Math.sqrt((before + cell.h / 2) / volume) * (1 + 0.07 * Math.sin(3 * th + p1) + 0.05 * Math.sin(5 * th + p2));
      before += cell.h;
      idx[n] = cell.c; tx[n] = cx + Math.cos(th) * out; ty[n] = cy + Math.sin(th) * out;
    });
    plan = { from: a.slice(), below: under.slice(), idx: idx, tx: tx, ty: ty };
    tex.fill(0);
    return true;
  }
  function gatherStep(t) {
    if (!plan) return;
    const from = plan.from, below = plan.below;
    a.fill(0); under.fill(0);
    for (let n = 0; n < plan.idx.length; n++) {
      const c = plan.idx[n], x0 = c % W, y0 = (c / W) | 0;
      const x = Math.min(W - 1.001, Math.max(0, x0 + (plan.tx[n] - x0) * t)), y = Math.min(H - 1.001, Math.max(0, y0 + (plan.ty[n] - y0) * t));
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, o = (iy * W + ix) * N, s = c * N;
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) {
        const v = from[s + i], b = below[s + i];
        if (v) {
          a[o + i] += v * (1 - fx) * (1 - fy); a[o + N + i] += v * fx * (1 - fy);
          a[o + W * N + i] += v * (1 - fx) * fy; a[o + W * N + N + i] += v * fx * fy;
        }
        if (b) {
          under[o + i] += b * (1 - fx) * (1 - fy); under[o + N + i] += b * fx * (1 - fy);
          under[o + W * N + i] += b * (1 - fx) * fy; under[o + W * N + N + i] += b * fx * fy;
        }
      }
    }
  }
  function gatherEnd() {
    if (!plan) return;
    gatherStep(1);
    // Two light passes even out the surface where the move left it lumpy.
    for (let pass = 0; pass < 4; pass++) {
      const to = pass & 1 ? under : a;
      inc.set(to);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const o = (y * W + x) * N;
        for (let q = 0, i = act[0]; q < act.length; i = act[++q]) {
          to[o + i] = (inc[o + i] * 4 + (inc[o - N + i] + inc[o + N + i] + inc[o - W * N + i] + inc[o + W * N + i]) * 2
            + inc[o - W * N - N + i] + inc[o - W * N + N + i] + inc[o + W * N - N + i] + inc[o + W * N + N + i]) / 16;
        }
      }
    }
    plan = null;
  }

  // For the graphics chip: fills two tables, four numbers a cell, for the cells from (x0, y0) to (x1, y1). A holds
  // the colour showing there times the paint's depth, then the depth. B holds the depth with its cliffs rounded off
  // (wet paint has none), the finger's groove, and the swell: how far inside a pool of paint the cell is, from 0
  // on bare canvas through a half at the pool's edge to 1 deep inside, which lets a pool round over like liquid.
  // The caller widens the box by `reach` cells first, as that is how far a changed cell alters its neighbours.
  function fields(A, B, x0, y0, x1, y1) {
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0); x1 = Math.min(W - 1, x1 | 0); y1 = Math.min(H - 1, y1 | 0);
    const wx0 = Math.max(0, x0 - REACH), wy0 = Math.max(0, y0 - REACH), wx1 = Math.min(W - 1, x1 + REACH), wy1 = Math.min(H - 1, y1 + REACH);
    for (let y = wy0; y <= wy1; y++) for (let x = wx0; x <= wx1; x++) {
      const c = y * W + x, o = c * N;
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[o + i] + under[o + i];
      thick[c] = h; raw[c] = h; alp[c] = Math.min(1, h / 0.1);
    }
    // the depth, rounded off twice over the cells around
    for (let pass = 0; pass < 2; pass++) {
      const from = pass ? mid : raw, to = pass ? hgt : mid;
      for (let y = wy0; y <= wy1; y++) for (let x = wx0; x <= wx1; x++) {
        const c = y * W + x, l = x > wx0 ? c - 1 : c, r = x < wx1 ? c + 1 : c, u = y > wy0 ? -W : 0, d = y < wy1 ? W : 0;
        to[c] = (4 * from[c] + 2 * (from[l] + from[r] + from[c + u] + from[c + d]) + from[l + u] + from[r + u] + from[l + d] + from[r + d]) / 16;
      }
    }
    // the swell: how much of the ground within SWELL cells is painted, averaged along rows and then down columns
    const span = 2 * SWELL + 1, row = x => Math.min(wx1, Math.max(wx0, x)), col = y => Math.min(wy1, Math.max(wy0, y));
    for (let y = wy0; y <= wy1; y++) {
      const o = y * W;
      let sum = 0;
      for (let k = -SWELL; k <= SWELL; k++) sum += alp[o + row(wx0 + k)];
      for (let x = wx0; x <= wx1; x++) { mid[o + x] = sum / span; sum += alp[o + row(x + SWELL + 1)] - alp[o + row(x - SWELL)]; }
    }
    for (let x = x0; x <= x1; x++) {
      let sum = 0;
      for (let k = -SWELL; k <= SWELL; k++) sum += mid[col(y0 + k) * W + x];
      for (let y = y0; y <= y1; y++) { raw[y * W + x] = sum / span; sum += mid[col(y + SWELL + 1) * W + x] - mid[col(y - SWELL) * W + x]; }
    }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = y * W + x, p = c * 4;
      let h = thick[c] > 1e-5 ? showing(c * N) : 0;
      if (h < 1e-5 || !colourAt(vis, 0)) { h = 0; rgb[0] = rgb[1] = rgb[2] = 0; }
      A[p] = rgb[0] * h; A[p + 1] = rgb[1] * h; A[p + 2] = rgb[2] * h; A[p + 3] = h;
      B[p] = hgt[c]; B[p + 1] = tex[c]; B[p + 2] = raw[c]; B[p + 3] = 0;
    }
  }

  // The plain drawing: the cells from (x0, y0) to (x1, y1) into an RGBA byte array of W x H pixels.
  function render(out, x0, y0, x1, y1) {
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0); x1 = Math.min(W - 1, x1 | 0); y1 = Math.min(H - 1, y1 | 0);
    const SH = 3;   // how far the shadow falls, in cells
    const ex0 = Math.max(0, x0 - SH - 1), ey0 = Math.max(0, y0 - SH - 1), ex1 = Math.min(W - 1, x1 + 1), ey1 = Math.min(H - 1, y1 + 1);
    const mx0 = Math.max(0, ex0 - 1), my0 = Math.max(0, ey0 - 1), mx1 = Math.min(W - 1, ex1 + 1), my1 = Math.min(H - 1, ey1 + 1);
    const rx0 = Math.max(0, mx0 - 1), ry0 = Math.max(0, my0 - 1), rx1 = Math.min(W - 1, mx1 + 1), ry1 = Math.min(H - 1, my1 + 1);
    for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
      const c = y * W + x, o = c * N;
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[o + i] + under[o + i];
      thick[c] = h;
      raw[c] = 0.55 * h / (1 + 0.5 * h);
    }
    // Wet paint has no cliffs: the body of the paint is rounded off before it is lit (two passes of a small blur),
    // so where one drop meets another the join is a soft shoulder, not a wall that breaks into steps. The finger's
    // fine grooves are added after, rounded off once so a groove running at a slant stays a line.
    for (let y = my0; y <= my1; y++) for (let x = mx0; x <= mx1; x++) {
      const c = y * W + x;
      const l = x > rx0 ? c - 1 : c, r = x < rx1 ? c + 1 : c, u = y > ry0 ? -W : 0, d = y < ry1 ? W : 0;
      mid[c] = (4 * raw[c] + 2 * (raw[l] + raw[r] + raw[c + u] + raw[c + d]) + raw[l + u] + raw[r + u] + raw[l + d] + raw[r + d]) / 16;
    }
    for (let y = ey0; y <= ey1; y++) for (let x = ex0; x <= ex1; x++) {
      const c = y * W + x, h = thick[c];
      const l = x > mx0 ? c - 1 : c, r = x < mx1 ? c + 1 : c, u = y > my0 ? -W : 0, d = y < my1 ? W : 0;
      const soft = (4 * mid[c] + 2 * (mid[l] + mid[r] + mid[c + u] + mid[c + d]) + mid[l + u] + mid[r + u] + mid[l + d] + mid[r + d]) / 16;
      const t = (4 * tex[c] + 2 * (tex[l] + tex[r] + tex[c + u] + tex[c + d]) + tex[l + u] + tex[r + u] + tex[l + d] + tex[r + d]) / 16;
      raw[c] = t;   // kept for the lighting below
      alp[c] = smooth(0.02, 0.05, h);
      hgt[c] = soft + 0.13 * t * Math.min(1, h * 6);
    }
    const lx = -0.46, ly = -0.6, lz = 0.655;  // light from the top left
    const hx = -0.253, hy = -0.33, hz = 0.91; // halfway between the light and the viewer
    const D = W + 1;                           // one cell toward the light
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = y * W + x, p = c * 4, here = hgt[c];
      // The paint's outline is rounded off across neighbouring cells, so an edge running at a slant is a clean line
      // and not a staircase. A cell just outside the paint takes its colour from the paint beside it.
      const eL = x > ex0 ? c - 1 : c, eR = x < ex1 ? c + 1 : c, eU = y > ey0 ? -W : 0, eD = y < ey1 ? W : 0;
      const al = (4 * alp[c] + 2 * (alp[eL] + alp[eR] + alp[c + eU] + alp[c + eD]) + alp[eL + eU] + alp[eR + eU] + alp[eL + eD] + alp[eR + eD]) / 16;
      // Paint sits on the canvas, it does not float over it: the only shadow is a short soft one hugging the side
      // away from the light, deeper beside tall paint and gone beside thin. It falls on canvas and on lower paint alike.
      let shade = 0;
      if (x >= 3 && y >= 3) shade = 1.25 * Math.max(0, hgt[c - D] - here) + 0.7 * Math.max(0, hgt[c - 2 * D] - here) + 0.35 * Math.max(0, hgt[c - 3 * D] - here);
      else if (x >= 1 && y >= 1) shade = 1.25 * Math.max(0, hgt[c - D] - here);
      shade = Math.min(0.5, shade);
      let painted = false;
      if (al > 0.003) {
        showing(c * N);
        painted = colourAt(vis, 0);
        if (!painted) {
          // bare itself, beside paint: the colour of the paint around it
          const o1 = eL * N, o2 = eR * N, o3 = (c + eU) * N, o4 = (c + eD) * N;
          for (let q = 0, i = act[0]; q < act.length; i = act[++q]) vis[i] = a[o1 + i] + a[o2 + i] + a[o3 + i] + a[o4 + i] + under[o1 + i] + under[o2 + i] + under[o3 + i] + under[o4 + i];
          painted = colourAt(vis, 0);
        }
      }
      if (!painted) { out[p] = 34; out[p + 1] = 24; out[p + 2] = 12; out[p + 3] = shade * 255; continue; }
      const gx = hgt[x < W - 1 ? c + 1 : c] - hgt[x > 0 ? c - 1 : c], gy = hgt[y < H - 1 ? c + W : c] - hgt[y > 0 ? c - W : c];
      let nx = -gx * 8, ny = -gy * 8, nz = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      // Hollows sit a shade darker and crests a shade lighter, and thick paint is deeper in colour than thin, the
      // way a full brushload is.
      const curve = hgt[x < W - 1 ? c + 1 : c] + hgt[x > 0 ? c - 1 : c] + hgt[y < H - 1 ? c + W : c] + hgt[y > 0 ? c - W : c] - 4 * here;
      const fold = Math.max(-0.1, Math.min(0.07, -curve * 2.4));
      const body = 1.05 - 0.11 * smooth(0.08, 0.45, here);
      // Slopes facing away from the light fall into shade, but never into black: the room's own light fills them in.
      let lit = (nx * lx + ny * ly + nz * lz - lz) * 1.25;
      if (lit < 0) lit = -0.46 * (1 - Math.exp(lit / 0.46));
      const tone = (1 + lit) * (1 + 0.07 * raw[c]) * (1 + fold) * body * (1 - 0.55 * shade);
      // Wet paint shines. The shine comes off the real surface, so it follows each pool's own lumps: a bright
      // streak where a shoulder faces the light and a wider soft sheen around it. Thin paint is too flat to shine.
      const spec = Math.max(0, nx * hx + ny * hy + nz * hz), wet = smooth(0.03, 0.2, here) * (1 - shade);
      // A ridge one cell wide cannot carry a clean streak of light (it breaks into dots), so the sharp shine is kept
      // for broad, rounded surfaces.
      const broad = 1 - smooth(0.012, 0.045, Math.abs(curve));
      const glint = (Math.pow(spec, 150) * 0.8 * broad + Math.pow(spec, 36) * 0.13) * wet;
      // A sliver of sky on the far rim, where the paint curls over toward the canvas.
      const rimLight = Math.max(0, -(nx * lx + ny * ly)) * (1 - nz) * 0.5 * wet;
      const oa = al + (1 - al) * shade, k = al / oa;
      out[p] = Math.min(255, (rgb[0] * tone + glint + rimLight * 0.75) * 255) * k + 34 * (1 - k);
      out[p + 1] = Math.min(255, (rgb[1] * tone + glint + rimLight * 0.85) * 255) * k + 24 * (1 - k);
      out[p + 2] = Math.min(255, (rgb[2] * tone + glint + rimLight) * 255) * k + 12 * (1 - k);
      out[p + 3] = oa * 255;
    }
  }

  // How unevenly mixed the paint is: the average colour difference between each cell and everything stirred together.
  function streak() {
    const tot = new Float32Array(N);
    for (let c = 0; c < size; c++) for (let q = 0, i = act[0]; q < act.length; i = act[++q]) tot[i] += a[c * N + i] + under[c * N + i];
    if (!colourAt(tot, 0)) return 0;
    const M = L.labRgb([rgb[0], rgb[1], rgb[2]]);
    let acc = 0, ws = 0;
    // Paint on top and paint buried under it are two lots, each as far from the mix as its own colour is.
    for (let lot = 0; lot < 2; lot++) {
      const from = lot ? under : a;
      for (let c = 0; c < size; c++) {
        let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += from[c * N + i];
        if (h < 0.03 || !colourAt(from, c * N)) continue;
        const q = L.labRgb([rgb[0], rgb[1], rgb[2]]), w = Math.min(h, 1.5);
        acc += w * Math.hypot(q[0] - M[0], q[1] - M[1], q[2] - M[2]); ws += w;
      }
    }
    return ws ? acc / ws : 0;
  }

  // The colour most of the paint on the canvas is right now, as [r, g, b] from 0 to 1, or null with no paint. Cells
  // are sorted into coarse colour bins by how much paint they hold; the heaviest bin and its neighbours are then
  // blended. Unmixed, that is the biggest pool's colour; as the paint is stirred it becomes the mix.
  function dominant() {
    if (!act.length) return null;
    const bins = new Map(), STEP = 9;
    for (let y = 0; y < H; y += 2) for (let x = (y >> 1) & 1; x < W; x += 2) {
      const c = y * W + x, h = showing(c * N);
      if (h < 0.03 || !colourAt(vis, 0)) continue;
      const q = L.labRgb([rgb[0], rgb[1], rgb[2]]);
      const key = Math.round(q[0] / STEP) + ',' + Math.round(q[1] / STEP) + ',' + Math.round(q[2] / STEP);
      let bin = bins.get(key);
      if (!bin) { bin = new Float32Array(N + 1); bins.set(key, bin); }
      for (let p = 0, i = act[0]; p < act.length; i = act[++p]) bin[i] += vis[i];
      bin[N] += Math.min(h, 1.5);
    }
    let top = null, most = 0;
    bins.forEach((bin, key) => { if (bin[N] > most) { most = bin[N]; top = key; } });
    if (!top) return null;
    const at = top.split(',').map(Number), sum = new Float32Array(N);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const bin = bins.get((at[0] + i) + ',' + (at[1] + j) + ',' + (at[2] + k));
      if (bin) for (let n = 0; n < N; n++) sum[n] += bin[n];
    }
    return colourAt(sum, 0) ? [rgb[0], rgb[1], rgb[2]] : null;
  }

  // Total of each pigment on the canvas and on the finger, for checking that nothing is lost.
  function totals() {
    const t = Array.from(held);
    for (let c = 0; c < size; c++) for (let q = 0, i = act[0]; q < act.length; i = act[++q]) t[i] += a[c * N + i] + under[c * N + i];
    return t;
  }

  return {
    w: W, h: H, reach: REACH, splat: splat, stir: stir, lift: lift, render: render, fields: fields, streak: streak, totals: totals, dominant: dominant,
    gatherStart: gatherStart, gatherStep: gatherStep, gatherEnd: gatherEnd,
    clear: function () { a.fill(0); under.fill(0); tex.fill(0); held.fill(0); act.length = 0; },
    // A snapshot keeps only the pigments in play, two planes each (on top and buried), so undo stays light on memory.
    save: function () {
      const plane = (from, i) => { const pl = new Float32Array(size); for (let c = 0; c < size; c++) pl[c] = from[c * N + i]; return pl; };
      return { act: act.slice(), held: held.slice(), grooves: tex.slice(), planes: act.map(i => plane(a, i)), below: act.map(i => plane(under, i)) };
    },
    restore: function (s) {
      a.fill(0); under.fill(0); held.set(s.held); tex.set(s.grooves); act.length = 0;
      s.act.forEach((i, n) => { act.push(i); const pl = s.planes[n], lo = s.below[n]; for (let c = 0; c < size; c++) { a[c * N + i] = pl[c]; under[c * N + i] = lo[c]; } });
    },
  };
}
// Draws a paint grid on a canvas with the graphics chip, at the screen's own sharpness. The grid's cells are read
// as a smooth surface, so the paint's outline is a clean curve and its shine is not tied to the cells.
// Returns null where the browser cannot do it; the canvas is then untouched and can take the plain drawing.
// The view: fit() matches the canvas to its size on screen (true when that changed and all of it must be redrawn),
// draw(sim, x0, y0, x1, y1) redraws after the cells in that box changed, and onrestore is called when the
// browser hands the canvas back after taking it away.
function createPaintView(canvas) {
  const VERT = `#version 300 es
in vec2 p; uniform vec2 grid; out vec2 st;
void main() { st = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5) * grid; gl_Position = vec4(p, 0.0, 1.0); }`;
  const FRAG = `#version 300 es
precision highp float;
uniform sampler2D A, B; uniform vec2 grid;
in vec2 st; out vec4 o;
const float EDGE = 0.03;   // paint thinner than this is not drawn
const float SWELL = 0.15;  // how high a pool rounds over
// A smooth reading of a table between its cells, from four blended lookups.
vec4 weights(float v) { vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v, s = n * n * n; float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x; return vec4(x, y, z, 6.0 - x - y - z) / 6.0; }
vec4 read(sampler2D t, vec2 at) {
  at -= 0.5; vec2 f = fract(at); at -= f;
  vec4 xc = weights(f.x), yc = weights(f.y), c = at.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw), off = (c + vec4(xc.yw, yc.yw) / s) / grid.xxyy;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(texture(t, off.yw), texture(t, off.xw), sx), mix(texture(t, off.yz), texture(t, off.xz), sx), sy);
}
// How high the surface stands, from the rounded depth, the groove and the swell: the body of the paint, the
// finger's grooves, and each pool rounding over toward its middle the way a liquid does.
float rise(vec3 b) { return 0.55 * b.x / (1.0 + 0.5 * b.x) + 0.13 * b.y * min(1.0, b.x * 6.0) + SWELL * b.z * b.z; }
float high(vec2 at) { return rise(read(B, at).rgb); }
float low(vec2 at) { return rise(texture(B, at / grid).rgb); }
void main() {
  vec4 pa = read(A, st); vec3 hb = read(B, st).rgb;
  float here = rise(hb);
  // a shadow hugging the side away from the light, on canvas and on lower paint alike
  float shade = min(0.5, 1.25 * max(0.0, low(st - 1.0) - here) + 0.7 * max(0.0, low(st - 2.0) - here) + 0.35 * max(0.0, low(st - 3.0) - here));
  float al = clamp((pa.a - EDGE) / max(fwidth(pa.a) * 1.2, 0.002) + 0.5, 0.0, 1.0);
  vec3 dark = vec3(34.0, 24.0, 12.0) / 255.0;
  if (al <= 0.0) { o = vec4(dark * shade, shade); return; }
  const float D = 0.6;
  float e = high(st + vec2(D, 0.0)), w = high(st - vec2(D, 0.0)), s = high(st + vec2(0.0, D)), n = high(st - vec2(0.0, D));
  vec3 nrm = normalize(vec3(-(e - w) / D * 8.0, -(s - n) / D * 8.0, 1.0));
  float curve = (e + w + s + n - 4.0 * here) / (D * D);
  // hollows a shade darker, crests a shade lighter, thick paint deeper in colour than thin
  float fold = clamp(-curve * 2.4, -0.1, 0.07), body = 1.05 - 0.11 * smoothstep(0.08, 0.45, here);
  const vec3 light = vec3(-0.46, -0.6, 0.655), halfway = vec3(-0.253, -0.33, 0.91);
  float lit = (dot(nrm, light) - light.z) * 1.25;
  if (lit < 0.0) lit = -0.46 * (1.0 - exp(lit / 0.46));   // slopes turned from the light dim, but never to black
  float tone = (1.0 + lit) * (1.0 + 0.07 * hb.y) * (1.0 + fold) * body * (1.0 - 0.55 * shade);
  // wet paint shines: a bright streak where a shoulder faces the light, a wider sheen around it, and a sliver
  // of sky on the far rim
  float spec = max(0.0, dot(nrm, halfway)), wet = smoothstep(0.03, 0.2, here) * (1.0 - shade);
  float broad = 1.0 - smoothstep(0.012, 0.045, abs(curve));
  float glint = (pow(spec, 150.0) * 0.8 * broad + pow(spec, 36.0) * 0.13) * wet;
  float rim = max(0.0, -dot(nrm.xy, light.xy)) * (1.0 - nrm.z) * 0.5 * wet;
  vec3 col = min(vec3(1.0), pa.rgb / max(pa.a, 1e-5) * tone + glint + rim * vec3(0.75, 0.85, 1.0));
  float oa = al + (1.0 - al) * shade, k = al / oa;
  o = vec4((col * k + dark * (1.0 - k)) * oa, oa);
}`;
  const OPTS = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false };
  function build(gl) {
    const part = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const prog = gl.createProgram();
    gl.attachShader(prog, part(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, part(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
  }
  // Tried first on a spare canvas: a canvas that has once been asked for this kind of drawing can take no other.
  try {
    const spare = document.createElement('canvas'), test = spare.getContext('webgl2', OPTS);
    if (!test || !build(test)) return null;
    const bye = test.getExtension('WEBGL_lose_context'); if (bye) bye.loseContext();
  } catch (e) { return null; }
  const gl = canvas.getContext('webgl2', OPTS);
  if (!gl) return null;

  let prog = null, texA = null, texB = null, W = 0, H = 0, A = null, B = null, stale = true;
  const view = { onrestore: null };
  function table(unit, inner, format, data) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, W, H, 0, format, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function start() {
    prog = build(gl);
    gl.useProgram(prog);
    const buf = gl.createBuffer(), at = gl.getAttribLocation(prog, 'p');
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);   // one triangle over the whole canvas
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'A'), 0); gl.uniform1i(gl.getUniformLocation(prog, 'B'), 1);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    texA = texB = null;
    if (W) tables();
  }
  function tables() {
    if (texA) { gl.deleteTexture(texA); gl.deleteTexture(texB); }
    texA = table(0, gl.RGBA16F, gl.RGBA, A); texB = table(1, gl.RGBA16F, gl.RGBA, B);
    gl.uniform2f(gl.getUniformLocation(prog, 'grid'), W, H);
    stale = true;
  }
  start();
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); prog = null; });
  canvas.addEventListener('webglcontextrestored', () => { start(); if (view.onrestore) view.onrestore(); });

  view.fit = function () {
    const box = canvas.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    // as sharp as the screen, within what a phone's graphics chip draws at ease
    const scale = Math.min(dpr, Math.sqrt(1600000 / Math.max(1, box.width * box.height)));
    const w = Math.max(1, Math.round(box.width * scale)), h = Math.max(1, Math.round(box.height * scale));
    if (canvas.width === w && canvas.height === h) return false;
    canvas.width = w; canvas.height = h;
    return true;
  };
  view.draw = function (sim, x0, y0, x1, y1) {
    if (!prog || gl.isContextLost()) return;
    if (sim.w !== W || sim.h !== H) { W = sim.w; H = sim.h; A = new Float32Array(W * H * 4); B = new Float32Array(W * H * 4); tables(); }
    if (stale) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; stale = false; }
    x0 = Math.max(0, (x0 | 0) - sim.reach); y0 = Math.max(0, (y0 | 0) - sim.reach); x1 = Math.min(W - 1, (x1 | 0) + sim.reach); y1 = Math.min(H - 1, (y1 | 0) + sim.reach);
    if (x1 >= x0 && y1 >= y0) {
      sim.fields(A, B, x0, y0, x1, y1);
      // only the changed box is sent, straight out of the full tables
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, W); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
      gl.activeTexture(gl.TEXTURE0); gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1, gl.RGBA, gl.FLOAT, A);
      gl.activeTexture(gl.TEXTURE1); gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1, gl.RGBA, gl.FLOAT, B);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return view;
}
if (typeof module !== 'undefined' && module.exports) module.exports = { createPaint: createPaint };
