import {
  PRESETS, ROWS, STEPS, SCALE, SOUNDS, BARS, BPM_MIN, BPM_MAX,
  soundById, newSong, setCell, loopBeats, occurrences, Clock, cleanSong, encodeWav, clamp, mod, rowIndex, padIndex,
} from './core.js';
import { createEngine, setTempo, startVoice, playNote, playStep, silenceLoop, renderWav } from './engine.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(`beats.${k}`)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`beats.${k}`, JSON.stringify(v)); return true; } catch { return false; } },
};

/* ---------- song state ---------- */

// Songs are never changed in place, so undo only has to keep old references.
let song = cleanSong(store.get('current')) || newSong('house');
let history = [];
let sound = soundById(store.get('sound')) || SOUNDS[0];
let layer = song.notes.reduce((m, n) => Math.max(m, n.l), 0);
let draftTimer = 0;

function change(next, { undo = true, load = false } = {}) {
  if (undo) { history.push({ song, load }); if (history.length > 60) history.shift(); }
  song = { ...song, ...next };
  songChanged();
}
function undo() {
  const h = history.pop();
  if (!h) return;
  // Speed and loop length are not undo steps, so keep them unless a whole beat was swapped.
  song = h.load ? h.song : { ...h.song, id: song.id, name: song.name, bpm: song.bpm, bars: song.bars };
  passSeen = null;
  songChanged();
}
function songChanged() {
  $('song-name').textContent = song.name;
  $('undo').disabled = !history.length;
  $('bars').textContent = song.bars === 1 ? '1 bar' : `${song.bars} bars`;
  $('bpm').textContent = `${song.bpm} BPM`;
  const t = $('tempo');
  t.style.setProperty('--v', (song.bpm - BPM_MIN) / (BPM_MAX - BPM_MIN));
  t.classList.toggle('fast', song.bpm >= (BPM_MIN + BPM_MAX) / 2); // the number sits clear of the marker
  t.setAttribute('aria-valuenow', song.bpm);
  cells.forEach((c) => c.el.setAttribute('aria-pressed', song.rows[c.r][c.s] === 'x'));
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => store.set('current', song), 300);
}

/* ---------- audio and transport ---------- */

let E = null, clock = null, horizon = 0, ticker = 0, recording = false, passSeen = null, wake = null;

// iPhones mute this kind of audio in Silent Mode unless the page asks to be treated as a music player.
// Safari quietly ignores that request inside another site's frame (as in the Claude app), and there
// a playing <audio> element has the same effect, so loop half a second of silence.
let hush = null;
function playThroughSilentMode() {
  try { navigator.audioSession.type = 'playback'; if (navigator.audioSession.type === 'playback') return; } catch { /* older iOS */ }
  if (!navigator.maxTouchPoints) return;
  hush = document.createElement('audio');
  hush.setAttribute('x-webkit-airplay', 'deny');
  hush.loop = true;
  hush.src = `data:audio/wav;base64,${btoa(Array.from(new Uint8Array(encodeWav([new Float32Array(22050)], 44100)), (b) => String.fromCharCode(b)).join(''))}`;
}

