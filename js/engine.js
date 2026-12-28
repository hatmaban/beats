// All sound is synthesised here. The same code plays live and renders the exported file.
import { ROOT, SCALE, BASS_ROW, STEPS, presetById, swingBeats, rowIndex, padIndex, loopBeats, encodeWav, mod } from './core.js';

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const MAX_VOICES = 56;
const BEAT_LEVEL = 0.72; // leaves room for what is played over the beat

export function createEngine(ctx) {
  const E = { ctx, voices: 0 };
  const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };

  const clip = ctx.createWaveShaper();
  clip.curve = Float32Array.from({ length: 2049 }, (_, i) => { const x = i / 1024 - 1; return Math.tanh(x * 1.4) / Math.tanh(1.4) * 0.95; });
  clip.connect(ctx.destination);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.16;
  comp.connect(clip);
  E.master = gain(0.62, comp);
  E.drums = gain(1, E.master);
  E.duck = gain(1, E.master); // synths dip under each kick
  E.beatBus = gain(BEAT_LEVEL, E.drums); // everything the loop schedules, so Stop can silence it
  E.beatSynth = gain(1, E.duck);

  const rate = ctx.sampleRate;
  E.noise = ctx.createBuffer(1, rate * 2, rate);
  const nd = E.noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const ir = ctx.createBuffer(2, Math.floor(rate * 1.4), rate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2;
  }
  const verb = ctx.createConvolver(); verb.buffer = ir; verb.connect(gain(0.35, E.duck));
  E.verb = gain(1, verb);
  E.delay = ctx.createDelay(2);
  const fb = gain(0.36), tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 3200;
  E.delay.connect(tone); tone.connect(fb); fb.connect(E.delay); tone.connect(gain(0.45, E.duck));
  E.echo = gain(1, E.delay);
  // One falling ramp per cycle, for the repeating pew.
  E.ramp = ctx.createBuffer(1, 4096, rate);
  const rd = E.ramp.getChannelData(0);
  for (let i = 0; i < 4096; i++) rd[i] = Math.exp(-i / 700);
  return E;
}

export function setTempo(E, bpm, t) { E.delay.delayTime.setTargetAtTime(45 / bpm, t, 0.05); }

/* ---------- drums ---------- */

function env(E, t, peak, tau, out) {
  const g = E.ctx.createGain();
  g.gain.value = 0;
  g.gain.setValueAtTime(peak, t);
  g.gain.setTargetAtTime(0, t + 0.004, tau);
  g.connect(out);
  return g;
}
function osc(E, type, f, t, stop, to) {
  const o = E.ctx.createOscillator();
  o.type = type; o.frequency.value = f; o.frequency.setValueAtTime(f, t); o.connect(to); o.start(t); o.stop(stop);
  return o;
}
function hiss(E, t, dur, type, f, q, to) {
  const s = E.ctx.createBufferSource(), b = E.ctx.createBiquadFilter();
  s.buffer = E.noise; s.loop = true;
  b.type = type; b.frequency.value = f; b.Q.value = q;
  s.connect(b); b.connect(to); s.start(t, Math.random()); s.stop(t + dur);
  return b;
}
function drop(E, t, from, to, tau, amp, peak, out) {
  const o = osc(E, 'sine', from, t, t + amp * 8, env(E, t, peak, amp, out));
  o.frequency.setTargetAtTime(to, t, tau);
}

