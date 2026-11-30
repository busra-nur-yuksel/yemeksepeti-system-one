import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { SELECTORS } from '../extension/src/extractors/selectors.js';
import {
  extractMenuDishes,
  extractOpenDishModal,
  detectBlockingPageModal,
  detectOutOfDeliveryArea,
} from '../extension/src/extractors/dom-extractor.js';
import { collectSanitizedDomDiagnostics } from '../extension/src/extractors/dom-diagnostics.js';
import { CandidatePool } from '../extension/src/tracking/candidate-pool.js';
import { evaluateHesitation } from '../extension/src/tracking/hesitation-detector.js';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';
import { decideFromSnapshot } from '../extension/src/decision/engine.js';
import { formatWeatherStatusMessage } from '../extension/src/options/options.js';
import { resolveLocation } from '../extension/src/weather/open-meteo.js';

const RESTAURANT_URL = 'https://www.yemeksepeti.com/restaurant/ab12/ornek-mutfak';

test('Doğrulama bayrakları: restaurantMenu doğrulandı, ancak dishModal/cart/pastOrders doğrulanmamış kalır', () => {
  assert.equal(SELECTORS.layout.verifiedOnLiveSite, true);
  assert.equal(SELECTORS.restaurantList.verifiedOnLiveSite, true);
  assert.equal(SELECTORS.restaurantMenu.verifiedOnLiveSite, true);

  // Henüz canlı DOM çıktısı sağlanmayan alanlar doğrulanmış olarak işaretlenmemelidir
  assert.equal(SELECTORS.dishModal.verifiedOnLiveSite, false);
  assert.equal(SELECTORS.cart.verifiedOnLiveSite, false);
  assert.equal(SELECTORS.pastOrders.verifiedOnLiveSite, false);
});

test('Regresyon 1, 2, 4, 5, 6: product-tile kalabalığı, sepet ayrımı, kategori, indirimli fiyat ve görselsiz ürün', () => {
  const dom = new JSDOM(
    `
    <main id="main-content">
      <h1 data-testid="vendor-name">Örnek Mutfak</h1>
      <section data-testid="menu-category-section">
        <h2 data-testid="menu-category-section-title">Sıcak Çorbalar</h2>
        <ul>
          <li data-testid="menu-product" class="product-tile">
            <div class="product-tile__content">
              <div class="product-tile__header">
                <h3 data-testid="menu-product-name" class="product-tile__name">Mercimek Çorbası</h3>
                <p data-testid="menu-product-description" class="product-tile__desc">Limon ve kruton ile</p>
              </div>
              <div class="product-tile__price-box">
                <span data-testid="menu-product-price-before-discount">180,00 TL</span>
                <span data-testid="menu-product-price">135,00 TL</span>
              </div>
              <div class="product-tile__image-wrapper">
                <img data-testid="menu-product-image" src="https://images.deliveryhero.io/mercimek.jpg" />
              </div>
              <div class="product-tile__cart-wrapper cart-wrapper">
                <button data-testid="menu-product-button-overlay-id" type="button">Detay</button>
                <div data-testid="menu-quantity-stepper">
                  <button data-testid="menu-product-add-to-cart-button" type="button">+</button>
                  <button data-testid="quantity-stepper-remove-button" type="button">-</button>
                  <span data-testid="quantity-stepper-quantity">0</span>
                  <button data-testid="quantity-stepper-collapsed-button" type="button">1</button>
                </div>
              </div>
            </div>
          </li>

          <!-- Görseli olmayan ürün + indirim öncesi fiyatın güncel fiyat span'ı içinde yuvalı olduğu durum -->
          <li data-testid="menu-product" class="product-tile">
            <div class="product-tile__content">
              <h3 data-testid="menu-product-name" class="product-tile__name">Yayla Çorbası</h3>
              <p data-testid="menu-product-description">Naneli tereyağlı</p>
              <span data-testid="menu-product-price">
                142,50 TL
                <span data-testid="menu-product-price-before-discount">190,00 TL</span>
              </span>
              <div class="cart-wrapper">
                <button data-testid="menu-product-add-to-cart-button" type="button">+</button>
              </div>
            </div>
          </li>
        </ul>
      </section>
    </main>
    `,
    { url: RESTAURANT_URL }
  );

  // 1) Çok sayıda .product-tile* alt sınıfına rağmen yalnızca 2 gerçek yemek kartı çıkarılmalı
  const dishes = extractMenuDishes(dom.window.document, RESTAURANT_URL);
  assert.equal(dishes.length, 2);

  // 4) Kategori menu-category-section-title'dan çıkarılmalı
  assert.equal(dishes[0].category, 'Sıcak Çorbalar');
  assert.equal(dishes[1].category, 'Sıcak Çorbalar');

  // 5) Güncel fiyat ile indirim öncesi fiyat birbirine karışmamalı
  assert.equal(dishes[0].price, 135);
  assert.equal(dishes[0].originalPrice, 180);
  assert.equal(dishes[1].price, 142.5);
  assert.equal(dishes[1].originalPrice, 190);

  // 6) Görseli olmayan ürün hata vermeden imageUrl: null dönmeli ve karar motorunda çalışmalı
  assert.equal(dishes[0].imageUrl, 'https://images.deliveryhero.io/mercimek.jpg');
  assert.equal(dishes[1].imageUrl, null);

  const pool = new CandidatePool();
  pool.recordInteraction(dishes[0], { clicks: 1 }, 1000);
  pool.recordInteraction(dishes[1], { clicks: 3, dwellTime: 12000 }, 2000);
  const decision = decideFromSnapshot(
    createDecisionSnapshot({ timestamp: 3000, candidates: pool.getValidCandidates() })
  );
  assert.equal(decision.ok, true);
  assert.equal(decision.winner.name, 'Yayla Çorbası');
  assert.equal(decision.winner.imageUrl, null);

  // 2) Gerçek sepet selector'ı kart içi .cart-wrapper / add-to-cart butonlarıyla eşleşmemeli
  const diag = collectSanitizedDomDiagnostics(dom.window.document, RESTAURANT_URL);
  assert.equal(diag.selectorHits.restaurantMenu.dishCard['[data-testid="menu-product"]'], 2);
  assert.equal(diag.selectorHits.restaurantMenu.dishAddToCartButton['[data-testid="menu-product-add-to-cart-button"]'], 2);
  for (const count of Object.values(diag.selectorHits.cart)) {
    assert.equal(count, 0, 'Kart içi sepete ekle öğeleri gerçek sepet konteyneri sayılmamalı');
  }
});

