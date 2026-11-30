import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { BehaviorTracker } from '../extension/src/tracking/behavior-tracker.js';
import { isSensitivePage, classifyPageType } from '../extension/src/extractors/page-context.js';
import { StorageManager } from '../extension/src/storage/storage-manager.js';

test('16. Tüm yerel verileri silme özelliği oturum, geçmiş sipariş, hava ve demo verilerini temizler', async () => {
  const storage = new StorageManager();
  await storage.saveSessionState({ activeBrowsingMs: 50000, candidates: [{ candidateId: 'c1' }] });
  await storage.savePastOrders({ orders: [{ orderId: 'o1' }], updatedAt: 1000 });
  await storage.saveWeatherCache({ cityLabel: 'İstanbul', temperatureC: 15 });
  await storage.saveDismissalState({ dismissedUntil: 999999, dismissedAt: 1000 });
  await storage.saveDemoState({ demo: true });

  await storage.clearAllUserData();

  assert.equal(await storage.getSessionState(), null);
  assert.deepEqual((await storage.getPastOrders()).orders, []);
  assert.equal(await storage.getWeatherCache(), null);
  assert.equal((await storage.getDismissalState()).dismissedUntil, 0);
  assert.equal(await storage.getDemoState(), null);
});

test('17. Hassas sayfalarda (ödeme, giriş, adres, kart/parola alanı) takip tamamen durur', () => {
  assert.equal(isSensitivePage('https://www.yemeksepeti.com/checkout'), true);
  assert.equal(isSensitivePage('https://www.yemeksepeti.com/payment/card'), true);
  assert.equal(isSensitivePage('https://www.yemeksepeti.com/login'), true);
  assert.equal(isSensitivePage('https://www.yemeksepeti.com/account/addresses'), true);
  assert.equal(classifyPageType('https://www.yemeksepeti.com/odeme'), 'sensitive');

  // Normal URL ama sayfada parola input'u varsa yine hassas sayılır
  const loginDom = new JSDOM('<form><input type="password" name="pw" /></form>');
  assert.equal(isSensitivePage('https://www.yemeksepeti.com/', loginDom.window.document), true);

  let fakeNow = 10000;
  const tracker = new BehaviorTracker(null, { clock: () => fakeNow });
  tracker.setSensitivePage(true);
  tracker.recordDishClick({ candidateId: 'c1', name: 'Burger', restaurantName: 'X' });
  tracker.recordCartAdd();
  fakeNow += 3000;
  tracker.tick();

  assert.equal(tracker.pool.size(), 0);
  assert.equal(tracker.getMetrics().activeBrowsingMs, 0);
  assert.equal(tracker.getMetrics().totalClicks, 0);
});

test('18. Tarayıcı sekmesi arka plandayken aktif inceleme ve modal süresi artmaz', () => {
  let fakeNow = 100_000;
  const tracker = new BehaviorTracker(null, { clock: () => fakeNow });
  const dish = { candidateId: 'c1', name: 'Mantı', restaurantName: 'Ev', restaurantId: 'r1' };

  // Aktifken 3 saniye geçsin
  tracker.openDishModal(dish);
  fakeNow += 3000;
  tracker.tick();
  const activeBeforeBg = tracker.getMetrics().activeBrowsingMs;
  const dwellBeforeBg = tracker.pool.getAll()[0].dwellTime;
  assert.equal(activeBeforeBg, 3000);
  assert.equal(dwellBeforeBg, 3000);

  // Sekme arka plana geçsin -> 60 saniye boyunca tick çağrılsa bile süre artmamalı
  tracker.setVisibility(false, false);
  for (let i = 0; i < 20; i++) {
    fakeNow += 3000;
    tracker.tick();
  }

  assert.equal(tracker.getMetrics().activeBrowsingMs, activeBeforeBg);
  assert.equal(tracker.pool.getAll()[0].dwellTime, dwellBeforeBg);

  // Sekme tekrar öne gelince sayım kaldığı yerden devam eder
  tracker.setVisibility(true, true);
  tracker.recordUserActivity();
  fakeNow += 2000;
  tracker.tick();
  assert.equal(tracker.getMetrics().activeBrowsingMs, activeBeforeBg + 2000);
  assert.equal(tracker.pool.getAll()[0].dwellTime, dwellBeforeBg + 2000);
});
