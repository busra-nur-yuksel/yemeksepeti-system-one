import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { BehaviorTracker } from '../extension/src/tracking/behavior-tracker.js';
import { StorageManager } from '../extension/src/storage/storage-manager.js';
import {
  extractDishFromCardElement,
  extractOpenDishModal,
  detectBlockingPageModal,
} from '../extension/src/extractors/dom-extractor.js';
import { renderDevPanelHtml, patchDevPanel } from '../extension/src/ui/dev-panel.js';

function buildRestaurantMenuDom(restaurantId, restaurantName, dishList) {
  const pageUrl = `https://www.yemeksepeti.com/restaurant/${restaurantId}/${restaurantId}-slug`;
  const cardsHtml = dishList
    .map(
      (d, idx) => `
      <li data-testid="menu-product" id="dish-${idx}">
        <h3 data-testid="menu-product-name">${d.name}</h3>
        <span data-testid="menu-product-price">${d.price} TL</span>
        <button data-testid="menu-product-add-to-cart-button" type="button">+</button>
      </li>
    `
    )
    .join('');

  const dom = new JSDOM(
    `
    <main id="main-content">
      <h1 data-testid="vendor-name">${restaurantName}</h1>
      <section data-testid="menu-category-section">
        <h2 data-testid="menu-category-section-title">Ana Yemekler</h2>
        <ul>${cardsHtml}</ul>
      </section>
    </main>
    `,
    { url: pageUrl }
  );

  return { dom, pageUrl };
}

test('3 farklı restorandan 25 benzersiz yemek tıklaması aday sayısını 25 yapar; tekrar tıklama sayıyı artırmaz', async () => {
  let fakeNow = 1_764_500_000_000;
  const tracker = new BehaviorTracker(null, { clock: () => fakeNow });
  const storage = new StorageManager();
  await storage.clearAllUserData();

  // 3 farklı restoran, toplam 25 benzersiz aday (bazı yemek isimleri restoranlar arası ortak: "Mercimek Çorbası", "Adana Kebap")
  const restaurants = [
    {
      id: 'rest-a1',
      name: 'Anadolu Pide',
      dishes: [
        { name: 'Mercimek Çorbası', price: 120 },
        { name: 'Sucuklu Pide', price: 380 },
        { name: 'Kuşbaşılı Pide', price: 410 },
        { name: 'Kuşbaşılı Kaşarlı Pide', price: 440 },
        { name: 'Lahmacun', price: 140 },
        { name: 'Kavurmalı Pide', price: 460 },
        { name: 'Karışık Pide', price: 450 },
        { name: 'Kıymalı Pide', price: 360 },
        { name: 'Adana Kebap', price: 390 },
      ],
    },
    {
      id: 'rest-b2',
      name: 'Karadeniz Sofrası',
      dishes: [
        { name: 'Mercimek Çorbası', price: 125 }, // Aynı isim, farklı restoran -> AYRI aday!
        { name: 'Adana Kebap', price: 405 },      // Aynı isim, farklı restoran -> AYRI aday!
        { name: 'Tavuk Suyu Çorbası', price: 135 },
        { name: 'Ezogelin Çorbası', price: 120 },
        { name: 'İskender Kebap', price: 490 },
        { name: 'Tavuk Şiş', price: 320 },
        { name: 'Izgara Köfte', price: 340 },
        { name: 'Kuru Fasulye Pilav', price: 240 },
      ],
    },
    {
      id: 'rest-c3',
      name: 'Şehir Burger & Makarna',
      dishes: [
        { name: 'Mercimek Çorbası', price: 130 }, // 3. restoranda aynı isim -> AYRI aday!
        { name: 'Klasik Smash Burger', price: 310 },
        { name: 'Cheeseburger Menü', price: 350 },
        { name: 'Barbekü Soslu Tavuk', price: 295 },
        { name: 'Penne Arrabbiata', price: 270 },
        { name: 'Kremalı Mantar Soslu Makarna', price: 285 },
        { name: 'Sezar Salata', price: 255 },
        { name: 'Tavuklu Kumpir', price: 265 },
      ],
    },
  ];

  let expectedCount = 0;
  const seenIds = new Set();

  for (const rest of restaurants) {
    const { dom, pageUrl } = buildRestaurantMenuDom(rest.id, rest.name, rest.dishes);
    tracker.recordRestaurantVisit(rest.id, rest.name);

    const cards = dom.window.document.querySelectorAll('[data-testid="menu-product"]');
    assert.equal(cards.length, rest.dishes.length);

    for (const card of cards) {
      fakeNow += 1000;
      // Anlık DOM çıkarımı (MutationObserver beklemeden)
      const dish = extractDishFromCardElement(card, dom.window.document, pageUrl);
      assert.ok(dish, 'Kart anında çıkarılabilmeli');
      assert.equal(seenIds.has(dish.candidateId), false, `candidateId çakışması olmamalı: ${dish.name}`);
      seenIds.add(dish.candidateId);

      tracker.recordDishClick(dish, 'kart tıklaması');
      expectedCount += 1;

      // Her tıklama sonrası geçerli aday sayısı kesin olarak artmalı
      const validNow = tracker.pool.getValidCandidates({ referenceTimestamp: fakeNow });
      assert.equal(validNow.length, expectedCount);

      // Her tıklama sonrası depoyla birleştirerek kaydet
      await storage.mergeAndSaveSessionState(tracker.serialize());
    }
  }

  assert.equal(expectedCount, 25);
  assert.equal(tracker.pool.getValidCandidates({ referenceTimestamp: fakeNow }).length, 25);

  // Aynı yemeğe tekrar tıklamak aday sayısını ARTIRMAMALI (25 kalmalı), yalnızca tıklama sayısını artırmalı
  const firstCandidate = tracker.pool.getValidCandidates({ referenceTimestamp: fakeNow })[0];
  const prevClicks = firstCandidate.clicks;
  fakeNow += 1000;
  tracker.recordDishClick(firstCandidate, 'kart tıklaması');
  const afterRepeat = tracker.pool.getValidCandidates({ referenceTimestamp: fakeNow });
  assert.equal(afterRepeat.length, 25);
  assert.equal(afterRepeat.find((c) => c.candidateId === firstCandidate.candidateId).clicks, prevClicks + 1);

  // Tanı günlüğü ekleme ve güncelleme olaylarını kayıt altına almış olmalı
  const diag = tracker.pool.getDiagnostics({ referenceTimestamp: fakeNow });
  assert.equal(diag.validCount, 25);
  assert.equal(diag.totalStored, 25);
  assert.equal(diag.recentEvents[0].type, 'updated');
  assert.ok(diag.recentEvents.some((e) => e.type === 'added'));
});

