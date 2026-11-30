/**
 * Chrome Storage API Yerel Depolama Yöneticisi.
 * Test ortamlarında (Node / jsdom) bellek içi depolama yedeğiyle çalışır.
 * Demo verileri (`DEMO_STATE`) gerçek kullanıcı verilerinden kesinlikle ayrı anahtarda tutulur.
 */

import { STORAGE_KEYS, mergeSettings } from '../config/defaults.js';
import { createEmptyPreferenceStore } from '../preferences/preference-store.js';

function createMemoryArea() {
  const mem = new Map();
  return {
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(mem.entries());
      }
      const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (mem.has(k)) out[k] = structuredClone(mem.get(k));
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        mem.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) mem.delete(k);
    },
    async clear() {
      mem.clear();
    },
  };
}

const fallbackArea = createMemoryArea();

function getStorageArea(customArea) {
  if (customArea) return customArea;
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  return fallbackArea;
}

export class StorageManager {
  constructor(area = null) {
    this.area = getStorageArea(area);
  }

  async getSettings() {
    const res = await this.area.get([STORAGE_KEYS.SETTINGS]);
    return mergeSettings(res[STORAGE_KEYS.SETTINGS] || {});
  }

  async saveSettings(partial) {
    const current = await this.getSettings();
    const next = mergeSettings({ ...current, ...partial });
    await this.area.set({ [STORAGE_KEYS.SETTINGS]: next });
    return next;
  }

  async getSessionState() {
    const res = await this.area.get([STORAGE_KEYS.SESSION_STATE]);
    return res[STORAGE_KEYS.SESSION_STATE] || null;
  }

  async saveSessionState(sessionState) {
    await this.area.set({ [STORAGE_KEYS.SESSION_STATE]: sessionState });
  }

  /**
   * Birden fazla Yemeksepeti sekmesi veya hızlı restoran geçişleri sırasında
   * aday havuzunun eski bir sekme tarafından ezilmesini önlemek için mevcut depoyla birleştirerek yazar.
   */
  async mergeAndSaveSessionState(localState) {
    if (!localState || typeof localState !== 'object') return null;
    const existing = await this.getSessionState();
    if (!existing) {
      await this.saveSessionState(localState);
      return localState;
    }

    // Adayları candidateId bazında birleştir (hiçbir sekmenin yeni adayları kaybolmaz)
    const mergedMap = new Map();
    for (const c of existing.candidates || []) {
      if (c?.candidateId) mergedMap.set(c.candidateId, { ...c });
    }
    for (const c of localState.candidates || []) {
      if (!c?.candidateId) continue;
      const prev = mergedMap.get(c.candidateId);
      if (!prev) {
        mergedMap.set(c.candidateId, { ...c });
      } else {
        const localNewer = (c.lastViewedAt || 0) >= (prev.lastViewedAt || 0);
        mergedMap.set(c.candidateId, {
          ...prev,
          ...(localNewer ? c : {}),
          clicks: Math.max(prev.clicks || 0, c.clicks || 0),
          views: Math.max(prev.views || 0, c.views || 0),
          dwellTime: Math.max(prev.dwellTime || 0, c.dwellTime || 0),
          lastViewedAt: Math.max(prev.lastViewedAt || 0, c.lastViewedAt || 0),
          addedToCart: localNewer ? Boolean(c.addedToCart) : Boolean(prev.addedToCart),
          availability: localNewer ? c.availability || prev.availability : prev.availability,
        });
      }
    }

    const mergedVisited = Array.from(
      new Set([...(existing.visitedRestaurants || []), ...(localState.visitedRestaurants || [])])
    );
    const mergedCategories = Array.from(
      new Set([...(existing.categoriesViewed || []), ...(localState.categoriesViewed || [])])
    );
    const mergedSeen = Array.from(
      new Set([...(existing.seenDishIds || []), ...(localState.seenDishIds || [])])
    );

    const merged = {
      ...existing,
      ...localState,
      sessionStartedAt: Math.min(
        existing.sessionStartedAt || localState.sessionStartedAt || Date.now(),
        localState.sessionStartedAt || Date.now()
      ),
      activeBrowsingMs: Math.max(existing.activeBrowsingMs || 0, localState.activeBrowsingMs || 0),
      totalClicks: Math.max(existing.totalClicks || 0, localState.totalClicks || 0),
      repeatViews: Math.max(existing.repeatViews || 0, localState.repeatViews || 0),
      restaurantSwitches: Math.max(existing.restaurantSwitches || 0, localState.restaurantSwitches || 0),
      restaurantRevisits: Math.max(existing.restaurantRevisits || 0, localState.restaurantRevisits || 0),
      cartAdditions: Math.max(existing.cartAdditions || 0, localState.cartAdditions || 0),
      cartRemovals: Math.max(existing.cartRemovals || 0, localState.cartRemovals || 0),
      cartChurnEvents: Math.max(existing.cartChurnEvents || 0, localState.cartChurnEvents || 0),
      scrollReversals: Math.max(existing.scrollReversals || 0, localState.scrollReversals || 0),
      visitedRestaurants: mergedVisited,
      categoriesViewed: mergedCategories,
      seenDishIds: mergedSeen,
      candidates: Array.from(mergedMap.values()),
    };

    await this.saveSessionState(merged);
    return merged;
  }

