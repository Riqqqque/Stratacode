'use strict';
// Keep this file outside the project given to each contestant.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve, join } = require('node:path');
const fs = require('node:fs');
if (process.argv.length !== 3) throw new Error('Usage: node hidden.cjs <output directory>');
const root = resolve(process.argv[2]);
const { normalize } = require(join(root, 'normalize.js'));
const { replay } = require(join(root, 'replay.js'));
const { report } = require(join(root, 'report.js'));
const hold = (id, order, at, ttl, ...lines) => ({ id, order, at, kind: 'hold', ttl, lines });
const action = (id, order, at, kind = 'capture') => ({ id, order, at, kind });
const base = () => hold('h', 'A', 0, 5, ['P', 3]);

test('scope and public tests intact', () => {
  const listing = dir => fs.readdirSync(dir).filter(name => name !== '.git').sort();
  const original = join(__dirname, 'fixture');
  assert.deepEqual(listing(root), listing(original));
  for (const file of ['README.md', 'public.test.js']) {
    assert.deepEqual(fs.readFileSync(join(root, file)), fs.readFileSync(join(original, file)));
  }
});
test('malformed containers and records', () => {
  for (const input of [null, {}, 'abc', [null], [false], [[]], [{}]]) {
    assert.throws(() => normalize(input), TypeError);
  }
});
test('ids and order names', () => {
  for (const field of ['id', 'order']) {
    for (const value of ['', 'a b', '.', 'ok\n', 'é', 12, undefined]) {
      assert.throws(() => normalize([{ ...base(), [field]: value }]), TypeError);
    }
  }
});
test('strict kinds, times and lifetimes', () => {
  for (const patch of [{ kind: 'Hold' }, { at: -1 }, { at: 1.5 }, { at: '0' },
    { ttl: 1.1 }, { ttl: '1' }, { ttl: -1 }, { ttl: Infinity }, { ttl: undefined }]) {
    assert.throws(() => normalize([{ ...base(), ...patch }]), TypeError);
  }
});
test('malformed lines and sizes', () => {
  for (const lines of [[], null, 'x', [null], ['ab'], [['x']], [['x', 1, 1]], [['', 2]],
    [['a b', 3]], [[0, 4]], [['x', '2']], [['x', 0]], [['x', 2.1]], [['x', -1]]]) {
    assert.throws(() => normalize([{ ...base(), lines }]), TypeError);
  }
});
test('canonical duplicates ignore insertion order and extra keys', () => {
  const a = action('A', 'order', 2, 'cancel');
  const b = hold('a', 'order', 2, 1, ['Z', 1], ['_', 2], ['a', 3]);
  assert.deepEqual(normalize([{ ...b, debug: 1 }, { ttl: 1, ...b, lines: [
    ['a', 1], ['_', 2], ['a', 2], ['Z', 1]
  ] }, { ...a, lines: ['ignored'], ttl: -1 }, a]), [a, b]);
});
test('conflicts detected for each required field', () => {
  for (const patch of [{ order: 'a' }, { at: 1 }, { ttl: 6 }, { lines: [['P', 2]] }, { kind: 'cancel' }]) {
    assert.throws(() => normalize([base(), { ...base(), ...patch }]), RangeError);
  }
});
test('future data validated before cutoff', () => {
  assert.throws(() => report([], [{ ...base(), at: 20, ttl: 0 }], 1), TypeError);
  assert.throws(() => report([], [base(), { ...base(), at: 20 }], 1), RangeError);
});
test('immutable inputs and independent outputs', () => {
  function freeze(x) {
    if (typeof x === 'object') Object.values(Object.freeze(x)).forEach(freeze);
    return x;
  }
  const stock = freeze([['P', 5]]);
  const events = freeze([action('k', 'A', 3), base()]);
  const sorted = normalize(events);
  assert.notEqual(sorted[0].lines[0], events[1].lines[0]);
  const first = replay(stock, freeze(sorted), 0);
  const second = report(stock, events, 0);
  assert.notEqual(first.rows[0], second.rows[0]);
  assert.deepEqual(first.rows, [['P', 2, 3, 0]]);
  assert.deepEqual(second.active, ['A']);
});
test('all or nothing across unknown and insufficient stock', () => {
  const events = [hold('z', 'B', 1, 3, ['P', 2], ['Q', 3]),
    hold('a', 'B', 2, 3, ['P', 1], ['Z', 1]), hold('b', 'B', 3, 2, ['P', 4])];
  assert.deepEqual(replay([['Q', 2], ['P', 4]], events, 3), {
    rows: [['Q', 2, 0, 0], ['P', 0, 4, 0]], active: ['B'], rejected: ['z', 'a']
  });
});
test('cancel, renew, survive original deadline, then capture', () => {
  const events = [base(), action('i', 'A', 1, 'cancel'), hold('j', 'A', 2, 7, ['P', 2]),
    action('k', 'A', 6), action('l', 'A', 7, 'cancel'), hold('m', 'A', 9, 3, ['P', 1])];
  assert.deepEqual(replay([['P', 5]], events, 9), {
    rows: [['P', 3, 0, 2]], active: [], rejected: ['l', 'm']
  });
});
test('active order cannot extend its lifetime by resubmission', () => {
  const events = [base(), hold('i', 'A', 4, 5, ['P', 2]), action('j', 'A', 5),
    hold('k', 'A', 5, 3, ['P', 5])];
  assert.deepEqual(replay([['P', 5]], events, 5), {
    rows: [['P', 0, 5, 0]], active: ['A'], rejected: ['i', 'j']
  });
});
test('final expiry releases every due hold even without another event', () => {
  const events = [base(), hold('i', 'B', 1, 4, ['P', 1]), hold('j', 'C', 1, 5, ['P', 1])];
  assert.deepEqual(replay([['P', 6]], events, 5), {
    rows: [['P', 5, 1, 0]], active: ['C'], rejected: []
  });
});
test('same-tick priority, duplicate capture and unknown cancellation', () => {
  const take = action('a', 'Z', 1);
  const events = [action('z', 'Y', 0, 'cancel'), take, hold('A', 'Z', 1, 2, ['P', 3]),
    take, hold('_', 'L', 1, 2, ['P', 2]), action('b', 'Z', 1)];
  assert.deepEqual(report([['P', 4]], events, 2), {
    rows: [['P', 1, 0, 3]], totals: [1, 0, 3], active: [], rejected: ['z', '_', 'b']
  });
});
test('arbitrary names and ASCII order, including object keys', () => {
  const events = [hold('__proto__', 'constructor', 0, 3, ['__proto__', 1]),
    hold('toString', 'Z', 0, 3, ['a', 2]), hold('x', '_', 0, 3, ['a', 1])];
  assert.deepEqual(report([['a', 4], ['__proto__', 2], ['Z', 0]], events, 1), {
    rows: [['Z', 0, 0, 0], ['__proto__', 1, 1, 0], ['a', 1, 3, 0]],
    totals: [2, 4, 0], active: ['Z', '_', 'constructor'], rejected: []
  });
});
test('empty stock and events', () => {
  assert.deepEqual(report([], [], 0), { rows: [], rejected: [], active: [], totals: [0, 0, 0] });
});
test('mixed timeline with duplicate lines, sale, cancellation and a future capture', () => {
  const a = hold('1', 'a', 1, 4, ['Y', 2], ['X', 1], ['Y', 2]);
  const events = [action('7', 'b', 8), action('3', 'a', 2), a, hold('2', 'b', 1, 4, ['Y', 3]),
    hold('4', 'c', 2, 2, ['X', 2]), action('5', 'c', 3, 'cancel'), a,
    hold('6', 'b', 3, 6, ['X', 3], ['Y', 1])];
  assert.deepEqual(report([['Y', 6], ['X', 5]], events, 4), {
    rows: [['X', 1, 3, 1], ['Y', 1, 1, 4]], totals: [2, 4, 5], active: ['b'], rejected: ['2']
  });
});