test('Çoklu sekme senkronizasyonu: eski 9 adaylı sekme, yeni 15 adaylı sekmenin adaylarını ezmez', async () => {
  const storage = new StorageManager();
  await storage.clearAllUserData();
  let now = 1_764_500_000_000;

  // Sekme 1: 9 aday kaydeder
  const tab1 = new BehaviorTracker(null, { clock: () => now });
  for (let i = 1; i <= 9; i++) {
    now += 500;
    tab1.recordDishClick({ candidateId: `cand-t1-${i}`, name: `Yemek ${i}`, restaurantId: 'r1', restaurantName: 'Rest 1', price: 200, availability: 'available' });
  }
  await storage.mergeAndSaveSessionState(tab1.serialize());

  // Sekme 2: 9 adayı okur ve 6 yeni yemek ekler (toplam 15)
  const tab2 = new BehaviorTracker(await storage.getSessionState(), { clock: () => now });
  for (let i = 10; i <= 15; i++) {
    now += 500;
    tab2.recordDishClick({ candidateId: `cand-t2-${i}`, name: `Yeni Yemek ${i}`, restaurantId: 'r2', restaurantName: 'Rest 2', price: 250, availability: 'available' });
  }
  await storage.mergeAndSaveSessionState(tab2.serialize());

  // Sekme 1'in 5 sn zamanlayıcısı eski 9 adaylı belleğiyle kaydetmeye çalışır -> 15 aday korunmalı!
  const merged = await storage.mergeAndSaveSessionState(tab1.serialize());
  assert.equal(merged.candidates.length, 15);

  // Sekme 1 storage.onChanged ile güncellendiğinde 15 adaya ulaşır
  const addedInTab1 = tab1.mergeFromStorage(merged);
  assert.equal(addedInTab1, 6);
  assert.equal(tab1.pool.getValidCandidates({ referenceTimestamp: now }).length, 15);
});

