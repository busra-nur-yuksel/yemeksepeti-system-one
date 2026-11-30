/**
 * Sayfa tipi sınıflandırması ve hassas ekran koruması.
 * Ödeme, giriş, kayıt, adres düzenleme ve profil ekranlarında davranış takibi kesinlikle durdurulur.
 */

const SENSITIVE_PATH_PATTERNS = [
  /\/checkout(\/|$|\?)/i,
  /\/payment(\/|$|\?)/i,
  /\/odeme(\/|$|\?)/i,
  /\/login(\/|$|\?)/i,
  /\/signin(\/|$|\?)/i,
  /\/signup(\/|$|\?)/i,
  /\/register(\/|$|\?)/i,
  /\/auth(\/|$|\?)/i,
  /\/giris(\/|$|\?)/i,
  /\/uye-ol(\/|$|\?)/i,
  /\/address(es)?(\/|$|\?)/i,
  /\/adres(lerim)?(\/|$|\?)/i,
  /\/account(\/|$|\?)/i,
  /\/my-account(\/|$|\?)/i,
  /\/hesabim(\/|$|\?)/i,
  /\/profile(\/|$|\?)/i,
  /\/profil(\/|$|\?)/i,
  /\/wallet(\/|$|\?)/i,
  /\/cuzdan(\/|$|\?)/i,
  /\/card(s)?(\/|$|\?)/i,
  /\/verification(\/|$|\?)/i,
];

const PAST_ORDERS_PATH_PATTERNS = [
  /\/orders(\/|$|\?)/i,
  /\/my-orders(\/|$|\?)/i,
  /\/order-history(\/|$|\?)/i,
  /\/siparislerim(\/|$|\?)/i,
  /\/gecmis-siparisler(\/|$|\?)/i,
];

const ORDER_CONFIRMATION_PATH_PATTERNS = [
  /\/order-tracking\//i,
  /\/order-confirmation\//i,
  /\/siparis-takip\//i,
];

const RESTAURANT_PATH_REGEX = /\/restaurant\/([^/?#]+)(?:\/([^/?#]+))?/i;

export function isSensitiveUrl(urlString) {
  try {
    const url = new URL(urlString, 'https://www.yemeksepeti.com');
    const pathAndQuery = `${url.pathname}${url.search}`;
    return SENSITIVE_PATH_PATTERNS.some((re) => re.test(pathAndQuery));
  } catch {
    return true; // Belirsiz URL'de güvenli tarafta kal
  }
}

/**
 * DOM üzerinde parola, kredi kartı veya ödeme formu olup olmadığını kontrol eder.
 */
export function hasSensitiveDomFields(doc) {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  const sensitiveInput = doc.querySelector(
    'input[type="password"], input[autocomplete="cc-number"], input[autocomplete="cc-csc"], input[name*="card"], input[name*="cvv"]'
  );
  return Boolean(sensitiveInput);
}

export function isSensitivePage(urlString, doc = null) {
  if (isSensitiveUrl(urlString)) return true;
  if (doc && hasSensitiveDomFields(doc)) return true;
  return false;
}

export function extractRestaurantInfoFromUrl(urlString) {
  try {
    const url = new URL(urlString, 'https://www.yemeksepeti.com');
    const match = url.pathname.match(RESTAURANT_PATH_REGEX);
    if (!match) return null;
    const restaurantId = match[1];
    const slug = match[2] || '';
    const slugName = slug
      ? slug
          .split('-')
          .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
          .join(' ')
      : '';
    return {
      restaurantId,
      slug,
      slugName,
      restaurantUrl: `${url.origin}/restaurant/${restaurantId}${slug ? `/${slug}` : ''}`,
    };
  } catch {
    return null;
  }
}

export function classifyPageType(urlString, doc = null) {
  if (isSensitivePage(urlString, doc)) return 'sensitive';

  try {
    const url = new URL(urlString, 'https://www.yemeksepeti.com');
    const p = url.pathname;
    if (ORDER_CONFIRMATION_PATH_PATTERNS.some((re) => re.test(p))) return 'order_confirmation';
    if (PAST_ORDERS_PATH_PATTERNS.some((re) => re.test(p))) return 'past_orders';
    if (RESTAURANT_PATH_REGEX.test(p)) return 'restaurant_menu';
    if (/\/search(\/|$)/i.test(p) || url.searchParams.has('q') || url.searchParams.has('query')) {
      return 'search_results';
    }
    if (/\/city\//i.test(p) || /\/cuisine\//i.test(p) || /\/restaurants/i.test(p)) {
      return 'restaurant_list';
    }
    if (p === '/' || p === '') return 'home';
    return 'other';
  } catch {
    return 'other';
  }
}

const FOOD_BROWSING_PAGE_TYPES = new Set([
  'home',
  'restaurant_list',
  'search_results',
  'restaurant_menu',
]);

/**
 * Yalnızca yemek/restoran seçme sayfalarında aktif süre ve kararsızlık takibi yapılır.
 * Geçmiş siparişler, sipariş takibi, profil/hesap/adres/giriş/ödeme sayfalarında false döner.
 */
export function isFoodBrowsingPage(pageType) {
  return FOOD_BROWSING_PAGE_TYPES.has(pageType);
}