const HITS = {
  kick(E, t, out, kit = [160, 50, 0.13]) {
    drop(E, t, kit[0], kit[1], 0.03, kit[2], 1.15, out);
    hiss(E, t, 0.03, 'highpass', 2500, 0.7, env(E, t, 0.25, 0.005, out));
  },
  snare(E, t, out) {
    drop(E, t, 260, 180, 0.02, 0.05, 0.55, out);
    hiss(E, t, 0.5, 'highpass', 1400, 0.7, env(E, t, 0.5, 0.06, out));
  },
  clap(E, t, out) {
    const g = E.ctx.createGain(); g.gain.value = 0; g.connect(out);
    for (const d of [0, 0.011, 0.022]) { g.gain.setValueAtTime(0.8, t + d); g.gain.setTargetAtTime(0.1, t + d + 0.001, 0.004); }
    g.gain.setValueAtTime(0.7, t + 0.033); g.gain.setTargetAtTime(0, t + 0.034, 0.06);
    hiss(E, t, 0.6, 'bandpass', 1500, 0.9, g);
  },
  hat(E, t, out) { hiss(E, t, 0.2, 'highpass', 8000, 0.8, env(E, t, 0.32, 0.018, out)); },
  open(E, t, out) { hiss(E, t, 0.9, 'highpass', 7000, 0.8, env(E, t, 0.3, 0.1, out)); },
  tom(E, t, out) { drop(E, t, 190, 95, 0.05, 0.13, 0.9, out); },
  rim(E, t, out) { osc(E, 'triangle', 1700, t, t + 0.1, env(E, t, 0.4, 0.012, out)); osc(E, 'square', 820, t, t + 0.1, env(E, t, 0.14, 0.01, out)); },
  conga1(E, t, out) { drop(E, t, 240, 196, 0.015, 0.09, 0.8, out); },
  conga2(E, t, out) { drop(E, t, 370, 311, 0.012, 0.065, 0.75, out); },
  bell(E, t, out) {
    const b = E.ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = 900; b.Q.value = 1.2;
    b.connect(env(E, t, 0.5, 0.08, out));
    osc(E, 'square', 562, t, t + 0.7, b); osc(E, 'square', 845, t, t + 0.7, b);
  },
  shaker(E, t, out) {
    const g = E.ctx.createGain(); g.gain.value = 0; g.connect(out);
    g.gain.setTargetAtTime(0.34, t, 0.012); g.gain.setTargetAtTime(0, t + 0.045, 0.022);
    hiss(E, t, 0.25, 'bandpass', 6200, 1.1, g);
  },
  crash(E, t, out) { hiss(E, t, 3, 'highpass', 4200, 0.5, env(E, t, 0.42, 0.42, out)); },
};
const PADS = {
  drums: ['kick', 'snare', 'clap', 'hat', 'open', 'tom'],
  perc: ['conga1', 'conga2', 'bell', 'rim', 'shaker', 'crash'],
};
const ROW_HITS = ['kick', 'snare', 'clap', 'hat', 'open', 'rim'];

/* ---------- held sounds: each returns { move(t, x, y), stop(t) } ---------- */

function voice(E, t, out, { peak, attack = 0.006, release = 0.08, echo = 0, verb = 0 }) {
  const g = E.ctx.createGain();
  g.gain.value = 0;
  g.gain.setTargetAtTime(peak, t, attack);
  g.connect(out);
  const sends = [[echo, E.echo], [verb, E.verb]].filter(([v]) => v).map(([v, bus]) => { const s = E.ctx.createGain(); s.gain.value = v; g.connect(s); s.connect(bus); return s; });
  const srcs = [];
  E.voices++;
  return {
    g,
    add(o) { srcs.push(o); return o; },
    osc(type, f, to = g, detune = 0) {
      const o = E.ctx.createOscillator();
      o.type = type; o.frequency.value = f; o.frequency.setValueAtTime(f, t); o.detune.value = detune; o.connect(to); o.start(t); srcs.push(o);
      return o;
    },
    filter(type, f, q, to = g) {
      const b = E.ctx.createBiquadFilter();
      b.type = type; b.frequency.value = f; b.frequency.setValueAtTime(f, t); b.Q.value = q; b.connect(to);
      return b;
    },
    end(at) {
      const e = Math.max(at, t + 0.07); // even the quickest tap is heard
      g.gain.cancelScheduledValues(e);
      g.gain.setTargetAtTime(0, e, release);
      srcs.forEach((o) => o.stop(e + release * 8));
      srcs[0].onended = () => { E.voices--; g.disconnect(); sends.forEach((s) => s.disconnect()); };
      return e;
    },
  };
}
const gainTo = (E, v, param) => { const g = E.ctx.createGain(); g.gain.value = v; g.connect(param); return g; };
const midiAt = (y, octave) => ROOT + octave * 12 + SCALE[rowIndex(y)];
// Between rows the pitch glides, so sliding a finger bends the note.
function glideAt(y, octave) {
  const p = Math.min(SCALE.length - 1, Math.max(0, y * SCALE.length - 0.5)), i = Math.floor(p), f = p - i;
  const s = Math.min(1, Math.max(0, (f - 0.25) * 2));
  return ROOT + octave * 12 + SCALE[i] + ((SCALE[i + 1] ?? SCALE[i]) - SCALE[i]) * s;
}
const wobbleRate = (x) => [1, 2, 3, 4, 6][Math.min(4, Math.floor(x * 5))];

