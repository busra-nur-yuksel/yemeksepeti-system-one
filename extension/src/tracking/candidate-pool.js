/**
 * Sınırlı Yemek Aday Havuzu (Bounded Candidate Pool)
 * Jev / System One yaklaşımının temel gereksinimi: Karar yalnızca kullanıcının mevcut
 * oturumda gerçek etkileşimde bulunduğu ve geçerli olan adaylar arasından verilir.
 */

import {
  buildCandidateId,
  cleanDisplayText,
  getNonMainRejectionReason,
} from '../shared/normalize.js';
import { MAX_CANDIDATES_STORED, CANDIDATE_MAX_AGE_MS } from '../config/defaults.js';

const MAX_DIAGNOSTIC_EVENTS = 30;

/**
 * Bir adayın neden geçerli veya geçersiz olduğunu açıkça döndürür.
 * Geçerliyse `{ eligible: true, reason: null }`, değilse `{ eligible: false, reason: '...' }`.
 */
export function getCandidateEligibility(candidate, options = {}) {
  const {
    excludeNonMainItems = true,
    referenceTimestamp = null,
    maxAgeMs = CANDIDATE_MAX_AGE_MS,
  } = options;

  if (!candidate || typeof candidate !== 'object') {
    return { eligible: false, reason: 'Geçersiz aday nesnesi' };
  }

  const name = cleanDisplayText(candidate.name || '');
  const restaurantName = cleanDisplayText(candidate.restaurantName || '');
  if (!name || !restaurantName) {
    return { eligible: false, reason: 'Yemek veya restoran adı eksik' };
  }

  const avail = candidate.availability || 'unknown';
  if (avail === 'unavailable') return { eligible: false, reason: 'Ürün tükendi / mevcut değil' };
  if (avail === 'closed') return { eligible: false, reason: 'Restoran siparişe kapalı' };
  if (avail === 'out_of_delivery_area') {
    return { eligible: false, reason: 'Restoran teslimat bölgesi dışında' };
  }
  if (avail === 'invalid') return { eligible: false, reason: 'Geçersiz ürün kaydı' };

  if (
    typeof referenceTimestamp === 'number' &&
    referenceTimestamp > 0 &&
    typeof maxAgeMs === 'number' &&
    maxAgeMs > 0 &&
    typeof candidate.lastViewedAt === 'number' &&
    candidate.lastViewedAt > 0
  ) {
    const ageMs = referenceTimestamp - candidate.lastViewedAt;
    if (ageMs > maxAgeMs) {
      return { eligible: false, reason: 'Güncellik süresi (2 saat TTL) doldu' };
    }
  }

  if (excludeNonMainItems) {
    const nonMainReason = getNonMainRejectionReason(name, candidate.category || '');
    if (nonMainReason) {
      return { eligible: false, reason: nonMainReason };
    }
  }

  const hasEngagement =
    (candidate.clicks || 0) > 0 ||
    (candidate.views || 0) > 0 ||
    (candidate.dwellTime || 0) > 0 ||
    Boolean(candidate.addedToCart);

  if (!hasEngagement) {
    return { eligible: false, reason: 'Gerçek kullanıcı etkileşimi yok' };
  }

  return { eligible: true, reason: null };
}

export function isCandidateEligible(candidate, options = {}) {
  return getCandidateEligibility(candidate, options).eligible;
}

export class CandidatePool {
  constructor(initialItems = []) {
    this.map = new Map();
    this.diagnosticsLog = [];
    for (const item of initialItems) {
      if (item?.candidateId) {
        this.map.set(item.candidateId, { ...item });
      }
    }
  }

  recordEvent(type, { candidateId = null, name = '', restaurantName = '', reason = '' } = {}, at = Date.now()) {
    this.diagnosticsLog.unshift({
      at,
      type, // 'added' | 'updated' | 'rejected' | 'removed'
      candidateId,
      name: cleanDisplayText(name || ''),
      restaurantName: cleanDisplayText(restaurantName || ''),
      reason: String(reason || ''),
    });
    if (this.diagnosticsLog.length > MAX_DIAGNOSTIC_EVENTS) {
      this.diagnosticsLog.length = MAX_DIAGNOSTIC_EVENTS;
    }
  }

  getDiagnostics(options = {}) {
    const all = this.getAll();
    const valid = [];
    const filtered = [];

    for (const item of all) {
      const check = getCandidateEligibility(item, options);
      if (check.eligible) {
        valid.push(item);
      } else {
        filtered.push({
          candidateId: item.candidateId,
          name: item.name,
          restaurantName: item.restaurantName,
          reason: check.reason,
        });
      }
    }

    return {
      maxCapacity: MAX_CANDIDATES_STORED,
      totalStored: all.length,
      validCount: valid.length,
      filteredCount: filtered.length,
      filteredItems: filtered.slice(0, 15),
      recentEvents: this.diagnosticsLog.slice(0, 20),
    };
  }

