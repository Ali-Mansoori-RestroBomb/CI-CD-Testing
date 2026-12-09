import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bandFor, cravingCategoriesFor, resolveGeo, getTodayWeather } from './marketingWeather.service.js';

describe('marketingWeather', () => {
  it('bandFor classifies temp/precip/code', () => {
    assert.equal(bandFor({ tempMax: 35, precipProb: 10, code: 0 }), 'hot');
    assert.equal(bandFor({ tempMax: 28, precipProb: 80, code: 61 }), 'rain');
    assert.equal(bandFor({ tempMax: 12, precipProb: 0, code: 0 }), 'cold');
    assert.equal(bandFor({ tempMax: 26, precipProb: 10, code: 1 }), 'pleasant');
  });

  it('cravingCategoriesFor returns craving hints per band', () => {
    assert.ok(cravingCategoriesFor('rain').includes('pakora'));
    assert.ok(cravingCategoriesFor('hot').includes('shake'));
  });

  it('resolveGeo uses stored coordinates without fetching', async () => {
    const geo = await resolveGeo(
      { location: { coordinates: [72.8, 19.1] } },
      { fetch: () => { throw new Error('should not fetch'); } },
    );
    assert.deepEqual(geo, { lat: 19.1, lng: 72.8 });
  });

  it('getTodayWeather derives band from a mocked forecast, and returns null on failure', async () => {
    const okFetch = async () => ({ json: async () => ({ daily: {
      temperature_2m_max: [34], temperature_2m_min: [27], precipitation_probability_max: [10], weather_code: [0],
    } }) });
    const w = await getTodayWeather({ location: { coordinates: [72.8, 19.1] } }, { fetch: okFetch });
    assert.equal(w.band, 'hot');
    assert.equal(w.tempMax, 34);

    const bad = await getTodayWeather({ location: { coordinates: [72.8, 19.1] } }, { fetch: async () => { throw new Error('down'); } });
    assert.equal(bad, null);
  });
});
