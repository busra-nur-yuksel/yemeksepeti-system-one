/**
 * Çok katmanlı ve dayanıklı Yemeksepeti DOM veri çıkarma katmanı.
 *
 * Çıkarma önceliği:
 * 1. Canlı doğrulanan kararlı data-testid öznitelikleri (`menu-product`, `menu-category-section`, vb.).
 * 2. Sayfada mevcut yapısal veriler (JSON-LD: Restaurant / Menu / MenuItem — zenginleştirme amaçlı).
 * 3. Yedek CSS / ARIA selector'ları.
 * 4. Güvenilir metin ve DOM ilişkisi tabanlı kurallar.
 */

import { SELECTORS, queryFirst, queryAllMerged } from './selectors.js';
import { extractRestaurantInfoFromUrl } from './page-context.js';
import { cleanDisplayText, parsePrice, buildCandidateId, normalizeText } from '../shared/normalize.js';

const UNAVAILABLE_TEXT_RE = /\b(tukendi|tükendi|mevcut degil|mevcut değil|stokta yok|sold out|unavailable)\b/i;
const CLOSED_RESTAURANT_RE = /\b(kapali|kapalı|su an kapali|şu an kapalı|siparise kapali|siparişe kapalı|closed|hizmet disi|hizmet dışı)\b/i;
const OUT_OF_DELIVERY_AREA_RE =
  /(teslimat\s+b[oö]lgesi\s+d[ıi][şs][ıi]nda|teslimat\s+alan[ıi]\s+d[ıi][şs][ıi]nda|adresinize\s+teslimat\s+yapm|adresinize\s+hizmet\s+verm|b[oö]lgenize\s+teslimat\s+yap|konumunuza\s+teslimat|bu\s+restoran\s+adresinize|teslimat\s+yap[ıi]lm[ıi]yor|teslimat\s+yapm[ıi]yor|out\s+of\s+delivery\s+area|does\s+not\s+deliver\s+to\s+your)/i;
const LOCATION_OR_SYSTEM_MODAL_RE =
  /(teslimat\s+b[oö]lgesi|teslimat\s+alan[ıi]|adresiniz[ie]?\s+(de[ğg]i[şs]tir|se[çc]|gir|do[ğg]rula)|konum\s+se[çc]|adres\s+se[çc]|yeni\s+adres\s+ekle|[çc]erez\s+tercih|cookie\s+settings|giri[şs]\s+yap|oturum\s+a[çc]|delivery\s+area|select\s+address|choose\s+location)/i;
const PRICE_TEXT_RE = /(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:[,.]\d{1,2})?\s*(?:TL|₺)|(?:TL|₺)\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:[,.]\d{1,2})?/i;

function isElementVisible(el) {
  if (!el) return false;
  if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
  const style = el.style;
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
    return false;
  }

  // Gerçek tarayıcıda CSS sınıfıyla gizlenmiş boş React portallarını yakala (jsdom'da layout 0 olduğundan yalnızca gerçek boyutu olan ortamlarda uygula)
  const win = el.ownerDocument?.defaultView;
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
        return false;
      }
    } catch {
      // ignore
    }
  }
  const bodyRect = el.ownerDocument?.body?.getBoundingClientRect?.();
  if (bodyRect && bodyRect.width > 0 && typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return false;
    }
  }

  return true;
}

/**
 * Bir dialog/modal öğesinin gerçek yemek detay penceresi olup olmadığını kontrol eder.
 * Konum/teslimat bölgesi dışı/giriş/çerez uyarılarını reddeder; gerçek yemek detay modallarını
 * (alerjen bilgilendirme metni içerseler bile) engelleyici pencere sanmaz.
 */
