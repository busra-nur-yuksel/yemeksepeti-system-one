import test from 'node:test';
import assert from 'node:assert/strict';
import { CandidatePool } from '../extension/src/tracking/candidate-pool.js';
import { isNonMainItem } from '../extension/src/shared/normalize.js';

test('Aynı yemek farklı restoranlarda farklı aday, aynı restoranda kopyasız güncelleme olur', () => {
  const pool = new CandidatePool();

  const a1 = pool.recordInteraction(
    { name: 'Mercimek Çorbası', restaurantId: 'r1', restaurantName: 'Restoran A', price: 110 },
    { views: 1, clicks: 1, dwellTime: 4000 },
    1000
  );
  const a2 = pool.recordInteraction(
    { name: 'Mercimek Çorbası', restaurantId: 'r1', restaurantName: 'Restoran A', price: 115 },
    { views: 1, clicks: 1, dwellTime: 5000 },
    2000
  );
  const b1 = pool.recordInteraction(
    { name: 'Mercimek Çorbası', restaurantId: 'r2', restaurantName: 'Restoran B', price: 120 },
    { views: 1, clicks: 1, dwellTime: 3000 },
    3000
  );

  assert.equal(a1.candidateId, a2.candidateId);
  assert.notEqual(a1.candidateId, b1.candidateId);
  assert.equal(pool.size(), 2);

  const valid = pool.getValidCandidates();
  const updatedA = valid.find((c) => c.candidateId === a1.candidateId);
  assert.equal(updatedA.clicks, 2);
  assert.equal(updatedA.views, 2);
  assert.equal(updatedA.dwellTime, 9000);
  assert.equal(updatedA.price, 115);
});

test('Sos, ekstra malzeme ve tekil içecekler filtrelenir; soslu ana yemekler korunur', () => {
  assert.equal(isNonMainItem('Ketçap', 'Soslar'), true);
  assert.equal(isNonMainItem('Ekstra Cheddar Peyniri', 'Ekstralar'), true);
  assert.equal(isNonMainItem('Coca-Cola (330 ml)', 'Soğuk İçecekler'), true);
  assert.equal(isNonMainItem('Ayran (200 ml)', 'İçecekler'), true);

  // Ana yemekler yanlışlıkla elenmemeli
  assert.equal(isNonMainItem('Barbekü Soslu Tavuk', 'Ana Yemekler'), false);
  assert.equal(isNonMainItem('Kremalı Mantar Soslu Makarna', 'Makarnalar'), false);
  assert.equal(isNonMainItem('Whopper Menü + Coca-Cola', 'Menüler'), false);
});

test('Dondurulan aday havuzu dışarıdan değiştirilemez (immutable freeze)', () => {
  const pool = new CandidatePool();
  pool.recordInteraction(
    { name: 'Adana Kebap', restaurantId: 'r1', restaurantName: 'Kebapçı', price: 320 },
    { views: 1, clicks: 1 },
    1000
  );

  const frozen = pool.freezeValidPool();
  assert.equal(Object.isFrozen(frozen), true);
  assert.equal(Object.isFrozen(frozen[0]), true);
  assert.throws(() => {
    frozen[0].name = 'Değiştirilmiş';
  });
});
