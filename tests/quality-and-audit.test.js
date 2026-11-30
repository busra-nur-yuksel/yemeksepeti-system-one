import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';
import { decideFromSnapshot } from '../extension/src/decision/engine.js';
import { scorePriceFit, evaluatePricePreferenceStatus } from '../extension/src/decision/factors.js';
import { evaluateHesitation } from '../extension/src/tracking/hesitation-detector.js';
import { BehaviorTracker } from '../extension/src/tracking/behavior-tracker.js';
import { CandidatePool, isCandidateEligible } from '../extension/src/tracking/candidate-pool.js';
import { classifyPageType, isFoodBrowsingPage } from '../extension/src/extractors/page-context.js';
import { executeDecision, clearClassifierCache } from '../extension/src/adapters/classifier-adapter.js';
import { renderDevPanelHtml } from '../extension/src/ui/dev-panel.js';
import { CANDIDATE_MAX_AGE_MS } from '../extension/src/config/defaults.js';

test('Kalite 2 & 3: 4 eşit AI puanında (0.75) deterministik eşitlik bozma, ayrı AI/yerel gerekçe ve Dev Panel raporu', () => {
  const ts = 1_764_430_000_000;
  const candidates = [
    { candidateId: 'cand-pide-1', name: 'Sucuklu Pide', restaurantName: 'Pideci', restaurantId: 'r1', category: 'Pideler', price: 442, clicks: 3, views: 4, dwellTime: 22000, lastViewedAt: ts - 5000, addedToCart: false, availability: 'available' },
    { candidateId: 'cand-pide-2', name: 'Kuşbaşılı Kaşarlı Pide', restaurantName: 'Pideci', restaurantId: 'r1', category: 'Pideler', price: 460, clicks: 1, views: 2, dwellTime: 9000, lastViewedAt: ts - 15000, addedToCart: false, availability: 'available' },
    { candidateId: 'cand-pide-3', name: 'Lahmacun', restaurantName: 'Pideci', restaurantId: 'r1', category: 'Pideler', price: 140, clicks: 1, views: 2, dwellTime: 8000, lastViewedAt: ts - 25000, addedToCart: false, availability: 'available' },
    { candidateId: 'cand-pide-4', name: 'Kuşbaşılı Pide', restaurantName: 'Pideci', restaurantId: 'r1', category: 'Pideler', price: 430, clicks: 1, views: 2, dwellTime: 7000, lastViewedAt: ts - 35000, addedToCart: false, availability: 'available' },
    { candidateId: 'cand-corba-1', name: 'Tavuk Suyu Çorbası', restaurantName: 'Çorbacı', restaurantId: 'r2', category: 'Çorbalar', price: 150, clicks: 1, views: 1, dwellTime: 5000, lastViewedAt: ts - 45000, addedToCart: false, availability: 'available' },
    { candidateId: 'cand-corba-2', name: 'Mercimek Çorbası', restaurantName: 'Çorbacı', restaurantId: 'r2', category: 'Çorbalar', price: 130, clicks: 1, views: 1, dwellTime: 4000, lastViewedAt: ts - 55000, addedToCart: false, availability: 'available' },
  ];

  const snapshot = createDecisionSnapshot({
    timestamp: ts,
    timeOfDay: { hour: 19 },
    weather: { cityLabel: 'Samsun', temperatureC: 9.7, isRainy: true, condition: 'rain' },
    preferences: null,
    pricePreference: null,
    candidates,
  });

  const groqTiedScores = {
    'cand-pide-1': 0.75,
    'cand-pide-2': 0.75,
    'cand-pide-3': 0.75,
    'cand-pide-4': 0.75,
    'cand-corba-1': 0.60,
    'cand-corba-2': 0.60,
  };

  const d1 = decideFromSnapshot(snapshot, { externalScoresMap: groqTiedScores, engineLabel: 'groq:openai/gpt-oss-20b' });
  const d2 = decideFromSnapshot(snapshot, { externalScoresMap: groqTiedScores, engineLabel: 'groq:openai/gpt-oss-20b' });

  assert.equal(d1.ok, true);
  assert.equal(d1.winner.candidateId, 'cand-pide-1');
  assert.equal(d2.winner.candidateId, 'cand-pide-1');
  assert.equal(d1.tieBreakInfo.hadTie, true);
  assert.equal(d1.tieBreakInfo.tiedCount, 4);
  assert.equal(d1.tieBreakInfo.rule, 'session_interest');

  // AI açıklaması yerel açıklamadan ayrıdır ve eşitlik bozma nedenini dürüstçe belirtir
  assert.equal(d1.winner.explanationSource, 'external-score-template');
  assert.match(d1.winner.explanation, /yapay zekâ uygunluk puanını paylaşan 4 yemek/i);
  assert.match(d1.winner.explanation, /mevcut oturumdaki ilgin daha yüksek olduğu için/i);

  // Geliştirici paneli eşitlik bozma kuralını, fiyat faktörü durumunu ve 9 sütunlu yatay kaydırmalı tabloyu gösterir
  const panelHtml = renderDevPanelHtml({
    isDemo: false,
    hesitation: evaluateHesitation(
      { distinctDishes: 6, repeatViews: 1, restaurantSwitches: 2, activeBrowsingMs: 142000, cartChurnEvents: 0, scrollReversals: 1 },
      { validCandidateCount: 6, threshold: 55 }
    ),
    metrics: { activeBrowsingMs: 142000, totalClicks: 8, restaurantSwitches: 2 },
    candidates,
    lastDecision: { ...d1, providerName: 'groq', modelName: 'openai/gpt-oss-20b', upstreamMs: 942.998 },
    weather: snapshot.weather,
    hasPastPreferences: false,
    pastOrdersCount: 0,
    settings: { hesitationThreshold: 55, decisionEngineMode: 'external' },
    pageType: 'restaurant_menu',
  });

  assert.match(panelHtml, /Eşitlik Bozma Kuralı/);
  assert.match(panelHtml, /Mevcut oturum ilgisi/);
  assert.match(panelHtml, /st-dev-table-wrap/);
  assert.match(panelHtml, /<th>Fiyat<\/th>/);
  assert.match(panelHtml, /Pasif: Kullanıcı fiyat tercihi veya geçmiş sipariş verisi yok/);
});