function isGenuineDishDetailModal(modalEl) {
  if (!modalEl || !isElementVisible(modalEl)) return false;
  if (modalEl.closest?.('#sansli-tabak-root')) return false;

  const fullText = cleanDisplayText(modalEl.textContent || '');
  if (!fullText) return false;

  // Teslimat bölgesi dışı uyarısı kesinlikle yemek detay modalı değildir
  if (OUT_OF_DELIVERY_AREA_RE.test(fullText)) return false;

  const explicitDishModal = SELECTORS.dishModal.container.some((sel) => {
    try {
      return modalEl.matches?.(sel);
    } catch {
      return false;
    }
  });
  if (explicitDishModal) {
    return true;
  }

  const titleEl = queryFirst(modalEl, SELECTORS.dishModal.dishName);
  const titleText = cleanDisplayText(titleEl?.textContent || '');
  if (!titleText || LOCATION_OR_SYSTEM_MODAL_RE.test(titleText) || LOCATION_OR_SYSTEM_MODAL_RE.test(fullText)) {
    return false;
  }

  // Fiyat kontrolü: hem bilinen fiyat selector'larına hem de modal metnindeki TL/₺ fiyatına bak
  const hasPrice =
    extractCurrentPriceFromNode(modalEl, SELECTORS.dishModal.dishPrice) !== null ||
    PRICE_TEXT_RE.test(fullText);

  const hasAddToCartOrModifiers =
    Boolean(queryFirst(modalEl, SELECTORS.dishModal.addToCartButton)) ||
    Boolean(modalEl.querySelector?.('input[type="radio"], input[type="checkbox"]')) ||
    Array.from(modalEl.querySelectorAll('button')).some((b) =>
      /sepete\s+ekle|ekle|add\s+to\s+cart/i.test(cleanDisplayText(b.textContent || ''))
    );

  return hasPrice && hasAddToCartOrModifiers;
}

/**
 * Sayfada Yemeksepeti'nin konum uyarısı, teslimat bölgesi dışı penceresi veya
 * gerçek engelleyici (yemek detayı dışı, aria-modal="true" / sistem uyarısı) modalının açık olup olmadığını tespit eder.
 */
export function detectBlockingPageModal(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') {
    return { isOpen: false, isOutOfDeliveryArea: false, isLocationWarning: false, reason: null, element: null };
  }

  const seen = new Set();
  const dialogs = [];
  for (const sel of SELECTORS.blockingModals.dialog) {
    try {
      for (const el of doc.querySelectorAll(sel)) {
        if (!seen.has(el)) {
          seen.add(el);
          dialogs.push(el);
        }
      }
    } catch {
      // ignore
    }
  }

  for (const dialog of dialogs) {
    if (!isElementVisible(dialog) || dialog.closest?.('#sansli-tabak-root')) continue;
    const text = cleanDisplayText(dialog.textContent || '');
    if (!text) continue;

    // Gerçek yemek detay modalıysa engelleyici sistem uyarısı değildir
    if (isGenuineDishDetailModal(dialog)) continue;

    const isOutOfDeliveryArea = OUT_OF_DELIVERY_AREA_RE.test(text);
    const isLocationWarning = isOutOfDeliveryArea || LOCATION_OR_SYSTEM_MODAL_RE.test(text);
    const isAriaModal = dialog.getAttribute?.('aria-modal') === 'true';

    // Yalnızca gerçek konum/teslimat/sistem uyarılarını veya açık aria-modal engelleyicileri engelle;
    // modal olmayan çekmece/popover [role="dialog"] öğeleri kullanıcı tıklamalarını bloklamasın
    if (!isLocationWarning && !isAriaModal) continue;

    return {
      isOpen: true,
      isOutOfDeliveryArea,
      isLocationWarning,
      reason: isOutOfDeliveryArea
        ? 'Restoran teslimat bölgesi dışında uyarı penceresi açık'
        : isLocationWarning
          ? 'Konum veya sistem uyarı penceresi açık'
          : 'Sayfada engelleyici bir pencere açık',
      element: dialog,
    };
  }

  return { isOpen: false, isOutOfDeliveryArea: false, isLocationWarning: false, reason: null, element: null };
}

/**
 * Restoranın kullanıcının teslimat bölgesi dışında olup olmadığını (modal veya sayfa içi uyarı bandından) tespit eder.
 */
export function detectOutOfDeliveryArea(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return false;

  const modalInfo = detectBlockingPageModal(doc);
  if (modalInfo.isOutOfDeliveryArea) return true;

  const alertNodes = doc.querySelectorAll(
    '[role="alert"], [data-testid*="delivery-area"], [data-testid*="out-of-area"], [data-testid*="banner"], [class*="banner"]'
  );
  for (const node of alertNodes) {
    if (!isElementVisible(node) || node.closest?.('#sansli-tabak-root')) continue;
    const text = cleanDisplayText(node.textContent || '');
    if (OUT_OF_DELIVERY_AREA_RE.test(text)) {
      return true;
    }
  }

  return false;
}

