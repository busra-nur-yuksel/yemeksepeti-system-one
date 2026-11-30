import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHesitation } from '../extension/src/tracking/hesitation-detector.js';

test('6. Tek başına uzun süre sayfada kalmak (tek sinyal) kararsızlık butonu oluşturmaz', () => {
  const result = evaluateHesitation(
    {
      distinctDishes: 0,
      repeatViews: 0,
      restaurantSwitches: 0,
      activeBrowsingMs: 900_000, // 15 dakika aktif süre, başka hiçbir sinyal yok
      cartChurnEvents: 0,
      scrollReversals: 0,
    },
    {
      validCandidateCount: 4,
      threshold: 10, // Eşik çok düşük olsa bile en az 2 sinyal şartı engellemeli
      now: 1_000_000,
    }
  );

  assert.equal(result.activeSignals.length, 1);
  assert.equal(result.shouldShowButton, false);
  assert.match(result.blockReason, /En az 2 farklı davranış sinyali/);
});

test('7. Birden fazla anlamlı sinyal + eşik aşımı + >=2 geçerli aday olduğunda buton görünür', () => {
  const result = evaluateHesitation(
    {
      distinctDishes: 6,
      repeatViews: 3,
      restaurantSwitches: 3,
      activeBrowsingMs: 180_000,
      cartChurnEvents: 1,
      scrollReversals: 5,
    },
    {
      validCandidateCount: 5,
      threshold: 55,
      now: 1_000_000,
    }
  );

  assert.ok(result.score >= 55, `Beklenen skor >= 55, alınan: ${result.score}`);
  assert.ok(result.activeSignals.length >= 2);
  assert.equal(result.shouldShowButton, true);
  assert.equal(result.blockReason, null);
});

test('Yeterli aday (<2) yoksa kararsızlık yüksek olsa bile buton gösterilmez', () => {
  const result = evaluateHesitation(
    {
      distinctDishes: 6,
      repeatViews: 4,
      restaurantSwitches: 4,
      activeBrowsingMs: 300_000,
      cartChurnEvents: 2,
      scrollReversals: 8,
    },
    {
      validCandidateCount: 1,
      threshold: 55,
      now: 1_000_000,
    }
  );

  assert.equal(result.shouldShowButton, false);
  assert.match(result.blockReason, /Yetersiz geçerli aday/);
});

test('8. Öneri kapatıldığında 10 dakikalık bekleme süresi (cooldown) butonu gizler', () => {
  const dismissedAt = 1_000_000;
  const dismissedUntil = dismissedAt + 10 * 60 * 1000;

  const metrics = {
    distinctDishes: 6,
    repeatViews: 3,
    restaurantSwitches: 3,
    activeBrowsingMs: 240_000,
    cartChurnEvents: 2,
    scrollReversals: 8,
  };

  // Kapatmadan 5 dakika sonra -> hâlâ bekleme süresinde
  const duringCooldown = evaluateHesitation(metrics, {
    validCandidateCount: 5,
    threshold: 55,
    dismissedUntil,
    now: dismissedAt + 5 * 60 * 1000,
  });
  assert.equal(duringCooldown.inCooldown, true);
  assert.equal(duringCooldown.shouldShowButton, false);

  // 10 dakika 1 saniye sonra -> bekleme süresi bitti
  const afterCooldown = evaluateHesitation(metrics, {
    validCandidateCount: 5,
    threshold: 55,
    dismissedUntil,
    now: dismissedUntil + 1000,
  });
  assert.equal(afterCooldown.inCooldown, false);
  assert.equal(afterCooldown.shouldShowButton, true);
});

test('Hysteresis: Buton açıldıktan sonra skor küçük bir düşüşte yanıp sönmez', () => {
  const metrics = {
    distinctDishes: 4, // ~16.7
    repeatViews: 2,    // ~13.3
    restaurantSwitches: 2, // ~13.3
    activeBrowsingMs: 120_000, // 7.5
    cartChurnEvents: 0,
    scrollReversals: 2, // 1.25 -> toplam ~52
  };

  const firstCheck = evaluateHesitation(metrics, {
    validCandidateCount: 4,
    threshold: 55,
    wasButtonVisible: false,
  });
  assert.equal(firstCheck.shouldShowButton, false);

  const stableCheck = evaluateHesitation(metrics, {
    validCandidateCount: 4,
    threshold: 55,
    wasButtonVisible: true,
  });
  assert.equal(stableCheck.shouldShowButton, true);
});
