import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  extractRestaurantsFromListing,
  extractMenuDishes,
  extractOpenDishModal,
} from '../extension/src/extractors/dom-extractor.js';
import { extractPastOrdersFromDom } from '../extension/src/extractors/past-orders-extractor.js';

test('13a. Canlı Yemeksepeti ana sayfa BDS restoran kartları doğru çıkarılır', () => {
  // Canlı https://www.yemeksepeti.com/ incelemesinde doğrulanan gerçek BDS HTML yapısı
  const dom = new JSDOM(`
    <main id="main-content" data-testid="content-section">
      <ul class="vendor-list-revamp" data-testid="vendor-list-revamped-section">
        <li class="bds-c-vendor-tile--large" data-testid="e129">
          <a data-testid="bds-c-vendor-tile__link-e129" href="/restaurant/e129/ulubey-manti">
            <div data-testid="bds-c-vendor-tile__image-wrapper">
              <img data-testid="bds-c-vendor-tile__vendor-image-actual" src="https://images.deliveryhero.io/ulubey.jpg" />
            </div>
            <div class="bds-c-vendor-tile__name" title="Ulubey Mantı">Ulubey Mantı</div>
            <div class="bds-c-vendor-tile__info-row">
              <span data-testid="bds-c-vendor-tile__info-row-text">30-40 dk</span>
              <span data-testid="bds-c-vendor-tile__info-row-text">Ev Yemekleri</span>
            </div>
          </a>
        </li>
      </ul>
    </main>
  `, { url: 'https://www.yemeksepeti.com/' });

  const restaurants = extractRestaurantsFromListing(dom.window.document, 'https://www.yemeksepeti.com');
  assert.equal(restaurants.length, 1);
  assert.equal(restaurants[0].restaurantId, 'e129');
  assert.equal(restaurants[0].restaurantName, 'Ulubey Mantı');
  assert.equal(restaurants[0].cuisine, 'Ev Yemekleri');
  assert.equal(restaurants[0].restaurantUrl, 'https://www.yemeksepeti.com/restaurant/e129/ulubey-manti');
});

test('13b. Restoran menüsünden yemek kartları, fiyatlar, tükenmiş durumu ve JSON-LD zenginleştirmesi çalışır', () => {
  const pageUrl = 'https://www.yemeksepeti.com/restaurant/e129/ulubey-manti';
  const dom = new JSDOM(`
    <html>
      <head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Restaurant",
            "name": "Ulubey Mantı",
            "servesCuisine": "Ev Yemekleri"
          }
        </script>
      </head>
      <body>
        <main id="main-content">
          <h1 data-testid="vendor-name">Ulubey Mantı</h1>
          <section data-testid="menu-category-section">
            <h2 data-testid="menu-category-section-title">Çorbalar</h2>
            <li data-testid="menu-product">
              <h3 data-testid="menu-product-name">Mercimek Çorbası</h3>
              <span data-testid="menu-product-price">125,50 TL</span>
              <button type="button">Ekle</button>
            </li>
            <li data-testid="menu-product" aria-disabled="true">
              <h3 data-testid="menu-product-name">Ezogelin Çorbası</h3>
              <span data-testid="menu-product-price">125 TL</span>
              <span data-testid="menu-product-sold-out">Tükendi</span>
            </li>
          </section>
        </main>
      </body>
    </html>
  `, { url: pageUrl });

  const dishes = extractMenuDishes(dom.window.document, pageUrl);
  assert.equal(dishes.length, 2);

  const mercimek = dishes.find((d) => d.name === 'Mercimek Çorbası');
  assert.ok(mercimek);
  assert.equal(mercimek.price, 125.5);
  assert.equal(mercimek.category, 'Çorbalar');
  assert.equal(mercimek.availability, 'available');

  const ezogelin = dishes.find((d) => d.name === 'Ezogelin Çorbası');
  assert.equal(ezogelin.availability, 'unavailable');
});

test('Yemek detay modalı ve geçmiş sipariş DOM çıkarıcıları çalışır', () => {
  const pageUrl = 'https://www.yemeksepeti.com/restaurant/e129/ulubey-manti';
  const modalDom = new JSDOM(`
    <main>
      <h1 data-testid="vendor-name">Ulubey Mantı</h1>
      <div role="dialog" aria-modal="true" data-testid="item-modifier-modal">
        <h2 data-testid="item-modifier-product-name">Ev Yapımı Mantı</h2>
        <span data-testid="item-modifier-price">215 TL</span>
      </div>
    </main>
  `, { url: pageUrl });

  const modalDish = extractOpenDishModal(modalDom.window.document, pageUrl);
  assert.ok(modalDish);
  assert.equal(modalDish.name, 'Ev Yapımı Mantı');
  assert.equal(modalDish.price, 215);

  const ordersDom = new JSDOM(`
    <main>
      <article data-testid="past-order-item">
        <a href="/restaurant/e129/ulubey-manti" data-testid="order-vendor-name">Ulubey Mantı</a>
        <p data-testid="order-items">1x Ev Yapımı Mantı, 1x Mercimek Çorbası</p>
        <span data-testid="order-total-price">340,00 TL</span>
        <time datetime="2026-11-20T19:30:00+03:00">20 Kas 19:30</time>
      </article>
    </main>
  `, { url: 'https://www.yemeksepeti.com/orders' });

  const orders = extractPastOrdersFromDom(ordersDom.window.document, 'https://www.yemeksepeti.com');
  assert.equal(orders.length, 1);
  assert.equal(orders[0].restaurantName, 'Ulubey Mantı');
  assert.deepEqual(orders[0].dishes, ['Ev Yapımı Mantı', 'Mercimek Çorbası']);
  assert.equal(orders[0].totalPrice, 340);
  assert.equal(orders[0].orderHour, 19);
});