/**
 * Katman 1 (Zenginleştirme): Sayfadaki JSON-LD yapısal verilerinden restoran ve menü bilgisini çıkarır.
 */
export function extractStructuredMenuData(doc, pageUrl) {
  if (!doc || typeof doc.querySelectorAll !== 'function') {
    return { restaurant: null, dishes: [] };
  }

  const urlInfo = extractRestaurantInfoFromUrl(pageUrl);
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  let restaurant = null;
  const dishes = [];

  for (const script of scripts) {
    let parsed;
    try {
      parsed = JSON.parse(script.textContent || '');
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.['@graph'])
        ? parsed['@graph']
        : [parsed];

    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const type = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');

      if (/Restaurant|FoodEstablishment/i.test(type)) {
        const restName = cleanDisplayText(node.name || urlInfo?.slugName || '');
        const restUrl = node.url || urlInfo?.restaurantUrl || pageUrl;
        const restId = urlInfo?.restaurantId || normalizeText(restName) || 'unknown';
        restaurant = {
          restaurantId: restId,
          restaurantName: restName,
          restaurantUrl: restUrl,
          cuisine: Array.isArray(node.servesCuisine)
            ? node.servesCuisine.join(', ')
            : cleanDisplayText(node.servesCuisine || ''),
        };

        const menu = node.hasMenu;
        const sections = Array.isArray(menu?.hasMenuSection)
          ? menu.hasMenuSection
          : menu?.hasMenuSection
            ? [menu.hasMenuSection]
            : [];

        for (const section of sections) {
          const category = cleanDisplayText(section?.name || '');
          const items = Array.isArray(section?.hasMenuItem)
            ? section.hasMenuItem
            : section?.hasMenuItem
              ? [section.hasMenuItem]
              : [];

          for (const item of items) {
            const name = cleanDisplayText(item?.name || '');
            if (!name || !restName) continue;
            const offer = Array.isArray(item.offers) ? item.offers[0] : item.offers;
            const price = parsePrice(offer?.price ?? item?.price);
            const availRaw = String(offer?.availability || '');
            let availability = 'unknown';
            if (/InStock/i.test(availRaw)) availability = 'available';
            else if (/OutOfStock|Discontinued/i.test(availRaw)) availability = 'unavailable';

            dishes.push({
              candidateId: buildCandidateId(restId, restName, name),
              name,
              restaurantName: restName,
              restaurantId: restId,
              restaurantUrl: restUrl,
              productUrl: item.url || null,
              category: category || restaurant.cuisine || '',
              price,
              imageUrl: typeof item.image === 'string' ? item.image : item.image?.url || null,
              availability,
              sourceTier: 'json-ld',
            });
          }
        }
      }
    }
  }

  return { restaurant, dishes };
}

/**
 * Ana sayfa / restoran listesi ekranından restoran kartlarını çıkarır.
 * Canlı sitede (https://www.yemeksepeti.com/) doğrulanan BDS selector'larını kullanır.
 */
