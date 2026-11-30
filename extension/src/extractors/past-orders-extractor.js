/**
 * Geçmiş Siparişler DOM çıkarıcısı.
 * Yalnızca kullanıcının açık izniyle (`allowPastOrdersAnalysis: true`) ve
 * kullanıcının normal tarayıcı arayüzünde açtığı geçmiş siparişler sayfasından
 * görünen yemek/restoran/fiyat/saat özetlerini okur.
 * Özel API, oturum anahtarı, çerez, açık adres veya ödeme bilgisi kullanmaz.
 */

import { SELECTORS, queryFirst, queryAllMerged } from './selectors.js';
import { cleanDisplayText, parsePrice, normalizeText, fnv1aHash } from '../shared/normalize.js';
import { extractRestaurantInfoFromUrl } from './page-context.js';

function parseOrderHour(dateText) {
  if (!dateText) return null;
  const isoMatch = dateText.match(/T([01]?\d|2[0-3]):([0-5]\d)/);
  if (isoMatch) return Number(isoMatch[1]);
  const timeMatch = dateText.match(/(?:^|\s)([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if (timeMatch) return Number(timeMatch[1]);
  const parsed = Date.parse(dateText);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).getHours();
  }
  return null;
}

function parseOrderTimestamp(dateText, datetimeAttr) {
  if (datetimeAttr) {
    const ts = Date.parse(datetimeAttr);
    if (!Number.isNaN(ts)) return ts;
  }
  if (dateText) {
    const ts = Date.parse(dateText);
    if (!Number.isNaN(ts)) return ts;
  }
  return null;
}

/**
 * Geçmiş siparişler sayfasındaki sipariş kartlarını ayrıştırır.
 * Kişisel veri (adres, telefon, kart, isim) kesinlikle alınmaz.
 */
export function extractPastOrdersFromDom(doc, baseUrl = 'https://www.yemeksepeti.com') {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];

  const cards = queryAllMerged(doc, SELECTORS.pastOrders.orderCard);
  const orders = [];

  for (const card of cards) {
    if (card.closest?.('#sansli-tabak-root')) continue;

    const restEl = queryFirst(card, SELECTORS.pastOrders.restaurantName);
    const restaurantName = cleanDisplayText(restEl?.textContent || '');
    if (!restaurantName) continue;

    const restLink = card.querySelector('a[href*="/restaurant/"]');
    const urlInfo = restLink
      ? extractRestaurantInfoFromUrl(new URL(restLink.getAttribute('href'), baseUrl).href)
      : null;

    const itemNodes = queryAllMerged(card, SELECTORS.pastOrders.orderItems);
    const dishes = [];
    for (const node of itemNodes) {
      const raw = cleanDisplayText(node.textContent || '');
      if (!raw || raw === restaurantName || raw.length < 2 || raw.length > 140) continue;
      // "2x Mercimek Çorbası, 1x Tavuk Döner" veya satır bazlı ürün listesini ayrıştır
      const parts = raw
        .split(/[,•|]/)
        .map((s) => s.trim().replace(/^\d+\s*[x×]\s*/i, '').trim());
      for (const part of parts) {
        if (part.length >= 2 && part.length <= 90 && !/^(toplam|teslim|iptal|tekrar)/i.test(part)) {
          dishes.push(part);
        }
      }
    }

    const priceEl = queryFirst(card, SELECTORS.pastOrders.orderPrice);
    const totalPrice = parsePrice(priceEl?.textContent || '');

    const dateEl = queryFirst(card, SELECTORS.pastOrders.orderDate);
    const dateText = cleanDisplayText(dateEl?.textContent || '');
    const datetimeAttr = dateEl?.getAttribute?.('datetime') || '';
    const orderedAt = parseOrderTimestamp(dateText, datetimeAttr);
    const orderHour = parseOrderHour(datetimeAttr || dateText);

    const uniqueDishes = Array.from(new Set(dishes));
    if (uniqueDishes.length === 0 && totalPrice === null) continue;

    const orderKey = fnv1aHash(
      `${normalizeText(restaurantName)}|${uniqueDishes.map(normalizeText).sort().join(',')}|${totalPrice ?? ''}|${orderedAt ?? dateText}`
    );

    orders.push({
      orderId: `ord-${orderKey}`,
      restaurantId: urlInfo?.restaurantId || normalizeText(restaurantName),
      restaurantName,
      dishes: uniqueDishes,
      totalPrice,
      orderedAt,
      orderHour,
      source: 'past_orders_dom',
    });
  }

  return orders;
}