const SYNTHS = {
  siren(E, t, x, y, spb, out) {
    const v = voice(E, t, out, { peak: 0.24, attack: 0.02, release: 0.16, echo: 0.35, verb: 0.3 });
    const lp = v.filter('lowpass', 900 + x * 5000, 3);
    const f = hz(glideAt(y, 2));
    const os = [-9, 9].map((d) => v.osc('sawtooth', f * 0.42, lp, d));
    os.forEach((o) => o.frequency.setTargetAtTime(f, t, 0.09));
    const vib = v.osc('sine', 5.5, gainTo(E, 28, os[0].detune)); vib.connect(gainTo(E, 28, os[1].detune));
    return {
      move(at, mx, my) { lp.frequency.setTargetAtTime(900 + mx * 5000, at, 0.03); os.forEach((o) => o.frequency.setTargetAtTime(hz(glideAt(my, 2)), at, 0.035)); },
      stop(at) { const e = v.end(at); os.forEach((o) => { o.frequency.cancelScheduledValues(e); o.frequency.setTargetAtTime(f * 0.4, e, 0.2); }); },
    };
  },
  wobble(E, t, x, y, spb, out) {
    const v = voice(E, t, out, { peak: 0.17, release: 0.05, verb: 0.08 });
    const lp = v.filter('lowpass', 520, 9);
    const f = hz(midiAt(y, 0));
    const os = [v.osc('sawtooth', f, lp, -7), v.osc('sawtooth', f, lp, 7), v.osc('square', f / 2, lp)];
    const lfo = v.osc('sine', wobbleRate(x) / spb, gainTo(E, 2300, lp.detune));
    return {
      move(at, mx, my) { lfo.frequency.setTargetAtTime(wobbleRate(mx) / spb, at, 0.01); const n = hz(midiAt(my, 0)); os.forEach((o, i) => o.frequency.setTargetAtTime(i === 2 ? n / 2 : n, at, 0.03)); },
      stop(at) { v.end(at); },
    };
  },
  lead(E, t, x, y, spb, out) {
    const v = voice(E, t, out, { peak: 0.16, attack: 0.008, release: 0.14, echo: 0.45, verb: 0.35 });
    const lp = v.filter('lowpass', 1200 + x * 7000, 1);
    const os = [-16, -7, 0, 7, 16].map((d) => v.osc('sawtooth', hz(midiAt(y, 2)), lp, d));
    return {
      move(at, mx, my) { lp.frequency.setTargetAtTime(1200 + mx * 7000, at, 0.03); os.forEach((o) => o.frequency.setTargetAtTime(hz(midiAt(my, 2)), at, 0.012)); },
      stop(at) { v.end(at); },
    };
  },
  stab(E, t, x, y, spb, out) {
    const v = voice(E, t, out, { peak: 0.21, attack: 0.003, release: 0.1, echo: 0.3, verb: 0.4 });
    const lp = v.filter('lowpass', 1500 + x * 6000, 2);
    lp.frequency.setTargetAtTime(700 + x * 2500, t + 0.02, 0.12);
    v.g.gain.setTargetAtTime(0.13, t + 0.05, 0.15);
    // Major chords on the third and seventh of the minor key keep every stab in key.
    const chord = (yy) => { const d = SCALE[rowIndex(yy)]; return [0, [3, 10].includes(d % 12) ? 4 : 3, 7, 12].map((n) => hz(ROOT + 12 + d + n)); };
    const os = chord(y).map((f, i) => v.osc('sawtooth', f, lp, i % 2 ? 6 : -6));
    return {
      move(at, mx, my) { lp.frequency.setTargetAtTime(700 + mx * 2500, at, 0.03); const c = chord(my); os.forEach((o, i) => o.frequency.setTargetAtTime(c[i], at, 0.01)); },
      stop(at) { v.end(at); },
    };
  },
  laser(E, t, x, y, spb, out) {
    const v = voice(E, t, out, { peak: 0.3, attack: 0.002, release: 0.05, echo: 0.4, verb: 0.15 });
    const o = v.osc('sawtooth', hz(midiAt(y, 1)), v.filter('lowpass', 7000, 1));
    const r = E.ctx.createBufferSource(), speed = (xx) => ((2 + 2 * Math.floor(xx * 3)) / spb) * (4096 / E.ctx.sampleRate);
    r.buffer = E.ramp; r.loop = true; r.playbackRate.value = speed(x); r.playbackRate.setValueAtTime(speed(x), t);
    r.connect(gainTo(E, 4300, o.detune)); r.start(t); v.add(r);
    return {
      move(at, mx, my) { r.playbackRate.setTargetAtTime(speed(mx), at, 0.01); o.frequency.setTargetAtTime(hz(midiAt(my, 1)), at, 0.02); },
      stop(at) { v.end(at); },
    };
  },
  riser(E, t, x, y, spb, out) {
    const v = voice(E, t, out, { peak: 0.85, attack: 0.12, release: 0.09, echo: 0.3, verb: 0.5 });
    const top = t + spb * 8, bp = v.filter('bandpass', 350, 1.4);
    bp.frequency.exponentialRampToValueAtTime(9000, top);
    const n = E.ctx.createBufferSource(); n.buffer = E.noise; n.loop = true; n.connect(bp); n.start(t); v.add(n);
    const lp = v.filter('lowpass', 600, 2), f = hz(midiAt(y, 1));
    lp.frequency.exponentialRampToValueAtTime(7000, top);
    const pre = E.ctx.createGain(); pre.gain.value = 0.22; pre.connect(lp);
    v.osc('sawtooth', f, pre).frequency.exponentialRampToValueAtTime(f * 4, top);
    return { move() {}, stop(at) { v.end(at); } };
  },
};