test('Kalite 4: Fiyat tercihi verisi yokken (119 TL vs 199 TL) sahte bütçe üretilmez; gerçek tercih varken ucuz varsayımı yapılmaz', () => {
  // 1) Kullanıcı fiyat tercihi yok -> fiyat faktörü pasif (null) ve ağırlığı dağıtılır
  assert.equal(scorePriceFit({ price: 119 }, null), null);
  assert.equal(scorePriceFit({ price: 199 }, null), null);
  assert.equal(evaluatePricePreferenceStatus(null).active, false);
  assert.equal(evaluatePricePreferenceStatus({ medianPrice: 150, sampleCount: 1 }).active, false);

  const noPrefSnap = createDecisionSnapshot({
    timestamp: 1_764_430_000_000,
    pricePreference: null,
    preferences: null,
    candidates: [
      { candidateId: 'c-119', name: 'Çorba', restaurantName: 'A', restaurantId: 'r1', price: 119, clicks: 2, views: 2, dwellTime: 5000, lastViewedAt: 1000, availability: 'available' },
      { candidateId: 'c-199', name: 'Pide', restaurantName: 'B', restaurantId: 'r2', price: 199, clicks: 2, views: 2, dwellTime: 5000, lastViewedAt: 1000, availability: 'available' },
    ],
  });
  const noPrefDecision = decideFromSnapshot(noPrefSnap);
  assert.equal(noPrefDecision.factorStatus.priceFit.active, false);
  assert.equal(noPrefDecision.winner.factorScores.priceFit, null);
  assert.equal(noPrefDecision.winner.effectiveWeights.priceFit, 0);
  const weightSum = Object.values(noPrefDecision.winner.effectiveWeights).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(weightSum - 1.0) < 1e-9);

  // 2) Kullanıcının gerçek sipariş medyanı 200 TL (3 sipariş) -> 199 TL, 119 TL'den daha yüksek uyum alır (ucuz=iyi varsayımı yok!)
  const realPref = { medianPrice: 200, averagePrice: 205, sampleCount: 3 };
  assert.equal(evaluatePricePreferenceStatus(realPref).active, true);
  const score119 = scorePriceFit({ price: 119 }, realPref);
  const score199 = scorePriceFit({ price: 199 }, realPref);
  assert.ok(score199 > score119, `Beklenen score(199)=${score199} > score(119)=${score119}`);
});

test('Kalite 5: Kararsızlık skoru sinyal toplamlarıyla tutarlıdır; yemek seçme dışı sayfalarda takip ve öneri durur', () => {
  const result = evaluateHesitation(
    {
      distinctDishes: 6,
      repeatViews: 0,
      restaurantSwitches: 2,
      activeBrowsingMs: 142000,
      cartChurnEvents: 0,
      scrollReversals: 1,
    },
    { validCandidateCount: 6, threshold: 55 }
  );

  const recomputed = Math.round((result.activeSignalsSum + result.minorSignalsSum) * 10) / 10;
  assert.equal(recomputed, result.rawScore);
  assert.equal(Math.round(result.rawScore), result.score);

  // Yemek seçme dışı sayfalar (geçmiş siparişler, profil, ödeme, giriş, adres)
  assert.equal(isFoodBrowsingPage(classifyPageType('https://www.yemeksepeti.com/restaurant/a1/test')), true);
  assert.equal(isFoodBrowsingPage(classifyPageType('https://www.yemeksepeti.com/orders')), false);
  assert.equal(isFoodBrowsingPage(classifyPageType('https://www.yemeksepeti.com/hesabim')), false);
  assert.equal(isFoodBrowsingPage(classifyPageType('https://www.yemeksepeti.com/checkout')), false);

  const nonBrowsingHes = evaluateHesitation(
    { distinctDishes: 6, repeatViews: 3, restaurantSwitches: 3, activeBrowsingMs: 240000, cartChurnEvents: 2, scrollReversals: 8 },
    { validCandidateCount: 6, threshold: 55, isFoodBrowsingPage: false }
  );
  assert.equal(nonBrowsingHes.shouldShowButton, false);
  assert.match(nonBrowsingHes.blockReason, /Yemek seçme sayfası dışında/);

  // setTrackingPaused(true) iken (örn. geçmiş siparişler sayfası) aktif süre ve kaydırma artmaz
  let fakeNow = 50_000;
  const tracker = new BehaviorTracker(null, { clock: () => fakeNow });
  tracker.setTrackingPaused(true);
  fakeNow += 5000;
  tracker.tick();
  tracker.recordScroll(500);
  tracker.recordScroll(100);
  assert.equal(tracker.getMetrics().activeBrowsingMs, 0);
  assert.equal(tracker.getMetrics().scrollReversals, 0);
});