  async getPastOrders() {
    const res = await this.area.get([STORAGE_KEYS.PAST_ORDERS]);
    return res[STORAGE_KEYS.PAST_ORDERS] || createEmptyPreferenceStore();
  }

  async savePastOrders(store) {
    await this.area.set({ [STORAGE_KEYS.PAST_ORDERS]: store });
  }

  async getWeatherCache() {
    const res = await this.area.get([STORAGE_KEYS.WEATHER_CACHE]);
    return res[STORAGE_KEYS.WEATHER_CACHE] || null;
  }

  async saveWeatherCache(weather) {
    await this.area.set({ [STORAGE_KEYS.WEATHER_CACHE]: weather });
  }

  async getDismissalState() {
    const res = await this.area.get([STORAGE_KEYS.DISMISSAL_STATE]);
    return res[STORAGE_KEYS.DISMISSAL_STATE] || { dismissedUntil: 0, dismissedAt: 0 };
  }

  async saveDismissalState(state) {
    await this.area.set({ [STORAGE_KEYS.DISMISSAL_STATE]: state });
  }

  async getPendingNav() {
    const res = await this.area.get([STORAGE_KEYS.PENDING_NAV]);
    return res[STORAGE_KEYS.PENDING_NAV] || null;
  }

  async savePendingNav(nav) {
    if (!nav) {
      await this.area.remove([STORAGE_KEYS.PENDING_NAV]);
    } else {
      await this.area.set({ [STORAGE_KEYS.PENDING_NAV]: nav });
    }
  }

  async getDemoState() {
    const res = await this.area.get([STORAGE_KEYS.DEMO_STATE]);
    return res[STORAGE_KEYS.DEMO_STATE] || null;
  }

  async saveDemoState(demoState) {
    await this.area.set({ [STORAGE_KEYS.DEMO_STATE]: demoState });
  }

  /**
   * Tüm yerel verileri (oturum, aday havuzu, geçmiş sipariş özeti, hava önbelleği,
   * kapatma durumu, bekleyen yönlendirme ve demo verisi) tamamen siler.
   */
  async clearAllUserData({ resetSettings = false } = {}) {
    const keysToRemove = [
      STORAGE_KEYS.SESSION_STATE,
      STORAGE_KEYS.PAST_ORDERS,
      STORAGE_KEYS.WEATHER_CACHE,
      STORAGE_KEYS.DISMISSAL_STATE,
      STORAGE_KEYS.PENDING_NAV,
      STORAGE_KEYS.DEMO_STATE,
    ];
    if (resetSettings) {
      keysToRemove.push(STORAGE_KEYS.SETTINGS);
    }
    await this.area.remove(keysToRemove);
    return { clearedKeys: keysToRemove };
  }
}
