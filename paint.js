// Wet paint on a grid. Each cell holds an amount of every pigment on the palette.
//
// How it behaves:
// - Drops land as flat-topped pools with a wobbly outline. A drop landing on paint pushes it aside first, so the new
//   colour arrives pure and only mixes when stirred.
// - A finger slides deep paint along with it. Thin paint is held by the canvas and drops behind, so paint dragged
//   out of a pool is left as a stroke that thins and breaks up, not carried off as a lump. Paint is never created
//   or lost by stirring.
// - The finger works in lanes, like bristles: neighbouring lanes carry paint slightly different distances,
//   which pulls colours into streaks before they blend, and leaves fine grooves in the surface.
// - That is a quick stroke. A slow stroke does the opposite: it blends and levels the paint smooth.
// - The finger holds a little paint. It loads up in thick paint and lays it down on thin or bare canvas. What is
//   still on it when it lifts stays on it for the next touch, as on a real finger.
// - The picture is lit from the top left, so pools, ridges and grooves show.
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

  const a = new Float32Array(size * N);     // a[(y * W + x) * N + i] = amount of pigment i in that cell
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
  const near = new Float32Array(N);         // scratch: the paint in a cell and the eight around it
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

  // Add one splat of pigment i. shape = { p1, p2, p3, amp } sets the wobble of its outline; amp 0 gives a round droplet.
  function splat(i, cx, cy, R, volume, shape) {
    const reach = R * (shape.spikes && shape.spikes.length ? 2.2 : 1.5);
    const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(W - 1, Math.ceil(cx + reach));
    const y0 = Math.max(0, Math.floor(cy - reach)), y1 = Math.min(H - 1, Math.ceil(cy + reach));
    // The outline: two or three waves of the shape's own frequencies and strengths, plus a stretch along one direction.
    const amp = shape.amp == null ? 1 : shape.amp;
    const f1 = shape.f1 || 3, f2 = shape.f2 || 5, a1 = shape.a1 == null ? 0.15 : shape.a1, a2 = shape.a2 == null ? 0.09 : shape.a2, a3 = shape.a3 == null ? 0.05 : shape.a3;
    const stretch = shape.stretch || 0, turn = shape.turn || 0, rim = shape.rim == null ? 0.7 : shape.rim;
    // Relief: how far the pool domes toward its middle, and a few slow waves that leave it lumpy, so no two
    // pools catch the light alike.
    const dome = shape.dome || 0, bumps = shape.bumps || [];
    // Spikes: narrow tongues of paint thrown out past the outline where the drop burst on landing.
    const spikes = shape.spikes || [];
    if (act.indexOf(i) < 0) act.push(i);
    let sum = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy, th = Math.atan2(dy, dx);
        const edge = R * (1 + stretch * Math.cos(2 * (th - turn))) * (1 + amp * (a1 * Math.sin(f1 * th + shape.p1) + a2 * Math.sin(f2 * th + shape.p2) + a3 * Math.sin(9 * th + (shape.p3 || 0))));
        let burst = 0;
        for (let k = 0; k < spikes.length; k++) { let d = th - spikes[k].th; d -= 6.2832 * Math.round(d / 6.2832); burst += spikes[k].len * Math.exp(-d * d / (spikes[k].w * spikes[k].w)); }
        const q = Math.hypot(dx, dy) / (edge * (1 + amp * burst));
        let w = smooth(1, rim, q);
        if (w <= 0) continue;
        if (dome) w *= 1 - dome * Math.min(1, (dx * dx + dy * dy) / (R * R));   // measured in the round, so the outline's waves don't crease the dome
        for (let b = 0; b < bumps.length; b++) w *= 1 + bumps[b].amp * Math.sin(bumps[b].kx * dx + bumps[b].ky * dy + bumps[b].ph);
        if (pass === 0) sum += w; else a[(y * W + x) * N + i] += volume * w / sum;
      }
      if (!sum) return;
    }
  }

  // A drop is about to land at (cx, cy): push the paint already there outward to make room, so the new colour
  // arrives as itself instead of mixing on contact. Paint inside radius `hole` moves out and piles up in a ring
  // just beyond it; nothing is lost. The mixing is then left to the finger.
  // `shape` (optional) is the landing drop's outline, so the space it clears is the drop's own shape, not a circle.
  function open(cx, cy, hole, shape) {
    const sh = shape || {}, st = sh.stretch || 0, tn = sh.turn || 0, w1 = sh.a1 || 0, f1 = sh.f1 || 3, p1 = sh.p1 || 0;
    const widest = hole * (1 + st) * (1 + w1) * 2.6;
    const bx0 = Math.max(0, Math.floor(cx - widest)), bx1 = Math.min(W - 1, Math.ceil(cx + widest));
    const by0 = Math.max(0, Math.floor(cy - widest)), by1 = Math.min(H - 1, Math.ceil(cy + widest));
    if (!act.length || bx0 > bx1 || by0 > by1) return;
    sumIn.fill(0); sumOut.fill(0);
    for (let y = by0; y <= by1; y++) mob.set(a.subarray((y * W + bx0) * N, (y * W + bx1 + 1) * N), (y * W + bx0) * N);
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const o = (y * W + x) * N, dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) sumOut[i] += mob[o + i];
      const th = shape ? Math.atan2(dy, dx) : 0;
      const hl = shape ? hole * (1 + st * Math.cos(2 * (th - tn))) * (1 + w1 * Math.sin(f1 * th + p1)) : hole, reach = hl * 2.6, a2 = hl * hl;
      if (r >= reach) continue;
      // Each cell takes the paint from nearer the centre: an area-keeping shift that fades out between 1.6 and 2.6 holes.
      const u = Math.min(1, Math.max(0, (reach - r) / hl)), fade = u * u * (3 - 2 * u), slope = -6 * u * (1 - u) / hl;
      const src2 = r * r - a2 * fade;
      if (src2 <= 0 || r < 1e-6) { for (let q = 0, i = act[0]; q < act.length; i = act[++q]) a[o + i] = 0; continue; }
      const rs = Math.sqrt(src2), squeeze = 1 - a2 * slope / (2 * r);   // paint thickens where the shift fades out
      const sx = cx + dx * rs / r, sy = cy + dy * rs / r, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      const inside = (xx, yy) => xx >= bx0 && xx <= bx1 && yy >= by0 && yy <= by1;
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) {
        let v = 0;
        if (inside(ix, iy)) v += mob[(iy * W + ix) * N + i] * (1 - fx) * (1 - fy);
        if (inside(ix + 1, iy)) v += mob[(iy * W + ix + 1) * N + i] * fx * (1 - fy);
        if (inside(ix, iy + 1)) v += mob[((iy + 1) * W + ix) * N + i] * (1 - fx) * fy;
        if (inside(ix + 1, iy + 1)) v += mob[((iy + 1) * W + ix + 1) * N + i] * fx * fy;
        a[o + i] = v * squeeze;
      }
    }
    // Scale what is there now to exactly what was there before, pigment by pigment.
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) { const o = (y * W + x) * N; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) sumIn[i] += a[o + i]; }
    for (let i = 0; i < N; i++) keep[i] = sumIn[i] > 1e-9 ? sumOut[i] / sumIn[i] : 0;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) { const o = (y * W + x) * N; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) a[o + i] *= keep[i]; }
  }

  // Drag a finger from (x0, y0) to (x1, y1). R is its radius in cells; seed fixes the lanes for one stroke.
  // soft runs from 0 (a quick stroke: lanes, streaks and grooves) to 1 (a slow one: paint blends and levels smooth).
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
      tex[c] += ((noise(across / GROOVE + seed * 7.3) - 0.5) * (1 - soft) - tex[c]) * f * 0.7 * pace;   // grooves along the stroke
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
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[c * N + i];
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
    plan = { from: a.slice(), idx: idx, tx: tx, ty: ty };
    tex.fill(0);
    return true;
  }
  function gatherStep(t) {
    if (!plan) return;
    const from = plan.from;
    a.fill(0);
    for (let n = 0; n < plan.idx.length; n++) {
      const c = plan.idx[n], x0 = c % W, y0 = (c / W) | 0;
      const x = Math.min(W - 1.001, Math.max(0, x0 + (plan.tx[n] - x0) * t)), y = Math.min(H - 1.001, Math.max(0, y0 + (plan.ty[n] - y0) * t));
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, o = (iy * W + ix) * N, s = c * N;
      for (let q = 0, i = act[0]; q < act.length; i = act[++q]) {
        const v = from[s + i];
        if (!v) continue;
        a[o + i] += v * (1 - fx) * (1 - fy); a[o + N + i] += v * fx * (1 - fy);
        a[o + W * N + i] += v * (1 - fx) * fy; a[o + W * N + N + i] += v * fx * fy;
      }
    }
  }
  function gatherEnd() {
    if (!plan) return;
    gatherStep(1);
    // Two light passes even out the surface where the move left it lumpy.
    for (let pass = 0; pass < 2; pass++) {
      inc.set(a);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const o = (y * W + x) * N;
        for (let q = 0, i = act[0]; q < act.length; i = act[++q]) {
          a[o + i] = (inc[o + i] * 4 + (inc[o - N + i] + inc[o + N + i] + inc[o - W * N + i] + inc[o + W * N + i]) * 2
            + inc[o - W * N - N + i] + inc[o - W * N + N + i] + inc[o + W * N - N + i] + inc[o + W * N + N + i]) / 16;
        }
      }
    }
    plan = null;
  }

  // Draw the cells from (x0, y0) to (x1, y1) into an RGBA byte array of W x H pixels.
  // A fixed speckle, the same at every draw, for the paint's grain.
  function grainAt(x, y) { let n = (x * 374761393 + y * 668265263) | 0; n = (n ^ (n >>> 13)) * 1274126177 | 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
  function render(out, x0, y0, x1, y1) {
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0); x1 = Math.min(W - 1, x1 | 0); y1 = Math.min(H - 1, y1 | 0);
    const SH = 3;   // how far the shadow falls, in cells
    const ex0 = Math.max(0, x0 - SH - 1), ey0 = Math.max(0, y0 - SH - 1), ex1 = Math.min(W - 1, x1 + 1), ey1 = Math.min(H - 1, y1 + 1);
    const mx0 = Math.max(0, ex0 - 1), my0 = Math.max(0, ey0 - 1), mx1 = Math.min(W - 1, ex1 + 1), my1 = Math.min(H - 1, ey1 + 1);
    const rx0 = Math.max(0, mx0 - 1), ry0 = Math.max(0, my0 - 1), rx1 = Math.min(W - 1, mx1 + 1), ry1 = Math.min(H - 1, my1 + 1);
    for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
      const c = y * W + x, o = c * N;
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[o + i];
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
      // Thin paint breaks up along the grooves and on the weave of the canvas, the way a nearly dry finger drags:
      // the last of a stroke goes patchy instead of fading like mist.
      const dry = 0.022 * (grainAt(x, y) + grainAt(x + 1, y) + grainAt(x, y + 1) + grainAt(x + 1, y + 1));   // soft-edged patches, not single specks
      alp[c] = smooth(0.02 + dry, 0.075 + dry, h * (1 + 1.1 * t));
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
      let painted = al > 0.003 && colourAt(a, c * N);
      if (!painted && al > 0.003) {
        near.fill(0);
        for (let q = 0, i = act[0]; q < act.length; i = act[++q]) near[i] = a[eL * N + i] + a[eR * N + i] + a[(c + eU) * N + i] + a[(c + eD) * N + i] + a[(eL + eU) * N + i] + a[(eR + eU) * N + i] + a[(eL + eD) * N + i] + a[(eR + eD) * N + i];
        painted = colourAt(near, 0);
      }
      if (!painted) { out[p] = 34; out[p + 1] = 24; out[p + 2] = 12; out[p + 3] = shade * 255; continue; }
      const gx = hgt[x < W - 1 ? c + 1 : c] - hgt[x > 0 ? c - 1 : c], gy = hgt[y < H - 1 ? c + W : c] - hgt[y > 0 ? c - W : c];
      let nx = -gx * 8, ny = -gy * 8, nz = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      // Hollows sit a shade darker and crests a shade lighter, and thick paint is deeper in colour than thin, the
      // way a full brushload is. A faint grain keeps the body from looking like plastic.
      const curve = hgt[x < W - 1 ? c + 1 : c] + hgt[x > 0 ? c - 1 : c] + hgt[y < H - 1 ? c + W : c] + hgt[y > 0 ? c - W : c] - 4 * here;
      const fold = Math.max(-0.1, Math.min(0.07, -curve * 2.4));
      const body = 1.05 - 0.11 * smooth(0.08, 0.45, here);
      const g = grainAt(x, y) - 0.5, grain = 1 + 0.022 * g;
      // Slopes facing away from the light fall into shade, but never into black: the room's own light fills them in.
      let lit = (nx * lx + ny * ly + nz * lz - lz) * 1.25;
      if (lit < 0) lit = -0.46 * (1 - Math.exp(lit / 0.46));
      const tone = (1 + lit) * (1 + 0.07 * raw[c]) * (1 + fold) * body * grain * (1 - 0.55 * shade);
      // Wet paint shines. The shine comes off the real surface, so it follows each pool's own lumps: a bright
      // streak where a shoulder faces the light and a wider soft sheen around it. Thin paint is too flat to shine.
      const spec = Math.max(0, nx * hx + ny * hy + nz * hz), wet = smooth(0.03, 0.2, here) * (1 - shade);
      // A ridge one cell wide cannot carry a clean streak of light (it breaks into dots), so the sharp shine is kept
      // for broad, rounded surfaces.
      const broad = 1 - smooth(0.012, 0.045, Math.abs(curve));
      const glint = (Math.pow(spec, 150) * 0.8 * broad + Math.pow(spec, 36) * 0.13) * wet * (1 + 0.5 * g);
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
    for (let c = 0; c < size; c++) for (let q = 0, i = act[0]; q < act.length; i = act[++q]) tot[i] += a[c * N + i];
    if (!colourAt(tot, 0)) return 0;
    const M = L.labRgb([rgb[0], rgb[1], rgb[2]]);
    let acc = 0, ws = 0;
    for (let c = 0; c < size; c++) {
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[c * N + i];
      if (h < 0.03 || !colourAt(a, c * N)) continue;
      const q = L.labRgb([rgb[0], rgb[1], rgb[2]]), w = Math.min(h, 1.5);
      acc += w * Math.hypot(q[0] - M[0], q[1] - M[1], q[2] - M[2]); ws += w;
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
      const c = y * W + x, o = c * N;
      let h = 0; for (let q = 0, i = act[0]; q < act.length; i = act[++q]) h += a[o + i];
      if (h < 0.03 || !colourAt(a, o)) continue;
      const q = L.labRgb([rgb[0], rgb[1], rgb[2]]);
      const key = Math.round(q[0] / STEP) + ',' + Math.round(q[1] / STEP) + ',' + Math.round(q[2] / STEP);
      let bin = bins.get(key);
      if (!bin) { bin = new Float32Array(N + 1); bins.set(key, bin); }
      for (let p = 0, i = act[0]; p < act.length; i = act[++p]) bin[i] += a[o + i];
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
    for (let c = 0; c < size; c++) for (let q = 0, i = act[0]; q < act.length; i = act[++q]) t[i] += a[c * N + i];
    return t;
  }

  return {
    w: W, h: H, splat: splat, open: open, stir: stir, lift: lift, render: render, streak: streak, totals: totals, dominant: dominant,
    gatherStart: gatherStart, gatherStep: gatherStep, gatherEnd: gatherEnd,
    clear: function () { a.fill(0); tex.fill(0); held.fill(0); act.length = 0; },
    // A snapshot keeps only the pigments in play, one plane each, so undo stays light on memory.
    save: function () {
      return { act: act.slice(), held: held.slice(), planes: act.map(i => { const pl = new Float32Array(size); for (let c = 0; c < size; c++) pl[c] = a[c * N + i]; return pl; }) };
    },
    restore: function (s) {
      a.fill(0); held.set(s.held); act.length = 0;
      s.act.forEach((i, n) => { act.push(i); const pl = s.planes[n]; for (let c = 0; c < size; c++) a[c * N + i] = pl[c]; });
    },
  };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { createPaint: createPaint };
