'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalize } = require('./normalize');
const { replay } = require('./replay');
const { report } = require('./report');

const hold = { id: 'a', order: 'new', at: 3, kind: 'hold', ttl: 2, lines: [['z', 2], ['a', 1]] };
const pay = { id: 'b', order: 'new', at: 4, kind: 'capture' };
const stock = [['z', 5], ['a', 1]];

test('duplicates coalesce after summing', () => {
  const same = { ...hold, lines: [['z', 1], ['a', 1], ['z', 1]] };
  assert.deepEqual(normalize([pay, same, hold]), [{ ...hold, lines: [['a', 1], ['z', 2]] }, pay]);
});
test('invalid hold', () => {
  assert.throws(() => normalize([{ ...hold, ttl: 0 }]), TypeError);
});
test('capture consumes the active hold', () => {
  assert.deepEqual(replay(stock, normalize([hold, pay]), 4), {
    rows: [['z', 3, 0, 2], ['a', 0, 0, 1]], active: [], rejected: []
  });
});
test('report at the hold time', () => {
  assert.deepEqual(report(stock, [pay, hold], 3), {
    rows: [['a', 0, 1, 0], ['z', 3, 2, 0]], totals: [3, 3, 0], active: ['new'], rejected: []
  });
});
test('capture exactly at expiry fails', () => {
  assert.deepEqual(report(stock, [hold, { ...pay, at: 5 }], 5), {
    rows: [['a', 1, 0, 0], ['z', 5, 0, 0]], totals: [6, 0, 0], active: [], rejected: ['b']
  });
});
