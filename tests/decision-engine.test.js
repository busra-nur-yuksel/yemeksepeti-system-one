import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';
import { decideFromSnapshot, normalizeActiveWeights } from '../extension/src/decision/engine.js';
import { buildCandidateId } from '../extension/src/shared/normalize.js';

function makeCandidate(overrides = {}) {
  const name = overrides.name || 'Mercimek Çorbası';
  const restaurantName = overrides.restaurantName || 'Anadolu Sofrası';
  const restaurantId = overrides.restaurantId || 'r-anadolu';
  return {
    candidateId: overrides.candidateId || buildCandidateId(restaurantId, restaurantName, name),
    name,
    restaurantName,
    restaurantId,
    restaurantUrl: `https://www.yemeksepeti.com/restaurant/${restaurantId}/test`,
    productUrl: null,
    category: overrides.category || 'Çorba',
    price: overrides.price ?? 130,
    imageUrl: null,
    clicks: overrides.clicks ?? 2,
    views: overrides.views ?? 3,
    dwellTime: overrides.dwellTime ?? 12000,
    lastViewedAt: overrides.lastViewedAt ?? 1_700_000_000_000,
    addedToCart: overrides.addedToCart ?? false,
    availability: overrides.availability ?? 'available',
    preferenceMatch: null,
  };
}

test('1. Aynı snapshot her çalıştırmada birebir aynı kazananı ve puanı üretir (deterministik)', () => {
  const ts = 1_732_885_200_000; // Sabit zaman damgası
  const snapshot = createDecisionSnapshot({
    timestamp: ts,
    timeOfDay: { hour: 19 },
    weather: { temperatureC: 9, isRainy: true, condition: 'rain' },
    preferences: {
      totalOrders: 3,
      dishFrequency: { 'mercimek corbasi': 2 },
      restaurantFrequency: { 'r-anadolu': 2 },
      categoryFrequency: { soup: 2 },
      recentDishNames: [],
    },
    pricePreference: { medianPrice: 160, averagePrice: 165 },
    candidates: [
      makeCandidate({ name: 'Mercimek Çorbası', clicks: 3, views: 4, dwellTime: 18000, price: 140 }),
      makeCandidate({ name: 'Sezar Salata', restaurantId: 'r-salata', restaurantName: 'Yeşil Kase', category: 'Salata', clicks: 2, views: 2, dwellTime: 10000, price: 240 }),
      makeCandidate({ name: 'Margherita Pizza', restaurantId: 'r-pizza', restaurantName: 'Taş Fırın', category: 'Pizza', clicks: 1, views: 2, dwellTime: 7000, price: 280 }),
    ],
  });

  const r1 = decideFromSnapshot(snapshot);
  const r2 = decideFromSnapshot(snapshot);
  const r3 = decideFromSnapshot(snapshot);

  assert.equal(r1.ok, true);
  assert.equal(r1.winner.candidateId, r2.winner.candidateId);
  assert.equal(r2.winner.candidateId, r3.winner.candidateId);
  assert.equal(r1.winner.suitabilityScore, r2.winner.suitabilityScore);
  assert.equal(r1.winner.explanation, r2.winner.explanation);
});

test('2. Karar motoru aday havuzu dışına çıkamaz ve yalnızca tek kazanan seçer', () => {
  const c1 = makeCandidate({ name: 'Tavuk Döner Dürüm', restaurantId: 'r1', clicks: 2 });
  const c2 = makeCandidate({ name: 'Adana Kebap', restaurantId: 'r2', clicks: 1 });
  const snapshot = createDecisionSnapshot({
    timestamp: 1_732_885_200_000,
    candidates: [c1, c2],
  });

  const res = decideFromSnapshot(snapshot);
  assert.equal(res.ok, true);
  assert.ok([c1.candidateId, c2.candidateId].includes(res.winner.candidateId));
  assert.equal(typeof res.winner.suitabilityScore, 'number');
  assert.ok(res.winner.suitabilityScore >= 0 && res.winner.suitabilityScore <= 1);
  assert.equal(res.poolSize, 2);
});

test('3. Geçersiz adaylar (tükenmiş, kapalı, eksik ad, sos/içecek) karar dışı bırakılır', () => {
  const valid = makeCandidate({ name: 'Izgara Köfte', restaurantId: 'r1', clicks: 2 });
  const soldOut = makeCandidate({ name: 'Mercimek Çorbası', restaurantId: 'r1', clicks: 10, availability: 'unavailable' });
  const closedRest = makeCandidate({ name: 'İskender Kebap', restaurantId: 'r2', clicks: 10, availability: 'closed' });
  const sauce = makeCandidate({ name: 'Ranch Sos', restaurantId: 'r1', category: 'Soslar', clicks: 10 });
  const drink = makeCandidate({ name: 'Coca-Cola (330 ml)', restaurantId: 'r1', category: 'İçecekler', clicks: 10 });
  const missingName = makeCandidate({ name: '   ', restaurantId: 'r1', clicks: 10 });

  const snapshot = createDecisionSnapshot({
    timestamp: 1_732_885_200_000,
    candidates: [valid, soldOut, closedRest, sauce, drink, missingName],
  });

  const res = decideFromSnapshot(snapshot);
  assert.equal(res.ok, true);
  assert.equal(res.poolSize, 1);
  assert.equal(res.winner.candidateId, valid.candidateId);
});

