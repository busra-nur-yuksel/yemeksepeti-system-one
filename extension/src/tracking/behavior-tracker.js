/**
 * Kullanıcı Davranış Takipçisi (Behavior Tracker)
 *
 * - Sekme arka plandayken veya pencere odaksızken geçen süreyi aktif inceleme süresi olarak SAYMAZ.
 * - Hassas sayfalarda (ödeme, giriş, adres düzenleme) tüm takibi durdurur.
 * - Kişisel veri (şifre, kart, adres, telefon) kesinlikle toplamaz.
 */

import { IDLE_CUTOFF_MS } from '../config/defaults.js';
import { CandidatePool } from './candidate-pool.js';

export class BehaviorTracker {
  constructor(initialState = null, options = {}) {
    this.clock = options.clock || (() => Date.now());
    this.pool = new CandidatePool(initialState?.candidates || []);
    this.state = {
      sessionStartedAt: initialState?.sessionStartedAt || this.clock(),
      activeBrowsingMs: initialState?.activeBrowsingMs || 0,
      totalClicks: initialState?.totalClicks || 0,
      repeatViews: initialState?.repeatViews || 0,
      restaurantSwitches: initialState?.restaurantSwitches || 0,
      restaurantRevisits: initialState?.restaurantRevisits || 0,
      lastRestaurantId: initialState?.lastRestaurantId || null,
      visitedRestaurants: Array.isArray(initialState?.visitedRestaurants)
        ? [...initialState.visitedRestaurants]
        : [],
      categoriesViewed: Array.isArray(initialState?.categoriesViewed)
        ? [...initialState.categoriesViewed]
        : [],
      cartAdditions: initialState?.cartAdditions || 0,
      cartRemovals: initialState?.cartRemovals || 0,
      cartChurnEvents: initialState?.cartChurnEvents || 0,
      scrollReversals: initialState?.scrollReversals || 0,
      seenDishIds: Array.isArray(initialState?.seenDishIds) ? [...initialState.seenDishIds] : [],
      lastCartAction: initialState?.lastCartAction || null,
    };

    // Canlı sekme & etkileşim durumu (persist edilmez)
    this.isTabVisible = true;
    this.isWindowFocused = true;
    this.isSensitive = false;
    this.isTrackingPaused = false; // Yemek seçme dışı sayfalar (geçmiş siparişler vb.) veya engelleyici modal açıkken true
    this.lastActivityAt = this.clock();
    this.lastTickAt = this.clock();

    // Kaydırma yönü izleme
    this.lastScrollY = 0;
    this.lastScrollDirection = 0; // -1 yukarı, +1 aşağı
    this.scrollAccumulatedPx = 0;

    // Açık yemek detay modalı süresi
    this.activeModalCandidate = null;
    this.modalOpenedAt = null;
  }

  setSensitivePage(isSensitive) {
    this.isSensitive = Boolean(isSensitive);
    if (this.isSensitive) {
      this.closeDishModal();
    }
  }

  /**
   * Sipariş geçmişi, profil, sipariş takip gibi yemek seçme dışı sayfalarda veya
   * engelleyici modallar açıkken aktif süreyi ve kararsızlık sinyallerini durdurur.
   */
  setTrackingPaused(paused) {
    const next = Boolean(paused);
    if (next && !this.isTrackingPaused) {
      this.closeDishModal();
    }
    this.isTrackingPaused = next;
    this.lastTickAt = this.clock();
  }

  isPausedOrSensitive() {
    return this.isSensitive || this.isTrackingPaused;
  }

  setVisibility(isVisible, isFocused = this.isWindowFocused) {
    const now = this.clock();
    if (this.isActiveNow(now)) {
      this.#accumulateActiveDelta(now);
    }
    this.isTabVisible = Boolean(isVisible);
    this.isWindowFocused = Boolean(isFocused);
    this.lastTickAt = now;

    if (!this.isTabVisible && this.activeModalCandidate && this.modalOpenedAt !== null) {
      this.modalOpenedAt = null;
    } else if (this.isTabVisible && this.activeModalCandidate && this.modalOpenedAt === null) {
      this.modalOpenedAt = now;
    }
  }

  recordUserActivity() {
    if (this.isPausedOrSensitive() || !this.isTabVisible) return;
    this.lastActivityAt = this.clock();
  }

  isActiveNow(now = this.clock()) {
    if (this.isPausedOrSensitive() || !this.isTabVisible || !this.isWindowFocused) return false;
    return now - this.lastActivityAt <= IDLE_CUTOFF_MS;
  }