// iPhones only let sound start from a finished tap, so this runs on every one.
function unlock() {
  if (!E) {
    playThroughSilentMode();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    E = createEngine(new Ctx({ latencyHint: 'interactive' }));
    setTempo(E, song.bpm, 0);
  }
  if (hush?.paused && !document.hidden) hush.play().catch(() => {}); // refused outside a tap; the next one retries
  if (E.ctx.state !== 'running') return E.ctx.resume().catch(() => {});
}
for (const type of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(type, unlock, { capture: true, passive: true });

const spb = () => 60 / song.bpm;

async function play() {
  if (clock) return;
  setTimeout(() => { if (E?.ctx.state !== 'running') toast('Sound has not started. Tap Play again.'); }, 1200);
  await unlock();
  if (clock) return;
  $('start').hidden = true;
  clock = new Clock(E.ctx.currentTime + 0.06, song.bpm);
  horizon = 0;
  tick();
  ticker = setInterval(tick, 25);
  document.body.classList.add('playing');
  $('play').setAttribute('aria-label', 'Stop');
  navigator.wakeLock?.request('screen').then((w) => { if (clock) wake = w; else w.release(); }).catch(() => {});
}
function stop() {
  if (!clock) return;
  setRecording(false);
  clearInterval(ticker);
  clock = null;
  silenceLoop(E);
  document.body.classList.remove('playing');
  $('play').setAttribute('aria-label', 'Play');
  wake?.release().catch(() => {}); wake = null;
}

// Queue everything due in the next moment. The timer can be late; the audio clock is not.
function tick() {
  if (!clock || E.ctx.state !== 'running') return;
  const now = E.ctx.currentTime;
  if (clock.time(horizon) < now - 0.15) horizon = clock.at(now); // skip, rather than cram in, what a stall missed
  if (clock.bpm !== song.bpm) { clock.setBpm(song.bpm, horizon); setTempo(E, song.bpm, now); }
  const to = clock.at(now + 0.12);
  if (to <= horizon) return;
  for (let s = Math.ceil(horizon * 4); s / 4 < to; s++) playStep(E, song, s, clock.time(s / 4), spb());
  const len = loopBeats(song);
  for (const n of song.notes) if (n.t < len) for (const b of occurrences(n.t, len, horizon, to)) playNote(E, n, clock.time(b), spb());
  horizon = to;
}

// The beat the player was hearing when an event happened, not the one being computed.
function heardBeat(e) {
  const late = clamp((performance.now() - (e?.timeStamp ?? performance.now())) / 1000, 0, 0.1);
  const out = clamp(E.ctx.outputLatency || E.ctx.baseLatency || 0, 0, 0.4);
  return clock.at(E.ctx.currentTime - late - out);
}

function setRecording(on) {
  if (!on) for (const h of held.values()) keep(h);
  recording = on;
  passSeen = null;
  $('rec').setAttribute('aria-pressed', on);
  $('rec').querySelector('span').textContent = on ? 'Recording' : 'Record';
  document.body.classList.toggle('recording', on);
}

/* ---------- playing by hand ---------- */

const held = new Map(); // pointer or key -> the note it is holding

function press(key, x, y, e) {
  if (!E) { unlock(); if (!E) return; }
  release(key, e);
  const h = { s: sound.id, x, y, born: performance.now(), voice: startVoice(E, sound.id, E.ctx.currentTime, x, y, spb()), rec: null };
  if (recording && clock) h.rec = { from: heardBeat(e), p: [[0, x, y]] };
  held.set(key, h);
  taps++;
}
function slide(key, x, y, e) {
  const h = held.get(key);
  if (!h) return;
  h.x = x; h.y = y;
  h.voice.move(E.ctx.currentTime, x, y);
  if (!h.rec || !clock) return;
  const at = heardBeat(e) - h.rec.from, last = h.rec.p[h.rec.p.length - 1];
  if (at - last[0] > 0.04 && at < loopBeats(song)) h.rec.p.push([round(at), round(x), round(y)]);
}
function release(key, e) {
  const h = held.get(key);
  if (!h) return;
  held.delete(key);
  h.voice.stop(E.ctx.currentTime);
  keep(h, e);
  ghosts.push({ s: h.s, x: h.x, y: h.y, at: performance.now(), life: 320 });
}
const round = (v) => Math.round(v * 1e4) / 1e4;

// Turn a finished tap into part of the loop. Each time round the loop is one undo step.
function keep(h, e) {
  if (!h.rec || !clock) return;
  const { from, p } = h.rec, len = loopBeats(song), pass = Math.floor(from / len);
  h.rec = null;
  const isNewPass = pass !== passSeen;
  if (isNewPass) { passSeen = pass; layer++; }
  const note = { s: h.s, t: round(mod(from, len)) % len, d: clamp(round(heardBeat(e) - from), 0.01, len), l: layer, p };
  change({ notes: [...song.notes, note] }, { undo: isNewPass });
}

const surface = $('surface');
const spot = (e) => {
  const r = surface.getBoundingClientRect();
  return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)];
};
surface.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  try { surface.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
  press(e.pointerId, ...spot(e), e);
});
surface.addEventListener('pointermove', (e) => slide(e.pointerId, ...spot(e), e));
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(type, (e) => release(e.pointerId, e));
// Stops iOS zooming, selecting and showing its magnifier during fast taps.
for (const el of [surface, $('grid'), $('tempo')]) for (const type of ['touchstart', 'touchmove']) el.addEventListener(type, (e) => e.preventDefault(), { passive: false });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('gesturestart', (e) => e.preventDefault());