const NOTHING = { move() {}, stop() {} };
export function startVoice(E, sound, t, x, y, spb, fromLoop = false) {
  if (E.voices >= MAX_VOICES) return NOTHING;
  if (PADS[sound]) {
    HITS[PADS[sound][padIndex(x, y)]](E, t, fromLoop ? E.beatBus : E.drums);
    return NOTHING;
  }
  return SYNTHS[sound](E, t, x, y, spb, fromLoop ? E.beatSynth : E.duck);
}

export function playNote(E, note, t, spb) {
  const [, x, y] = note.p[0];
  const v = startVoice(E, note.s, t, x, y, spb, true);
  for (const [d, mx, my] of note.p.slice(1)) v.move(t + d * spb, mx, my);
  v.stop(t + note.d * spb);
}

function bass(E, t, semis, dur, type) {
  const v = voice(E, t, E.beatSynth, { peak: type === '808' ? 0.42 : 0.26, attack: 0.004, release: type === '808' ? 0.12 : 0.03 });
  const f = hz(ROOT - 12 + semis);
  if (type === '808') {
    v.osc('sine', f * 1.6).frequency.setTargetAtTime(f, t, 0.02);
    const lp = v.filter('lowpass', 500, 0.7); const g = E.ctx.createGain(); g.gain.value = 0.25; g.connect(lp); v.osc('triangle', f * 2, g);
    v.g.gain.setTargetAtTime(0.0001, t + 0.05, 0.3);
  } else {
    const lp = v.filter('lowpass', type === 'reese' ? 480 : 1100, type === 'reese' ? 1 : 5);
    if (type === 'pluck') lp.frequency.setTargetAtTime(220, t, 0.06);
    for (const d of type === 'reese' ? [-18, 18] : [0]) v.osc('sawtooth', f * 2, lp, d);
    v.osc('sine', f);
  }
  v.end(t + dur);
}

// Plays one sixteenth of the beat. `t` is the straight time of the step.
export function playStep(E, song, step, t, spb) {
  const p = presetById(song.preset), s = mod(step, STEPS), at = t + swingBeats(s, p.swing) * spb;
  ROW_HITS.forEach((hit, r) => { if (song.rows[r][s] === 'x') HITS[hit](E, at, E.beatBus, p.kick); });
  if (song.rows[0][s] === 'x' && p.pump) {
    E.duck.gain.setTargetAtTime(1 - p.pump, at, 0.006);
    E.duck.gain.setTargetAtTime(1, at + 0.03, 0.09);
  }
  if (song.rows[BASS_ROW][s] === 'x') {
    let len = 1;
    while (len < 6 && song.rows[BASS_ROW][mod(s + len, STEPS)] !== 'x') len++;
    bass(E, at, p.bass[s], (p.bassType === 'pluck' ? 0.8 : len - 0.2) * spb * 0.25, p.bassType);
  }
}

// Stop: fade what the loop already queued, and open fresh buses for the next start.
export function silenceLoop(E) {
  const t = E.ctx.currentTime, old = [E.beatBus, E.beatSynth];
  old.forEach((g) => g.gain.setTargetAtTime(0, t, 0.015));
  setTimeout(() => old.forEach((g) => g.disconnect()), 400);
  E.beatBus = E.ctx.createGain(); E.beatBus.gain.value = BEAT_LEVEL; E.beatBus.connect(E.drums);
  E.beatSynth = E.ctx.createGain(); E.beatSynth.connect(E.duck);
  E.duck.gain.cancelScheduledValues(t); E.duck.gain.setTargetAtTime(1, t, 0.02);
}

// Whole loops, at least 30 seconds, plus a short tail.
export async function renderWav(song) {
  const spb = 60 / song.bpm, len = loopBeats(song), loops = Math.ceil(30 / (len * spb));
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctx(2, Math.ceil((loops * len * spb + 2) * 44100), 44100);
  const E = createEngine(ctx);
  E.voices = -Infinity; // nothing ends while scheduling, so the live limit does not apply
  E.delay.delayTime.value = 45 / song.bpm;
  const t0 = 0.02;
  for (let s = 0; s < loops * len * 4; s++) playStep(E, song, s, t0 + s * spb * 0.25, spb);
  for (let k = 0; k < loops; k++) for (const n of song.notes) if (n.t < len) playNote(E, n, t0 + (k * len + n.t) * spb, spb);
  const buf = await ctx.startRendering();
  return encodeWav([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate);
}
