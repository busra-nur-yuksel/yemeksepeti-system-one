/**
 * Geçmiş Sipariş ve Öğrenilmiş Tercih Deposu.
 *
 * Temel ayrım:
 * - İnceleme / tıklama / sepete ekleme davranışları ASLA tamamlanmış sipariş olarak kaydedilmez.
 * - Yalnızca kullanıcının açık izniyle normal Yemeksepeti geçmiş siparişler arayüzünden
 *   veya onaylanmış sipariş ekranından elde edilen kayıtlar saklanır.
 * - Sipariş verisi yoksa sistem boş profil döner ve karar motoru ağırlıkları otomatik yeniden dağıtır.
 */

import { inferDishTags, normalizeText } from '../shared/normalize.js';

export function createEmptyPreferenceStore() {
  return {
    orders: [],
    updatedAt: null,
  };
}

/**
 * Yeni doğrulanmış sipariş kayıtlarını kopya oluşturmadan mevcut geçmişe ekler.
 */
export function mergePastOrders(store, incomingOrders = [], now = Date.now()) {
  const current = store?.orders ? [...store.orders] : [];
  const byId = new Map(current.map((o) => [o.orderId, o]));

  let addedCount = 0;
  for (const order of incomingOrders) {
    if (!order || !order.orderId || !order.restaurantName) continue;
    // Yalnızca doğrulanmış sipariş kaynaklarını kabul et
    if (order.source !== 'past_orders_dom' && order.source !== 'order_confirmation_dom' && order.source !== 'demo') {
      continue;
    }
    if (!byId.has(order.orderId)) {
      byId.set(order.orderId, {
        orderId: order.orderId,
        restaurantId: order.restaurantId || normalizeText(order.restaurantName),
        restaurantName: order.restaurantName,
        dishes: Array.isArray(order.dishes) ? [...order.dishes] : [],
        totalPrice: typeof order.totalPrice === 'number' ? order.totalPrice : null,
        orderedAt: typeof order.orderedAt === 'number' ? order.orderedAt : null,
        orderHour: typeof order.orderHour === 'number' ? order.orderHour : null,
        source: order.source,
      });
      addedCount += 1;
    }
  }

  return {
    orders: Array.from(byId.values()).slice(-100),
    updatedAt: addedCount > 0 ? now : store?.updatedAt || null,
    addedCount,
  };
}

function computeMedian(sortedNumbers) {
  if (sortedNumbers.length === 0) return null;
  const mid = Math.floor(sortedNumbers.length / 2);
  if (sortedNumbers.length % 2 === 0) {
    return Math.round(((sortedNumbers[mid - 1] + sortedNumbers[mid]) / 2) * 100) / 100;
  }
  return Math.round(sortedNumbers[mid] * 100) / 100;
}

/**
 * Ham geçmiş siparişlerden karar motoru için özet tercih profili üretir.
 */
export function buildPreferenceProfile(store, referenceTimestamp = Date.now()) {
  const orders = Array.isArray(store?.orders) ? store.orders : [];
  if (orders.length === 0) {
    return {
      totalOrders: 0,
      dishFrequency: {},
      restaurantFrequency: {},
      categoryFrequency: {},
      orderHours: {},
      recentDishNames: [],
      pricePreference: null,
    };
  }

  const dishFrequency = {};
  const restaurantFrequency = {};
  const categoryFrequency = {};
  const orderHours = {};
  const recentDishNames = new Set();
  const prices = [];

  const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

  for (const order of orders) {
    const restKey = order.restaurantId || normalizeText(order.restaurantName);
    if (restKey) {
      restaurantFrequency[restKey] = (restaurantFrequency[restKey] || 0) + 1;
    }
    const restNameNorm = normalizeText(order.restaurantName);
    if (restNameNorm && restNameNorm !== restKey) {
      restaurantFrequency[restNameNorm] = (restaurantFrequency[restNameNorm] || 0) + 1;
    }

    if (typeof order.orderHour === 'number' && order.orderHour >= 0 && order.orderHour <= 23) {
      orderHours[order.orderHour] = (orderHours[order.orderHour] || 0) + 1;
    }

    if (typeof order.totalPrice === 'number' && order.totalPrice > 0) {
      // Sipariş kalem sayısına göre yaklaşık tek yemek fiyatını tahmin et (en az 1)
      const itemCount = Math.max(1, Array.isArray(order.dishes) ? order.dishes.length : 1);
      prices.push(order.totalPrice / itemCount);
    }

    const isRecent =
      typeof order.orderedAt === 'number' &&
      referenceTimestamp - order.orderedAt >= 0 &&
      referenceTimestamp - order.orderedAt <= RECENT_WINDOW_MS;

    for (const dish of order.dishes || []) {
      const normDish = normalizeText(dish);
      if (!normDish) continue;
      dishFrequency[normDish] = (dishFrequency[normDish] || 0) + 1;

      if (isRecent) {
        recentDishNames.add(normDish);
      }

      const tags = inferDishTags(dish, '');
      for (const tag of tags) {
        if (tag !== 'general') {
          categoryFrequency[tag] = (categoryFrequency[tag] || 0) + 1;
        }
      }
    }
  }

  prices.sort((a, b) => a - b);
  const averagePrice =
    prices.length > 0
      ? Math.round((prices.reduce((s, p) => s + p, 0) / prices.length) * 100) / 100
      : null;
  const medianPrice = computeMedian(prices);

  return {
    totalOrders: orders.length,
    dishFrequency,
    restaurantFrequency,
    categoryFrequency,
    orderHours,
    recentDishNames: Array.from(recentDishNames),
    pricePreference:
      prices.length > 0
        ? {
            averagePrice,
            medianPrice,
            minPrice: Math.round(prices[0] * 100) / 100,
            maxPrice: Math.round(prices[prices.length - 1] * 100) / 100,
            sampleCount: prices.length,
          }
        : null,
  };
}