test('4. Eksik faktörlerde kalan ağırlıklar toplamı 1.0 olacak şekilde yeniden normalize edilir', () => {
  const effective = normalizeActiveWeights(
    {
      sessionInterest: 0.45,
      pastPreference: 0.25,
      weatherFit: 0.15,
      timeOfDayFit: 0.10,
      priceFit: 0.05,
    },
    {
      sessionInterest: true,
      pastPreference: false, // Eksik
      weatherFit: false,     // Eksik
      timeOfDayFit: true,
      priceFit: false,       // Eksik
    }
  );

  const sum = Object.values(effective).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1.0) < 1e-9);
  assert.equal(effective.pastPreference, 0);
  assert.equal(effective.weatherFit, 0);
  assert.equal(effective.priceFit, 0);
  // 0.45 / (0.45 + 0.10) = 0.81818...
  assert.ok(Math.abs(effective.sessionInterest - 0.45 / 0.55) < 1e-9);
  assert.ok(Math.abs(effective.timeOfDayFit - 0.10 / 0.55) < 1e-9);

  // Karar gerekçesinde kullanılmayan faktör (hava durumu / geçmiş sipariş) geçmemelidir
  const snapshot = createDecisionSnapshot({
    timestamp: 1_732_885_200_000,
    timeOfDay: { hour: 20 },
    weather: null,
    preferences: null,
    candidates: [
      makeCandidate({ name: 'Tavuk Sote', price: null, clicks: 3, dwellTime: 15000 }),
      makeCandidate({ name: 'Köfte Tabak', restaurantId: 'r2', price: null, clicks: 1, dwellTime: 4000 }),
    ],
  });
  const res = decideFromSnapshot(snapshot);
  assert.equal(res.ok, true);
  assert.equal(res.winner.effectiveWeights.weatherFit, 0);
  assert.equal(res.winner.effectiveWeights.pastPreference, 0);
  assert.equal(/hava|geçmiş sipariş/i.test(res.winner.explanation), false);
});

test('5. Eşit puanlarda 4 kademeli deterministik eşitlik bozma (son inceleme zamanı ve candidateId)', () => {
  const ts = 1_732_885_200_000;
  // İki adayın tüm davranış puanları ve türleri eşit, yalnızca candidateId farklı
  const a = makeCandidate({
    candidateId: 'cand-00000001',
    name: 'Klasik Burger',
    restaurantId: 'r-a',
    category: 'Burger',
    price: 250,
    clicks: 2,
    views: 2,
    dwellTime: 10000,
    lastViewedAt: ts - 10000,
  });
  const b = makeCandidate({
    candidateId: 'cand-00000002',
    name: 'Klasik Burger',
    restaurantId: 'r-b',
    category: 'Burger',
    price: 250,
    clicks: 2,
    views: 2,
    dwellTime: 10000,
    lastViewedAt: ts - 10000,
  });

  // Sıralama bağımsız olarak hep cand-00000001 kazanmalı
  const r1 = decideFromSnapshot(createDecisionSnapshot({ timestamp: ts, candidates: [b, a] }));
  const r2 = decideFromSnapshot(createDecisionSnapshot({ timestamp: ts, candidates: [a, b] }));
  assert.equal(r1.winner.candidateId, 'cand-00000001');
  assert.equal(r2.winner.candidateId, 'cand-00000001');

  // lastViewedAt daha yeni olan aday (puanlar ve ilgi eşitken) kazanmalı
  const newer = { ...b, lastViewedAt: ts - 1000 };
  const older = { ...a, lastViewedAt: ts - 9000 };
  const r3 = decideFromSnapshot(
    createDecisionSnapshot({
      timestamp: ts,
      candidates: [older, newer],
      // Güncellik farkının dışarıda kalması için harici eşit puan ver
    }),
    {
      externalScoresMap: { 'cand-00000001': 0.8, 'cand-00000002': 0.8 },
      engineLabel: 'tie-test',
    }
  );
  // Not: sessionInterest recency nedeniyle newer zaten >= older'dır, her halükarda newer kazanır
  assert.equal(r3.winner.candidateId, 'cand-00000002');
});

test('Performans: Yerel karar motoru 25 adayda düşük gecikme üretir (ölçülen değer)', () => {
  const ts = 1_732_885_200_000;
  const candidates = Array.from({ length: 25 }, (_, i) =>
    makeCandidate({
      name: `Örnek Yemek ${i + 1}`,
      restaurantId: `r-${i % 5}`,
      restaurantName: `Restoran ${i % 5}`,
      price: 120 + i * 10,
      clicks: (i % 4) + 1,
      views: (i % 5) + 1,
      dwellTime: 3000 + i * 500,
      lastViewedAt: ts - i * 1000,
    })
  );
  const snapshot = createDecisionSnapshot({
    timestamp: ts,
    weather: { temperatureC: 12, isRainy: true, condition: 'rain' },
    candidates,
  });
  const res = decideFromSnapshot(snapshot);
  assert.equal(res.ok, true);
  assert.equal(typeof res.decisionMs, 'number');
  assert.ok(res.decisionMs < 50, `Karar süresi beklenenden yüksek: ${res.decisionMs} ms`);
});
