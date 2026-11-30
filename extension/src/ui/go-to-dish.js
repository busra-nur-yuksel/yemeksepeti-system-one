/**
 * Yemeğe Git Özelliği
 *
 * Kurallar:
 * - Otomatik sipariş verme, sepete ekleme veya ödeme ASLA yapmaz.
 * - Ürünün doğrudan URL'si varsa oraya gider.
 * - Doğrudan URL yoksa ilgili restoran sayfasına gider, ürün DOM'a yüklenince bulur,
 *   yumuşak kaydırma (scrollIntoView) yapar ve kısa süreli görsel olarak vurgular.
 * - Ürün bulunamazsa kullanıcıya dürüst bir bilgilendirme mesajı gösterir.
 */

import { extractMenuDishes } from '../extractors/dom-extractor.js';
import { extractRestaurantInfoFromUrl } from '../extractors/page-context.js';
import { normalizeText } from '../shared/normalize.js';

const HIGHLIGHT_STYLE_ID = 'sansli-tabak-highlight-style';

function ensureHighlightStyle(doc) {
  if (doc.getElementById(HIGHLIGHT_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = HIGHLIGHT_STYLE_ID;
  style.textContent = `
    @keyframes stDishPulse {
      0% { box-shadow: 0 0 0 0 rgba(250, 0, 80, 0.55); outline: 3px solid #FA0050; }
      50% { box-shadow: 0 0 0 12px rgba(250, 0, 80, 0.12); outline: 3px solid #FA0050; }
      100% { box-shadow: 0 0 0 0 rgba(250, 0, 80, 0); outline: 3px solid #FA0050; }
    }
    .st-highlighted-dish {
      border-radius: 12px !important;
      animation: stDishPulse 1.1s ease-in-out 3 !important;
      scroll-margin-top: 120px !important;
    }
  `;
  (doc.head || doc.documentElement).appendChild(style);
}

export function findDishElementInDom(doc, pageUrl, target) {
  const dishes = extractMenuDishes(doc, pageUrl);
  const targetNameNorm = normalizeText(target.name || '');

  // 1) Öncelik: Tam candidateId eşleşmesi
  for (const d of dishes) {
    if (d.element && d.candidateId === target.candidateId) {
      return d.element;
    }
  }

  // 2) Normalize ad eşleşmesi
  for (const d of dishes) {
    if (!d.element) continue;
    const norm = normalizeText(d.name);
    if (norm === targetNameNorm || (targetNameNorm.length >= 4 && norm.includes(targetNameNorm))) {
      return d.element;
    }
  }

  return null;
}

export function scrollToAndHighlightElement(doc, el) {
  if (!el) return false;
  ensureHighlightStyle(doc);
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
    el.scrollIntoView();
  }
  el.classList.add('st-highlighted-dish');
  setTimeout(() => {
    el.classList.remove('st-highlighted-dish');
  }, 3600);
  return true;
}

/**
 * Kullanıcı "Yemeğe Git" butonuna bastığında çalışır.
 */
export async function navigateToDish(dish, { storage, win = window, doc = document, onNotice }) {
  if (!dish) {
    onNotice?.('Önerilen yemek bilgisi eksik olduğu için yönlendirme yapılamadı.');
    return { status: 'invalid' };
  }

  // Demo adayıysa gerçek olmayan linke gitmeden bilgilendir
  if (dish.isDemo) {
    onNotice?.(
      `DEMO MODU: "${dish.name}" örnek bir demo adayıdır. Gerçek Yemeksepeti restoran sayfalarında bu buton doğrudan ilgili yemeğe gider.`
    );
    return { status: 'demo_notice' };
  }

  // 1. Doğrudan ürün bağlantısı varsa kullan
  if (dish.productUrl && dish.productUrl.startsWith('https://www.yemeksepeti.com/')) {
    win.location.assign(dish.productUrl);
    return { status: 'navigated_direct' };
  }

  // 2. Zaten aynı restoran sayfasındaysak doğrudan DOM üzerinde bul ve vurgula
  const currentRest = extractRestaurantInfoFromUrl(win.location.href);
  if (currentRest && dish.restaurantId && currentRest.restaurantId === dish.restaurantId) {
    const el = findDishElementInDom(doc, win.location.href, dish);
    if (el) {
      scrollToAndHighlightElement(doc, el);
      return { status: 'highlighted_in_place' };
    }
    onNotice?.(
      `"${dish.name}" bu menü ekranında doğrudan bulunamadı. Menüde kategoriye göz atabilir veya arama kutusunu kullanabilirsiniz.`
    );
    return { status: 'not_found_in_place' };
  }

  // 3. Farklı sayfadaysak restoran URL'sine yönlendir ve yükleme sonrası bulmak üzere kaydet
  if (dish.restaurantUrl && dish.restaurantUrl.startsWith('https://www.yemeksepeti.com/')) {
    await storage.savePendingNav({
      candidateId: dish.candidateId,
      name: dish.name,
      restaurantId: dish.restaurantId,
      restaurantUrl: dish.restaurantUrl,
      savedAt: Date.now(),
    });
    win.location.assign(dish.restaurantUrl);
    return { status: 'navigating_to_restaurant' };
  }

  onNotice?.(
    `"${dish.name}" için geçerli bir restoran bağlantısı bulunamadı.`
  );
  return { status: 'no_url' };
}

/**
 * Restoran sayfası açıldığında bekleyen "Yemeğe Git" hedefini DOM yüklenene kadar izler.
 */
export async function resumePendingGoToDish({ storage, win = window, doc = document, onNotice }) {
  const pending = await storage.getPendingNav();
  if (!pending) return;

  // 2 dakikadan eski bekleyen hedefi temizle
  if (Date.now() - (pending.savedAt || 0) > 120000) {
    await storage.savePendingNav(null);
    return;
  }

  const currentRest = extractRestaurantInfoFromUrl(win.location.href);
  if (!currentRest || currentRest.restaurantId !== pending.restaurantId) {
    return;
  }

  const immediate = findDishElementInDom(doc, win.location.href, pending);
  if (immediate) {
    await storage.savePendingNav(null);
    scrollToAndHighlightElement(doc, immediate);
    return;
  }

  // DOM'un dinamik yüklenmesini en fazla 8 saniye bekle
  let settled = false;
  const finish = async (foundEl) => {
    if (settled) return;
    settled = true;
    observer.disconnect();
    clearTimeout(timeoutId);
    await storage.savePendingNav(null);

    if (foundEl) {
      scrollToAndHighlightElement(doc, foundEl);
    } else {
      onNotice?.(
        `Restoran sayfası açıldı ancak "${pending.name}" menüde otomatik bulunamadı. Menü içi aramayı deneyebilirsiniz.`
      );
    }
  };

  const observer = new MutationObserver(() => {
    const el = findDishElementInDom(doc, win.location.href, pending);
    if (el) finish(el);
  });

  observer.observe(doc.body || doc.documentElement, { childList: true, subtree: true });
  const timeoutId = setTimeout(() => finish(null), 8000);
}