const KEYS = 'asdfghjk';
addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  const i = KEYS.indexOf(e.key.toLowerCase());
  if (i >= 0 && $('grid').hidden) {
    const [x, y] = sound.pads ? [i % 2 ? 0.75 : 0.25, 1 - (Math.floor((i % 6) / 2) + 0.5) / 3] : [0.5, (i + 0.5) / SCALE.length];
    press(`key${i}`, x, y, e);
  } else if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); clock ? stop() : play(); }
});
addEventListener('keyup', (e) => release(`key${KEYS.indexOf(e.key.toLowerCase())}`, e));

const letGo = () => { for (const key of [...held.keys()]) release(key); };
addEventListener('blur', letGo);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { letGo(); stop(); hush?.pause(); store.set('current', song); }
});

/* ---------- drawing ---------- */

const ghosts = [];
let taps = 0;

function fit(canvas) {
  const d = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
  const g = canvas.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  return [g, w, h];
}
const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif';

function drawSurface(beat) {
  const [g, w, h] = fit(surface);
  if (!w) return;
  const c = sound.color, now = performance.now(), len = loopBeats(song), pads = sound.pads;
  g.fillStyle = '#0a0a0c'; g.fillRect(0, 0, w, h);
  const pulse = beat === null ? 0 : Math.max(0, 1 - mod(beat, 1) * 2.5) * 0.06;

  // How brightly each zone is lit: by a finger, or more softly by the loop playing back.
  const count = pads ? 6 : SCALE.length, lit = new Array(count).fill(0);
  const zone = (x, y) => (pads ? padIndex(x, y) : rowIndex(y));
  for (const t of held.values()) if (t.s === sound.id) lit[zone(t.x, t.y)] = pads ? Math.max(0.25, 1 - (now - t.born) / 260) : 1;
  if (beat !== null) for (const n of song.notes) {
    if (n.s !== sound.id || n.t >= len) continue;
    const at = mod(beat - n.t, len), show = pads ? 0.35 : n.d;
    if (at >= show) continue;
    const q = n.p.findLast((k) => k[0] <= at) || n.p[0], z = zone(q[1], q[2]);
    lit[z] = Math.max(lit[z], 0.5);
  }
  for (let i = 0; i < count; i++) {
    const [x, y, bw, bh] = pads ? [((i % 2) * w) / 2, (Math.floor(i / 2) * h) / 3, w / 2, h / 3] : [0, h - ((i + 1) * h) / count, w, h / count];
    g.globalAlpha = 0.1 + (pads ? 0.05 : (i / count) * 0.12) + pulse + lit[i] * 0.72;
    g.fillStyle = c;
    g.beginPath();
    const gap = pads ? 3 : 1.5;
    if (g.roundRect) g.roundRect(x + gap, y + gap, bw - gap * 2, bh - gap * 2, pads ? 18 : 8); else g.rect(x + gap, y + gap, bw - gap * 2, bh - gap * 2);
    g.fill();
    if (pads) {
      g.globalAlpha = 1; g.fillStyle = lit[i] > 0.45 ? '#0a0a0c' : c;
      g.font = `700 18px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(pads[i], x + bw / 2, y + bh / 2);
    }
  }
  while (ghosts.length && now - ghosts[0].at > ghosts[0].life) ghosts.shift();
  const ring = (x, y, r, a, color) => { g.globalAlpha = a; g.strokeStyle = color; g.lineWidth = 4; g.beginPath(); g.arc(x * w, (1 - y) * h, r, 0, 7); g.stroke(); };
  for (const o of ghosts) { const k = (now - o.at) / o.life; ring(o.x, o.y, 44 + k * 50, (1 - k) * 0.8, soundById(o.s).color); }
  for (const t of held.values()) ring(t.x, t.y, 44 + Math.sin(now / 60) * 3, 1, '#fff');
  if (!pads && taps < 6 && !held.size) {
    g.globalAlpha = 0.9; g.fillStyle = '#fff'; g.font = `600 17px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('Tap, hold or slide', w / 2, h / 2);
  }
  g.globalAlpha = 1;
}

function drawStrip(beat) {
  const [g, w, h] = fit($('strip')), len = loopBeats(song);
  if (!w) return;
  for (let b = 1; b < len; b++) { g.fillStyle = b % 4 ? '#26262e' : '#5a5a68'; g.fillRect((b / len) * w - 0.5, 0, 1, h); }
  const mark = (s, t, d, y) => {
    g.fillStyle = soundById(s).color;
    const x = (t / len) * w, bw = Math.max(4, (d / len) * w), top = 5 + (1 - y) * (h - 15);
    g.fillRect(x, top, bw, 5);
    if (x + bw > w) g.fillRect(x - w, top, bw, 5);
  };
  for (const n of song.notes) if (n.t < len) mark(n.s, n.t, soundById(n.s).pads ? 0 : n.d, n.p[0][2]);
  if (beat === null) return;
  for (const t of held.values()) if (t.rec) mark(t.s, mod(t.rec.from, len), Math.max(0, beat - t.rec.from), t.rec.p[0][2]);
  g.fillStyle = '#fff'; g.fillRect((mod(beat, len) / len) * w - 1, 0, 2.5, h);
}

let litStep = -1;
function frame() {
  const beat = clock ? Math.max(0, heardBeat()) : null;
  drawStrip(beat);
  if ($('grid').hidden) drawSurface(beat);
  const s = beat === null || $('grid').hidden ? -1 : Math.floor(mod(beat, 4) * 4);
  if (s !== litStep) { litStep = s; cells.forEach((c) => c.el.classList.toggle('now', c.s === s)); }
  requestAnimationFrame(frame);
}

/* ---------- sound picker, grid, speed ---------- */

for (const s of SOUNDS) {
  const b = document.createElement('button');
  b.textContent = s.name; b.dataset.s = s.id;
  b.setAttribute('role', 'radio');
  b.style.setProperty('--k', s.color);
  // Switch as the finger lands, so a sound can be changed while another is held.
  b.addEventListener('pointerdown', () => pick(s));
  b.addEventListener('click', () => pick(s));
  $('rail').append(b);
}
function pick(s) {
  sound = s;
  store.set('sound', s.id);
  document.documentElement.style.setProperty('--c', s.color);
  for (const b of $('rail').children) b.setAttribute('aria-checked', b.dataset.s === s.id);
}

const ROW_COLORS = ['#ff3d8b', '#ffb02e', '#ffe52e', '#2ee6ff', '#38f0a0', '#e9ecf5', '#b6ff2e'];
const cells = [];
ROWS.forEach((name, r) => { const l = document.createElement('span'); l.className = 'r'; l.style.setProperty('--r', r); l.textContent = name; $('grid').append(l); });
for (let s = 0; s < STEPS; s++) {
  const l = document.createElement('span');
  l.className = 's'; l.style.setProperty('--s', s); l.textContent = s % 4 ? '' : s / 4 + 1;
  $('grid').append(l);
  for (let r = 0; r < ROWS.length; r++) {
    const el = document.createElement('button');
    el.style.cssText = `--r:${r};--s:${s};--k:${ROW_COLORS[r]}`;
    if (s % 4 === 0) el.className = 'on-beat';
    el.setAttribute('aria-label', `${ROWS[r]}, step ${s + 1}`);
    const cell = { el, r, s };
    el.addEventListener('click', (e) => { if (e.detail === 0) paint(cell, song.rows[r][s] !== 'x', true); }); // keyboard and VoiceOver
    cells.push(cell);
    $('grid').append(el);
  }
}
const paints = new Map(); // each finger draws or erases, whichever its first square needed
function paint(cell, on, first) {
  if ((song.rows[cell.r][cell.s] === 'x') === on) return;
  change({ rows: setCell(song.rows, cell.r, cell.s, on) }, { undo: first });
  if (on && !clock && E) playStep(E, { ...song, rows: song.rows.map((_, r) => (r === cell.r ? '................'.replace(/./g, (c, i) => (i === cell.s ? 'x' : c)) : '................')) }, cell.s, E.ctx.currentTime + 0.01, spb());
}
const cellAt = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); return cells.find((c) => c.el === el); };
$('grid').addEventListener('pointerdown', (e) => {
  const c = cellAt(e);
  if (!c || e.button > 0) return;
  const on = song.rows[c.r][c.s] !== 'x';
  paints.set(e.pointerId, on);
  paint(c, on, true);
});
$('grid').addEventListener('pointermove', (e) => { if (paints.has(e.pointerId)) { const c = cellAt(e); if (c) paint(c, paints.get(e.pointerId), false); } });
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => paints.delete(e.pointerId));