  /**
   * Gerçek etkileşim sinyali ile adayı havuza ekler veya mevcut adayın verisini günceller.
   * Aynı yemek aynı restoranda tekrar incelendiğinde kopya oluşturmaz.
   * Aynı yemek farklı restoranlardaysa farklı candidateId ile ayrı aday olarak saklanır.
   */
  recordInteraction(rawDish, interaction = {}, now = Date.now()) {
    const name = cleanDisplayText(rawDish?.name || '');
    const restaurantName = cleanDisplayText(rawDish?.restaurantName || '');
    if (!name || !restaurantName) {
      this.recordEvent(
        'rejected',
        { name, restaurantName, reason: 'Yemek veya restoran adı çıkarılamadı' },
        now
      );
      return null;
    }

    const restaurantId = rawDish.restaurantId || restaurantName;
    const candidateId = rawDish.candidateId || buildCandidateId(restaurantId, restaurantName, name);

    const existing = this.map.get(candidateId);
    const clickDelta = Math.max(0, Number(interaction.clicks || 0));
    const viewDelta = Math.max(0, Number(interaction.views || 0));
    const dwellDelta = Math.max(0, Number(interaction.dwellTime || 0));
    const sourceLabel = interaction.source || 'etkileşim';

    if (existing) {
      const updated = {
        ...existing,
        name,
        restaurantName,
        restaurantId,
        restaurantUrl: rawDish.restaurantUrl || existing.restaurantUrl || null,
        productUrl: rawDish.productUrl || existing.productUrl || null,
        category: cleanDisplayText(rawDish.category || existing.category || ''),
        price: typeof rawDish.price === 'number' ? rawDish.price : existing.price,
        imageUrl: rawDish.imageUrl || existing.imageUrl || null,
        clicks: existing.clicks + clickDelta,
        views: existing.views + viewDelta,
        dwellTime: existing.dwellTime + dwellDelta,
        lastViewedAt: now,
        addedToCart:
          typeof interaction.addedToCart === 'boolean'
            ? interaction.addedToCart
            : existing.addedToCart,
        availability: rawDish.availability || existing.availability || 'unknown',
        preferenceMatch:
          typeof rawDish.preferenceMatch === 'number'
            ? rawDish.preferenceMatch
            : existing.preferenceMatch,
      };
      this.map.set(candidateId, updated);
      // Yalnızca gerçek tıklama/sepet/görünüm olaylarında tanı günlüğüne yaz (1 sn'lik modal dwell tick'leri logu doldurmasın)
      if (clickDelta > 0 || viewDelta > 0 || typeof interaction.addedToCart === 'boolean') {
        this.recordEvent(
          'updated',
          {
            candidateId,
            name,
            restaurantName,
            reason: `Mevcut aday güncellendi (${sourceLabel}; tık=${updated.clicks}, görünüm=${updated.views})`,
          },
          now
        );
      }
      return updated;
    }

    const created = {
      candidateId,
      name,
      restaurantName,
      restaurantId,
      restaurantUrl: rawDish.restaurantUrl || null,
      productUrl: rawDish.productUrl || null,
      category: cleanDisplayText(rawDish.category || ''),
      price: typeof rawDish.price === 'number' ? rawDish.price : null,
      imageUrl: rawDish.imageUrl || null,
      clicks: clickDelta,
      views: viewDelta,
      dwellTime: dwellDelta,
      lastViewedAt: now,
      addedToCart: Boolean(interaction.addedToCart),
      availability: rawDish.availability || 'unknown',
      preferenceMatch: typeof rawDish.preferenceMatch === 'number' ? rawDish.preferenceMatch : null,
    };

    this.map.set(candidateId, created);
    const check = getCandidateEligibility(created, { excludeNonMainItems: true });
    if (check.eligible) {
      this.recordEvent(
        'added',
        { candidateId, name, restaurantName, reason: `Yeni aday eklendi (${sourceLabel})` },
        now
      );
    } else {
      this.recordEvent(
        'rejected',
        { candidateId, name, restaurantName, reason: `Filtrelendi: ${check.reason}` },
        now
      );
    }
    this.#enforceCap(now);
    return created;
  }

