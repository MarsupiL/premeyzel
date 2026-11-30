import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isExpired, expiryTime } from '../src/post-expiry.js';
test('expiry follows inclusive Paris days, including summer and winter boundaries', () => {
  for (const [day, before, after] of [
    ['2026-11-29', '2026-11-29T22:59:59Z', '2026-11-29T23:00:00Z'],
    ['2026-07-01', '2026-07-01T21:59:59Z', '2026-07-01T22:00:00Z'],
  ]) {
    for (const post of [
      { kind: 'events', date: day + 'T09:00' },
      { kind: 'events', date: day },
      { kind: 'ads', expiresOn: day },
    ]) {
      assert.equal(isExpired(post, new Date(before)), false);
      assert.equal(isExpired(post, new Date(after)), true);
    }
  }
  assert.equal(isExpired({ kind: 'ads' }), false);
  assert.equal(isExpired({ kind: 'trips', departureAt: 100 }, new Date(99)), false);
  assert.equal(isExpired({ kind: 'trips', departureAt: 100 }, new Date(100)), true);
});

test('expiration timers target Paris midnight through DST transitions', () => {
  for (const [date, expected] of [
    ['2026-11-29', '2026-11-29T23:00Z'],
    ['2026-03-29', '2026-03-29T22:00Z'],
    ['2026-10-25', '2026-10-25T23:00Z'],
  ])
    assert.equal(expiryTime({ kind: 'events', date }), Date.parse(expected));
});