export function extractRestaurantsFromListing(doc, baseUrl = 'https://www.yemeksepeti.com') {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];

  const cards = queryAllMerged(doc, [SELECTORS.restaurantList.card, 'a[href*="/restaurant/"]']);
  const results = [];
  const seenIds = new Set();

  for (const el of cards) {
    const linkEl = el.matches?.('a[href*="/restaurant/"]')
      ? el
      : queryFirst(el, SELECTORS.restaurantList.cardLink);
    if (!linkEl) continue;

    const href = linkEl.getAttribute('href') || '';
    const urlInfo = extractRestaurantInfoFromUrl(new URL(href, baseUrl).href);
    if (!urlInfo || seenIds.has(urlInfo.restaurantId)) continue;

    const nameEl = queryFirst(el, SELECTORS.restaurantList.name);
    const name = cleanDisplayText(
      nameEl?.getAttribute?.('title') || nameEl?.textContent || urlInfo.slugName
    );
    if (!name) continue;

    const infoTexts = Array.from(el.querySelectorAll(SELECTORS.restaurantList.infoRowText))
      .map((n) => cleanDisplayText(n.textContent))
      .filter(Boolean);

    const closedNode = queryFirst(el, SELECTORS.restaurantList.closedIndicators);
    const fullText = cleanDisplayText(el.textContent || '');
    const isClosed = Boolean(closedNode) || CLOSED_RESTAURANT_RE.test(fullText);
    const isOutOfDeliveryArea = OUT_OF_DELIVERY_AREA_RE.test(fullText);

    const imgEl = queryFirst(el, SELECTORS.restaurantList.image);

    seenIds.add(urlInfo.restaurantId);
    results.push({
      restaurantId: urlInfo.restaurantId,
      restaurantName: name,
      restaurantUrl: urlInfo.restaurantUrl,
      cuisine: infoTexts[infoTexts.length - 1] || '',
      imageUrl: imgEl?.getAttribute('src') || null,
      availability: isOutOfDeliveryArea ? 'out_of_delivery_area' : isClosed ? 'closed' : 'unknown',
      element: el,
    });
  }

  return results;
}

/**
 * Restoran menü sayfasından mevcut restoran üst bilgisini çıkarır.
 */
export function extractCurrentRestaurantMeta(doc, pageUrl) {
  const urlInfo = extractRestaurantInfoFromUrl(pageUrl);
  if (!urlInfo) return null;

  const structured = extractStructuredMenuData(doc, pageUrl);
  const titleEl = queryFirst(doc, SELECTORS.restaurantMenu.restaurantTitle);
  const domName = cleanDisplayText(titleEl?.textContent || '');
  const restaurantName = domName || structured.restaurant?.restaurantName || urlInfo.slugName;

  const closedBanner = queryFirst(doc, SELECTORS.restaurantMenu.closedBanner);
  const bannerText = cleanDisplayText(closedBanner?.textContent || '');
  const isOutOfDeliveryArea = detectOutOfDeliveryArea(doc);
  const isClosed =
    !isOutOfDeliveryArea &&
    Boolean(closedBanner) &&
    CLOSED_RESTAURANT_RE.test(bannerText || 'kapalı');

  return {
    restaurantId: urlInfo.restaurantId,
    restaurantName,
    restaurantUrl: urlInfo.restaurantUrl,
    cuisine: structured.restaurant?.cuisine || '',
    isClosed,
    isOutOfDeliveryArea,
    isOrderable: !isClosed && !isOutOfDeliveryArea,
  };
}

/**
 * Kategori bilgisini öncelikli olarak canlı doğrulanan `menu-category-section` ve
 * `menu-category-section-title` üzerinden çıkarır.
 */
function findCategoryForElement(cardEl) {
  // 1) Canlı doğrulanan kategori kapsayıcısı ve başlığı
  const verifiedSection = cardEl.closest?.('[data-testid="menu-category-section"]');
  if (verifiedSection) {
    const titleEl = queryFirst(verifiedSection, SELECTORS.restaurantMenu.categoryTitle);
    const title = cleanDisplayText(titleEl?.textContent || '');
    if (title) return title;
  }

  // 2) Yedek kategori kapsayıcısı (yalnızca birincil bulunamazsa)
  const fallbackSection = cardEl.closest?.(SELECTORS.restaurantMenu.fallbackCategorySection.join(','));
  if (fallbackSection) {
    const titleEl = queryFirst(fallbackSection, [
      ...SELECTORS.restaurantMenu.categoryTitle,
      ...SELECTORS.restaurantMenu.fallbackCategoryTitle,
    ]);
    // Ürünün kendi adını yanlışlıkla kategori başlığı olarak alma
    if (titleEl && !titleEl.closest?.('[data-testid="menu-product"]')) {
      return cleanDisplayText(titleEl.textContent || '');
    }
  }

  return '';
}

/**
 * Güncel fiyatı çıkarır; `menu-product-price-before-discount`, `<del>` ve `<s>`
 * içindeki indirim öncesi fiyatları kesinlikle hariç tutar.
 */
