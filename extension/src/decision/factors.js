/**
 * Karar Faktörü Puanlayıcıları (0.0 – 1.0 Normalizasyon)
 * Her faktör saf fonksiyondur; rastgelelik ve dış sistem saati içermez.
 */

import { inferDishTags, normalizeText } from '../shared/normalize.js';

function clamp01(val) {
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (val >= 1) return 1;
  return Math.round(val * 10000) / 10000;
}

/**
 * Faktör 1: Mevcut oturumdaki kullanıcı ilgisi (%45)
 * Tıklama, görüntülenme/tekrar bakma, inceleme süresi, sepet etkileşimi ve güncellik (snapshot.timestamp bazlı).
 */
export function scoreSessionInterest(candidate, allCandidates, snapshotTimestamp) {
  const maxClicks = Math.max(1, ...allCandidates.map((c) => c.clicks || 0));
  const maxViews = Math.max(1, ...allCandidates.map((c) => c.views || 0));
  const maxDwell = Math.max(1000, ...allCandidates.map((c) => c.dwellTime || 0));

  const clickNorm = clamp01((candidate.clicks || 0) / maxClicks);
  const viewNorm = clamp01((candidate.views || 0) / maxViews);
  const dwellNorm = clamp01((candidate.dwellTime || 0) / maxDwell);
  const cartSignal = candidate.addedToCart ? 1 : 0;

  // Güncellik: son 15 dakika içinde incelenenlere hafif avantaj (tamamen snapshot.timestamp'e göre)
  let recencyNorm = 0.5;
  if (snapshotTimestamp > 0 && typeof candidate.lastViewedAt === 'number' && candidate.lastViewedAt > 0) {
    const ageMs = Math.max(0, snapshotTimestamp - candidate.lastViewedAt);
    recencyNorm = clamp01(1 - ageMs / (15 * 60 * 1000));
  }

  // Tıklama ve inceleme süresi en yüksek ağırlığa sahip
  const combined =
    clickNorm * 0.35 +
    dwellNorm * 0.25 +
    viewNorm * 0.20 +
    cartSignal * 0.12 +
    recencyNorm * 0.08;

  return clamp01(combined);
}

/**
 * Faktör 2: Geçmiş sipariş ve öğrenilmiş tercih uyumu (%25)
 * Geçmiş sipariş verisi yoksa `null` döner ve ağırlığı mevcut faktörlere yeniden dağıtılır.
 */
export function scorePastPreference(candidate, preferences) {
  if (!preferences || !preferences.totalOrders || preferences.totalOrders <= 0) {
    return null;
  }

  const normName = normalizeText(candidate.name || '');
  const normRest = normalizeText(candidate.restaurantName || '');
  const restId = candidate.restaurantId || '';
  const tags = inferDishTags(candidate.name, candidate.category);

  // 1) Aynı yemek daha önce sipariş edildi mi?
  const dishCounts = preferences.dishFrequency || {};
  const maxDishFreq = Math.max(1, ...Object.values(dishCounts));
  let dishMatch = 0;
  for (const [pastDishNorm, count] of Object.entries(dishCounts)) {
    if (!pastDishNorm) continue;
    if (pastDishNorm === normName) {
      dishMatch = Math.max(dishMatch, count / maxDishFreq);
    } else if (normName.includes(pastDishNorm) || pastDishNorm.includes(normName)) {
      dishMatch = Math.max(dishMatch, 0.7 * (count / maxDishFreq));
    }
  }

  // 2) Aynı restoran daha önce tercih edildi mi?
  const restCounts = preferences.restaurantFrequency || {};
  const maxRestFreq = Math.max(1, ...Object.values(restCounts));
  const restCount = restCounts[restId] || restCounts[normRest] || 0;
  const restaurantMatch = restCount > 0 ? clamp01(restCount / maxRestFreq) : 0;

  // 3) Kategori / mutfak etiketi uyumu
  const catCounts = preferences.categoryFrequency || {};
  const maxCatFreq = Math.max(1, ...Object.values(catCounts));
  let categoryMatch = 0;
  const normCat = normalizeText(candidate.category || '');
  if (normCat && catCounts[normCat]) {
    categoryMatch = Math.max(categoryMatch, catCounts[normCat] / maxCatFreq);
  }
  for (const tag of tags) {
    if (catCounts[tag]) {
      categoryMatch = Math.max(categoryMatch, catCounts[tag] / maxCatFreq);
    }
  }

  // 4) Çok yakın zamanda (son 24 saat) sipariş edildiyse hafif çeşitlilik dengesi
  const recentDishes = Array.isArray(preferences.recentDishNames) ? preferences.recentDishNames : [];
  const recentlyOrderedPenalty = recentDishes.includes(normName) ? 0.12 : 0;

  const baseScore =
    dishMatch * 0.45 +
    restaurantMatch * 0.30 +
    categoryMatch * 0.25;

  // Hiçbir eşleşme yoksa nötr-altı (0.25) skor ver; tamamen 0 yapma
  const raw = baseScore > 0 ? Math.max(0.25, baseScore - recentlyOrderedPenalty) : 0.25;
  return clamp01(raw);
}

/**
 * Faktör 3: Hava durumuna bağlamsal uygunluk (%15)
 * Hava durumu verisi yoksa `null` döner.
 */