test('Gerçek yemek detay modalı (alerjen bilgilendirme metinli) ve gizli dialog portalı engelleyici modal sanılmaz', () => {
  const pageUrl = 'https://www.yemeksepeti.com/restaurant/r1/pideci';

  // 1) Alerjen bilgilendirme metni ve doğrulanmamış fiyat testid'i içeren gerçek yemek detay modalı
  const dishModalDom = new JSDOM(
    `
    <main><h1 data-testid="vendor-name">Pideci</h1></main>
    <div role="dialog" aria-modal="true" data-testid="bds-modal">
      <h2>Kaşarlı Sucuklu Pide</h2>
      <p>Alerjen bilgilendirmesi: Gluten ve süt ürünü içerir.</p>
      <span data-testid="custom-modal-price">442,00 TL</span>
      <label><input type="radio" name="size" /> Tek Kişilik</label>
      <button type="button">Sepete Ekle</button>
    </div>
    `,
    { url: pageUrl }
  );

  const blocking = detectBlockingPageModal(dishModalDom.window.document);
  assert.equal(blocking.isOpen, false, 'Gerçek yemek detay modalı engelleyici modal sayılmamalı');
  const modalDish = extractOpenDishModal(dishModalDom.window.document, pageUrl);
  assert.ok(modalDish);
  assert.equal(modalDish.name, 'Kaşarlı Sucuklu Pide');
  assert.equal(modalDish.price, 442);

  // 2) CSS ile gizlenmiş boş/gizli dialog portalı engelleyici sayılmamalı
  const hiddenPortalDom = new JSDOM(
    `
    <style>.hidden-dialog { display: none; }</style>
    <main><h1 data-testid="vendor-name">Pideci</h1></main>
    <div role="dialog" aria-modal="true" class="hidden-dialog">Konum seçin</div>
    `,
    { url: pageUrl }
  );
  assert.equal(detectBlockingPageModal(hiddenPortalDom.window.document).isOpen, false);
});

test('Geliştirici Paneli: önceki karardan sonra eklenen yeni adayları tabloda gösterir ve Aday Havuzu Tanı Günlüğü açılabilir/korunur', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const root = dom.window.document.getElementById('root');

  const c1 = { candidateId: 'c1', name: 'Pide 1', restaurantName: 'R1', price: 300, clicks: 2, views: 2, dwellTime: 5000 };
  const c2 = { candidateId: 'c2', name: 'Pide 2', restaurantName: 'R1', price: 320, clicks: 1, views: 1, dwellTime: 3000 };
  const c3 = { candidateId: 'c3', name: 'Yeni Eklenen Kebap', restaurantName: 'R2', price: 410, clicks: 1, views: 1, dwellTime: 2000 };

  const baseState = {
    isDemo: false,
    hesitation: { score: 60, rawScore: 60, activeSignalsSum: 60, minorSignalsSum: 0, threshold: 55, shouldShowButton: true, activeSignals: [], minorSignals: [] },
    metrics: { activeBrowsingMs: 90000, totalClicks: 4, restaurantSwitches: 2 },
    candidates: [c1, c2],
    poolDiagnostics: {
      maxCapacity: 80,
      totalStored: 2,
      validCount: 2,
      filteredCount: 0,
      filteredItems: [],
      recentEvents: [{ at: Date.now(), type: 'added', name: 'Pide 2', restaurantName: 'R1', reason: 'Yeni aday eklendi' }],
    },
    lastDecision: {
      providerName: 'local',
      modelName: 'local-deterministic',
      decisionMs: 0.2,
      winner: { ...c1, suitabilityScore: 0.8 },
      tieBreakInfo: { hadTie: false, ruleLabelTr: 'En yüksek uygunluk puanı' },
      rankedCandidates: [
        { candidate: c1, totalScore: 0.8, externalScore: null, localScore: 0.8, factorScores: { sessionInterest: 0.9 } },
        { candidate: c2, totalScore: 0.6, externalScore: null, localScore: 0.6, factorScores: { sessionInterest: 0.5 } },
      ],
    },
    weather: null,
    hasPastPreferences: false,
    pastOrdersCount: 0,
    settings: { hesitationThreshold: 55, decisionEngineMode: 'local' },
    pageType: 'restaurant_menu',
  };

  root.innerHTML = renderDevPanelHtml(baseState);
  const panelEl = root.querySelector('.st-dev-panel');
  const diagDetails = panelEl.querySelector('details[data-dev-details="pool-diag"]');
  assert.ok(diagDetails);
  diagDetails.open = true;

  // Önceki karar 2 adaylıyken 3. yeni aday eklendiğinde tablo 3 satır göstermeli ve <details> açık kalmalı
  patchDevPanel(panelEl, {
    ...baseState,
    candidates: [c1, c2, c3],
    poolDiagnostics: {
      ...baseState.poolDiagnostics,
      totalStored: 3,
      validCount: 3,
      recentEvents: [
        { at: Date.now(), type: 'added', name: 'Yeni Eklenen Kebap', restaurantName: 'R2', reason: 'Yeni aday eklendi (kart tıklaması)' },
        ...baseState.poolDiagnostics.recentEvents,
      ],
    },
  });

  const rows = panelEl.querySelectorAll('[data-dev-field="table-body"] tr');
  assert.equal(rows.length, 3, 'Yeni eklenen adaylar önceki karar olsa bile tabloda görünmeli');
  assert.match(panelEl.textContent, /Yeni Eklenen Kebap/);
  assert.equal(panelEl.querySelector('details[data-dev-details="pool-diag"]').open, true);
});