test('Kalite 7: Eski (2 saatten fazla süredir güncellenmeyen) adaylar havuzdan elenir', () => {
  const now = 1_764_430_000_000;
  const stale = { candidateId: 'c-old', name: 'Eski Burger', restaurantName: 'R1', restaurantId: 'r1', clicks: 3, views: 3, dwellTime: 9000, lastViewedAt: now - CANDIDATE_MAX_AGE_MS - 60_000, availability: 'available' };
  const fresh = { candidateId: 'c-new', name: 'Taze Pide', restaurantName: 'R2', restaurantId: 'r2', clicks: 2, views: 2, dwellTime: 6000, lastViewedAt: now - 10 * 60_000, availability: 'available' };

  assert.equal(isCandidateEligible(stale, { referenceTimestamp: now }), false);
  assert.equal(isCandidateEligible(fresh, { referenceTimestamp: now }), true);

  const pool = new CandidatePool([stale, fresh]);
  const removed = pool.pruneStale(now);
  assert.equal(removed, 1);
  assert.equal(pool.size(), 1);
  assert.equal(pool.getAll()[0].candidateId, 'c-new');
});

test('Kalite 9: Eşzamanlı aynı snapshot karar istekleri tek harici API çağrısında birleştirilir', async () => {
  clearClassifierCache();
  let upstreamCalls = 0;

  const slowMockFetch = async () => {
    upstreamCalls += 1;
    await new Promise((r) => setTimeout(r, 40));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        provider: 'groq',
        model: 'openai/gpt-oss-20b',
        requestId: 'chatcmpl-dedup-1',
        upstreamMs: 38,
        scores: [
          { candidateId: 'c1', score: 0.85 },
          { candidateId: 'c2', score: 0.55 },
        ],
      }),
    };
  };

  const snap = createDecisionSnapshot({
    timestamp: 1_764_430_000_000,
    candidates: [
      { candidateId: 'c1', name: 'Mercimek Çorbası', restaurantName: 'A', restaurantId: 'r1', clicks: 2, views: 2, dwellTime: 5000, lastViewedAt: 1000, availability: 'available' },
      { candidateId: 'c2', name: 'Adana Kebap', restaurantName: 'B', restaurantId: 'r2', clicks: 1, views: 1, dwellTime: 3000, lastViewedAt: 1000, availability: 'available' },
    ],
  });

  const [r1, r2, r3] = await Promise.all([
    executeDecision(snap, { mode: 'external', fetchImpl: slowMockFetch, useCache: true }),
    executeDecision(snap, { mode: 'external', fetchImpl: slowMockFetch, useCache: true }),
    executeDecision(snap, { mode: 'external', fetchImpl: slowMockFetch, useCache: true }),
  ]);

  assert.equal(upstreamCalls, 1, 'Eşzamanlı 3 çağrı yalnızca 1 API isteği üretmeli');
  assert.equal(r1.winner.candidateId, 'c1');
  assert.equal(r2.winner.candidateId, 'c1');
  assert.equal(r3.winner.candidateId, 'c1');
});

test('Kalite 12: Manifest V3 uyumluluğu ve dist/ ile release ZIP içinde sıfır API anahtarı', () => {
  const manifestPath = path.resolve('dist/manifest.json');
  assert.equal(fs.existsSync(manifestPath), true);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.equal(manifest.host_permissions.includes('<all_urls>'), false);

  // dist içindeki tüm giriş dosyaları gerçekten mevcut olmalı
  for (const rel of ['background.js', 'content.js', 'options.html', 'options.js', 'popup.html', 'popup.js', 'icons/icon128.png']) {
    assert.equal(fs.existsSync(path.resolve('dist', rel)), true, `Eksik dist dosyası: ${rel}`);
  }

  // release ZIP dosyası içinde gizli anahtar kalıbı (gsk_ / AIza) olmamalı (anahtarın kendisi asla okunmaz/yazdırılmaz)
  const zipPath = path.resolve('release/sansli-tabak-v1.0.0.zip');
  if (fs.existsSync(zipPath)) {
    const zipText = fs.readFileSync(zipPath).toString('latin1');
    assert.equal(/gsk_[A-Za-z0-9]{10,}/.test(zipText), false);
    assert.equal(/AIza[0-9A-Za-z\-_]{20,}/.test(zipText), false);
  }
});