  /**
   * Başka bir Yemeksepeti sekmesinden veya storage'dan gelen adayları kaybetmeden birleştirir.
   */
  mergeExternalCandidates(incomingItems = [], now = Date.now()) {
    if (!Array.isArray(incomingItems)) return 0;
    let addedCount = 0;
    for (const item of incomingItems) {
      if (!item || !item.candidateId || !item.name || !item.restaurantName) continue;
      const existing = this.map.get(item.candidateId);
      if (!existing) {
        this.map.set(item.candidateId, { ...item });
        addedCount += 1;
      } else {
        const incomingNewer = (item.lastViewedAt || 0) > (existing.lastViewedAt || 0);
        this.map.set(item.candidateId, {
          ...existing,
          clicks: Math.max(existing.clicks || 0, item.clicks || 0),
          views: Math.max(existing.views || 0, item.views || 0),
          dwellTime: Math.max(existing.dwellTime || 0, item.dwellTime || 0),
          lastViewedAt: Math.max(existing.lastViewedAt || 0, item.lastViewedAt || 0),
          price: incomingNewer && typeof item.price === 'number' ? item.price : existing.price,
          availability: incomingNewer ? item.availability || existing.availability : existing.availability,
          addedToCart: incomingNewer ? Boolean(item.addedToCart) : existing.addedToCart,
        });
      }
    }
    if (addedCount > 0) {
      this.#enforceCap(now);
    }
    return addedCount;
  }

  markAvailability(candidateId, availability, now = Date.now()) {
    const item = this.map.get(candidateId);
    if (!item) return;
    if (item.availability !== availability) {
      item.availability = availability;
      if (availability === 'unavailable' || availability === 'closed' || availability === 'out_of_delivery_area') {
        this.recordEvent(
          'removed',
          {
            candidateId,
            name: item.name,
            restaurantName: item.restaurantName,
            reason: `Geçersiz işaretlendi (${availability})`,
          },
          now
        );
      }
    }
  }

  /**
   * Teslimat bölgesi dışında veya kapalı olduğu tespit edilen bir restoranın
   * havuzdaki tüm yemeklerini geçersiz olarak işaretler.
   */
  markRestaurantUnavailable(restaurantId, availability = 'out_of_delivery_area', now = Date.now()) {
    if (!restaurantId) return 0;
    let count = 0;
    for (const item of this.map.values()) {
      if (item.restaurantId === restaurantId && item.availability !== availability) {
        item.availability = availability;
        count += 1;
        this.recordEvent(
          'removed',
          {
            candidateId: item.candidateId,
            name: item.name,
            restaurantName: item.restaurantName,
            reason: `Restoran uygun değil (${availability})`,
          },
          now
        );
      }
    }
    return count;
  }

  /**
   * Süresi dolmuş (güncelliği doğrulanamayan) eski aday kayıtlarını havuzdan temizler.
   */
  pruneStale(now = Date.now(), maxAgeMs = CANDIDATE_MAX_AGE_MS) {
    if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return 0;
    let removed = 0;
    for (const [id, item] of this.map.entries()) {
      if (typeof item.lastViewedAt === 'number' && item.lastViewedAt > 0 && now - item.lastViewedAt > maxAgeMs) {
        this.map.delete(id);
        removed += 1;
        this.recordEvent(
          'removed',
          {
            candidateId: id,
            name: item.name,
            restaurantName: item.restaurantName,
            reason: '2 saatlik güncellik süresi doldu (TTL)',
          },
          now
        );
      }
    }
    return removed;
  }

  getAll() {
    return Array.from(this.map.values()).map((item) => ({ ...item }));
  }

  getValidCandidates(options = {}) {
    return this.getAll().filter((item) => isCandidateEligible(item, options));
  }

  /**
   * Karar anında aday havuzunu derin dondurur (deep freeze).
   */
  freezeValidPool(options = {}) {
    const valid = this.getValidCandidates(options).map((item) => Object.freeze({ ...item }));
    return Object.freeze(valid);
  }

  size() {
    return this.map.size;
  }

  clear() {
    this.map.clear();
    this.diagnosticsLog = [];
  }

  serialize() {
    return this.getAll();
  }

  #enforceCap(now = Date.now()) {
    if (this.map.size <= MAX_CANDIDATES_STORED) return;
    const sorted = Array.from(this.map.values()).sort(
      (a, b) => a.lastViewedAt - b.lastViewedAt
    );
    while (this.map.size > MAX_CANDIDATES_STORED && sorted.length > 0) {
      const oldest = sorted.shift();
      this.map.delete(oldest.candidateId);
      this.recordEvent(
        'removed',
        {
          candidateId: oldest.candidateId,
          name: oldest.name,
          restaurantName: oldest.restaurantName,
          reason: `Maksimum havuz kapasitesi (${MAX_CANDIDATES_STORED}) aşıldığı için en eski kayıt çıkarıldı`,
        },
        now
      );
    }
  }
}
