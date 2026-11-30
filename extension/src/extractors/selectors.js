/**
 * Merkezi Yemeksepeti DOM Selector Kayıt Defteri
 *
 * Doğrulama Durumu (Şeffaflık Notu):
 * - layout & restaurantList: Canlı https://www.yemeksepeti.com/ üzerinde doğrulandı (verifiedOnLiveSite: true).
 * - restaurantMenu: Gerçek restoran menüsü DOM tanı çıktısıyla doğrulanan 14 data-testid
 *   (`menu-product`, `menu-product-name`, `menu-product-price`, `menu-product-price-before-discount`,
 *   `menu-product-description`, `menu-product-image`, `menu-product-button-overlay-id`,
 *   `menu-product-add-to-cart-button`, `menu-category-section`, `menu-category-section-title`,
 *   `menu-quantity-stepper`, `quantity-stepper-remove-button`, `quantity-stepper-quantity`,
 *   `quantity-stepper-collapsed-button`) birincil olarak tanımlandı (verifiedOnLiveSite: true).
 * - dishModal, cart, pastOrders: Henüz canlı DOM çıktısıyla doğrulanmadı (verifiedOnLiveSite: false).
 */

export const SELECTORS = Object.freeze({
  // 1. Ana Sayfa & Genel İskelet (Canlı doğrulandı: https://www.yemeksepeti.com/)
  layout: {
    verifiedOnLiveSite: true,
    pageWrapper: '[data-testid="page-layout"], .layout',
    header: 'header.bds-c-navbar__header, [data-testid="header-section"]',
    mainContent: 'main#main-content, [data-testid="content-section"]',
    leftSidebar: 'aside, [data-testid="left-side-panel"], [data-testid="left-side-filters-panel"]',
    searchInput: 'input#search-input-side-filters, input[data-testid="new-search-input"]',
    headerCartButton: 'button[aria-label*="Sepet"], [data-testid="cart-button"]',
  },

  // 2. Restoran Listesi & Kartları (Canlı doğrulandı: https://www.yemeksepeti.com/)
  restaurantList: {
    verifiedOnLiveSite: true,
    listContainer: 'ul.vendor-list-revamp, [data-testid="vendor-list-revamped-section"], [data-testid="organic-list-vds"]',
    card: 'li.bds-c-vendor-tile--large, li[data-testid]:has(a[href*="/restaurant/"]), article:has(a[href*="/restaurant/"])',
    cardLink: 'a[data-testid^="bds-c-vendor-tile__link-"], a[href*="/restaurant/"]',
    name: '.bds-c-vendor-tile__name, [data-testid="vendor-tile-name"], h3, h2',
    image: 'img[data-testid="bds-c-vendor-tile__vendor-image-actual"], img.bds-c-vendor-tile__vendor-image, img',
    infoRowText: '[data-testid="bds-c-vendor-tile__info-row-text"], .bds-c-vendor-tile__info-row',
    closedIndicators: '[data-testid*="closed"], [class*="closed"], [data-testid*="unavailable"], [aria-disabled="true"]',
  },

  // 3. Restoran Menü Sayfası & Yemek Kartları (14 adet data-testid canlı menüde doğrulandı)
  restaurantMenu: {
    verifiedOnLiveSite: true,
    restaurantTitle: [
      'h1[data-testid="vendor-name"]',
      'h1[data-testid="restaurant-name"]',
      '[data-testid="vendor-info-main-headline"] h1',
      'main h1',
      'h1',
    ],
    closedBanner: [
      '[data-testid="vendor-closed-banner"]',
      '[data-testid="closed-vendor-banner"]',
      '[data-testid*="pre-order-banner"]',
      '[data-testid*="out-of-area"]',
      '[data-testid*="delivery-area"]',
      '[class*="vendor-closed"]',
    ],
    // Canlı doğrulanan kategori kapsayıcı ve başlığı (9/9 eşleşme)
    categorySection: [
      '[data-testid="menu-category-section"]',
    ],
    fallbackCategorySection: [
      'section[data-testid^="menu-category"]',
      'section[id*="category"]',
      '[class*="dish-category-section"]',
    ],
    categoryTitle: [
      '[data-testid="menu-category-section-title"]',
    ],
    fallbackCategoryTitle: [
      '[data-testid="category-name"]',
      'h2.dish-category-title',
      'h2',
    ],
    // Canlı doğrulanan yemek kartı (74/74 birebir eşleşme; [class*="product-tile"] kaldırıldı)
    dishCard: [
      '[data-testid="menu-product"]',
    ],
    fallbackDishCard: [
      '[data-testid="menu-product-card"]',
    ],
    // Canlı doğrulanan kart içi alt öznitelikler
    dishOverlayButton: '[data-testid="menu-product-button-overlay-id"]',
    dishName: [
      '[data-testid="menu-product-name"]',
    ],
    fallbackDishName: [
      '[data-testid="product-name"]',
      'h3',
      'h4',
      '[role="heading"]',
    ],
    dishDescription: [
      '[data-testid="menu-product-description"]',
    ],
    // Güncel fiyat ile indirim öncesi fiyat kesin olarak ayrıdır
    dishPrice: [
      '[data-testid="menu-product-price"]',
    ],
    dishPriceBeforeDiscount: [
      '[data-testid="menu-product-price-before-discount"]',
    ],
    fallbackDishPrice: [
      '[data-testid="product-price"]',
      '[data-testid="price"]',
    ],
    dishImage: [
      '[data-testid="menu-product-image"]',
    ],
    fallbackDishImage: [
      'img[data-testid="product-image"]',
    ],
    // Canlı doğrulanan kart içi sepet/adet kontrolleri (gerçek sepet konteynerinden ayrıdır)
    dishAddToCartButton: [
      '[data-testid="menu-product-add-to-cart-button"]',
    ],
    quantityStepper: '[data-testid="menu-quantity-stepper"]',
    quantityRemoveButton: '[data-testid="quantity-stepper-remove-button"]',
    quantityValue: '[data-testid="quantity-stepper-quantity"]',
    quantityCollapsedButton: '[data-testid="quantity-stepper-collapsed-button"]',
    dishUnavailable: [
      '[data-testid="menu-product-sold-out"]',
      '[data-testid*="sold-out"]',
      '[data-testid*="unavailable"]',
      '[class*="sold-out"]',
      '[class*="unavailable"]',
      '[aria-disabled="true"]',
    ],
    dishLink: [
      'a[href*="/restaurant/"]',
      'a[href*="#"]',
    ],
  },

  // 4. Yemek Detay Penceresi / Modal (HENÜZ CANLI DOĞRULANMADI — temkinli kurallar)
  dishModal: {
    verifiedOnLiveSite: false,
    container: [
      '[data-testid="item-modifier-modal"]',
      '[data-testid="product-detail-modal"]',
    ],
    // Genel dialog'lar yalnızca içerik doğrulamasından (fiyat + sepete ekle + uyarı değil) geçerse kabul edilir
    genericDialogFallback: [
      '[role="dialog"][aria-modal="true"]',
      '[role="dialog"]',
    ],
    dishName: [
      '[data-testid="item-modifier-product-name"]',
      '[data-testid="product-detail-name"]',
      '[data-testid="menu-product-name"]',
      'h2',
      'h1',
      'h3',
    ],
    dishPrice: [
      '[data-testid="item-modifier-price"]',
      '[data-testid="product-detail-price"]',
      '[data-testid="add-to-cart-price"]',
      '[data-testid="menu-product-price"]',
    ],
    addToCartButton: [
      'button[data-testid="item-modifier-submit-button"]',
      'button[data-testid="add-to-cart-button"]',
      'button[aria-label*="Sepete"]',
    ],
    closeButton: [
      'button[data-testid="modal-close-button"]',
      'button[aria-label*="Kapat"]',
      'button[aria-label*="Close"]',
    ],
  },

  // 5. Engelleyici / Konum / Uyarı Pencereleri (Yemek detay penceresi olarak algılanmaz)
  blockingModals: {
    verifiedOnLiveSite: false,
    dialog: [
      '[role="dialog"]',
      '[aria-modal="true"]',
      '[data-testid="bds-modal"]',
      '[data-testid*="location-modal"]',
      '[data-testid*="address-modal"]',
      '[data-testid*="delivery-area-modal"]',
    ],
  },

  // 6. Gerçek Sepet Paneli (HENÜZ CANLI DOĞRULANMADI — kart içi ekle butonlarından ayrıştırıldı)
  cart: {
    verifiedOnLiveSite: false,
    container: [
      '[data-testid="cart-container"]',
      '[data-testid="cart-sidebar"]',
      'aside[aria-label*="Sepet"]',
      '[data-testid="cart-panel"]',
    ],
    itemRow: [
      '[data-testid="cart-product"]',
      '[data-testid="cart-item"]',
      'li[class*="cart-product"]',
    ],
    itemName: [
      '[data-testid="cart-product-name"]',
      '[data-testid="cart-item-name"]',
      'h3',
      'span',
    ],
    increaseButton: [
      'button[data-testid="cart-product-increase"]',
      'button[aria-label*="Artır"]',
      'button[aria-label*="Increase"]',
    ],
    decreaseOrRemoveButton: [
      'button[data-testid="cart-product-decrease"]',
      'button[data-testid="cart-product-remove"]',
      'button[aria-label*="Azalt"]',
      'button[aria-label*="Sil"]',
      'button[aria-label*="Kaldır"]',
      'button[aria-label*="Remove"]',
      'button[aria-label*="Decrease"]',
    ],
  },

  // 7. Geçmiş Siparişler Sayfası (HENÜZ CANLI DOĞRULANMADI)
  pastOrders: {
    verifiedOnLiveSite: false,
    orderCard: [
      '[data-testid="past-order-item"]',
      '[data-testid="order-history-card"]',
      '[data-testid="order-card"]',
      'article[class*="order"]',
      'li[class*="order-item"]',
    ],
    restaurantName: [
      '[data-testid="order-vendor-name"]',
      '[data-testid="order-restaurant-name"]',
      'a[href*="/restaurant/"]',
      'h2',
      'h3',
    ],
    orderItems: [
      '[data-testid="order-product-name"]',
      '[data-testid="order-items"]',
      'li',
      'p',
    ],
    orderPrice: [
      '[data-testid="order-total-price"]',
      '[data-testid="order-price"]',
      '[class*="price"]',
    ],
    orderDate: [
      'time',
      '[data-testid="order-date"]',
      '[class*="date"]',
    ],
  },
});

export function queryFirst(root, selectorList) {
  if (!root) return null;
  const list = Array.isArray(selectorList) ? selectorList : [selectorList];
  for (const sel of list) {
    try {
      const el = root.querySelector(sel);
      if (el) return el;
    } catch {
      // Desteklenmeyen CSS seçicisini sessizce atla
    }
  }
  return null;
}

export function queryAllMerged(root, selectorList) {
  if (!root) return [];
  const list = Array.isArray(selectorList) ? selectorList : [selectorList];
  const seen = new Set();
  const results = [];
  for (const sel of list) {
    try {
      const els = root.querySelectorAll(sel);
      for (const el of els) {
        if (!seen.has(el)) {
          seen.add(el);
          results.push(el);
        }
      }
      if (results.length > 0) return results;
    } catch {
      // Desteklenmeyen seçiciyi atla
    }
  }
  return results;
}
