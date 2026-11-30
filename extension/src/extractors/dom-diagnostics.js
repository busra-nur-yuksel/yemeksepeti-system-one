/**
 * Geliştirici Modu — Kişisel Verisiz (Anonim) DOM Tanı Aracı.
 * Kullanıcının kendi Yemeksepeti tarayıcı oturumunda hangi selector'ların eşleştiğini
 * hiçbir kişisel veri, metin içeriği, adres veya oturum bilgisi toplamadan raporlar.
 */

import { SELECTORS } from './selectors.js';
import { classifyPageType, isSensitivePage } from './page-context.js';
import { detectBlockingPageModal } from './dom-extractor.js';

function countMatches(doc, selectorOrList, { excludeInsideMenuProduct = false } = {}) {
  const list = Array.isArray(selectorOrList) ? selectorOrList : [selectorOrList];
  const counts = {};
  for (const sel of list) {
    try {
      const els = Array.from(doc.querySelectorAll(sel)).filter((el) => {
        if (el.closest?.('#sansli-tabak-root')) return false;
        if (excludeInsideMenuProduct && el.closest?.('[data-testid="menu-product"]')) return false;
        return true;
      });
      counts[sel] = els.length;
    } catch {
      counts[sel] = -1;
    }
  }
  return counts;
}

export function collectSanitizedDomDiagnostics(doc, urlString) {
  if (isSensitivePage(urlString, doc)) {
    return {
      blocked: true,
      reason: 'Hassas sayfa (ödeme/giriş/adres) üzerinde DOM tanı çıktısı üretilmez.',
    };
  }

  let pathname = '/';
  try {
    pathname = new URL(urlString).pathname;
  } catch {
    pathname = '(invalid)';
  }

  const testIdFreq = {};
  const nodes = doc.querySelectorAll('[data-testid]');
  for (const node of nodes) {
    if (node.closest?.('#sansli-tabak-root')) continue;
    const val = node.getAttribute('data-testid');
    if (!val || val.length > 64) continue;
    const normalized = val.replace(/[0-9a-f]{6,}/gi, '<id>');
    testIdFreq[normalized] = (testIdFreq[normalized] || 0) + 1;
  }

  const topTestIds = Object.entries(testIdFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30);

  const blockingModal = detectBlockingPageModal(doc);

  return {
    generatedAt: new Date().toISOString(),
    pageType: classifyPageType(urlString, doc),
    pathnamePattern: pathname.replace(/\/[a-z0-9]{4,}(\/|$)/gi, '/<slug>$1'),
    hasJsonLd: doc.querySelectorAll('script[type="application/ld+json"]').length,
    blockingModal: {
      isOpen: blockingModal.isOpen,
      isOutOfDeliveryArea: blockingModal.isOutOfDeliveryArea,
      isLocationWarning: blockingModal.isLocationWarning,
    },
    verificationStatus: {
      layout: SELECTORS.layout.verifiedOnLiveSite,
      restaurantList: SELECTORS.restaurantList.verifiedOnLiveSite,
      restaurantMenu: SELECTORS.restaurantMenu.verifiedOnLiveSite,
      dishModal: SELECTORS.dishModal.verifiedOnLiveSite,
      cart: SELECTORS.cart.verifiedOnLiveSite,
      pastOrders: SELECTORS.pastOrders.verifiedOnLiveSite,
    },
    selectorHits: {
      layout: countMatches(doc, Object.values(SELECTORS.layout).filter((v) => typeof v === 'string')),
      restaurantList: countMatches(doc, [SELECTORS.restaurantList.listContainer, SELECTORS.restaurantList.card]),
      restaurantMenu: {
        categorySection: countMatches(doc, SELECTORS.restaurantMenu.categorySection),
        categoryTitle: countMatches(doc, SELECTORS.restaurantMenu.categoryTitle),
        dishCard: countMatches(doc, SELECTORS.restaurantMenu.dishCard),
        dishName: countMatches(doc, SELECTORS.restaurantMenu.dishName),
        dishPrice: countMatches(doc, SELECTORS.restaurantMenu.dishPrice),
        dishPriceBeforeDiscount: countMatches(doc, SELECTORS.restaurantMenu.dishPriceBeforeDiscount),
        dishImage: countMatches(doc, SELECTORS.restaurantMenu.dishImage),
        dishAddToCartButton: countMatches(doc, SELECTORS.restaurantMenu.dishAddToCartButton),
      },
      dishModal: countMatches(doc, SELECTORS.dishModal.container),
      cart: countMatches(doc, SELECTORS.cart.container, { excludeInsideMenuProduct: true }),
      pastOrders: countMatches(doc, SELECTORS.pastOrders.orderCard),
    },
    topDataTestIds: topTestIds,
  };
}
