import test from 'node:test';
import assert from 'node:assert/strict';
import { validateClassifierResponse } from '../extension/src/adapters/validator.js';
import {
  executeDecision,
  clearClassifierCache,
  buildAnonymizedClassifierPayload,
} from '../extension/src/adapters/classifier-adapter.js';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';

const sampleCandidates = [
  {
    candidateId: 'cand-001',
    name: 'Mercimek Çorbası',
    restaurantName: 'Anadolu Sofrası',
    restaurantId: 'r1',
    restaurantUrl: 'https://www.yemeksepeti.com/restaurant/r1/anadolu',
    category: 'Çorba',
    price: 130,
    clicks: 3,
    views: 4,
    dwellTime: 18000,
    lastViewedAt: 1_700_000_000_000,
    addedToCart: false,
    availability: 'available',
  },
  {
    candidateId: 'cand-002',
    name: 'Klasik Burger',
    restaurantName: 'Burger Evi',
    restaurantId: 'r2',
    restaurantUrl: 'https://www.yemeksepeti.com/restaurant/r2/burger',
    category: 'Burger',
    price: 280,
    clicks: 1,
    views: 2,
    dwellTime: 7000,
    lastViewedAt: 1_700_000_000_000,
    addedToCart: false,
    availability: 'available',
  },
];

test('Doğrulayıcı geçerli çıktıyı kabul eder; havuz dışı, eksik, tekrarlı, aralık dışı ve serbest metni reddeder', () => {
  const validIds = ['cand-001', 'cand-002'];

  const ok = validateClassifierResponse(
    { scores: [{ candidateId: 'cand-001', score: 0.91 }, { candidateId: 'cand-002', score: 0.62 }] },
    validIds
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.scoresMap['cand-001'], 0.91);

  // Havuz dışı aday
  const outOfPool = validateClassifierResponse(
    { scores: [{ candidateId: 'cand-001', score: 0.8 }, { candidateId: 'cand-999', score: 0.9 }] },
    validIds
  );
  assert.equal(outOfPool.ok, false);
  assert.match(outOfPool.error, /OUT_OF_POOL_CANDIDATE/);

  // Eksik aday
  const missing = validateClassifierResponse(
    { scores: [{ candidateId: 'cand-001', score: 0.8 }] },
    validIds
  );
  assert.equal(missing.ok, false);
  assert.match(missing.error, /MISSING_CANDIDATES/);

  // Tekrarlı aday
  const dup = validateClassifierResponse(
    { scores: [{ candidateId: 'cand-001', score: 0.8 }, { candidateId: 'cand-001', score: 0.7 }] },
    validIds
  );
  assert.equal(dup.ok, false);
  assert.match(dup.error, /DUPLICATE_CANDIDATE/);

  // 0-1 dışı puan
  const badRange = validateClassifierResponse(
    { scores: [{ candidateId: 'cand-001', score: 1.5 }, { candidateId: 'cand-002', score: 0.4 }] },
    validIds
  );
  assert.equal(badRange.ok, false);
  assert.match(badRange.error, /SCORE_OUT_OF_RANGE/);

  // Serbest metin
  const freeText = validateClassifierResponse('Bence bugün Lahmacun yemelisin!', validIds);
  assert.equal(freeText.ok, false);
  assert.match(freeText.error, /FREE_TEXT/);
});

test('11. Harici sınıflandırıcı geçersiz sonuç veya zaman aşımı verdiğinde yerel motor devreye girer', async () => {
  clearClassifierCache();
  const snapshot = createDecisionSnapshot({
    timestamp: 1_732_885_200_000,
    candidates: sampleCandidates,
  });

  // Geçersiz (havuz dışı ID) dönen harici servis simülasyonu
  const badFetch = async () => ({
    ok: true,
    json: async () => ({
      provider: 'mock-bad',
      scores: [
        { candidateId: 'cand-001', score: 0.5 },
        { candidateId: 'cand-HALLUCINATED', score: 0.99 },
      ],
    }),
  });

  const fallbackRes = await executeDecision(snapshot, {
    mode: 'external',
    fetchImpl: badFetch,
    useCache: false,
  });

  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.fallbackInfo?.triggered, true);
  assert.match(fallbackRes.fallbackInfo.reason, /OUT_OF_POOL_CANDIDATE/);
  assert.ok(['cand-001', 'cand-002'].includes(fallbackRes.winner.candidateId));

  // Zaman aşımı (timeout) simülasyonu
  const timeoutFetch = (_url, opts) =>
    new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  const timeoutRes = await executeDecision(snapshot, {
    mode: 'external',
    timeoutMs: 40,
    fetchImpl: timeoutFetch,
    useCache: false,
  });
  assert.equal(timeoutRes.ok, true);
  assert.equal(timeoutRes.fallbackInfo?.triggered, true);
  assert.equal(timeoutRes.fallbackInfo.reason, 'TIMEOUT');
});

test('Geçerli harici sınıflandırıcı sonucu kabul edilir, önbelleklenir ve anonim yük gönderilir', async () => {
  clearClassifierCache();
  const snapshot = createDecisionSnapshot({
    timestamp: 1_732_885_200_000,
    candidates: sampleCandidates,
  });

  // Anonim yük kontrolü: restoran URL'si veya kişisel veri içermemeli
  const payload = buildAnonymizedClassifierPayload(snapshot);
  assert.equal(payload.candidates[0].restaurantUrl, undefined);
  assert.equal(payload.candidates[0].name, undefined);

  let callCount = 0;
  const goodFetch = async () => {
    callCount += 1;
    return {
      ok: true,
      json: async () => ({
        provider: 'groq:llama-3.1-8b-instant',
        scores: [
          { candidateId: 'cand-001', score: 0.42 },
          { candidateId: 'cand-002', score: 0.89 },
        ],
      }),
    };
  };

  const r1 = await executeDecision(snapshot, { mode: 'external', fetchImpl: goodFetch, useCache: true });
  const r2 = await executeDecision(snapshot, { mode: 'external', fetchImpl: goodFetch, useCache: true });

  assert.equal(r1.ok, true);
  assert.equal(r1.winner.candidateId, 'cand-002');
  assert.equal(r1.fallbackInfo, null);
  assert.equal(r2.cacheHit, true);
  assert.equal(callCount, 1); // İkinci çağrı önbellekten geldi
});
