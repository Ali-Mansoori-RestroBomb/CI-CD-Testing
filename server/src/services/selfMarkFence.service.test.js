import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters, decideFence, istHhmm } from './selfMarkFence.service.js';

const ANCHOR = { anchorLat: 12.9716, anchorLng: 77.5946 };  // Bengaluru
const call = (over) => decideFence({ ...ANCHOR, fenceMeters: 10, ...over });

describe('haversineMeters', () => {
  test('is zero at the same point', () => {
    assert.equal(Math.round(haversineMeters(12.9716, 77.5946, 12.9716, 77.5946)), 0);
  });

  test('one degree of latitude is about 111 km', () => {
    const d = haversineMeters(12.0, 77.5946, 13.0, 77.5946);
    assert.ok(d > 110_000 && d < 112_000, `expected ~111km, got ${d}`);
  });
});

describe('decideFence — the spec\'s worked examples', () => {
  // A tablet indoors: a poor fix, but it CANNOT be shown to be outside.
  test('40m away with +/-50m accuracy is accepted', () => {
    const r = call({ lat: 12.97196, lng: 77.5946, accuracy: 50 });
    assert.equal(r.verdict, 'ok');
    assert.equal(r.accepted, true);
    assert.ok(r.distanceMeters > 30 && r.distanceMeters < 50);
  });

  test('400m away with +/-20m accuracy is refused', () => {
    const r = call({ lat: 12.9752, lng: 77.5946, accuracy: 20 });
    assert.equal(r.verdict, 'outside_fence');
    assert.equal(r.accepted, false);
  });

  test('4km away with +/-30m accuracy is refused', () => {
    const r = call({ lat: 13.0076, lng: 77.5946, accuracy: 30 });
    assert.equal(r.verdict, 'outside_fence');
    assert.equal(r.accepted, false);
  });

  test('12m away with +/-3m accuracy is accepted', () => {
    const r = call({ lat: 12.97171, lng: 77.5946, accuracy: 3 });
    assert.equal(r.verdict, 'ok');
    assert.equal(r.accepted, true);
  });
});

describe('decideFence — boundaries', () => {
  test('exactly at the boundary is accepted, not refused', () => {
    // distance - accuracy === fenceMeters exactly. The rule refuses only when
    // it EXCEEDS the fence, so equality must pass.
    const r = decideFence({
      ...ANCHOR, fenceMeters: 10, accuracy: 0,
      lat: 12.9716, lng: 77.5946, _forceDistance: 10,
    });
    assert.equal(r.accepted, true);
  });

  test('a missing fix is accepted and flagged', () => {
    const r = call({ lat: null, lng: null, accuracy: null });
    assert.equal(r.verdict, 'no_location');
    assert.equal(r.accepted, true);
    assert.equal(r.distanceMeters, null);
  });

  test('a fix with no accuracy reported is treated as accuracy 0', () => {
    // 15m from the anchor against a 10m fence. Margin 0 refuses; any positive
    // default margin of 5m or more would accept. The far-away point this test
    // used before could not tell those apart.
    const r = call({ lat: 12.971735, lng: 77.5946, accuracy: null });
    assert.equal(r.verdict, 'outside_fence');
  });

  test('a negative or nonsense accuracy is clamped to 0, never widening the fence', () => {
    // 5m from the anchor. Clamped to 0: 5 - 0 = 5, inside the 10m fence, so ok.
    // NOT clamped: 5 - (-50) = 55, which would refuse someone standing at the
    // counter. The two outcomes differ, which is the point.
    const r = call({ lat: 12.971645, lng: 77.5946, accuracy: -50 });
    assert.equal(r.verdict, 'ok');
    assert.equal(r.accepted, true);
  });

  test('no anchor configured means the fence cannot judge — flagged, not refused', () => {
    const r = decideFence({ anchorLat: null, anchorLng: null, fenceMeters: 10, lat: 12.9, lng: 77.5, accuracy: 5 });
    assert.equal(r.verdict, 'no_location');
    assert.equal(r.accepted, true);
  });
});

describe('istHhmm', () => {
  test('formats an instant in IST regardless of host timezone', () => {
    // 2026-09-18T03:30:00Z is exactly 09:00 IST (UTC+5:30).
    assert.equal(istHhmm(new Date('2026-09-18T03:30:00Z')), '09:00');
  });

  test('pads single digits', () => {
    assert.equal(istHhmm(new Date('2026-09-18T01:04:00Z')), '06:34');
  });

  test('uses a 24-hour clock, not 12-hour with a meridiem', () => {
    assert.equal(istHhmm(new Date('2026-09-18T18:30:00Z')), '00:00');
  });
});
