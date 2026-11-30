/**
 * Türkçe duyarlı metin normalizasyonu, fiyat ayrıştırma, kararlı kimlik üretimi
 * ve sos/ekstra/içecek sınıflandırması.
 */

const TR_CHAR_MAP = {
  ç: 'c',
  Ç: 'c',
  ğ: 'g',
  Ğ: 'g',
  ı: 'i',
  I: 'i',
  İ: 'i',
  ö: 'o',
  Ö: 'o',
  ş: 's',
  Ş: 's',
  ü: 'u',
  Ü: 'u',
};

export function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[çÇğĞıIİöÖşŞüÜ]/g, (ch) => TR_CHAR_MAP[ch] || ch)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDisplayText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Deterministik FNV-1a 32-bit özet fonksiyonu.
 * Rastgelelik içermez; aynı girdi her zaman aynı kimliği üretir.
 */
export function fnv1aHash(input) {
  let hash = 0x811c9dc5;
  const str = String(input);
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Aday için kararlı ve benzersiz kimlik üretir.
 * Aynı yemek farklı restoranlarda farklı candidateId alır.
 */
export function buildCandidateId(restaurantId, restaurantName, dishName) {
  const restKey = normalizeText(restaurantId || restaurantName || 'unknown-rest');
  const dishKey = normalizeText(dishName || 'unknown-dish');
  return `cand-${fnv1aHash(`${restKey}::${dishKey}`)}`;
}

/**
 * Türkçe ve uluslararası fiyat metinlerini sayıya dönüştürür.
 * Örn: "245,50 TL" -> 245.5, "₺ 189" -> 189, "1.250,00 TL" -> 1250
 */
export function parsePrice(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw * 100) / 100;
  }
  if (typeof raw !== 'string') return null;

  const cleaned = raw.replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:[,.](\d{1,2}))?/);
  if (!match) return null;

  let intPart = match[1].replace(/[.\s]/g, '');
  let decPart = match[2] || '';

  // "189.90" gibi tek noktalı ondalık format kontrolü
  if (!decPart && /^\d+\.\d{1,2}$/.test(match[0])) {
    const [i, d] = match[0].split('.');
    intPart = i;
    decPart = d;
  }

  const num = Number(decPart ? `${intPart}.${decPart}` : intPart);
  if (!Number.isFinite(num) || num <= 0 || num > 100000) return null;
  return Math.round(num * 100) / 100;
}

export function formatPriceTRY(price) {
  if (typeof price !== 'number' || !Number.isFinite(price)) return 'Fiyat belirtilmedi';
  return `${price.toLocaleString('tr-TR', {
    minimumFractionDigits: price % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} TL`;
}

// Ana yemek içermeyen tekil sos, ekstra malzeme ve içecek kalıpları
const NON_MAIN_CATEGORY_PATTERNS = [
  /\bicecek(ler)?\b/,
  /\bsoguk icecek/,
  /\bsicak icecek/,
  /\bsos(lar)?\b/,
  /\bekstra(lar)?\b/,
  /\bilave(ler)?\b/,
  /\bdrinks?\b/,
  /\bbeverages?\b/,
  /\bsauces?\b/,
  /\bextras?\b/,
];

const STANDALONE_BEVERAGE_PATTERNS = [
  /^(coca[\s-]*cola|pepsi|fanta|sprite|yedigun|fruko|schweppes|fuse tea|ice tea|lipton|ayran|salgam|soda|maden suyu|su|gazoz|limonata|meyve suyu|turk kahvesi|cay|espresso|americano|latte|cappuccino|mocha|milkshake|red bull|monster)\b/,
  /\b(330\s*ml|250\s*ml|200\s*ml|500\s*ml|1\s*l|1\.5\s*l|2\.5\s*l|pet sise|cam sise)\b/,
];

const STANDALONE_SAUCE_OR_EXTRA_PATTERNS = [
  /^(ketcap|mayonez|hardal|ranch|barbeku|bbq|sarimsakli mayonez|aci sos|nar eksisi|limon sosu|tahin sos|yogurt sos|dip sos|ekstra |ilave |poset|plastik catal|pecete|islak mendil)\b/,
  /\b(sos paketi|tekli sos|ekstra malzeme|ekstra peynir|ekstra sos|alisveris poseti)\b/,
];