const setBpm = (v) => change({ bpm: clamp(Math.round(v), BPM_MIN, BPM_MAX) }, { undo: false });
const tempo = $('tempo');
let tempoDrag = null;
const dragTempo = (e) => { const r = tempo.getBoundingClientRect(); setBpm(BPM_MIN + ((e.clientX - r.left) / r.width) * (BPM_MAX - BPM_MIN)); };
tempo.addEventListener('pointerdown', (e) => { tempoDrag = e.pointerId; try { tempo.setPointerCapture(e.pointerId); } catch { /* already lifted */ } dragTempo(e); });
tempo.addEventListener('pointermove', (e) => { if (e.pointerId === tempoDrag) dragTempo(e); });
for (const type of ['pointerup', 'pointercancel']) tempo.addEventListener(type, () => { tempoDrag = null; });
tempo.addEventListener('keydown', (e) => {
  const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
  if (d) { e.preventDefault(); setBpm(song.bpm + d); }
});
$('slower').onclick = () => setBpm(song.bpm - 1);
$('faster').onclick = () => setBpm(song.bpm + 1);

$('start').onclick = play;
$('play').onclick = () => (clock ? stop() : play());
$('rec').onclick = async () => { if (recording) return setRecording(false); await play(); showGrid(false); setRecording(true); };
$('undo').onclick = undo;
$('bars').onclick = () => { change({ bars: BARS[(BARS.indexOf(song.bars) + 1) % BARS.length] }, { undo: false }); passSeen = null; };
function showGrid(on) {
  letGo();
  $('grid').hidden = !on; $('surface').hidden = $('rail').hidden = on;
  $('start').hidden = on || !!clock || !!E;
  $('edit').setAttribute('aria-pressed', on);
}
$('edit').onclick = () => showGrid($('grid').hidden);

