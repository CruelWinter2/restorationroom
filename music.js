// Background music: quiet piano pieces from the files in music/, played one after another in a shuffled order.
// Browsers only allow sound after a touch, so the first tap anywhere starts it. The on/off choice is remembered.
(() => {
  'use strict';
  // Three Chopin nocturnes recorded for Musopen's "Set Chopin Free" project and released into the public domain (CC0 1.0),
  // from archive.org/details/musopen-chopin. gain evens out how loud the three recordings are.
  const TRACKS = [
    { file: 'chopin-nocturne-op9-no2.mp3', title: 'Nocturne in E-flat, Op. 9 No. 2', by: 'Chopin', gain: 0.6 },
    { file: 'chopin-nocturne-op55-no2.mp3', title: 'Nocturne in E-flat, Op. 55 No. 2', by: 'Chopin', gain: 1 },
    { file: 'chopin-nocturne-op72-no1.mp3', title: 'Nocturne in E minor, Op. 72 No. 1', by: 'Chopin', gain: 0.8 },
    // "Gymnopedie No 1" Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0,
    // https://creativecommons.org/licenses/by/4.0/ . The credit on the menu must stay while this piece is used.
    { file: 'satie-gymnopedie-no1.mp3', title: 'Gymnop\u00e9die No. 1', by: 'Satie, played by Kevin MacLeod', gain: 0.55 }
  ];
  const KEY = 'restoration-room.music.v1', VOL_KEY = 'restoration-room.volume.v1';
  let level = 0.5;             // the volume slider, 0 to 1
  try { const v = parseFloat(localStorage.getItem(VOL_KEY)); if (v >= 0 && v <= 1) level = v; } catch (e) { /* storage unavailable */ }
  let on = true, started = false, order = [], at = 0, fade = 0, watch = 0;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch (e) { /* storage unavailable */ }
  const audio = new Audio();
  audio.preload = 'none'; audio.volume = 0;

  function shuffle(last) {
    order = TRACKS.map((t, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    if (order.length > 1 && order[0] === last) order.push(order.shift());   // never the same piece twice running
    at = 0;
  }
  const loud = () => level * ((TRACKS[order[at]] || {}).gain || 1);
  function label() {
    const t = TRACKS[order[at]];
    document.querySelectorAll('.music').forEach(b => {
      b.setAttribute('aria-pressed', String(on));
      const w = b.querySelector('.music-word'); if (w) w.textContent = on ? 'Music On' : 'Music Off';
      b.title = on && t && started ? t.title + ', ' + t.by : 'Music';
    });
    document.querySelectorAll('.now-playing').forEach(line => { line.textContent = on && started && t ? 'Now playing: ' + t.title + ', ' + t.by : line.dataset.idle || ''; });
    // The volume sliders are only there while the music is on.
    document.querySelectorAll('.vol').forEach(v => { (v.closest('.vol-row') || v).hidden = !on; });
    document.querySelectorAll('.music-vol').forEach(r => { const pct = Math.round(level * 100); r.value = pct; r.style.setProperty('--v', pct + '%'); });
  }
  function ramp(to, then) {
    cancelAnimationFrame(fade);
    const from = audio.volume, t0 = performance.now(), ms = 900;
    (function step(now) {
      // A frame's time can be a hair before t0, so keep both the step and the volume inside their ranges.
      const k = Math.max(0, Math.min(1, (now - t0) / ms));
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * k));
      if (k < 1) fade = requestAnimationFrame(step); else if (then) then();
    })(t0);
  }
  function play() {
    if (!TRACKS.length || !on || document.hidden) return;
    if (!order.length) shuffle();
    const src = 'music/' + TRACKS[order[at]].file;
    if (!audio.src.endsWith(src)) audio.src = src;
    // If a piece will not load at all (no sound and no error), move on rather than sit silent.
    clearTimeout(watch);
    const mine = audio.src;
    watch = setTimeout(() => { if (on && !document.hidden && audio.src === mine && audio.readyState === 0) next(); }, 20000);
    const p = audio.play();
    if (p && p.then) p.then(() => { started = true; ramp(loud()); label(); }).catch(() => { /* needs a touch first; the next tap tries again */ });
  }
  let moved = 0;
  function next() {
    if (performance.now() - moved < 800) return;   // one piece ending must only ever advance by one
    moved = performance.now();
    const last = order[at];
    at++; if (at >= order.length) shuffle(last); audio.removeAttribute('src'); play();
  }
  audio.addEventListener('ended', next);
  audio.addEventListener('error', () => { if (started) setTimeout(next, 1500); });   // a missing file should not stop the rest

  function toggle() {
    on = !on;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) { /* storage unavailable */ }
    if (on) play(); else ramp(0, () => audio.pause());
    // the volume row comes and goes without the rows under it jumping
    if (window.smoothly) window.smoothly(label); else label();
  }
  document.querySelectorAll('.music').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggle(); }));
  document.querySelectorAll('.music-vol').forEach(r => r.addEventListener('input', () => {
    level = Math.max(0, Math.min(1, r.value / 100));
    try { localStorage.setItem(VOL_KEY, String(level)); } catch (e) { /* storage unavailable */ }
    cancelAnimationFrame(fade);
    if (on && !audio.paused) audio.volume = Math.max(0, Math.min(1, loud()));
    label();
  }));
  // The first touch of any kind unlocks sound. Browsers differ on which part of a tap counts (a finger going down
  // does not on some phones, lifting it does), so listen for all of them until the music has started.
  const unlock = () => { if (on && audio.paused && !document.hidden) play(); };
  ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, true));
  // Silent while the game is in the background.
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); else if (on && started) play(); });
  // The phone app says for itself when it is put away and brought back.
  window.addEventListener('apppause', () => audio.pause());
  window.addEventListener('appresume', () => { if (on && started && !document.hidden) play(); });
  label();
})();
