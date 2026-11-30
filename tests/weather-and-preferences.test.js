import test from 'node:test';
import assert from 'node:assert/strict';
import { TURKEY_CITIES, findCityByCode } from '../extension/src/weather/cities-tr.js';
import {
  resolveLocation,
  fetchWeatherFromOpenMeteo,
  isWeatherCacheValid,
} from '../extension/src/weather/open-meteo.js';
import {
  createEmptyPreferenceStore,
  mergePastOrders,
  buildPreferenceProfile,
} from '../extension/src/preferences/preference-store.js';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';
import { decideFromSnapshot } from '../extension/src/decision/engine.js';

test('Türkiye 81 il listesi eksiksizdir ve şehir seçilmeden konum varsayılmaz', () => {
  assert.equal(TURKEY_CITIES.length, 81);
  assert.equal(findCityByCode('34')?.name, 'İstanbul');
  assert.equal(findCityByCode('06')?.name, 'Ankara');
  assert.equal(findCityByCode('81')?.name, 'Düzce');

  // Şehir seçilmeden null döner
  const loc = resolveLocation({ weatherEnabled: true, cityCode: '', useGeolocation: false });
  assert.equal(loc, null);
});

test('9. Hava durumu API başarısız olduğunda null döner ve karar motoru çalışmaya devam eder', async () => {
  const loc = resolveLocation({ weatherEnabled: true, cityCode: '34', useGeolocation: false });
  assert.ok(loc);

  const failingFetch = async () => {
    throw new Error('NETWORK_DOWN');
  };
  const weather = await fetchWeatherFromOpenMeteo(loc, { fetchImpl: failingFetch });
  assert.equal(weather, null);

  // Karar motoru hava durumu olmadan sorunsuz çalışmalı
  const snapshot = createDecisionSnapshot({
    timestamp: 1_732_885_200_000,
    weather,
    candidates: [
      { candidateId: 'c1', name: 'Mercimek Çorbası', restaurantName: 'A', restaurantId: 'r1', clicks: 2, views: 2, dwellTime: 5000, lastViewedAt: 1000, availability: 'available' },
      { candidateId: 'c2', name: 'Tavuk Dürüm', restaurantName: 'B', restaurantId: 'r2', clicks: 1, views: 1, dwellTime: 2000, lastViewedAt: 1000, availability: 'available' },
    ],
  });
  const decision = decideFromSnapshot(snapshot);
  assert.equal(decision.ok, true);
  assert.equal(decision.winner.effectiveWeights.weatherFit, 0);
});

test('Hava durumu 30 dakikalık önbellek süresi doğru değerlendirilir', () => {
  const now = 2_000_000;
  const cached = { locationKey: 'city:34', temperatureC: 14, fetchedAt: now - 10 * 60 * 1000 };
  assert.equal(isWeatherCacheValid(cached, 'city:34', now), true);
  assert.equal(isWeatherCacheValid(cached, 'city:06', now), false);
  assert.equal(isWeatherCacheValid({ ...cached, fetchedAt: now - 35 * 60 * 1000 }, 'city:34', now), false);
});

test('10. Geçmiş sipariş yokken sistem çalışır; tıklama/sepet kaydı sipariş olarak eklenmez', () => {
  const emptyStore = createEmptyPreferenceStore();
  // Geçersiz kaynaklı (örn. click/cart) kayıt reddedilmelidir
  const afterBad = mergePastOrders(emptyStore, [
    { orderId: 'fake-1', restaurantName: 'X', dishes: ['Burger'], source: 'cart_click' },
  ]);
  assert.equal(afterBad.orders.length, 0);

  const emptyProfile = buildPreferenceProfile(afterBad);
  assert.equal(emptyProfile.totalOrders, 0);

  // Doğrulanmış geçmiş sipariş DOM kaydı kabul edilir
  const afterValid = mergePastOrders(emptyStore, [
    { orderId: 'ord-1', restaurantId: 'r1', restaurantName: 'Anadolu', dishes: ['Mercimek Çorbası'], totalPrice: 140, orderHour: 19, source: 'past_orders_dom' },
    { orderId: 'ord-2', restaurantId: 'r1', restaurantName: 'Anadolu', dishes: ['Mercimek Çorbası'], totalPrice: 150, orderHour: 20, source: 'past_orders_dom' },
  ]);
  assert.equal(afterValid.orders.length, 2);
  const profile = buildPreferenceProfile(afterValid);
  assert.equal(profile.totalOrders, 2);
  assert.equal(profile.dishFrequency['mercimek corbasi'], 2);
  assert.equal(profile.pricePreference.medianPrice, 145);
});