const MAIN_DISH_OVERRIDE_PATTERNS = [
  /\b(menu|burger|pizza|doner|kebap|kebab|durum|pide|lahmacun|corba|makarna|tavuk|pilic|kofte|salata|tost|sandvic|wrap|bowl|pilav|manti|iskender|tantuni|kokorec|balik|sushi|ramen|noodle|kahvalti|menemen|omlet|borek|gozleme|tatli|baklava|kunefe|katmer|waffle|pasta|cheesecake|sutlac|kazandibi|profiterol|magnolia|tiramisu|brownie|dondurma|adana|urfa|beyti|sis|kavurma|sote|guvec|tava|kumpir|sarma|dolma|lazanya|penne|spaghetti|steak|biftek|snitzel|schnitzel|fajita|taco|quesadilla|patates|nugget|kanat|citir)\b/,
];

/**
 * Bir ürünün sos, ekstra veya tekil içecek nedeniyle elenme gerekçesini döndürür (ana yemekse null).
 */
export function getNonMainRejectionReason(name = '', category = '') {
  const normName = normalizeText(name);
  const normCat = normalizeText(category);
  if (!normName) return 'Ürün adı boş';

  const clearlyMainDish = MAIN_DISH_OVERRIDE_PATTERNS.some((re) => re.test(normName));

  // Menü kombini ("Kola" içerse bile "Burger Menü") ana yemektir
  if (/\bmenu\b/.test(normName) && clearlyMainDish) {
    return null;
  }

  if (!clearlyMainDish && STANDALONE_SAUCE_OR_EXTRA_PATTERNS.some((re) => re.test(normName))) {
    return 'Yalnızca sos veya ekstra malzeme';
  }

  if (!clearlyMainDish && STANDALONE_BEVERAGE_PATTERNS.some((re) => re.test(normName))) {
    return 'Tekil içecek';
  }

  if (!clearlyMainDish && NON_MAIN_CATEGORY_PATTERNS.some((re) => re.test(normCat))) {
    return `Ana yemek dışı kategori (${category})`;
  }

  return null;
}

/**
 * Bir ürünün yalnızca sos, ekstra malzeme veya tekil içecek olup olmadığını belirler.
 * Örn: "Soslu Tavuk" -> false (ana yemektir), "Ranch Sos" -> true, "Kola (330 ml)" -> true.
 */
export function isNonMainItem(name = '', category = '') {
  return getNonMainRejectionReason(name, category) !== null;
}

/**
 * Yemek adı ve kategorisinden standart yemek mutfak/tip etiketleri çıkarır.
 * Hava durumu ve günün saati uygunluk puanlamasında kullanılır.
 */
export function inferDishTags(name = '', category = '') {
  const text = `${normalizeText(name)} ${normalizeText(category)}`;
  const tags = new Set();

  const rules = [
    ['soup', /\b(corba|mercimek|ezogelin|yayla|tarhana|iskembe|kelle paca|tavuk suyu|domates corbasi|ramen)\b/],
    ['hot_comfort', /\b(kebap|iskender|doner|manti|kuru fasulye|guvec|pilav|tencere|ev yemegi|sulu yemek|lahmacun|pide|et|kofte|tavuk sote|karniyarik|makarna|noodle|burger|pizza|tantuni|durum)\b/],
    ['light_fresh', /\b(salata|bowl|poke|sushi|zeytinyagli|meze|wrap|sandvic|fit|hafif|diyet|avokado|ton balikli|sezar|akdeniz)\b/],
    ['breakfast', /\b(kahvalti|serpme|menemen|omlet|sahanda|tost|borek|simit|pogaca|acma|gozleme|pankek|krep|kruvasan|granola)\b/],
    ['dessert', /\b(tatli|baklava|kunefe|sutlac|kazandibi|profiterol|waffle|dondurma|cheesecake|tiramisu|brownie|pasta|ekler|magnolia|trilice)\b/],
    ['fast_food', /\b(burger|pizza|tost|sandvic|durum|doner|tantuni|patates|nugget|wrap|hot dog|kumru)\b/],
    ['main_course', /\b(kebap|doner|pizza|burger|pide|lahmacun|makarna|tavuk|kofte|manti|iskender|balik|sushi|ramen|noodle|pilav|guvec|salata|bowl|durum|tantuni|corba)\b/],
  ];

  for (const [tag, regex] of rules) {
    if (regex.test(text)) tags.add(tag);
  }

  if (tags.size === 0) {
    tags.add('general');
  }

  return Array.from(tags);
}