test('Regresyon 3: DOM taraması 74 ürünü otomatik olarak aday havuzuna eklemez', () => {
  const itemsHtml = Array.from({ length: 74 }, (_, i) => `
    <li data-testid="menu-product">
      <h3 data-testid="menu-product-name">Yemek ${i + 1}</h3>
      <span data-testid="menu-product-price">${100 + i} TL</span>
      <button data-testid="menu-product-add-to-cart-button" type="button">+</button>
    </li>
  `).join('');

  const dom = new JSDOM(
    `<main><h1 data-testid="vendor-name">Büyük Menü</h1><section data-testid="menu-category-section"><h2 data-testid="menu-category-section-title">Ana Yemekler</h2><ul>${itemsHtml}</ul></section></main>`,
    { url: RESTAURANT_URL }
  );

  const extracted = extractMenuDishes(dom.window.document, RESTAURANT_URL);
  assert.equal(extracted.length, 74);

  // Yalnızca DOM'da var olmak havuza eklemez
  const pool = new CandidatePool();
  assert.equal(pool.size(), 0);
  assert.equal(pool.getValidCandidates().length, 0);

  // Yalnızca kullanıcının gerçekten tıkladığı 2 yemek havuza girer
  pool.recordInteraction(extracted[3], { clicks: 1 }, 1000);
  pool.recordInteraction(extracted[12], { clicks: 2 }, 2000);
  assert.equal(pool.getValidCandidates().length, 2);
});