/* ---------- beats and saving ---------- */

let toastTimer = 0;
function toast(text) {
  $('toast').textContent = text; $('toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 1800);
}
const library = () => (store.get('library') || []).map(cleanSong).filter((s) => s?.id);

for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}
$('open-beats').onclick = () => { showBeats(); $('beats').showModal(); };
$('open-save').onclick = () => {
  setRecording(false);
  forgetAudio();
  $('save-name').value = song.name;
  showSave();
  $('save').showModal();
  document.activeElement.blur(); // do not throw the keyboard up over the sheet
};

function load(next) {
  setRecording(false);
  change(next, { load: true });
  layer = song.notes.reduce((m, n) => Math.max(m, n.l), 0);
}
function showBeats() {
  $('presets').replaceChildren(...PRESETS.map((p) => {
    const b = document.createElement('button'), small = document.createElement('small');
    b.textContent = p.name; small.textContent = `${p.bpm} BPM`; b.append(small);
    b.setAttribute('aria-pressed', !song.id && song.preset === p.id);
    // A new beat goes under what you have recorded, so layers can be tried over all six.
    b.onclick = () => { load({ ...newSong(p.id), bars: song.bars, notes: song.notes }); showBeats(); play(); };
    return b;
  }));
  const list = library();
  $('saved').replaceChildren(...list.map((s) => {
    const li = document.createElement('li'), open = document.createElement('button'), del = document.createElement('button');
    open.textContent = s.name;
    open.onclick = () => { load(s); $('beats').close(); play(); };
    del.textContent = 'Delete'; del.className = 'quiet'; del.setAttribute('aria-label', `Delete ${s.name}`);
    del.onclick = () => {
      if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = 'Sure?'; setTimeout(() => { delete del.dataset.sure; del.textContent = 'Delete'; }, 2500); return; }
      store.set('library', library().filter((x) => x.id !== s.id));
      if (song.id === s.id) change({ id: null }, { undo: false });
      showBeats();
    };
    li.append(open, del);
    return li;
  }));
  if (!list.length) { const p = document.createElement('p'); p.textContent = 'Nothing yet. Beats you save show up here.'; $('saved').append(p); }
}