export function scoreWeatherFit(candidate, weather) {
  if (!weather || typeof weather.temperatureC !== 'number' || !Number.isFinite(weather.temperatureC)) {
    return null;
  }

  const temp = weather.temperatureC;
  const isRainy = Boolean(weather.isRainy || (weather.precipitationMm || 0) > 0.2);
  const isCold = temp <= 13;
  const isHot = temp >= 27;
  const tags = inferDishTags(candidate.name, candidate.category);

  let score = 0.5; // Nötr başlangıç

  if (isCold || isRainy) {
    if (tags.includes('soup')) score += 0.42;
    else if (tags.includes('hot_comfort')) score += 0.26;
    if (tags.includes('light_fresh')) score -= 0.18;
    if (isCold && isRainy && tags.includes('soup')) score += 0.08;
  } else if (isHot) {
    if (tags.includes('light_fresh')) score += 0.38;
    if (tags.includes('soup')) score -= 0.25;
    if (tags.includes('hot_comfort') && !tags.includes('light_fresh')) score -= 0.10;
  } else {
    // Ilıman hava (14-26 °C): dengeli
    if (tags.includes('main_course') || tags.includes('light_fresh')) score += 0.12;
  }

  return clamp01(score);
}

/**
 * Faktör 4: Günün saatine uygunluk (%10)
 */
export function scoreTimeOfDayFit(candidate, timeOfDay) {
  if (!timeOfDay || !timeOfDay.period) return null;

  const tags = inferDishTags(candidate.name, candidate.category);
  const period = timeOfDay.period;
  let score = 0.5;

  if (period === 'morning') {
    if (tags.includes('breakfast')) score = 0.92;
    else if (tags.includes('soup')) score = 0.65;
    else if (tags.includes('light_fresh')) score = 0.58;
    else if (tags.includes('hot_comfort')) score = 0.32;
  } else if (period === 'lunch') {
    if (tags.includes('main_course') || tags.includes('fast_food') || tags.includes('light_fresh')) score = 0.80;
    else if (tags.includes('soup')) score = 0.72;
    else if (tags.includes('breakfast')) score = 0.40;
  } else if (period === 'afternoon') {
    if (tags.includes('dessert') || tags.includes('fast_food') || tags.includes('light_fresh')) score = 0.78;
    else if (tags.includes('main_course')) score = 0.65;
  } else if (period === 'dinner') {
    if (tags.includes('main_course') || tags.includes('hot_comfort')) score = 0.88;
    else if (tags.includes('soup')) score = 0.76;
    else if (tags.includes('breakfast')) score = 0.28;
  } else if (period === 'late_night') {
    if (tags.includes('fast_food') || tags.includes('soup') || tags.includes('dessert')) score = 0.82;
    else if (tags.includes('breakfast')) score = 0.35;
  }

  return clamp01(score);
}

/**
 * Fiyat tercih verisinin yeterli ve güvenilir olup olmadığını değerlendirir.
 * Kullanıcının gerçek bütçe / geçmiş sipariş fiyat verisi bilinmiyorsa uydurulmaz;
 * faktör pasif bırakılır ve ağırlığı diğer geçerli faktörlere yeniden dağıtılır.
 */
export function evaluatePricePreferenceStatus(pricePreference) {
  if (!pricePreference || typeof pricePreference !== 'object') {
    return {
      active: false,
      referencePrice: null,
      reasonTr: 'Pasif: Kullanıcı fiyat tercihi veya geçmiş sipariş verisi yok (ağırlık diğer faktörlere dağıtıldı).',
    };
  }

  const sampleCount = typeof pricePreference.sampleCount === 'number' ? pricePreference.sampleCount : null;
  if (sampleCount !== null && sampleCount < 2) {
    return {
      active: false,
      referencePrice: null,
      reasonTr: `Pasif: Yeterli fiyat tercihi örneği yok (${sampleCount}/2 sipariş; ağırlık dağıtıldı).`,
    };
  }

  const ref =
    typeof pricePreference.medianPrice === 'number' && pricePreference.medianPrice > 0
      ? pricePreference.medianPrice
      : typeof pricePreference.averagePrice === 'number' && pricePreference.averagePrice > 0
        ? pricePreference.averagePrice
        : null;

  if (!ref) {
    return {
      active: false,
      referencePrice: null,
      reasonTr: 'Pasif: Geçerli referans fiyat aralığı belirlenemedi (ağırlık dağıtıldı).',
    };
  }

  return {
    active: true,
    referencePrice: Math.round(ref * 100) / 100,
    reasonTr: `Aktif: Kullanıcının öğrenilmiş fiyat referansı (${Math.round(ref)} TL) ile karşılaştırılıyor.`,
  };
}

/**
 * Faktör 5: Fiyat tercihlerine uygunluk (%5)
 * - Yalnızca kullanıcının gerçek fiyat tercihi (geçmiş sipariş medyan/ortalaması) mevcutsa çalışır.
 * - Fiyat tercihi bilinmiyorsa `null` döner (asla 2 üründen sahte bütçe üretmez ve ucuz olanı otomatik ödüllendirmez).
 */
export function scorePriceFit(candidate, pricePreference) {
  if (typeof candidate.price !== 'number' || !Number.isFinite(candidate.price) || candidate.price <= 0) {
    return null;
  }

  const status = evaluatePricePreferenceStatus(pricePreference);
  if (!status.active || !status.referencePrice) {
    return null;
  }

  const referencePrice = status.referencePrice;
  // Referans fiyattan görece sapma küçükse yüksek puan (ucuz=daha iyi varsayımı yapılmaz; simetrik yakınlık)
  const relDiff = Math.abs(candidate.price - referencePrice) / referencePrice;
  return clamp01(Math.max(0.1, 1 - relDiff * 0.9));
}
