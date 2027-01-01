// Restoration Room: game flow.
// Mixing maths lives in mix.js (PIG, SIBLING, mixRecipe, matchPct, lab), the wet paint in paint.js (createPaint),
// paintings and their colour spots in data.js (PAINTINGS).
(function () {
  'use strict';

  const MAX_DROPS = 12;        // most drops allowed in one mix
  const ROUND_SIZE = 5;        // paintings in a mixed round
  const LOOK_SHARE = 0.2;      // when zoomed in, the circled spot fills this share of the frame's width
  const RESULT_SHARE = 0.22;
  const GRID_CELLS = 48000;    // size of the wet-paint grid; more cells look finer and cost more to draw
  const GRID_MAX = 92000;      // the most cells, used on large canvases
  const STREAK_FREE = 4;       // unevenness the curator lets pass before streaks cost points
  const STREAK_MAX = 20;       // most points that streaks can cost
  const MODE_MAX = 21, MODE_MIN = 11; // largest and smallest type for the difficulty names, in pixels
  const NAME_MAX = 12, NAME_MIN = 6; // largest and smallest type on the pigment nameplates, in pixels
  const SLOW = 420, FAST = 1000; // finger speed in pixels a second: at SLOW or below a stroke is smooth, at FAST or above it is ridgy
  const BEST_KEY = 'restoration-room.best.v1', MODE_KEY = 'restoration-room.mode.v1';
  // Difficulty is the score a colour needs before you may move on. Artist stays hidden until every colour clears Hard.
  const MODES = [{ id: 'easy', name: 'Easy', pass: 50 }, { id: 'normal', name: 'Normal', pass: 75 }, { id: 'hard', name: 'Hard', pass: 90 }, { id: 'artist', name: 'Artist', pass: 95 }];

  const $ = id => document.getElementById(id);
  // Calm motion can be chosen in Settings as well as asked for by the device.
  const CALM_KEY = 'restoration-room.calm.v1';
  let calm = false;
  try { calm = localStorage.getItem(CALM_KEY) === '1'; } catch (e) { /* storage unavailable */ }
  document.documentElement.classList.toggle('calm', calm);
  const noMotion = () => calm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const CANCELLED = {};

  // Best score per colour, kept in this browser only. The game works without it.
  let best = {};
  try { best = JSON.parse(localStorage.getItem(BEST_KEY) || '{}') || {}; } catch (e) { best = {}; }
  // Scores were once 100 minus twice the colour distance. Stored scores are moved onto the stricter curve once, so
  // old marks and new ones mean the same thing.
  const SCALE_KEY = 'restoration-room.scale.v2';
  const rescale = pct => Math.max(0, Math.round(scoreFor((100 - pct) / 2)));
  let rescaled = true;
  try { rescaled = localStorage.getItem(SCALE_KEY) === '1'; } catch (e) { /* storage unavailable */ }
  if (!rescaled) Object.keys(best).forEach(k => { if (typeof best[k] === 'number') best[k] = rescale(best[k]); });
  function saveBest() { try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch (e) { /* storage unavailable */ } }
  // The scrapbook keeps one entry per colour: the player's best mix of it so far. A closer mix replaces the entry.
  // Kept in this browser only. Entries are keyed like `best`: painting slug, then the colour.
  const BOOK_KEY = 'restoration-room.scrapbook.v2';
  let book = {};
  try {
    const b = JSON.parse(localStorage.getItem(BOOK_KEY) || 'null');
    if (b && typeof b === 'object' && !Array.isArray(b)) book = b;
    else {
      // First run after the scrapbook was a running log: keep the best attempt of each colour from it.
      const old = JSON.parse(localStorage.getItem('restoration-room.scrapbook.v1') || '[]');
      if (Array.isArray(old)) old.forEach(g => {
        const key = g.slug + ':' + g.target;
        if (g.used && (!book[key] || g.pct > book[key].pct)) book[key] = { pct: g.pct, mix: g.mix, used: g.used, t: g.t };
      });
    }
  } catch (e) { book = {}; }
  if (!rescaled) {
    Object.keys(book).forEach(k => { if (book[k] && typeof book[k].pct === 'number') book[k].pct = rescale(book[k].pct); });
    try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); localStorage.setItem(BOOK_KEY, JSON.stringify(book)); localStorage.setItem(SCALE_KEY, '1'); } catch (e) { /* storage unavailable */ }
  }
  function keepBest(key, entry) {
    if (book[key] && book[key].pct >= entry.pct) return;
    book[key] = entry;
    try { localStorage.setItem(BOOK_KEY, JSON.stringify(book)); } catch (e) { /* storage unavailable */ }
  }
  const spotKey = (p, s) => PAINTINGS[p].slug + ':' + PAINTINGS[p].spots[s].target;
  // A colour counts as passed at a pass mark when its best score reaches it, whichever mode that score was made in.
  const passedAt = (p, s, mark) => best[spotKey(p, s)] != null && best[spotKey(p, s)] >= mark;
  const allPassedAt = mark => PAINTINGS.every((p, pi) => p.spots.every((s, si) => passedAt(pi, si, mark)));
  const artistOpen = () => allPassedAt(90);
  let modeId = 'normal';
  try { modeId = localStorage.getItem(MODE_KEY) || 'normal'; } catch (e) { /* storage unavailable */ }
  function mode() {
    const m = MODES.find(x => x.id === modeId) || MODES[1];
    return m.id === 'artist' && !artistOpen() ? MODES[2] : m;
  }
  function setMode(id) { modeId = id; try { localStorage.setItem(MODE_KEY, id); } catch (e) { /* storage unavailable */ } renderHome(); }

  // Session state.
  const state = { screen: 'home', queue: [], idx: 0, results: [], drops: [], phase: 'look', single: false };
  let tries = 1;               // attempts at the current colour
  let lastPassed = false;      // whether the attempt on screen cleared the pass mark
  let artistWasOpen = false;   // whether Artist mode was already unlocked when the session began
  let token = 0;               // bumping this cancels a running intro sequence

  // The wet paint for the current round. None of this is saved.
  let sim = null, ctx = null, image = null, geo = null;
  let view;                    // the sharp drawing of the paint (createPaintView), or null where the browser has none
  let undoStack = [], splashes = [], busy = 0, dirty = null, frameDue = false, finger = null;
  let palette = [];            // the ten pigments on offer this round: the painting's five and a look-alike for each
  let peeking = false;         // true while the player has the painting back on screen during mixing
  let strokeMode = 'auto';     // 'auto': swipe speed decides; 'smooth' or 'ridgy': locked
  let fineFinger = false;      // false: broad fingertip, true: half the size
  let gatherJob = null;        // the running Gather animation, if any

  /* ---------- helpers ---------- */
  // Leaving the gallery for any other screen adds one step to the browser's history, so the browser's or the
  // phone's Back returns to the gallery instead of leaving the game.
  let deep = false;
  function show(screen) {
    state.screen = screen;
    for (const id of ['home', 'play', 'summary', 'scrapbook', 'settings']) $(id).hidden = id !== screen;
    if (screen !== 'home' && !deep) { deep = true; try { history.pushState({ away: 1 }, ''); } catch (e) { /* history unavailable */ } }
  }
  // Nothing jumps. A change of screen or layout cross-fades, and the pieces that stay on screen through it (the
  // frame, the title, the swatches, the buttons) glide to their new places, where the browser can do that.
  // The page goes on answering taps meanwhile.
  let changing = false;
  function smoothly(change) {
    if (changing || noMotion() || !document.startViewTransition) { change(); return; }
    const t = document.startViewTransition(() => {
      changing = true;
      // a slip in here is thrown where the browser reports it like any other
      try { change(); } catch (e) { setTimeout(() => { throw e; }); } finally { changing = false; }
    });
    [t.ready, t.finished].forEach(p => { if (p) p.catch(() => { /* cut short by the next change */ }); });
  }
  // Words that change in place fade in.
  function say(node, text) {
    if (node.textContent === text) return;
    node.textContent = text;
    if (!changing && !noMotion() && node.animate) node.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
  }
  window.smoothly = smoothly;   // the music switch uses it too
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function counts(drops) { const c = {}; for (const k of drops) c[k] = (c[k] || 0) + 1; return c; }
  // Which colour family each pigment belongs to, for wording the hints.
  const FAMILY = { V: 'red', SC: 'red', R: 'red', RM: 'red', O: 'yellow', RS: 'yellow', L: 'yellow', CY: 'yellow', G: 'green', SG: 'green', C: 'blue', CE: 'blue', U: 'brown', BS: 'brown' };
  function listOr(words) { return words.length > 1 ? words.slice(0, -1).join(', ') + ' or ' + words[words.length - 1] : words[0]; }

  // What the result panel says about a mix, in few words. The closer the match, the more of it is praise: a near
  // match gets praise and at most one small tip; a distant one gets two, always kindly put. Tips point a direction
  // and never give the recipe.
  // mine = drops the player used, by pigment; palette = the pigments on offer; clean = the colour's own score;
  // pct = the final score after streaks. Returns a headline, how the mix differs, and a list of tips.
  const PRAISE = [
    [97, ['Superb. As close as it gets.', 'Beautiful. Hard to tell apart.']],
    [90, ['Lovely. A very close match.', 'Excellent. Nearly spot on.']],
    [75, ["Good eye. You're close.", 'Nicely done. This is close.']],
    [50, ['A fair start.', "You're on the right track."]],
    [0, ['This one got away. It happens.', 'Not there yet. Keep at it.']],
  ];
  function review(mix, target, mine, palette, clean, pct) {
    const a = lab(mix), b = lab(target);
    const dL = a[0] - b[0], da = a[1] - b[1], db = a[2] - b[2];
    const degree = size => size < 3 ? 0 : size < 8 ? 1 : size < 16 ? 2 : 3;      // slight, some, clear, strong
    const AMOUNT = ['a touch ', 'a little ', '', 'much '];
    const dropsOf = family => Object.keys(mine).reduce((n, k) => n + (FAMILY[k] === family ? mine[k] : 0), 0);
    const onOffer = families => families.filter(f => palette.some(k => FAMILY[k] === f));
    // Too much of a colour: cut it back if it was used, otherwise balance it with what the palette offers.
    const tooMuch = (family, balance, fallback, d) => {
      const n = dropsOf(family);
      if (n === 1) return d < 2 ? 'Give ' + family + ' a smaller share.' : 'Try it without ' + family + '.';
      if (n) return ['Ease off the ' + family + ' slightly.', 'Use a little less ' + family + '.', 'Use less ' + family + '.', 'Use far less ' + family + ', or none.'][d];
      const options = onOffer(balance);
      return options.length ? 'Balance it with ' + ['a touch of ', 'a little ', 'some ', 'plenty of '][d] + listOr(options) + '.' : fallback;
    };
    const notes = [];
    {
      const d = degree(Math.abs(dL)), white = mine.W || mine.IV;
      const tip = dL < 0
        ? ['Add a touch more white.', 'Go a little lighter: more white, or less dark.', 'Go lighter: more white, or less dark.', 'Go much lighter: far more white, or far less dark.'][d]
        : white
          ? ['Hold back the white a touch.', 'Go a little darker: less white, or more dark.', 'Go darker: less white, or more dark.', 'Go much darker: far less white, or far more dark.'][d]
          : ['Deepen it a touch.', 'Go a little darker with more dark pigment.', 'Go darker with more dark pigment.', 'Go much darker with far more dark pigment.'][d];
      notes.push({ size: Math.abs(dL), d: d, word: dL > 0 ? 'lighter' : 'darker', tip: tip });
    }
    if (Math.abs(da) >= Math.abs(db)) {
      const d = degree(Math.abs(da));
      notes.push({ size: Math.abs(da), d: d, word: da > 0 ? 'redder' : 'greener',
        tip: da > 0 ? tooMuch('red', ['green', 'blue'], 'Use less of your warmest pigment.', d) : tooMuch('green', ['red', 'brown'], 'Use less yellow and less of anything cool.', d) });
    } else {
      const d = degree(Math.abs(db));
      notes.push({ size: Math.abs(db), d: d, word: db > 0 ? 'yellower' : 'bluer',
        tip: db > 0 ? tooMuch('yellow', ['blue', 'green'], 'Use less of your warmest pigment.', d) : tooMuch('blue', ['yellow', 'red', 'brown'], 'Use less of your coolest pigment.', d) });
    }
    notes.sort((x, y) => y.size - x.size);
    const first = notes[0], second = notes[1];
    let differs = '', tips = [];
    if (clean < 97 && first.size >= 1.5) {
      const both = clean < 90 && second.size >= 3;
      // "A little lighter and redder", not "a little lighter and a little redder".
      const words = AMOUNT[first.d] + first.word + (both ? ' and ' + (second.d === first.d ? '' : AMOUNT[second.d]) + second.word : '');
      differs = words.charAt(0).toUpperCase() + words.slice(1) + ' than the sample.';
      tips = [first.tip];
      if (both && (clean < 75 || second.size >= 8)) tips.push(second.tip);
    }
    const lines = PRAISE.find(row => pct >= row[0])[1];
    return { headline: lines[Math.floor(Math.random() * lines.length)], differs: differs, tips: tips };
  }

  /* ---------- gallery ---------- */
  function renderHome() {
    const m = mode(), grid = $('gallery'), modes = $('modes');
    modes.textContent = '';
    MODES.forEach(x => {
      if (x.id === 'artist' && !artistOpen()) return;       // hidden until Hard is complete
      const b = el('button', 'mode');
      b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', x.id === m.id ? 'true' : 'false'); b.dataset.mode = x.id;
      b.append(el('b', null, x.name), el('span', null, x.pass + '%'));
      b.addEventListener('click', () => smoothly(() => setMode(x.id)));
      modes.appendChild(b);
    });
    grid.textContent = '';
    let total = 0, passed = 0;
    PAINTINGS.forEach((p, pi) => {
      const card = el('button', 'card');
      card.type = 'button';
      const frame = el('span', 'card-frame');
      const img = el('img');
      img.src = 'img/thumb/' + p.slug + '.jpg';
      img.alt = '';
      img.loading = 'lazy';
      frame.appendChild(img);
      const pips = el('span', 'pips');
      let done = 0;
      p.spots.forEach((s, si) => {
        const b = best[spotKey(pi, si)];
        const pip = el('span', 'pip');
        total++;
        if (b != null) {
          pip.style.background = s.target;
          if (b >= m.pass) { passed++; done++; pip.classList.add('fine'); } else pip.classList.add('tried');
        }
        pips.appendChild(pip);
      });
      card.append(frame, el('span', 'card-title', p.title), el('span', 'card-artist', p.artist + ', ' + p.date), pips);
      card.setAttribute('aria-label', p.title + ' by ' + p.artist + '. ' + done + ' of ' + p.spots.length + ' colours passed in ' + m.name + ' mode.');
      card.addEventListener('click', () => smoothly(() => beginSession(p.spots.map((s, si) => ({ p: pi, s: si })), true)));
      grid.appendChild(card);
    });
    $('modeHelp').textContent = 'Score ' + m.pass + '% or more on a colour to move on.' + (artistOpen() && m.id !== 'artist' ? ' Artist mode is unlocked.' : '');
    $('meterFill').style.width = (total ? 100 * passed / total : 0) + '%';
    $('tally').textContent = passed + ' of ' + total + ' colours passed in ' + m.name + (passed === total ? '. ' + m.name + ' is complete.' : '');
    const kept = PAINTINGS.reduce((n, p, pi) => n + p.spots.filter((sp, si) => book[spotKey(pi, si)]).length, 0);
    $('bookTally').textContent = kept + ' of ' + total;
    // The scrapbook card shows the six most recent best mixes, with empty rings where there are fewer.
    const latest = Object.keys(book).map(k => book[k]).filter(g => g && g.mix).sort((x, y) => (y.t || 0) - (x.t || 0)).slice(0, 6);
    const dots = $('bookDots');
    dots.textContent = '';
    for (let n = 0; n < 6; n++) { const dot = el('i', latest[n] ? null : 'none'); if (latest[n]) dot.style.background = latest[n].mix; dots.appendChild(dot); }
    $('openBook').setAttribute('aria-label', 'Scrapbook. Your best mix of ' + kept + ' of ' + total + ' colours.');
    fitModes();
  }
  // The difficulty names share one type size: the largest at which every name fits its button.
  function fitModes() {
    const box = $('modes'), names = Array.from(box.querySelectorAll('b'));
    if (!names.length || !box.offsetWidth) return;
    let size = MODE_MAX;
    for (; size > MODE_MIN; size -= 0.5) {
      box.style.setProperty('--mode-name', size + 'px');
      if (names.every(n => n.scrollWidth <= n.clientWidth)) break;
    }
    box.style.setProperty('--mode-name', size + 'px');
    // Level the pair: the space above the capitals is made equal to the space below the digits.
    box.style.setProperty('--mode-nudge', '0px');
    const button = names[0].parentNode, edge = button.getBoundingClientRect();
    const above = baseline(names[0]) - inkRise(names[0], 'H') - edge.top, below = edge.bottom - baseline(button.querySelector('span'));
    box.style.setProperty('--mode-nudge', ((below - above) / 2).toFixed(2) + 'px');
  }
  // Where a line of text's baseline is on the screen, and how far a letter rises above it.
  function baseline(node) {
    const mark = el('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    node.appendChild(mark);
    const y = mark.getBoundingClientRect().bottom;
    mark.remove();
    return y;
  }
  function inkRise(node, letter) {
    const cs = getComputedStyle(node), pen = document.createElement('canvas').getContext('2d');
    pen.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    return pen.measureText(letter).actualBoundingBoxAscent;
  }

  function randomQueue() {
    const order = shuffle(PAINTINGS.map((p, i) => i)).slice(0, ROUND_SIZE);
    return order.map(pi => {
      const spots = PAINTINGS[pi].spots.map((s, si) => si);
      const fresh = spots.filter(si => !passedAt(pi, si, mode().pass));
      const pool = fresh.length ? fresh : spots;
      return { p: pi, s: pool[Math.floor(Math.random() * pool.length)] };
    });
  }

  function beginSession(queue, single) {
    state.queue = queue; state.idx = 0; state.results = []; state.single = !!single;
    artistWasOpen = artistOpen();
    show('play');
    startRound();
  }

  /* ---------- stage ---------- */
  function fitFrame() {
    if (state.screen !== 'play' || !state.queue.length) return;
    const p = PAINTINGS[state.queue[state.idx].p];
    const stage = $('stage').getBoundingClientRect();
    const pad = 26;            // frame padding plus canvas border, both sides
    const ar = p.w / p.h;
    // The toolbar and the round's label sit under the frame, each with a gap.
    const room = stage.height - document.querySelector('.tools').offsetHeight - 12 - $('score').offsetHeight - 12 - pad;
    const w = Math.max(80, Math.min(stage.width - pad, room * ar));
    $('canvas').style.width = Math.floor(w) + 'px';
    $('canvas').style.height = Math.floor(w / ar) + 'px';
    const ring = Math.round(0.64 * Math.min(w, w / ar));   // landing circle: where splats can reach
    const land = $('landing');
    land.style.width = ring + 'px'; land.style.height = ring + 'px';
    // The hint inside the circle shrinks with it, so it never spills over the rim.
    land.style.fontSize = Math.max(8, Math.min(13, ring / 11)) + 'px'; land.style.padding = Math.round(ring * 0.1) + 'px';
    if (view && sim && view.fit()) { soilAll(); drawPaint(); }   // the paint is redrawn at the canvas's new size, at once
    fitNames();
  }
  // One type size for every nameplate, the same on every painting's tray: the largest at which the longest of all
  // the pigment names fits a column. The first plate stands in for it while the sizes are tried.
  function fitNames() {
    const pal = $('palette'), plate = pal.querySelector('.dab-name');
    if (!plate || !pal.offsetWidth) return;
    const own = plate.textContent;
    // Which name is longest is measured in type far too big to fit, where every name shows its full width.
    let longest = own, most = 0;
    pal.style.setProperty('--name', '40px');
    Object.keys(PIG).forEach(k => { plate.textContent = PIG[k].name; if (plate.scrollWidth > most) { most = plate.scrollWidth; longest = PIG[k].name; } });
    plate.textContent = longest;
    let size = Math.min(NAME_MAX, Math.max(9.5, $('app').clientHeight * 0.011));
    for (; size > NAME_MIN; size -= 0.25) {
      pal.style.setProperty('--name', size + 'px');
      if (plate.scrollWidth <= plate.clientWidth) break;
    }
    pal.style.setProperty('--name', size + 'px');
    plate.textContent = own;
  }
  // Zoom so the spot sits at the centre, without showing past the edge of the painting.
  function zoomTo(spot, share) {
    const k = Math.min(6, Math.max(2.4, share / (2 * spot.r)));   // small spots need a closer look
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const tx = clamp((0.5 - spot.cx * k) * 100, (1 - k) * 100, 0);
    const ty = clamp((0.5 - spot.cy * k) * 100, (1 - k) * 100, 0);
    $('zoomer').style.transform = 'translate(' + tx + '%, ' + ty + '%) scale(' + k + ')';
    $('zoomer').style.setProperty('--k', k);   // lets the ring keep the same line weight at any zoom
  }
  function zoomOut() { $('zoomer').style.transform = 'none'; $('zoomer').style.setProperty('--k', 1); }
  function snapZoomOut() {
    const z = $('zoomer');
    z.classList.add('snap'); zoomOut(); void z.offsetWidth; z.classList.remove('snap');
  }
  function setPhase(phase) {
    state.phase = phase; $('canvas').dataset.phase = phase; $('play').dataset.phase = phase;
    if (phase !== 'result') $('statusSub').classList.remove('verdict', 'passed');
    showPlaque();
  }
  // The feedback fades out at its lower edge while there is more of it to scroll to.
  function fadeResult() { const r = $('resultScroll'); r.classList.toggle('more', r.scrollHeight - r.scrollTop - r.clientHeight > 4); }
  // The title and artist fade back to a quiet ivory while the painting is off the canvas, and return with it.
  function showPlaque() { $('plaque').classList.toggle('dim', state.phase === 'mix' && !peeking); }

  // Carry the circled colour from the painting down to the sample slot.
  function flySample(colour) {
    const slot = $('sample');
    const fill = () => { slot.style.background = colour; slot.classList.remove('empty'); };
    if (noMotion()) { fill(); return; }
    const from = $('ring').getBoundingClientRect(), to = slot.getBoundingClientRect();
    const chip = el('div', 'fly');
    chip.style.cssText = 'left:' + from.left + 'px;top:' + from.top + 'px;width:' + from.width + 'px;height:' + from.height + 'px;background:' + colour;
    document.body.appendChild(chip);
    void chip.offsetWidth;
    chip.style.left = to.left + 'px'; chip.style.top = to.top + 'px'; chip.style.width = to.width + 'px'; chip.style.height = to.height + 'px';
    setTimeout(() => { fill(); chip.remove(); }, 660);
  }

  function current() {
    const q = state.queue[state.idx];
    return { painting: PAINTINGS[q.p], spot: PAINTINGS[q.p].spots[q.s], q };
  }

  function startRound(resume) {
    const { painting, spot } = current();
    const my = ++token;
    const wait = ms => new Promise((res, rej) => setTimeout(() => (my === token ? res() : rej(CANCELLED)), ms));

    state.drops = resume && resume.drops ? resume.drops.slice() : [];
    document.querySelectorAll('.fly, .toss').forEach(n => n.remove());
    setPhase('load');
    snapZoomOut();
    $('ring').classList.remove('on');
    $('ring').style.left = spot.cx * 100 + '%';
    $('ring').style.top = spot.cy * 100 + '%';
    $('ring').style.width = spot.r * 200 + '%';
    $('sample').style.background = ''; $('sample').classList.add('empty');
    $('title').textContent = painting.title;
    $('byline').textContent = painting.artist + ', ' + painting.date;
    $('score').textContent = '';
    $('score').append(el('span', null, 'Colour ' + (state.idx + 1) + ' of ' + state.queue.length), el('span', null, mode().name + ' (' + mode().pass + '%+)'));
    tries = resume && resume.retry ? tries + 1 : 1;
    $('mixing').hidden = false; $('result').hidden = true; $('skip').hidden = false;
    setTools(false);
    $('statusMain').textContent = 'Watch for the circled colour';
    // Each circled colour belongs to something in the picture, and says what.
    $('statusSub').textContent = (spot.name ? 'The ' + spot.name + '. ' : '') + 'It goes into the sample slot.';
    buildPalette(painting);
    fitFrame();
    setupPaint(painting, state.drops);
    renderMix();

    const img = $('painting');
    const loaded = new Promise(res => { img.onload = res; img.onerror = res; });
    img.alt = painting.title + ' by ' + painting.artist;
    img.src = 'img/' + painting.slug + '.jpg';
    const ready = img.complete && img.naturalWidth ? Promise.resolve() : loaded;

    if (resume && resume.skipLook) { ready.then(() => { if (my === token) enterMix(); }); return; }

    (async () => {
      await ready;
      if (my !== token) return;
      setPhase('look');
      await wait(1300);
      zoomTo(spot, LOOK_SHARE);
      await wait(noMotion() ? 500 : 1300);
      $('ring').classList.add('on');
      await wait(1500);
      flySample(spot.target);
      await wait(1000);
      zoomOut();
      await wait(noMotion() ? 600 : 1300);
      enterMix();
    })().catch(e => { if (e !== CANCELLED) throw e; });
  }

  function enterMix() {
    const { spot } = current();
    token++;
    document.querySelectorAll('.fly, .toss').forEach(n => n.remove());
    $('sample').style.background = spot.target; $('sample').classList.remove('empty');
    $('ring').classList.remove('on');
    setPhase('mix');
    zoomOut();
    $('skip').hidden = true;
    setTools(true);
    renderMix();
  }

  /* ---------- mixing ---------- */
  function buildPalette(painting) {
    const pal = $('palette');
    pal.textContent = '';
    // Laid out light to dark by colour family, so where a pigment sits says nothing about whether it is needed.
    palette = Object.keys(PIG).filter(k => painting.pigments.includes(k) || painting.decoys.includes(k));
    palette.forEach(k => {
      const b = el('button', 'dab');
      b.type = 'button'; b.dataset.k = k;
      const well = el('span', 'dab-well'), paint = el('span', 'dab-paint');
      paint.style.backgroundColor = PIG[k].hex;
      well.appendChild(paint);
      const count = el('span', 'dab-count');
      count.hidden = true;
      b.append(well, count, el('span', 'dab-name', PIG[k].name));
      b.addEventListener('click', () => addDrop(k, b));
      pal.appendChild(b);
    });
    fitNames();
  }
  /* ---------- wet paint ---------- */
  function setupPaint(painting, drops) {
    const ar = painting.w / painting.h;
    // A phone-sized canvas gets the standard grid. A bigger one (a tablet, a desktop window) gets a finer grid, up to
    // about twice the cells, so strokes stay crisp instead of being stretched.
    const cv = $('paint'), box = cv.getBoundingClientRect();
    const cells = Math.min(GRID_MAX, Math.max(GRID_CELLS, box.width * box.height * 0.32 || 0));
    const gw = Math.round(Math.sqrt(cells * ar)), gh = Math.round(gw / ar), base = Math.min(gw, gh);
    geo = { gw, gh, splat: base * 0.15, land: base * 0.17, finger: base * 0.12 };
    sim = createPaint(gw, gh, palette);
    if (view === undefined) {
      view = createPaintView(cv);
      if (view) view.onrestore = () => { if (sim) { soilAll(); drawPaint(); } };
    }
    if (view) view.fit();
    else { cv.width = gw; cv.height = gh; ctx = cv.getContext('2d'); image = ctx.createImageData(gw, gh); }
    undoStack = []; splashes = []; busy = 0; finger = null; gatherJob = null;
    for (const k of drops) { if (palette.indexOf(k) < 0) continue; undoStack.push(sim.save()); pour(k, landingPoint(), true); }   // restored drops land at once
    soilAll(); kick();
  }
  // Mark part of the paint grid as needing a redraw. Only that part is drawn on the next frame.
  function soil(x0, y0, x1, y1) {
    dirty = dirty ? { x0: Math.min(dirty.x0, x0), y0: Math.min(dirty.y0, y0), x1: Math.max(dirty.x1, x1), y1: Math.max(dirty.y1, y1) } : { x0, y0, x1, y1 };
  }
  function soilAll() { soil(0, 0, geo.gw - 1, geo.gh - 1); }
  // A random point inside the landing circle, in grid cells.
  function landingPoint() {
    const ang = Math.random() * Math.PI * 2, rad = Math.sqrt(Math.random()) * geo.land;
    return { x: geo.gw / 2 + Math.cos(ang) * rad, y: geo.gh / 2 + Math.sin(ang) * rad };
  }
  // Queue one drop's paint: a pool that spreads over a few frames, plus a few small droplets thrown clear of it.
  // No two splashes are alike: each has its own outline, its own point of impact inside the pool (where the
  // ripples centre), its own number of ripples, and its own spray of droplets, usually thrown to one side.
  function pour(k, at, atOnce) {
    const rnd = (lo, hi) => lo + Math.random() * (hi - lo);
    const i = palette.indexOf(k), R = geo.splat * rnd(0.9, 1.12), volume = 0.6 * Math.PI * geo.splat * geo.splat;
    const shape = {
      p1: rnd(0, 6.28), p2: rnd(0, 6.28), p3: rnd(0, 6.28), f1: 2 + Math.floor(Math.random() * 3), f2: 4 + Math.floor(Math.random() * 4),
      a1: rnd(0.07, 0.2), a2: rnd(0.04, 0.13), a3: rnd(0.02, 0.07), stretch: rnd(0, 0.22), turn: rnd(0, 3.14), rim: rnd(0.74, 0.88),
      dome: rnd(0.15, 0.5), bumps: [], spikes: [],
    };
    // Two to four slow waves across the pool, each its own direction, length and strength, leave it lumpy in its own way.
    for (let n = 2 + Math.floor(Math.random() * 3); n > 0; n--) {
      const dir = rnd(0, 6.28), len = R * rnd(0.55, 1.5);
      shape.bumps.push({ kx: Math.cos(dir) * 6.28 / len, ky: Math.sin(dir) * 6.28 / len, ph: rnd(0, 6.28), amp: rnd(0.05, 0.17) });
    }
    const hitAng = rnd(0, 6.28), hitFar = R * Math.sqrt(Math.random()) * 0.42;
    const hit = { x: Math.cos(hitAng) * hitFar, y: Math.sin(hitAng) * hitFar };
    // Droplets: most fly off roughly opposite the point of impact, a few go anywhere.
    const spray = hitAng + Math.PI + rnd(-0.5, 0.5), droplets = [];
    // Where the drop bursts it throws out a few tongues of paint, most of them the way the spray went. Some
    // splashes have none and land as a plain pool.
    for (let n = Math.floor(Math.random() * 5); n > 0; n--) {
      shape.spikes.push({ th: Math.random() < 0.7 ? spray + rnd(-1.1, 1.1) : rnd(0, 6.28), w: rnd(0.09, 0.2), len: rnd(0.12, 0.42) });
    }
    for (let n = 1 + Math.floor(Math.random() * 6); n > 0; n--) {
      const ang = Math.random() < 0.65 ? spray + rnd(-0.9, 0.9) : rnd(0, 6.28), far = R * rnd(1.05, 1.75);
      droplets.push({ x: at.x + Math.cos(ang) * far, y: at.y + Math.sin(ang) * far, r: R * rnd(0.09, 0.27), ang, long: rnd(0, 0.45) });   // flung drops land stretched along their flight
    }
    if (Math.random() < 0.35) {                       // sometimes a short trail of shrinking drops
      const ang = spray + rnd(-0.4, 0.4);
      for (let n = 0; n < 3; n++) droplets.push({ x: at.x + Math.cos(ang) * R * (1.3 + n * 0.34), y: at.y + Math.sin(ang) * R * (1.3 + n * 0.34), r: R * (0.2 - n * 0.045), ang, long: 0.3 + n * 0.08 });
    }
    const frames = atOnce || noMotion() ? 1 : 4 + Math.floor(Math.random() * 7);
    const shares = []; let all = 0;
    for (let n = 0; n < frames; n++) { shares.push(rnd(0.5, 1.5)); all += shares[n]; }
    const big = droplets.reduce((n, d) => n + d.r * d.r, 0);
    const job = {
      i, at, R, shape, hit, droplets, frames, shares: shares.map(v => v / all), start: rnd(0.4, 0.75), pool: volume * 0.9, spray: volume * 0.1 / big,
      frame: 0, counted: !atOnce,
    };
    if (atOnce) { while (!splashStep(job)); } else { splashes.push(job); kick(); }
  }
  // One frame of a splash. Returns true when the splash has finished.
  function splashStep(job) {
    const t = (job.frame + 1) / job.frames, ease = 1 - (1 - t) * (1 - t);
    // The pool starts small at the point of impact and spreads toward its final place, so the ripples sit off-centre.
    const cx = job.at.x + job.hit.x * (1 - ease), cy = job.at.y + job.hit.y * (1 - ease);
    // Early frames land soft, with no hard rim, so the growing pool leaves no rings of terraces behind it. Only the
    // last frames, at full size, draw the crisp edge.
    const shape = t >= 1 ? job.shape : Object.assign({}, job.shape, { rim: job.shape.rim * Math.pow(t, 3), amp: t * t });   // and round, so its soft slopes carry no creases
    sim.splat(job.i, cx, cy, job.R * (job.start + (1 - job.start) * ease), job.pool * job.shares[job.frame], shape);
    if (job.frame === Math.min(2, job.frames - 1)) for (const d of job.droplets) sim.splat(job.i, d.x, d.y, d.r, job.spray * d.r * d.r, { p1: 0, p2: 0, amp: 0, rim: 0.45 + 0.35 * ((d.r * 7.3) % 1), dome: 0.5, stretch: d.long || 0, turn: d.ang || 0 });
    job.frame++;
    return job.frame >= job.frames;
  }
  function kick() { if (!frameDue) { frameDue = true; requestAnimationFrame(frame); } }
  function frame() {
    frameDue = false;
    if (!sim) return;
    if (gatherJob) {
      gatherJob.frame++;
      const t = gatherJob.frame / gatherJob.frames;
      if (t >= 1) { sim.gatherEnd(); gatherJob = null; busy--; renderMix(); }
      else sim.gatherStep(t * t * (3 - 2 * t));
      soilAll();
    }
    if (splashes.length) {
      splashes = splashes.filter(job => {
        const over = splashStep(job), far = job.R * 2.7 + 6;
        soil(job.at.x - far, job.at.y - far, job.at.x + far, job.at.y + far); 
        if (over && job.counted) { busy--; renderMix(); }
        return !over;
      });
    }
    drawPaint();
    if (splashes.length || gatherJob) kick();
  }
  // Draw whatever part of the paint has changed since the last draw.
  function drawPaint() {
    if (!dirty || !sim) return;
    const x0 = Math.max(0, Math.floor(dirty.x0)), y0 = Math.max(0, Math.floor(dirty.y0));
    const x1 = Math.min(geo.gw - 1, Math.ceil(dirty.x1)), y1 = Math.min(geo.gh - 1, Math.ceil(dirty.y1));
    dirty = null;
    if (view) view.draw(sim, x0, y0, x1, y1);
    else if (x1 >= x0 && y1 >= y0) { sim.render(image.data, x0, y0, x1, y1); ctx.putImageData(image, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1); }
    showYours();
  }
  function fingerRadius() { return geo.finger * (fineFinger ? 0.5 : 1); }
  function gather() {
    if (state.phase !== 'mix' || busy || !state.drops.length) return;
    setPeek(false);
    if (!sim.gatherStart(Math.min(geo.gw, geo.gh) * 0.4)) return;
    busy++; renderMix();
    gatherJob = { frame: 0, frames: noMotion() ? 1 : 24 };
    kick();
  }
  // Throw a blob of pigment from its dab on the palette to a point on the canvas.
  function toss(k, button, at, onLand) {
    const cv = $('paint').getBoundingClientRect(), from = button.querySelector('.dab-paint').getBoundingClientRect();
    const x0 = from.left + from.width / 2, y0 = from.top + from.height / 2;
    const dx = cv.left + at.x / geo.gw * cv.width - x0, dy = cv.top + at.y / geo.gh * cv.height - y0;
    const chip = el('div', 'toss');
    chip.style.left = x0 + 'px'; chip.style.top = y0 + 'px'; chip.style.background = PIG[k].hex;
    let landed = false;
    const land = () => { if (landed) return; landed = true; chip.remove(); onLand(); };
    if (noMotion() || !chip.animate) { land(); return; }
    document.body.appendChild(chip);
    const anim = chip.animate([
      { transform: 'translate(-50%, -50%) scale(0.8)', easing: 'ease-out' },
      { transform: 'translate(-50%, -50%) translate(' + dx * 0.55 + 'px, ' + (dy * 0.6 - 30) + 'px) scale(1.3)', offset: 0.55, easing: 'ease-in' },
      { transform: 'translate(-50%, -50%) translate(' + dx + 'px, ' + dy + 'px) scale(0.9)' },
    ], { duration: 420, fill: 'forwards' });
    anim.onfinish = land;
    setTimeout(land, 520);   // in case the animation never reports finishing
  }
  function addDrop(k, button) {
    if (state.phase !== 'mix' || state.drops.length >= MAX_DROPS) return;
    setPeek(false);
    const round = token, at = landingPoint();
    state.drops.push(k);
    busy++;
    renderMix();
    toss(k, button, at, () => {
      if (round !== token) return;               // the round ended while the paint was in the air
      undoStack.push(sim.save());
      pour(k, at, false);
      try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) { /* no haptics here */ }
    });
  }
  // Bring the painting back over the mixing canvas, with the sampled colour circled, or put it away again.
  function setPeek(on) {
    peeking = !!on && state.phase === 'mix';
    if (peeking) $('canvas').dataset.peek = '1'; else delete $('canvas').dataset.peek;
    showPlaque();
    if (state.phase !== 'result') $('ring').classList.toggle('on', peeking);
    say($('peekLabel'), peeking ? 'Hide Painting' : 'View Painting');
    $('peek').setAttribute('aria-pressed', peeking ? 'true' : 'false');
  }
  // The toolbar under the painting works only while mixing.
  function setTools(on) {
    for (const id of ['peek', 'stripBtn', 'strokeBtn', 'fingerBtn']) $(id).disabled = !on;
    if (!on) { setPeek(false); setStrip(false); $('gatherBtn').disabled = true; }
  }
  function showStrokeTools() {
    say($('strokeLabel'), (strokeMode === 'auto' ? 'Auto' : strokeMode === 'smooth' ? 'Smooth' : 'Ridgy') + ' Stroke');
    $('strokeBtn').setAttribute('aria-label', 'Stroke texture: ' + (strokeMode === 'auto' ? 'automatic, by swipe speed' : strokeMode) + '. Tap to change.');
    say($('fingerLabel'), (fineFinger ? 'Fine' : 'Broad') + ' Brush');
    $('fingerDot').setAttribute('r', fineFinger ? 4 : 8);
    $('fingerBtn').setAttribute('aria-label', 'Brush size: ' + (fineFinger ? 'fine' : 'broad') + '. Tap to change.');
  }

  /* ---------- sample strip: a chip of the sample colour to hold against the paint ---------- */
  let stripDrag = null;
  function setStrip(on) {
    const strip = $('strip');
    on = !!on && state.phase === 'mix';
    $('stripBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (!on) { strip.hidden = true; stripDrag = null; return; }
    // It slides up from its button to just right of the middle of the canvas.
    const cv = $('canvas').getBoundingClientRect(), from = $('stripBtn').getBoundingClientRect();
    strip.style.background = current().spot.target;
    strip.hidden = false;
    const w = strip.offsetWidth, h = strip.offsetHeight;
    const place = (x, y) => { strip.style.left = Math.round(x) + 'px'; strip.style.top = Math.round(y) + 'px'; };
    if (noMotion()) { place(cv.left + cv.width * 0.62 - w / 2, cv.top + cv.height / 2 - h / 2); return; }
    strip.style.transition = 'none';
    place(from.left + from.width / 2 - w / 2, from.top);
    void strip.offsetWidth;
    strip.style.transition = '';
    place(cv.left + cv.width * 0.62 - w / 2, cv.top + cv.height / 2 - h / 2);
  }
  function stripDown(e) {
    const r = $('strip').getBoundingClientRect();
    e.preventDefault();
    try { $('strip').setPointerCapture(e.pointerId); } catch (err) { /* capture is a nicety */ }
    stripDrag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    $('strip').style.transition = 'none';
  }
  function stripMove(e) {
    if (!stripDrag || stripDrag.id !== e.pointerId) return;
    const strip = $('strip'), w = strip.offsetWidth, h = strip.offsetHeight;
    // Anywhere on the screen is fine, canvas or not; it only has to stay reachable.
    strip.style.left = Math.min(window.innerWidth - w * 0.4, Math.max(-w * 0.6, e.clientX - stripDrag.dx)) + 'px';
    strip.style.top = Math.min($('app').clientHeight - h * 0.4, Math.max(-h * 0.6, e.clientY - stripDrag.dy)) + 'px';
  }
  function stripUp(e) { if (stripDrag && stripDrag.id === e.pointerId) { stripDrag = null; $('strip').style.transition = ''; } }

  function gridPoint(e) {
    const r = $('paint').getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * geo.gw, y: (e.clientY - r.top) / r.height * geo.gh };
  }
  function stirStart(e) {
    if (state.phase !== 'mix' || !sim || gatherJob) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* capture is a nicety */ }
    finger = { id: e.pointerId, at: gridPoint(e), lanes: Math.random() * 200, px: e.clientX, py: e.clientY, t: e.timeStamp, speed: FAST };   // each stroke gets its own lanes
  }
  function stirMove(e) {
    if (!finger || finger.id !== e.pointerId || state.phase !== 'mix') return;
    const moves = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const R = fingerRadius(), pad = R + 8;
    for (const m of (moves.length ? moves : [e])) {
      const to = gridPoint(m), from = finger.at;
      // Speed on screen, in pixels a second, eased so one jittery reading does not flip the stroke.
      const dt = Math.max(4, m.timeStamp - finger.t), now = Math.hypot(m.clientX - finger.px, m.clientY - finger.py) / dt * 1000;
      const speed = finger.speed + (now - finger.speed) * 0.35;
      const soft = strokeMode === 'smooth' ? 1 : strokeMode === 'ridgy' ? 0 : 1 - Math.min(1, Math.max(0, (speed - SLOW) / (FAST - SLOW)));
      if (!sim.stir(from.x, from.y, to.x, to.y, R, finger.lanes, soft)) continue;   // too short a move: let it add up
      finger.speed = speed; finger.px = m.clientX; finger.py = m.clientY; finger.t = m.timeStamp;
      soil(Math.min(from.x, to.x) - pad, Math.min(from.y, to.y) - pad, Math.max(from.x, to.x) + pad, Math.max(from.y, to.y) + pad);
      finger.at = to;
    }
    if (dirty) kick();
  }
  function stirEnd(e) {
    if (!finger || finger.id !== e.pointerId) return;
    // Nothing is laid down where the finger lifts: what it still carries stays on it for the next touch.
    finger = null;
  }

  // The Yours swatch follows the canvas while you mix: it shows the colour most of the paint is at that moment, with
  // the sample overlapping it so the two can be compared edge to edge. It is checked a few times a second at most.
  let yoursDue = 0, yoursTimer = 0;
  function showYours() {
    if (state.phase === 'result') return;
    const now = performance.now();
    if (now < yoursDue) { if (!yoursTimer) yoursTimer = setTimeout(() => { yoursTimer = 0; showYours(); }, yoursDue - now + 5); return; }
    yoursDue = now + 220;
    const c = sim && state.phase === 'mix' && state.drops.length ? sim.dominant() : null;
    $('yours').classList.toggle('empty', !c);
    $('yours').style.background = c ? rgbToHex(c) : '';
    $('pair').classList.toggle('live', !!c);
  }
  function renderMix() {
    const c = counts(state.drops), n = state.drops.length, mixing = state.phase === 'mix';
    showYours();
    $('landingHint').hidden = n > 0;
    document.querySelectorAll('.dab').forEach(b => {
      const k = b.dataset.k, badge = b.querySelector('.dab-count');
      badge.hidden = !c[k]; badge.textContent = c[k] || '';
      b.disabled = !mixing || n >= MAX_DROPS;
      b.setAttribute('aria-label', 'Throw ' + PIG[k].name + (c[k] ? ', ' + c[k] + ' on the canvas' : ''));
    });
    $('undo').disabled = !mixing || !n || busy > 0;
    $('wipe').disabled = !mixing || !n || busy > 0;
    const kinds = Object.keys(c).length;
    $('done').disabled = !mixing || kinds < 2 || busy > 0;   // one pigment alone is not a mix
    $('gatherBtn').disabled = !mixing || !n || busy > 0;
    if (mixing) {
      say($('statusMain'), 'Mix the sample');
      say($('statusSub'), !n ? 'Tap a pigment to throw it on the canvas.'
        : kinds < 2 ? 'Add a second pigment to make a mix.'
        : n >= MAX_DROPS ? 'That is all ' + MAX_DROPS + ' drops. Stir, undo, or press Done.'
        : n + ' of ' + MAX_DROPS + ' drops. ' + (strokeMode === 'auto' ? 'Stir to blend; swipe fast for ridges.' : 'Stir with your finger.'));
    }
  }

  /* ---------- result ---------- */
  function finish() {
    if (state.phase !== 'mix' || !state.drops.length) return;
    setTools(false);
    const { spot, q } = current();
    // The colour is judged as if stirred through; paint left in streaks costs points on top.
    const mine = counts(state.drops), mix = mixRecipe(mine), clean = matchPct(mix, spot.target, spot.slack);
    const streaks = Math.round(Math.min(STREAK_MAX, Math.max(0, sim.streak() - STREAK_FREE)));
    const pct = Math.max(0, clean - streaks);
    const m = mode();
    lastPassed = pct >= m.pass;
    if (lastPassed) state.results.push({ p: q.p, s: q.s, pct, mix, tries });   // only a pass goes on the round's record
    const key = spotKey(q.p, q.s);
    if (best[key] == null || pct > best[key]) { best[key] = pct; saveBest(); }

    setPhase('result');
    $('ringFill').style.background = 'linear-gradient(90deg, transparent 0 50%, ' + mix + ' 50% 100%)';
    $('ring').classList.add('on');
    zoomTo(spot, RESULT_SHARE);
    renderMix();
    $('yours').style.background = mix; $('yours').classList.remove('empty'); $('pair').classList.add('live');
    $('mixing').hidden = true; $('result').hidden = false;
    const n = state.drops.length, notes = review(mix, spot.target, mine, palette, clean, pct);
    $('direction').textContent = notes.headline;
    $('differs').textContent = notes.differs; $('differs').hidden = !notes.differs;
    const tips = notes.tips.slice();
    if (streaks) tips.push('Stir longer: streaks cost ' + streaks + (streaks === 1 ? ' point.' : ' points.'));
    $('tipList').textContent = '';
    tips.forEach(t => $('tipList').appendChild(el('li', null, t)));
    $('tips').hidden = !tips.length;
    keepBest(key, { pct: pct, mix: mix, used: mine, t: Date.now() });
    $('usedLabel').textContent = 'You used · ' + n + (n === 1 ? ' drop' : ' drops');
    $('usedChips').textContent = '';
    Object.keys(PIG).filter(k => mine[k]).forEach(k => {
      const chip = el('li', 'chip'), dot = el('i');
      dot.style.background = PIG[k].hex;
      chip.append(dot, document.createTextNode(mine[k] + ' ' + PIG[k].name));
      $('usedChips').appendChild(chip);
    });
    // The verdict sits under the score, beside the swatches, so the panel below is all feedback.
    $('statusSub').textContent = (lastPassed ? 'Passed' : 'Not passed') + ' · ' + m.name + ' needs ' + m.pass + '%';
    $('statusSub').classList.add('verdict'); $('statusSub').classList.toggle('passed', lastPassed);
    $('resultScroll').scrollTop = 0;
    requestAnimationFrame(fadeResult);
    const last = state.idx === state.queue.length - 1;
    $('next').textContent = !lastPassed ? 'Try again' : last ? 'See the results' : (state.single ? 'Next colour' : 'Next painting');
    countUp($('statusMain'), pct);
    fitFrame();
    $('next').focus({ preventScroll: true });
  }
  function countUp(node, pct) {
    if (noMotion()) { node.textContent = pct + '% match'; return; }
    const t0 = performance.now(), my = token;
    (function step(t) {
      if (my !== token) return;
      const f = Math.min(1, (t - t0) / 700);
      node.textContent = Math.round(pct * (1 - Math.pow(1 - f, 3))) + '% match';
      if (f < 1) requestAnimationFrame(step);
    })(t0);
  }
  function next() {
    if (state.phase !== 'result') return;
    if (!lastPassed) { startRound({ skipLook: true, drops: [], retry: true }); return; }   // same colour, clean canvas
    state.idx++;
    if (state.idx >= state.queue.length) showSummary(); else startRound();
  }

  function showSummary() {
    token++;
    const n = state.results.length, avg = n ? Math.round(state.results.reduce((a, r) => a + r.pct, 0) / n) : 0;
    $('summaryEyebrow').textContent = state.single ? 'Painting complete' : 'Round complete';
    $('summaryPct').textContent = avg + '%';
    $('summaryLede').textContent = 'Average match across ' + n + (n === 1 ? ' colour' : ' colours') + ' in ' + mode().name + ' mode.'
      + (!artistWasOpen && artistOpen() ? ' Every colour now clears Hard: Artist mode is unlocked in the gallery.' : '');
    const rows = $('rows');
    rows.textContent = '';
    state.results.forEach(r => {
      const p = PAINTINGS[r.p], li = el('li');
      const pair = el('div', 'pair'), a = el('div', 'swatch'), b = el('div', 'swatch');
      a.style.background = p.spots[r.s].target; b.style.background = r.mix;
      pair.append(a, b);
      const what = el('div', 'what');
      what.append(el('b', null, p.title), el('span', null, p.artist + (r.tries > 1 ? ' · ' + r.tries + ' tries' : '')));
      li.append(pair, what, el('span', 'pct', r.pct + '%'));
      rows.appendChild(li);
    });
    show('summary');
    $('summary').scrollTop = 0;
  }
  /* ---------- scrapbook ---------- */
  // The index: one framed tile per painting. Tapping a tile opens that painting's colours.
  function showBook() {
    const shelf = $('shelf');
    shelf.textContent = '';
    let kept = 0, total = 0;
    PAINTINGS.forEach((p, pi) => {
      const card = el('button', 'card');
      card.type = 'button';
      const frame = el('span', 'card-frame'), img = el('img');
      img.src = 'img/thumb/' + p.slug + '.jpg'; img.alt = ''; img.loading = 'lazy';
      frame.appendChild(img);
      const pips = el('span', 'pips');
      let done = 0;
      p.spots.forEach((sp, si) => {
        const g = book[spotKey(pi, si)], pip = el('span', 'pip');
        total++;
        if (g) { done++; kept++; pip.style.background = g.mix; pip.classList.add(g.pct >= 100 ? 'fine' : 'tried'); }
        pips.appendChild(pip);
      });
      card.append(frame, el('span', 'card-title', p.title), el('span', 'card-artist', done + ' of ' + p.spots.length + ' colours'), pips);
      card.setAttribute('aria-label', p.title + '. ' + done + ' of ' + p.spots.length + ' colours in your scrapbook.');
      card.addEventListener('click', () => smoothly(() => showBookPainting(pi)));
      shelf.appendChild(card);
    });
    $('bookCount').textContent = kept + ' of ' + total + ' colours';
    $('bookIndex').hidden = false; $('bookPainting').hidden = true;
    $('bookBack').textContent = '\u2190 Gallery';
    show('scrapbook');
    $('scrapbook').scrollTop = 0;
  }
  // One painting: its colours in order, each with the best mix so far, or an empty place waiting for one.
  function showBookPainting(pi) {
    const p = PAINTINGS[pi], list = $('pages');
    $('bookImage').src = 'img/' + p.slug + '.jpg';
    $('bookImage').alt = p.title + ' by ' + p.artist;
    $('bookTitle').textContent = p.title;
    $('bookByline').textContent = p.artist + ', ' + p.date;
    list.textContent = '';
    let done = 0;
    p.spots.forEach((sp, si) => {
      const g = book[spotKey(pi, si)], li = el('li', 'page' + (g ? '' : ' blank')), head = el('div', 'page-head');
      const pair = el('div', 'pair'), a = el('div', 'swatch'), b = el('div', 'swatch');
      const what = el('div', 'what');
      what.appendChild(el('b', null, sp.name ? sp.name.charAt(0).toUpperCase() + sp.name.slice(1) : 'Colour ' + (si + 1)));
      if (g) {
        done++;
        a.style.background = sp.target; b.style.background = g.mix;
        pair.setAttribute('role', 'img'); pair.setAttribute('aria-label', 'The sample and your best mix');
        let when = '';
        try { when = new Date(g.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch (e) { when = ''; }
        what.appendChild(el('span', null, 'Your best mix' + (when ? ' · ' + when : '')));
        pair.append(a, b);
        head.append(pair, what, el('span', 'pct' + (g.pct >= 100 ? ' perfect' : ''), g.pct + '%'));
        const keys = Object.keys(PIG).filter(k => g.used[k]), drops = keys.reduce((n, k) => n + g.used[k], 0);
        const chips = el('ul', 'chips');
        chips.setAttribute('aria-label', drops + (drops === 1 ? ' drop' : ' drops') + ' of ' + keys.length + (keys.length === 1 ? ' pigment' : ' pigments'));
        keys.forEach(k => {
          const chip = el('li', 'chip'), dot = el('i');
          dot.style.background = PIG[k].hex;
          chip.append(dot, document.createTextNode(g.used[k] + ' ' + PIG[k].name));
          chips.appendChild(chip);
        });
        li.append(head, chips);
      } else {
        a.classList.add('empty'); b.classList.add('empty');
        pair.append(a, b);
        what.appendChild(el('span', null, 'Not mixed yet'));
        head.append(pair, what);
        li.appendChild(head);
      }
      list.appendChild(li);
    });
    $('bookCount').textContent = done + ' of ' + p.spots.length + ' colours';
    $('bookIndex').hidden = true; $('bookPainting').hidden = false;
    $('bookBack').textContent = '\u2190 Scrapbook';
    $('scrapbook').scrollTop = 0;
  }

  function leave() { setTools(false); token++; state.queue = []; renderHome(); show('home'); fitModes(); }
  // The page's own ways back to the gallery take the history step back too, which is what brings the gallery up.
  function goHome() { if (deep) history.back(); else smoothly(leave); }
  // Back, from the browser or the phone, undoes one thing: it closes the How to play card, turns a scrapbook page
  // back to the scrapbook, and from any other screen returns to the gallery.
  let carded = false;
  window.addEventListener('popstate', () => {
    if (carded) { carded = false; closeCard(); return; }
    if (!deep) return;
    if (state.screen === 'scrapbook' && !$('bookPainting').hidden) { smoothly(showBook); try { history.pushState({ away: 1 }, ''); } catch (e) { /* history unavailable */ } return; }
    deep = false; smoothly(leave);
  });

  /* ---------- wiring ---------- */
  $('begin').addEventListener('click', () => smoothly(() => beginSession(randomQueue(), false)));
  $('again').addEventListener('click', () => smoothly(() => beginSession(randomQueue(), false)));
  $('toGallery').addEventListener('click', goHome);
  $('openBook').addEventListener('click', () => smoothly(showBook));
  // How to play opens as a card over the menu. Escape, the button, or a tap outside the card closes it.
  $('openHow').addEventListener('click', () => {
    smoothly(() => { const d = $('howTo'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); });
    try { history.pushState({ card: 1 }, ''); carded = true; } catch (e) { /* history unavailable */ }
  });
  function closeCard() { smoothly(() => $('howTo').close()); }
  $('howTo').addEventListener('cancel', e => { e.preventDefault(); closeCard(); });   // Escape fades it out like the button does
  // Closed any other way, the card takes its history step with it.
  $('howTo').addEventListener('close', () => { if (carded) { carded = false; history.back(); } });
  $('howClose').addEventListener('click', closeCard);

  /* ---------- settings ---------- */
  function showSettings() {
    const kept = Object.keys(book).length, tried = Object.keys(best).length;
    $('resetNote').textContent = kept || tried ? kept + ' best ' + (kept === 1 ? 'mix' : 'mixes') + ' kept so far.' : 'Nothing saved yet.';
    $('resetAsk').disabled = !(kept || tried);
    $('resetSure').hidden = true; $('resetAsk').hidden = false;
    $('calmSwitch').setAttribute('aria-pressed', String(calm));
    show('settings');
    $('settings').scrollTop = 0;
  }
  $('openSettings').addEventListener('click', () => smoothly(showSettings));
  $('setBack').addEventListener('click', goHome);
  $('calmSwitch').addEventListener('click', () => {
    calm = !calm;
    try { localStorage.setItem(CALM_KEY, calm ? '1' : '0'); } catch (e) { /* storage unavailable */ }
    document.documentElement.classList.toggle('calm', calm);
    $('calmSwitch').setAttribute('aria-pressed', String(calm));
  });
  // Erasing progress takes two taps: ask, then confirm.
  $('resetAsk').addEventListener('click', () => smoothly(() => { $('resetSure').hidden = false; $('resetAsk').hidden = true; }));
  $('resetNo').addEventListener('click', () => smoothly(() => { $('resetSure').hidden = true; $('resetAsk').hidden = false; }));
  $('resetYes').addEventListener('click', () => {
    Object.keys(best).forEach(k => delete best[k]);
    Object.keys(book).forEach(k => delete book[k]);
    try { localStorage.setItem(BEST_KEY, '{}'); localStorage.setItem(BOOK_KEY, '{}'); } catch (e) { /* storage unavailable */ }
    smoothly(showSettings);
  });
  $('howTo').addEventListener('click', e => { if (e.target === $('howTo')) closeCard(); });
  $('bookBack').addEventListener('click', () => { if ($('bookPainting').hidden) goHome(); else smoothly(showBook); });
  $('summaryGallery').addEventListener('click', goHome);
  $('peek').addEventListener('click', () => { if (state.phase === 'mix') setPeek(!peeking); });
  $('gatherBtn').addEventListener('click', gather);
  $('strokeBtn').addEventListener('click', () => { strokeMode = strokeMode === 'auto' ? 'smooth' : strokeMode === 'smooth' ? 'ridgy' : 'auto'; showStrokeTools(); renderMix(); });
  $('fingerBtn').addEventListener('click', () => { fineFinger = !fineFinger; showStrokeTools(); });
  showStrokeTools();
  $('stripBtn').addEventListener('click', () => { if (state.phase === 'mix') setStrip($('strip').hidden); });
  $('strip').addEventListener('pointerdown', stripDown);
  $('strip').addEventListener('pointermove', stripMove);
  $('strip').addEventListener('pointerup', stripUp);
  $('strip').addEventListener('pointercancel', stripUp);
  $('skip').addEventListener('click', () => { if (state.phase !== 'mix' && state.phase !== 'result') enterMix(); });
  $('undo').addEventListener('click', () => {
    smoothly(() => {
      if (state.phase !== 'mix' || busy || !state.drops.length) return;
      state.drops.pop(); sim.restore(undoStack.pop());      // back to the canvas as it was before that drop landed
      soilAll(); drawPaint(); renderMix();
    });
  });
  $('wipe').addEventListener('click', () => {
    smoothly(() => {
      if (state.phase !== 'mix' || busy) return;
      state.drops = []; undoStack = []; sim.clear();
      soilAll(); drawPaint(); renderMix();
    });
  });
  $('paint').addEventListener('pointerdown', stirStart);
  $('paint').addEventListener('pointermove', stirMove);
  $('paint').addEventListener('pointerup', stirEnd);
  $('paint').addEventListener('pointercancel', stirEnd);
  $('done').addEventListener('click', () => smoothly(finish));
  $('next').addEventListener('click', () => smoothly(next));
  document.addEventListener('keydown', e => {
    if (state.screen !== 'play' || state.phase !== 'mix' || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = '1234567890'.indexOf(e.key), keys = palette;
    if (i >= 0 && keys[i]) addDrop(keys[i], document.querySelectorAll('.dab')[i]);
  });
  if (window.ResizeObserver) new ResizeObserver(() => { fitFrame(); fadeResult(); }).observe($('stage')); else window.addEventListener('resize', () => { fitFrame(); fadeResult(); });
  window.addEventListener('resize', fitModes);
  // A phone may drop the canvas's picture while the game is out of sight, so it is drawn again on the way back.
  const redraw = () => { if (!document.hidden && sim && state.screen === 'play') { soilAll(); drawPaint(); } };
  document.addEventListener('visibilitychange', redraw);
  window.addEventListener('pageshow', redraw);
  $('resultScroll').addEventListener('scroll', fadeResult, { passive: true });

  // A greeting under the title: a plain welcome on the first visit, welcome back after that.
  function greet() {
    const VISIT_KEY = 'restoration-room.visited.v1';
    let returning = Object.keys(book).length > 0 || Object.keys(best).length > 0;
    try { returning = returning || !!localStorage.getItem(VISIT_KEY); localStorage.setItem(VISIT_KEY, '1'); } catch (e) { /* storage unavailable */ }
    const hour = new Date().getHours();
    const time = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
    $('welcome').textContent = time + ', and welcome' + (returning ? ' back' : '') + '.';
  }
  // The start screen leaves on a tap or a key press, and the gallery behind it becomes usable.
  function endLaunch() {
    const l = $('launch');
    if (l.classList.contains('out')) return;
    l.classList.add('out');
    $('app').inert = false;
    setTimeout(() => { l.hidden = true; }, 500);
    $('homeTitle').focus({ preventScroll: true });
  }
  document.documentElement.classList.toggle('plain', !document.startViewTransition);
  greet();
  renderHome();
  show('home');
  $('launch').addEventListener('click', endLaunch);
  setTimeout(() => { if (!$('launch').classList.contains('out')) $('launch').focus({ preventScroll: true }); }, 50);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fitNames(); fitModes(); });
})();