test('Regresyon 7, 8, 9: Teslimat bölgesi dışı restoran önerilmez, konum dialogu yemek modalı sayılmaz ve öneri arayüzü gizlenir', () => {
  const dom = new JSDOM(
    `
    <main>
      <h1 data-testid="vendor-name">Uzak Restoran</h1>
      <section data-testid="menu-category-section">
        <h2 data-testid="menu-category-section-title">Kebaplar</h2>
        <li data-testid="menu-product">
          <h3 data-testid="menu-product-name">Adana Kebap</h3>
          <span data-testid="menu-product-price">320 TL</span>
          <button data-testid="menu-product-add-to-cart-button" type="button">+</button>
        </li>
      </section>
    </main>
    <div role="dialog" aria-modal="true" data-testid="bds-modal">
      <h2>Bu restoran teslimat bölgesi dışında</h2>
      <p>Seçili adresinize teslimat yapılmıyor. Lütfen adresinizi değiştirin.</p>
      <button type="button">Adresi Değiştir</button>
    </div>
    `,
    { url: RESTAURANT_URL }
  );

  // 8) Genel role="dialog" konum uyarısı yemek detay modalı olarak algılanmamalı
  const modalDish = extractOpenDishModal(dom.window.document, RESTAURANT_URL);
  assert.equal(modalDish, null);

  // 9) Engelleyici modal açık olarak tespit edilmeli ve kararsızlık butonu gizlenmeli
  const blocking = detectBlockingPageModal(dom.window.document);
  assert.equal(blocking.isOpen, true);
  assert.equal(blocking.isOutOfDeliveryArea, true);
  assert.equal(detectOutOfDeliveryArea(dom.window.document), true);

  const hesitation = evaluateHesitation(
    {
      distinctDishes: 6,
      repeatViews: 4,
      restaurantSwitches: 3,
      activeBrowsingMs: 240_000,
      cartChurnEvents: 2,
      scrollReversals: 8,
    },
    {
      validCandidateCount: 5,
      threshold: 55,
      isBlockingModalOpen: blocking.isOpen,
      blockingModalReason: blocking.reason,
    }
  );
  assert.equal(hesitation.shouldShowButton, false);
  assert.match(hesitation.blockReason, /teslimat bölgesi dışında/i);

  // 7) Bu restoranın çıkarılan yemekleri out_of_delivery_area olmalı ve havuzdaki eski kayıtları da elenmeli
  const dishes = extractMenuDishes(dom.window.document, RESTAURANT_URL);
  assert.equal(dishes[0].availability, 'out_of_delivery_area');

  const pool = new CandidatePool();
  pool.recordInteraction(
    { candidateId: 'cand-old', name: 'Adana Kebap', restaurantId: 'ab12', restaurantName: 'Uzak Restoran', price: 320, availability: 'available' },
    { clicks: 5 },
    1000
  );
  pool.recordInteraction(
    { candidateId: 'cand-ok', name: 'Mercimek Çorbası', restaurantId: 'xy99', restaurantName: 'Yakın Restoran', price: 130, availability: 'available' },
    { clicks: 1 },
    2000
  );

  pool.markRestaurantUnavailable('ab12', 'out_of_delivery_area');
  const valid = pool.getValidCandidates();
  assert.equal(valid.length, 1);
  assert.equal(valid[0].candidateId, 'cand-ok');

  const decision = decideFromSnapshot(createDecisionSnapshot({ timestamp: 3000, candidates: pool.getAll() }));
  assert.equal(decision.ok, true);
  assert.equal(decision.winner.candidateId, 'cand-ok');
});

test('Regresyon 10: Ayarlar sayfasında Samsun (55) seçiliyken asla "Henüz şehir seçilmedi" gösterilmez', () => {
  // Kullanıcı Samsun seçti ama henüz Kaydet'e basmadı
  const unsavedMsg = formatWeatherStatusMessage({
    weatherEnabled: true,
    selectedCityCode: '55',
    savedCityCode: '',
    useGeo: false,
    geoCoords: null,
    weather: null,
    weatherStatus: null,
  });
  assert.match(unsavedMsg, /Samsun/);
  assert.match(unsavedMsg, /kaydedilmedi/i);
  assert.equal(/Henüz şehir seçilmedi/i.test(unsavedMsg), false);

  // Samsun kaydedildi ve Open-Meteo verisi geldi
  const savedWithWeather = formatWeatherStatusMessage({
    weatherEnabled: true,
    selectedCityCode: '55',
    savedCityCode: '55',
    useGeo: false,
    geoCoords: null,
    weather: { locationKey: 'city:55', cityLabel: 'Samsun', temperatureC: 14.2, labelTr: 'Parçalı / Çok Bulutlu' },
    weatherStatus: 'fetched',
  });
  assert.match(savedWithWeather, /Samsun/);
  assert.match(savedWithWeather, /14\.2°C/);

  // Samsun kaydedildi ama Open-Meteo erişilemedi -> yine "Henüz şehir seçilmedi" DENMEZ
  const savedFetchFailed = formatWeatherStatusMessage({
    weatherEnabled: true,
    selectedCityCode: '55',
    savedCityCode: '55',
    useGeo: false,
    geoCoords: null,
    weather: null,
    weatherStatus: 'fetch_failed',
  });
  assert.match(savedFetchFailed, /Samsun seçili/);
  assert.equal(/Henüz şehir seçilmedi/i.test(savedFetchFailed), false);

  // resolveLocation Samsun'u ('55') doğru enlem/boylam ile çözer
  const loc = resolveLocation({ weatherEnabled: true, cityCode: '55', useGeolocation: false });
  assert.equal(loc.key, 'city:55');
  assert.equal(loc.label, 'Samsun');
});