const isSaved = () => !!song.id && library().some((s) => s.id === song.id);
function showSave() {
  $('save-go').textContent = isSaved() ? 'Save changes' : 'Save this beat';
  $('save-copy').hidden = !isSaved();
  $('clear').hidden = !song.notes.length;
}
function save(asNew) {
  const id = !asNew && isSaved() ? song.id : `b${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const list = library();
  let name = $('save-name').value.trim() || song.name;
  if (asNew && list.some((s) => s.name === name)) { let n = 2; while (list.some((s) => s.name === `${name} ${n}`)) n++; name = `${name} ${n}`.slice(0, 40); }
  const next = { ...song, id, name };
  if (!store.set('library', [next, ...list.filter((s) => s.id !== id)])) { $('save-note').textContent = 'This phone would not store it. Its storage may be full, or private browsing may be on.'; return; }
  navigator.storage?.persist?.().catch(() => {});
  change({ id, name }, { undo: false });
  $('save').close();
  toast(`Saved “${name}”`);
}
$('save-go').onclick = () => save(false);
$('save-copy').onclick = () => save(true);
$('clear').onclick = () => { change({ notes: [] }); $('save').close(); toast('Cleared. Undo brings it back.'); };
$('save-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

// Rendering takes a moment and the share sheet needs a fresh tap, so it is one button in two steps.
let audio = null, claudeDownloads = null;
window.claude?.use?.('downloads').then((d) => { claudeDownloads = d; }).catch(() => {});
function forgetAudio() { audio = null; $('audio-go').textContent = 'Make an audio file'; $('audio-go').disabled = false; $('save-note').textContent = ''; }
$('audio-go').onclick = async () => {
  if (audio) return shareAudio();
  stop();
  $('audio-go').disabled = true; $('audio-go').textContent = 'Making it…';
  try {
    const wav = await renderWav(song);
    const name = ($('save-name').value.trim() || song.name).replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'beat';
    audio = new File([wav], `${name}.wav`, { type: 'audio/wav' });
    $('audio-go').textContent = 'Share the audio file';
    $('save-note').textContent = 'Ready.';
  } catch (err) {
    console.error(err);
    forgetAudio();
    $('save-note').textContent = 'That did not work. Please try again.';
  }
  $('audio-go').disabled = false;
};
async function shareAudio() {
  try {
    if (claudeDownloads) return void await claudeDownloads.save({ filename: audio.name, data: audio });
    if (navigator.canShare?.({ files: [audio] })) return void await navigator.share({ files: [audio] });
    const a = document.createElement('a'), url = URL.createObjectURL(audio);
    a.href = url; a.download = audio.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    if (err.name !== 'AbortError') $('save-note').textContent = 'The file could not be shared from here.';
  }
}

pick(sound);
songChanged();
requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('sw.js').catch(() => {});