function extractCurrentPriceFromNode(rootEl, primaryPriceSelectors) {
  if (!rootEl) return null;

  const priceEl = queryFirst(rootEl, primaryPriceSelectors);
  if (priceEl) {
    // İndirim öncesi fiyat node'u güncel fiyatın içinde yuvalıysa klonlayıp temizle
    const hasNestedDiscount = Boolean(
      priceEl.querySelector?.(
        '[data-testid="menu-product-price-before-discount"], del, s, [class*="before-discount"]'
      )
    );
    let rawText;
    if (hasNestedDiscount) {
      const clone = priceEl.cloneNode(true);
      clone
        .querySelectorAll('[data-testid="menu-product-price-before-discount"], del, s, [class*="before-discount"]')
        .forEach((n) => n.remove());
      rawText = cleanDisplayText(clone.textContent || '');
    } else {
      rawText = cleanDisplayText(priceEl.textContent || '');
    }

    const parsed = parsePrice(rawText);
    if (parsed !== null) return parsed;
  }

  return null;
}

function extractPriceFromCard(cardEl) {
  // 1) Canlı doğrulanan güncel fiyat özniteliği
  const verifiedPrice = extractCurrentPriceFromNode(cardEl, SELECTORS.restaurantMenu.dishPrice);
  if (verifiedPrice !== null) return verifiedPrice;

  // 2) Yedek fiyat öznitelikleri
  const fallbackPrice = extractCurrentPriceFromNode(cardEl, SELECTORS.restaurantMenu.fallbackDishPrice);
  if (fallbackPrice !== null) return fallbackPrice;

  // 3) Metin tabanlı son çare (indirim öncesi fiyat etiketlerini çıkararak)
  const clone = cardEl.cloneNode(true);
  clone
    .querySelectorAll('[data-testid="menu-product-price-before-discount"], del, s, [class*="before-discount"]')
    .forEach((n) => n.remove());
  const text = cleanDisplayText(clone.textContent || '');
  const match = text.match(PRICE_TEXT_RE);
  if (match) return parsePrice(match[0]);
  return null;
}

function extractBeforeDiscountPrice(cardEl) {
  const el = queryFirst(cardEl, SELECTORS.restaurantMenu.dishPriceBeforeDiscount);
  if (!el) return null;
  return parsePrice(el.textContent || '');
}

/**
 * Görseli olmayan ürünlerde (örn. 74 üründen 2'sinde `menu-product-image` yok)
 * hata vermeden güvenli biçimde `null` döner.
 */
function extractImageFromCard(cardEl) {
  const imgNode =
    queryFirst(cardEl, SELECTORS.restaurantMenu.dishImage) ||
    queryFirst(cardEl, SELECTORS.restaurantMenu.fallbackDishImage);
  if (!imgNode) return null;

  let src = null;
  if (imgNode.tagName === 'IMG') {
    src = imgNode.getAttribute('src') || imgNode.getAttribute('data-src') || null;
  } else {
    const innerImg = imgNode.querySelector?.('img');
    if (innerImg) {
      src = innerImg.getAttribute('src') || innerImg.getAttribute('data-src') || null;
    } else if (imgNode.style?.backgroundImage) {
      const m = imgNode.style.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/i);
      if (m) src = m[1];
    }
  }

  if (!src || src.startsWith('data:image/svg+xml') || src.trim() === '') {
    return null;
  }
  return src.trim();
}

function detectDishAvailability(cardEl, restaurant) {
  if (restaurant.isOutOfDeliveryArea) return 'out_of_delivery_area';
  if (restaurant.isClosed) return 'closed';

  const unavailEl = queryFirst(cardEl, SELECTORS.restaurantMenu.dishUnavailable);
  if (unavailEl) return 'unavailable';

  if (cardEl.getAttribute?.('aria-disabled') === 'true' || cardEl.disabled) {
    return 'unavailable';
  }
  const text = cleanDisplayText(cardEl.textContent || '');
  if (UNAVAILABLE_TEXT_RE.test(text)) {
    return 'unavailable';
  }

  // Canlı doğrulanan sepete ekle veya adet stepper düğmesi aktifse erişilebilir kabul edilir
  const addBtn = queryFirst(cardEl, SELECTORS.restaurantMenu.dishAddToCartButton);
  if (addBtn && !addBtn.disabled && addBtn.getAttribute?.('aria-disabled') !== 'true') {
    return 'available';
  }
  const interactiveBtn = cardEl.querySelector?.('button:not([disabled]), [role="button"]:not([aria-disabled="true"])');
  if (interactiveBtn || cardEl.matches?.('button:not([disabled])')) {
    return 'available';
  }
  return 'unknown';
}