  /**
   * Periyodik (örn. 1 sn) aktif süre güncelleyici.
   * Sekme arka plandaysa, pencere odaksızsa, hassas sayfadaysa veya kullanıcı boşta kaldıysa süre ARTMAZ.
   */
  tick() {
    const now = this.clock();
    if (this.isActiveNow(now)) {
      this.#accumulateActiveDelta(now);
    }
    this.lastTickAt = now;
  }

  #accumulateActiveDelta(now) {
    const delta = Math.max(0, Math.min(5000, now - this.lastTickAt));
    if (delta <= 0) return;
    this.state.activeBrowsingMs += delta;

    // Açık yemek detay penceresi varsa aktif kalış süresini ilgili adaya ekle
    if (this.activeModalCandidate && this.modalOpenedAt !== null) {
      this.pool.recordInteraction(
        this.activeModalCandidate,
        { dwellTime: delta },
        now
      );
    }
  }

  recordRestaurantVisit(restaurantId, restaurantName = '') {
    if (this.isPausedOrSensitive() || !restaurantId) return;
    this.recordUserActivity();

    if (this.state.lastRestaurantId && this.state.lastRestaurantId !== restaurantId) {
      this.state.restaurantSwitches += 1;
      if (this.state.visitedRestaurants.includes(restaurantId)) {
        this.state.restaurantRevisits += 1;
      }
    }

    if (!this.state.visitedRestaurants.includes(restaurantId)) {
      this.state.visitedRestaurants.push(restaurantId);
    }
    this.state.lastRestaurantId = restaurantId;
  }

  recordDishView(dish, dwellMs = 0, source = 'odaklanma') {
    if (this.isPausedOrSensitive() || !this.isTabVisible || !dish) return null;
    const now = this.clock();
    this.recordUserActivity();

    const existedBefore = this.pool.map.has(dish.candidateId);
    const saved = this.pool.recordInteraction(
      dish,
      { views: 1, dwellTime: Math.max(0, dwellMs), source },
      now
    );
    if (!saved) return null;

    if (existedBefore) {
      this.state.repeatViews += 1;
    } else if (!this.state.seenDishIds.includes(saved.candidateId)) {
      this.state.seenDishIds.push(saved.candidateId);
    }

    if (saved.category && !this.state.categoriesViewed.includes(saved.category)) {
      this.state.categoriesViewed.push(saved.category);
    }
    return saved;
  }

  recordDishClick(dish, source = 'kart tıklaması') {
    if (this.isPausedOrSensitive() || !this.isTabVisible || !dish) return null;
    const now = this.clock();
    this.recordUserActivity();

    const existedBefore = this.pool.map.has(dish.candidateId);
    const saved = this.pool.recordInteraction(dish, { clicks: 1, views: 1, source }, now);
    if (!saved) return null;

    this.state.totalClicks += 1;
    if (existedBefore) {
      this.state.repeatViews += 1;
    } else if (!this.state.seenDishIds.includes(saved.candidateId)) {
      this.state.seenDishIds.push(saved.candidateId);
    }

    if (saved.category && !this.state.categoriesViewed.includes(saved.category)) {
      this.state.categoriesViewed.push(saved.category);
    }
    return saved;
  }

  openDishModal(dish) {
    if (this.isPausedOrSensitive() || !this.isTabVisible || !dish) return;
    const now = this.clock();
    this.recordDishClick(dish, 'yemek detay penceresi');
    this.activeModalCandidate = dish;
    this.modalOpenedAt = now;
  }

  closeDishModal() {
    this.activeModalCandidate = null;
    this.modalOpenedAt = null;
  }

  recordCartAdd(dish = null) {
    if (this.isPausedOrSensitive() || !this.isTabVisible) return;
    const now = this.clock();
    this.recordUserActivity();
    this.state.cartAdditions += 1;

    if (dish) {
      this.pool.recordInteraction(dish, { addedToCart: true, clicks: 1, source: 'sepete ekleme' }, now);
    }
    if (this.state.lastCartAction === 'remove') {
      this.state.cartChurnEvents += 1;
    }
    this.state.lastCartAction = 'add';
  }

  recordCartRemove(dish = null) {
    if (this.isPausedOrSensitive() || !this.isTabVisible) return;
    const now = this.clock();
    this.recordUserActivity();
    this.state.cartRemovals += 1;

    if (dish) {
      this.pool.recordInteraction(dish, { addedToCart: false, source: 'sepetten çıkarma' }, now);
    }
    if (this.state.lastCartAction === 'add' || this.state.cartAdditions > 0) {
      this.state.cartChurnEvents += 1;
    }
    this.state.lastCartAction = 'remove';
  }

  /**
   * Başka bir sekmeden Chrome Storage'a yazılan adayları ve sayaçları mevcut bellekle birleştirir.
   */
  mergeFromStorage(incoming) {
    if (!incoming || typeof incoming !== 'object') return 0;
    const added = this.pool.mergeExternalCandidates(incoming.candidates || [], this.clock());
    this.state.activeBrowsingMs = Math.max(this.state.activeBrowsingMs, incoming.activeBrowsingMs || 0);
    this.state.totalClicks = Math.max(this.state.totalClicks, incoming.totalClicks || 0);
    this.state.repeatViews = Math.max(this.state.repeatViews, incoming.repeatViews || 0);
    this.state.restaurantSwitches = Math.max(this.state.restaurantSwitches, incoming.restaurantSwitches || 0);
    this.state.restaurantRevisits = Math.max(this.state.restaurantRevisits, incoming.restaurantRevisits || 0);
    this.state.cartAdditions = Math.max(this.state.cartAdditions, incoming.cartAdditions || 0);
    this.state.cartRemovals = Math.max(this.state.cartRemovals, incoming.cartRemovals || 0);
    this.state.cartChurnEvents = Math.max(this.state.cartChurnEvents, incoming.cartChurnEvents || 0);
    this.state.scrollReversals = Math.max(this.state.scrollReversals, incoming.scrollReversals || 0);
    for (const r of incoming.visitedRestaurants || []) {
      if (!this.state.visitedRestaurants.includes(r)) this.state.visitedRestaurants.push(r);
    }
    for (const id of incoming.seenDishIds || []) {
      if (!this.state.seenDishIds.includes(id)) this.state.seenDishIds.push(id);
    }
    return added;
  }

  recordScroll(currentScrollY) {
    if (this.isPausedOrSensitive() || !this.isTabVisible) return;
    this.recordUserActivity();

    const delta = currentScrollY - this.lastScrollY;
    this.lastScrollY = currentScrollY;
    if (Math.abs(delta) < 12) return;

    const dir = delta > 0 ? 1 : -1;
    if (this.lastScrollDirection === 0) {
      this.lastScrollDirection = dir;
      this.scrollAccumulatedPx = Math.abs(delta);
      return;
    }

    if (dir === this.lastScrollDirection) {
      this.scrollAccumulatedPx += Math.abs(delta);
    } else {
      // Anlamlı bir kaydırmadan sonra yön değiştiyse (ileri-geri gezinme)
      if (this.scrollAccumulatedPx >= 240) {
        this.state.scrollReversals += 1;
      }
      this.lastScrollDirection = dir;
      this.scrollAccumulatedPx = Math.abs(delta);
    }
  }

  getMetrics(options = {}) {
    const validCandidates = this.pool.getValidCandidates(options);
    return {
      distinctDishes: validCandidates.length,
      totalCandidatesObserved: this.pool.size(),
      totalClicks: this.state.totalClicks,
      repeatViews: this.state.repeatViews,
      restaurantSwitches: this.state.restaurantSwitches,
      restaurantRevisits: this.state.restaurantRevisits,
      visitedRestaurantsCount: this.state.visitedRestaurants.length,
      categoriesViewed: [...this.state.categoriesViewed],
      cartAdditions: this.state.cartAdditions,
      cartRemovals: this.state.cartRemovals,
      cartChurnEvents: this.state.cartChurnEvents,
      activeBrowsingMs: this.state.activeBrowsingMs,
      scrollReversals: this.state.scrollReversals,
    };
  }

  serialize() {
    return {
      ...this.state,
      candidates: this.pool.serialize(),
    };
  }

  reset() {
    this.pool.clear();
    const now = this.clock();
    this.state = {
      sessionStartedAt: now,
      activeBrowsingMs: 0,
      totalClicks: 0,
      repeatViews: 0,
      restaurantSwitches: 0,
      restaurantRevisits: 0,
      lastRestaurantId: null,
      visitedRestaurants: [],
      categoriesViewed: [],
      cartAdditions: 0,
      cartRemovals: 0,
      cartChurnEvents: 0,
      scrollReversals: 0,
      seenDishIds: [],
      lastCartAction: null,
    };
    this.closeDishModal();
  }
}
