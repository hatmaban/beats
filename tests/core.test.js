import test from 'node:test';
import assert from 'node:assert/strict';
import { Clock, occurrences, PRESETS, ROWS, STEPS, setCell, cleanSong, newSong, encodeWav, padIndex, rowIndex } from '../js/core.js';

test('presets are complete', () => {
  assert.equal(PRESETS.length, 6);
  for (const p of PRESETS) {
    assert.equal(p.rows.length, ROWS.length);
    for (const r of p.rows) assert.match(r, /^[x.]{16}$/, p.id);
    assert.equal(p.bass.length, STEPS);
  }
});

test('clock stays continuous through tempo changes', () => {
  const c = new Clock(10, 120);
  assert.equal(c.at(11), 2);
  c.setBpm(60, 4); // at 12 s
  assert.equal(c.at(12), 4);
  assert.equal(c.at(13), 5);
  assert.equal(c.at(11), 2);
  assert.equal(c.time(5), 13);
  assert.equal(c.time(2), 11);
});

test('back-to-back windows play a looped note exactly once per pass', () => {
  for (const at of [0, 0.1, 3.999, 7.95]) {
    const hits = [];
    for (let h = 0; h < 32;) { const to = Math.min(32, h + 0.0537); hits.push(...occurrences(at, 8, h, to)); h = to; }
    assert.deepEqual(hits.map((b) => +b.toFixed(6)), [0, 8, 16, 24].map((b) => +(b + at).toFixed(6)));
  }
});

test('a note recorded just now waits for the next pass', () => {
  assert.deepEqual(occurrences(1, 8, 1.2, 1.4), []);
  assert.deepEqual(occurrences(1, 8, 8.9, 9.1), [9]);
});

test('grid edits do not touch other cells', () => {
  const rows = newSong('house').rows, next = setCell(rows, 1, 15, true);
  assert.equal(next[1], '...............x');
  assert.equal(rows[1], '................');
  assert.equal(next[0], rows[0]);
});

test('saved songs survive a round trip, damaged ones are repaired', () => {
  const s = { ...newSong('dnb'), id: 'a', name: 'Mine', bpm: 99, bars: 4, notes: [{ s: 'siren', t: 1.234, d: 2, l: 1, p: [[0, 0.5, 0.5], [1, 0.6, 0.9]] }] };
  assert.deepEqual(cleanSong(JSON.parse(JSON.stringify(s))), s);
  const bad = cleanSong({ preset: 'nope', bpm: 'x', rows: ['x'], notes: [null, { s: 'siren' }, { s: 'gone', t: 0, p: [[0, 0, 0]] }] });
  assert.equal(bad.preset, 'house');
  assert.equal(bad.bpm, 124);
  assert.deepEqual(bad.notes, []);
  assert.equal(cleanSong(null), null);
});

test('tap area zones', () => {
  assert.deepEqual([[0, 1], [0.9, 1], [0, 0.5], [0.9, 0]].map(([x, y]) => padIndex(x, y)), [0, 1, 2, 5]);
  assert.deepEqual([0, 0.49, 1].map(rowIndex), [0, 3, 7]);
});

test('wav header', () => {
  const v = new DataView(encodeWav([new Float32Array(10), new Float32Array(10).fill(2)], 44100));
  assert.equal(v.byteLength, 84);
  assert.equal(v.getUint32(40, true), 40);
  assert.equal(v.getInt16(46, true), 32767);
});