/**
 * İç içe geçmiş mükerrer kart eşleşmelerini eler.
 */
function deduplicateNestedElements(elements) {
  const set = new Set(elements);
  return elements.filter((el) => {
    let parent = el.parentElement;
    while (parent) {
      if (set.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

/**
 * Katman 4: Selector eşleşmezse fiyat + başlık ilişkisiyle güvenli yemek kartı tespiti.
 */
function findHeuristicDishCards(doc) {
  const main = queryFirst(doc, SELECTORS.layout.mainContent) || doc.body;
  if (!main) return [];

  const candidates = main.querySelectorAll('li, article, [role="listitem"]');
  const matched = [];
  for (const el of candidates) {
    if (el.closest?.('#sansli-tabak-root, header, footer, nav')) continue;
    const text = cleanDisplayText(el.textContent || '');
    if (text.length < 4 || text.length > 420) continue;
    if (!PRICE_TEXT_RE.test(text)) continue;
    const heading = el.querySelector('h2, h3, h4, strong, [role="heading"]');
    if (!heading) continue;
    const headingText = cleanDisplayText(heading.textContent || '');
    if (headingText.length < 2 || headingText.length > 100) continue;
    matched.push(el);
  }
  return deduplicateNestedElements(matched);
}

/**
 * Tek bir yemek kartı DOM öğesinden anlık olarak yemek verisini çıkarır.
 * React tarafından yeni eklenen veya güncellenen kartlara MutationObserver çalışmadan önce
 * tıklanırsa tıklamanın kaybolmaması için anında çağrılır.
 */
export function extractDishFromCardElement(el, doc, pageUrl, restaurantOverride = null) {
  if (!el || el.closest?.('#sansli-tabak-root, header, footer, nav')) return null;

  const restaurant = restaurantOverride || extractCurrentRestaurantMeta(doc, pageUrl);
  if (!restaurant || !restaurant.restaurantName) return null;

  const nameEl =
    queryFirst(el, SELECTORS.restaurantMenu.dishName) ||
    queryFirst(el, SELECTORS.restaurantMenu.fallbackDishName);
  const name = cleanDisplayText(nameEl?.textContent || '');
  if (!name || name.length < 2 || PRICE_TEXT_RE.test(name)) return null;

  const candidateId = buildCandidateId(restaurant.restaurantId, restaurant.restaurantName, name);
  const price = extractPriceFromCard(el);
  const originalPrice = extractBeforeDiscountPrice(el);
  const descEl = queryFirst(el, SELECTORS.restaurantMenu.dishDescription);
  const description = cleanDisplayText(descEl?.textContent || '');
  const imageUrl = extractImageFromCard(el);

  const linkEl = queryFirst(el, SELECTORS.restaurantMenu.dishLink);
  const rawHref = linkEl?.getAttribute('href');
  let productUrl = null;
  if (rawHref && !rawHref.startsWith('#')) {
    try {
      productUrl = new URL(rawHref, pageUrl).href;
    } catch {
      productUrl = null;
    }
  }

  return {
    candidateId,
    name,
    description,
    restaurantName: restaurant.restaurantName,
    restaurantId: restaurant.restaurantId,
    restaurantUrl: restaurant.restaurantUrl,
    productUrl,
    category: findCategoryForElement(el) || restaurant.cuisine || '',
    price,
    originalPrice,
    imageUrl,
    availability: detectDishAvailability(el, restaurant),
    sourceTier: 'on-demand-card',
    element: el,
  };
}

/**
 * Restoran menü sayfasındaki yemek kartlarını çıkarır.
 * ÖNEMLİ: Bu fonksiyon ürünleri aday havuzuna EKLEMEZ; yalnızca etkileşim dinleyicileri için
 * DOM eşlemesi sağlar. Aday havuzuna yalnızca kullanıcının gerçek etkileşimde bulunduğu yemekler girer.
 */
export function extractMenuDishes(doc, pageUrl) {
  const restaurant = extractCurrentRestaurantMeta(doc, pageUrl);
  if (!restaurant || !restaurant.restaurantName) return [];

  const results = [];
  const byId = new Map();

  // Katman 1: Canlı doğrulanan birincil selector (`[data-testid="menu-product"]`)
  let cardElements = queryAllMerged(doc, SELECTORS.restaurantMenu.dishCard);
  let tier = 'verified-testid';

  // Katman 2: Yedek testid selector
  if (cardElements.length === 0) {
    cardElements = queryAllMerged(doc, SELECTORS.restaurantMenu.fallbackDishCard);
    tier = 'fallback-testid';
  }

  // Katman 4: Metin ve DOM ilişkisi tabanlı yedek kural
  if (cardElements.length === 0) {
    cardElements = findHeuristicDishCards(doc);
    tier = 'heuristic';
  }

  cardElements = deduplicateNestedElements(cardElements);

  for (const el of cardElements) {
    const item = extractDishFromCardElement(el, doc, pageUrl, restaurant);
    if (!item || byId.has(item.candidateId)) continue;
    item.sourceTier = tier;
    byId.set(item.candidateId, item);
    results.push(item);
  }

  // JSON-LD zenginleştirmesi (eksik kategori/fiyat/görsel alanlarını doldurur)
  const structured = extractStructuredMenuData(doc, pageUrl);
  for (const sDish of structured.dishes) {
    const existing = byId.get(sDish.candidateId);
    if (existing) {
      if (existing.price === null && sDish.price !== null) existing.price = sDish.price;
      if (!existing.category && sDish.category) existing.category = sDish.category;
      if (!existing.imageUrl && sDish.imageUrl) existing.imageUrl = sDish.imageUrl;
      if (existing.availability === 'unknown' && sDish.availability !== 'unknown') {
        existing.availability = sDish.availability;
      }
    }
  }

  return results;
}

/**
 * Açık yemek detay modalından (varsa) yemek bilgilerini çıkarır.
 * Konum uyarısı veya ilgisiz dialog'ları KESİNLİKLE yemek detay penceresi olarak algılamaz.
 */
export function extractOpenDishModal(doc, pageUrl) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;

  const restaurant = extractCurrentRestaurantMeta(doc, pageUrl);
  if (!restaurant || !restaurant.restaurantName || !restaurant.isOrderable) return null;

  // Önce açık yemek-detay selector'larını dene, sonra katı doğrulamalı genel dialog'ları kontrol et
  const candidates = [
    ...queryAllMerged(doc, SELECTORS.dishModal.container),
    ...queryAllMerged(doc, SELECTORS.dishModal.genericDialogFallback),
  ];

  const seen = new Set();
  for (const modal of candidates) {
    if (seen.has(modal)) continue;
    seen.add(modal);

    if (!isGenuineDishDetailModal(modal)) continue;

    const nameEl = queryFirst(modal, SELECTORS.dishModal.dishName);
    const name = cleanDisplayText(nameEl?.textContent || '');
    if (!name || name.length < 2 || LOCATION_OR_SYSTEM_MODAL_RE.test(name)) continue;

    const price =
      extractCurrentPriceFromNode(modal, SELECTORS.dishModal.dishPrice) ??
      extractPriceFromCard(modal);
    const imgEl = modal.querySelector('img[data-testid="menu-product-image"], img');
    const imgSrc = imgEl?.getAttribute('src') || null;

    return {
      candidateId: buildCandidateId(restaurant.restaurantId, restaurant.restaurantName, name),
      name,
      restaurantName: restaurant.restaurantName,
      restaurantId: restaurant.restaurantId,
      restaurantUrl: restaurant.restaurantUrl,
      productUrl: null,
      category: restaurant.cuisine || '',
      price,
      imageUrl: imgSrc && !imgSrc.startsWith('data:image/svg+xml') ? imgSrc : null,
      availability: 'available',
      modalElement: modal,
    };
  }

  return null;
}
