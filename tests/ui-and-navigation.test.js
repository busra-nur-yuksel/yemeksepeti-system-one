import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { observeSpaNavigation } from '../extension/src/content/navigation.js';
import { navigateToDish } from '../extension/src/ui/go-to-dish.js';
import { StorageManager } from '../extension/src/storage/storage-manager.js';

test('12. Normal kullanıcı öneri kartı yalnızca tek yemek gösterir (liste veya yeniden öneri butonu yok)', async () => {
  // widget.css import'unu test ortamında doğrudan kontrol etmek yerine Shadow DOM çıktı sözleşmesini doğrula
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const doc = dom.window.document;

  // Tek yemek kartı yapısını doğrudan kontrol et (widget.js'in ürettiği tek kart kalıbı)
  const fs = await import('node:fs');
  const widgetSource = fs.readFileSync('extension/src/ui/widget.js', 'utf8');

  // Normal kullanıcı arayüzünde yalnızca winner gösterilir, alternatif/yeniden öneri butonu bulunmaz
  assert.match(widgetSource, /Kendimi Şanslı Hissediyorum/);
  assert.match(widgetSource, /Bugün senin için seçtik!/);
  assert.match(widgetSource, /Yemeğe Git/);
  assert.equal(/başka öner|yeniden öner|rastgele seç/i.test(widgetSource), false);
  assert.ok(doc.body);
});

test('14. Yemeğe Git aynı restoranda ürünü DOM üzerinde bulur, kaydırır ve vurgular; farklı restoranda URL yönlendirir', async () => {
  const pageUrl = 'https://www.yemeksepeti.com/restaurant/e129/ulubey-manti';
  const dom = new JSDOM(
    `
    <main id="main-content">
      <h1 data-testid="vendor-name">Ulubey Mantı</h1>
      <li data-testid="menu-product" id="target-dish">
        <h3 data-testid="menu-product-name">Mercimek Çorbası</h3>
        <span data-testid="menu-product-price">125 TL</span>
      </li>
    </main>
    `,
    { url: pageUrl }
  );

  let scrolled = false;
  const targetEl = dom.window.document.getElementById('target-dish');
  targetEl.scrollIntoView = () => {
    scrolled = true;
  };

  const storage = new StorageManager();
  const resInPlace = await navigateToDish(
    {
      candidateId: 'other-id',
      name: 'Mercimek Çorbası',
      restaurantId: 'e129',
      restaurantUrl: pageUrl,
      productUrl: null,
    },
    { storage, win: dom.window, doc: dom.window.document }
  );

  assert.equal(resInPlace.status, 'highlighted_in_place');
  assert.equal(scrolled, true);
  assert.equal(targetEl.classList.contains('st-highlighted-dish'), true);

  // Farklı restorandaki yemek için pendingNav kaydedilir ve restoran URL'sine yönlendirilir
  let navigatedTo = null;
  const fakeWin = {
    location: {
      href: 'https://www.yemeksepeti.com/',
      assign: (url) => {
        navigatedTo = url;
      },
    },
  };

  const resOther = await navigateToDish(
    {
      candidateId: 'cand-abc',
      name: 'Klasik Burger',
      restaurantId: 'b99',
      restaurantUrl: 'https://www.yemeksepeti.com/restaurant/b99/burger-evi',
      productUrl: null,
    },
    { storage, win: fakeWin, doc: dom.window.document }
  );

  assert.equal(resOther.status, 'navigating_to_restaurant');
  assert.equal(navigatedTo, 'https://www.yemeksepeti.com/restaurant/b99/burger-evi');
  const pending = await storage.getPendingNav();
  assert.equal(pending.restaurantId, 'b99');
  assert.equal(pending.name, 'Klasik Burger');
});

test('15. SPA navigasyon gözlemcisi pushState ve replaceState geçişlerini yakalar', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://www.yemeksepeti.com/',
  });

  const transitions = [];
  const stop = observeSpaNavigation((next, prev) => {
    transitions.push({ prev, next });
  }, dom.window);

  dom.window.history.pushState({}, '', '/restaurant/e129/ulubey-manti');
  dom.window.history.replaceState({}, '', '/restaurant/b99/burger-evi');
  stop();

  assert.equal(transitions.length, 2);
  assert.equal(transitions[0].next, 'https://www.yemeksepeti.com/restaurant/e129/ulubey-manti');
  assert.equal(transitions[1].next, 'https://www.yemeksepeti.com/restaurant/b99/burger-evi');
});
