// Pure song logic: no audio, no DOM.
export const STEPS = 16;
export const BPM_MIN = 60, BPM_MAX = 180;
export const BARS = [1, 2, 4];

export const ROWS = ['Kick', 'Snare', 'Clap', 'Hat', 'Open', 'Rim', 'Bass'];
export const BASS_ROW = 6;

// The tap area's eight rows, low to high: F minor pentatonic, so every tap fits every beat.
export const ROOT = 41;
export const SCALE = [0, 3, 5, 7, 10, 12, 15, 17];

export const DRUM_PADS = ['Kick', 'Snare', 'Clap', 'Hat', 'Open hat', 'Tom'];
export const PERC_PADS = ['Low conga', 'High conga', 'Cowbell', 'Rim', 'Shaker', 'Crash'];

// `pads` sounds split the tap area into six pads. The rest use its height for pitch.
export const SOUNDS = [
  { id: 'siren', name: 'Weeaa', color: '#ff3d8b' },
  { id: 'wobble', name: 'Vvvv', color: '#b6ff2e' },
  { id: 'lead', name: 'Lead', color: '#2ee6ff' },
  { id: 'stab', name: 'Stab', color: '#ffb02e' },
  { id: 'laser', name: 'Pew', color: '#ff5a36' },
  { id: 'riser', name: 'Rise', color: '#e9ecf5' },
  { id: 'drums', name: 'Drums', color: '#ffe52e', pads: DRUM_PADS },
  { id: 'perc', name: 'Perc', color: '#38f0a0', pads: PERC_PADS },
];
export const soundById = (id) => SOUNDS.find((s) => s.id === id);

const beat = (id, name, bpm, rows, bass, sound) => ({ id, name, bpm, rows, bass, ...sound });
export const PRESETS = [
  beat('house', 'House', 124, [
    'x...x...x...x...', '................', '....x.......x...', '.x.x.x.x.x.x.x.x', '..x...x...x...x.', '.......x..x.....', '..x...x...x..xx.'],
    [0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 0, -2, -2, 0], { swing: 0.12, pump: 0.7, kick: [150, 50, 0.13], bassType: 'pluck' }),
  beat('techno', 'Techno', 134, [
    'x...x...x...x...', '................', '............x...', '..x...x...x...x.', '................', '...x..x....x..x.', '.xxx.xxx.xxx.xxx'],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0], { swing: 0, pump: 0.8, kick: [170, 46, 0.17], bassType: 'pluck' }),
  beat('trap', 'Trap', 140, [
    'x.....x...x.....', '........x.......', '........x.......', 'x.x.xxx.x.x.x.xx', '..............x.', '...........x....', 'x.....x...x.....'],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0], { swing: 0, pump: 0.25, kick: [140, 52, 0.1], bassType: '808' }),
  beat('dubstep', 'Dubstep', 142, [
    'x.....x.........', '........x.......', '........x.......', 'x..x..x...x..x..', '......x.........', '..............x.', 'x.....x...x.....'],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -2, 0, 0, 0, 0, 0], { swing: 0, pump: 0.5, kick: [180, 50, 0.13], bassType: 'reese' }),
  beat('dnb', 'Drum & bass', 174, [
    'x.........x.....', '....x.......x...', '................', 'x.x.x.x.x.x.x.x.', '......x.........', '.......x.x......', 'x.....x...x.....'],
    [0, 0, 0, 0, 0, 0, 3, 0, 0, 0, -2, 0, 0, 0, 0, 0], { swing: 0, pump: 0.4, kick: [190, 55, 0.09], bassType: 'reese' }),
  beat('lofi', 'Lo-fi', 84, [
    'x..x......x.....', '....x.......x...', '................', 'x.x.x.x.x.x.x.x.', '..............x.', '.......x........', 'x..x......x.....'],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0], { swing: 0.3, pump: 0.3, kick: [110, 48, 0.12], bassType: '808' }),
];
export const presetById = (id) => PRESETS.find((p) => p.id === id) || PRESETS[0];

export function newSong(presetId) {
  const p = presetById(presetId);
  return { id: null, name: p.name, preset: p.id, bpm: p.bpm, bars: 2, rows: [...p.rows], notes: [] };
}

export function setCell(rows, r, s, on) {
  return rows.map((row, i) => (i === r ? row.slice(0, s) + (on ? 'x' : '.') + row.slice(s + 1) : row));
}

export const loopBeats = (song) => song.bars * 4;
export const mod = (a, n) => ((a % n) + n) % n;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Every beat in [from, to) where something at `at` in a loop of `len` beats comes round.
export function occurrences(at, len, from, to) {
  const out = [];
  for (let k = Math.ceil((from - at) / len); at + k * len < to; k++) if (at + k * len >= from) out.push(at + k * len);
  return out;
}

// Maps audio time to beats and back, and stays continuous when the tempo changes.
export class Clock {
  constructor(time, bpm) { this.segs = [{ t: time, b: 0, bpm }]; }
  get bpm() { return this.segs[this.segs.length - 1].bpm; }
  at(time) {
    const s = this.segs.findLast((g) => g.t <= time) || this.segs[0];
    return s.b + ((time - s.t) * s.bpm) / 60;
  }
  time(b) {
    const s = this.segs.findLast((g) => g.b <= b) || this.segs[0];
    return s.t + ((b - s.b) * 60) / s.bpm;
  }
  setBpm(bpm, b) {
    this.segs.push({ t: this.time(b), b, bpm });
    if (this.segs.length > 64) this.segs.shift();
  }
}

export const swingBeats = (step, swing) => (step % 2 ? swing * 0.25 : 0);
export const rowIndex = (y) => clamp(Math.floor(y * SCALE.length), 0, SCALE.length - 1);
export const padIndex = (x, y) => clamp(Math.floor((1 - y) * 3), 0, 2) * 2 + (x >= 0.5 ? 1 : 0);

// Saved data can be old or damaged, so rebuild a song from only what is valid. Returns null if hopeless.
export function cleanSong(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const num = (v, lo, hi, d) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
  const song = newSong(raw.preset);
  if (typeof raw.id === 'string') song.id = raw.id;
  if (typeof raw.name === 'string' && raw.name.trim()) song.name = raw.name.slice(0, 40);
  song.bpm = Math.round(num(raw.bpm, BPM_MIN, BPM_MAX, song.bpm));
  if (BARS.includes(raw.bars)) song.bars = raw.bars;
  if (Array.isArray(raw.rows) && raw.rows.length === ROWS.length && raw.rows.every((r) => /^[x.]{16}$/.test(r))) song.rows = [...raw.rows];
  if (Array.isArray(raw.notes)) {
    song.notes = raw.notes
      .filter((n) => n && soundById(n.s) && Number.isFinite(n.t) && n.t >= 0 && Array.isArray(n.p) && n.p.length && n.p.every((q) => Array.isArray(q) && q.length === 3 && q.every(Number.isFinite)))
      .map((n) => ({ s: n.s, t: n.t, d: num(n.d, 0.01, 16, 0.25), l: num(n.l, 0, 1e9, 0), p: n.p.map(([d, x, y]) => [Math.max(0, d), clamp(x, 0, 1), clamp(y, 0, 1)]) }));
  }
  return song;
}

export function encodeWav(channels, rate) {
  const n = channels[0].length, c = channels.length;
  const v = new DataView(new ArrayBuffer(44 + n * c * 2));
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * c * 2, true);
  for (let i = 0, o = 44; i < n; i++) for (let k = 0; k < c; k++, o += 2) v.setInt16(o, Math.round(clamp(channels[k][i], -1, 1) * 32767), true);
  return v.buffer;
}
