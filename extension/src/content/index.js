/**
 * Şanslı Tabak — Yemeksepeti Content Script Ana Orkestratörü
 *
 * Gerçek Yemeksepeti (https://www.yemeksepeti.com/) üzerinde çalışır:
 * - SPA navigasyonunu izler.
 * - Hassas sayfalarda (ödeme, giriş, adres) takibi tamamen durdurur.
 * - Konum uyarısı / teslimat bölgesi dışı / engelleyici Yemeksepeti modalları açıkken öneri arayüzünü gizler.
 * - Teslimat bölgesi dışındaki restoranların yemeklerini aday havuzunda geçersiz işaretler ve önermez.
 * - DOM'daki tüm ürünleri otomatik eklemez; yalnızca gerçek kullanıcı etkileşimlerini (tıklama,
 *   tekil kart odaklanma süresi, yemek detay penceresi, sepet ekle/çıkar, etkileşimli ürüne geri dönüş) kaydeder.
 * - Sekme arka plandayken aktif süre saymaz.
 */

import {
  ACTIVE_DWELL_TICK_MS,
  CANDIDATE_MAX_AGE_MS,
  DEFAULT_HESITATION_LIMITS,
  STORAGE_KEYS,
} from '../config/defaults.js';
import { MSG } from '../shared/messages.js';
import { StorageManager } from '../storage/storage-manager.js';
import {
  classifyPageType,
  isSensitivePage,
  isFoodBrowsingPage,
  extractRestaurantInfoFromUrl,
} from '../extractors/page-context.js';
import {
  extractMenuDishes,
  extractDishFromCardElement,
  extractOpenDishModal,
  detectBlockingPageModal,
  detectOutOfDeliveryArea,
} from '../extractors/dom-extractor.js';
import { extractPastOrdersFromDom } from '../extractors/past-orders-extractor.js';
import { collectSanitizedDomDiagnostics } from '../extractors/dom-diagnostics.js';
import { SELECTORS } from '../extractors/selectors.js';
import { BehaviorTracker } from '../tracking/behavior-tracker.js';
import { evaluateHesitation } from '../tracking/hesitation-detector.js';
import { createDecisionSnapshot } from '../decision/snapshot.js';
import { decideFromSnapshot } from '../decision/engine.js';
import {
  mergePastOrders,
  buildPreferenceProfile,
} from '../preferences/preference-store.js';
import { createDemoScenario } from '../shared/demo-data.js';
import { SansliTabakWidget } from '../ui/widget.js';
import { navigateToDish, resumePendingGoToDish } from '../ui/go-to-dish.js';
import { observeSpaNavigation } from './navigation.js';

const FOCUSED_HOVER_DWELL_MS = 2500; // Tekil bir yemek kartında bilinçli odaklanma eşiği
const REVISIT_VISIBLE_MIN_MS = 1400; // Daha önce etkileşime girilen yemeğe geri dönüş görünürlüğü

const storage = new StorageManager();

let settings = null;
let tracker = null;
let dismissalState = { dismissedUntil: 0, dismissedAt: 0 };
let pastOrdersStore = { orders: [], updatedAt: null };
let cachedWeather = null;
let lastDecision = null;
let widget = null;
let wasButtonVisible = false;
let currentPageType = 'other';
let currentBlockingModal = { isOpen: false, isOutOfDeliveryArea: false, isLocationWarning: false, reason: null };
let currentRestaurantUndeliverable = false;
let decisionInFlight = false;

// DOM gözlem referansları
let cardElementToDish = new WeakMap();
let revisitVisibilityTimers = new WeakMap();
let outOfViewportIds = new Set();
let intersectionObserver = null;
let domMutationObserver = null;
let lastModalId = null;
let persistCounter = 0;

// Tekil kart odaklanma (pointer dwell) durumu — aynı anda en fazla 1 kart
let hoveredCardEl = null;
let hoveredCardTimer = null;

function sendBgMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false });
        }
      });
    } catch {
      resolve({ ok: false });
    }
  });
}

function persistSessionMerged() {
  if (!settings || settings.demoMode || !tracker) return;
  storage.mergeAndSaveSessionState(tracker.serialize()).catch(() => {});
}

function getActiveContext() {
  const now = Date.now();
  if (settings.demoMode) {
    const demo = createDemoScenario(now);
    return {
      isDemo: true,
      candidates: demo.candidates,
      metrics: demo.behaviorMetrics,
      preferences: demo.preferenceProfile,
      pastOrdersCount: 3,
      weather: settings.weatherEnabled ? demo.weather : null,
      poolDiagnostics: {
        maxCapacity: 80,
        totalStored: demo.candidates.length,
        validCount: demo.candidates.length,
        filteredCount: 0,
        filteredItems: [],
        recentEvents: [],
      },
      now,
    };
  }

  // Süresi dolmuş (2 saatten eski) doğrulanamayan adayları temizle
  tracker.pool.pruneStale(now, CANDIDATE_MAX_AGE_MS);

  const eligibilityOpts = {
    excludeNonMainItems: settings.excludeNonMainItems,
    referenceTimestamp: now,
    maxAgeMs: CANDIDATE_MAX_AGE_MS,
  };

  const validCandidates = tracker.pool.getValidCandidates(eligibilityOpts);
  const preferences = settings.allowPastOrdersAnalysis
    ? buildPreferenceProfile(pastOrdersStore, now)
    : null;

  return {
    isDemo: false,
    candidates: validCandidates,
    metrics: tracker.getMetrics(eligibilityOpts),
    preferences,
    pastOrdersCount: pastOrdersStore?.orders?.length || 0,
    weather: settings.weatherEnabled ? cachedWeather : null,
    poolDiagnostics: tracker.pool.getDiagnostics(eligibilityOpts),
    now,
  };
}

function refreshUiAndEvaluation() {
  if (!settings || !widget || !tracker) return;

  const sensitive = isSensitivePage(window.location.href, document);
  currentPageType = classifyPageType(window.location.href, document);
  const foodBrowsing = isFoodBrowsingPage(currentPageType);
  currentBlockingModal = detectBlockingPageModal(document);

  tracker.setSensitivePage(sensitive);
  tracker.setTrackingPaused(!foodBrowsing || currentBlockingModal.isOpen);

  if (!settings.enabled || sensitive) {
    wasButtonVisible = false;
    widget.update({
      view: 'hidden',
      developerMode: !sensitive && settings.developerMode,
      isDemo: settings.demoMode,
      externalModelEnabled: settings.decisionEngineMode === 'external',
    });
    return;
  }

  const ctx = getActiveContext();
  const hesitation = evaluateHesitation(ctx.metrics, {
    validCandidateCount: ctx.candidates.length,
    threshold: settings.hesitationThreshold,
    weights: settings.hesitationWeights,
    limits: DEFAULT_HESITATION_LIMITS,
    enabled: settings.enabled,
    isSensitivePage: sensitive,
    isFoodBrowsingPage: foodBrowsing,
    isBlockingModalOpen: currentBlockingModal.isOpen,
    blockingModalReason: currentBlockingModal.reason,
    dismissedUntil: dismissalState.dismissedUntil,
    now: ctx.now,
    wasButtonVisible,
  });

  const devData = {
    isDemo: ctx.isDemo,
    hesitation,
    metrics: ctx.metrics,
    candidates: ctx.candidates,
    poolDiagnostics: ctx.poolDiagnostics,
    lastDecision,
    weather: ctx.weather,
    hasPastPreferences: Boolean(ctx.preferences && ctx.preferences.totalOrders > 0),
    pastOrdersCount: ctx.pastOrdersCount,
    settings,
    pageType: currentPageType,
  };

  // Engelleyici modal veya yemek seçme dışı sayfada normal öneri arayüzünü gizle (Geliştirici Paneli güvenli sayfalarda açık kalabilir)
  if (currentBlockingModal.isOpen || !foodBrowsing) {
    widget.update({
      view: 'hidden',
      isDemo: ctx.isDemo,
      developerMode: settings.developerMode,
      externalModelEnabled: settings.decisionEngineMode === 'external',
      devData,
    });
    return;
  }

  wasButtonVisible = hesitation.shouldShowButton;

  let nextView = widget.uiState.view;
  if (nextView !== 'result') {
    nextView = hesitation.shouldShowButton ? 'prompt' : 'hidden';
  }

  widget.update({
    view: nextView,
    isDemo: ctx.isDemo,
    developerMode: settings.developerMode,
    externalModelEnabled: settings.decisionEngineMode === 'external',
    devData,
  });
}

async function handleLuckyClick({ forceFromDev = false } = {}) {
  // Eşzamanlı yinelenen karar / API isteklerini engelle
  if (decisionInFlight) return;

  const ctx = getActiveContext();

  if (!forceFromDev && ctx.candidates.length < DEFAULT_HESITATION_LIMITS.minValidCandidates) {
    widget.update({
      view: 'result',
      winner: null,
      insufficientMessage:
        'Henüz yeterli yemek incelemedin. Doğru bir öneri için birkaç farklı yemeğe daha göz atabilirsin.',
    });
    return;
  }

  decisionInFlight = true;
  widget.update({ loading: true });

  try {
    const snapshot = createDecisionSnapshot({
      timestamp: ctx.now,
      candidates: ctx.candidates,
      behavior: ctx.metrics,
      preferences: ctx.preferences,
      weather: ctx.weather,
      pricePreference: ctx.preferences?.pricePreference || null,
      weights: settings.decisionWeights,
      excludeNonMainItems: settings.excludeNonMainItems,
    });

    let decision;
    if (settings.decisionEngineMode === 'external') {
      const bgRes = await sendBgMessage({
        type: MSG.RUN_EXTERNAL_CLASSIFIER,
        payload: { snapshot },
      });
      if (bgRes?.ok && bgRes.decision) {
        decision = bgRes.decision;
      } else {
        decision = {
          ...decideFromSnapshot(snapshot, { engineLabel: 'local-deterministic (geri dönüş)' }),
          fallbackInfo: {
            triggered: true,
            reason: bgRes?.error || 'BG_UNREACHABLE',
            messageTr: 'Arka plan servisine ulaşılamadı; yerel deterministik karar motoru kullanıldı.',
          },
        };
      }
    } else {
      decision = {
        ...decideFromSnapshot(snapshot, { engineLabel: 'local-deterministic' }),
        fallbackInfo: null,
      };
    }

    lastDecision = decision;

    if (decision.ok && decision.winner) {
      widget.update({
        loading: false,
        view: 'result',
        isDemo: ctx.isDemo,
        winner: decision.winner,
        insufficientMessage: null,
      });
    } else {
      widget.update({
        loading: false,
        view: 'result',
        isDemo: ctx.isDemo,
        winner: null,
        insufficientMessage:
          decision.message ||
          'Şu anda uygun bir yemek adayı bulunamadı. Birkaç yemeğe daha göz atıp tekrar deneyebilirsin.',
      });
    }
  } finally {
    decisionInFlight = false;
    refreshUiAndEvaluation();
  }
}

async function handleDismiss() {
  const now = Date.now();
  const cooldownMs = Math.max(1, Number(settings.cooldownMinutes || 10)) * 60 * 1000;
  dismissalState = {
    dismissedAt: now,
    dismissedUntil: now + cooldownMs,
  };
  wasButtonVisible = false;
  await storage.saveDismissalState(dismissalState);
  widget.update({ view: 'hidden', winner: null, insufficientMessage: null });
  refreshUiAndEvaluation();
}

async function handleGoToDish(winner) {
  await navigateToDish(winner, {
    storage,
    win: window,
    doc: document,
    onNotice: (msg) => widget.showToast(msg),
  });
}

async function handleCopyDiagnostics() {
  const report = collectSanitizedDomDiagnostics(document, window.location.href);
  const text = JSON.stringify(report, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    widget.showToast('Kişisel verisiz DOM tanı çıktısı panoya kopyalandı.');
  } catch {
    console.info('[Şanslı Tabak DOM Tanı]', report);
    widget.showToast('DOM tanı çıktısı tarayıcı konsoluna yazdırıldı.');
  }
}

/**
 * IntersectionObserver YALNIZCA kullanıcının daha önce gerçek etkileşimde bulunduğu
 * (tıkladığı, sepete eklediği veya odaklandığı) bir yemeğe kaydırarak geri dönmesini
 * ("tekrar inceleme") tespit eder. DOM'daki tüm ürünleri otomatik havuza EKLEMEZ.
 */
function setupIntersectionObserver() {
  if (intersectionObserver) intersectionObserver.disconnect();
  if (typeof IntersectionObserver === 'undefined') return;

  intersectionObserver = new IntersectionObserver(
    (entries) => {
      if (
        !settings?.enabled ||
        tracker.isSensitive ||
        !tracker.isTabVisible ||
        currentBlockingModal.isOpen ||
        currentRestaurantUndeliverable
      ) {
        return;
      }

      for (const entry of entries) {
        const el = entry.target;
        const dish = cardElementToDish.get(el);
        if (!dish) continue;

        // Yalnızca aday havuzunda zaten mevcut olan (gerçek etkileşim görmüş) kartları izle
        const alreadyInteracted = tracker.pool.map.has(dish.candidateId);
        if (!alreadyInteracted) continue;

        if (!entry.isIntersecting) {
          outOfViewportIds.add(dish.candidateId);
          const timerId = revisitVisibilityTimers.get(el);
          if (timerId) {
            clearTimeout(timerId);
            revisitVisibilityTimers.delete(el);
          }
        } else if (entry.intersectionRatio >= 0.6 && outOfViewportIds.has(dish.candidateId)) {
          if (!revisitVisibilityTimers.has(el)) {
            const startedAt = Date.now();
            const timerId = window.setTimeout(() => {
              revisitVisibilityTimers.delete(el);
              if (
                tracker.isTabVisible &&
                !tracker.isSensitive &&
                !currentBlockingModal.isOpen &&
                !currentRestaurantUndeliverable &&
                outOfViewportIds.has(dish.candidateId)
              ) {
                outOfViewportIds.delete(dish.candidateId);
                tracker.recordDishView(dish, Date.now() - startedAt);
                refreshUiAndEvaluation();
              }
            }, REVISIT_VISIBLE_MIN_MS);
            revisitVisibilityTimers.set(el, timerId);
          }
        }
      }
    },
    { threshold: [0, 0.6] }
  );
}

function clearHoverTimer() {
  if (hoveredCardTimer) {
    clearTimeout(hoveredCardTimer);
    hoveredCardTimer = null;
  }
  hoveredCardEl = null;
}

function findMenuDishCardFromTarget(target) {
  if (!target || typeof target.closest !== 'function') return null;
  const primarySelector = SELECTORS.restaurantMenu.dishCard.join(',');
  const primary = target.closest(primarySelector);
  if (primary) return primary;

  if (SELECTORS.restaurantMenu.fallbackDishCard.length > 0) {
    const fallback = target.closest(SELECTORS.restaurantMenu.fallbackDishCard.join(','));
    if (fallback) return fallback;
  }
  return null;
}

function scanCurrentPageDom() {
  if (!settings?.enabled) return;
  if (isSensitivePage(window.location.href, document)) {
    tracker.setSensitivePage(true);
    clearHoverTimer();
    return;
  }

  tracker.setSensitivePage(false);
  const pageType = classifyPageType(window.location.href, document);
  currentPageType = pageType;

  // Engelleyici modal ve teslimat bölgesi dışı kontrolü
  currentBlockingModal = detectBlockingPageModal(document);
  const outOfArea = detectOutOfDeliveryArea(document);
  currentRestaurantUndeliverable = outOfArea;

  const restInfo = extractRestaurantInfoFromUrl(window.location.href);
  if (restInfo) {
    if (outOfArea) {
      // Teslimat bölgesi dışındaki restoranın havuzdaki tüm yemeklerini geçersiz işaretle
      tracker.pool.markRestaurantUnavailable(restInfo.restaurantId, 'out_of_delivery_area');
      clearHoverTimer();
    } else {
      tracker.recordRestaurantVisit(restInfo.restaurantId, restInfo.slugName);
    }
  }

  // Menü sayfası yemek kartlarını yalnızca DOM eşlemesi için tara (havuza EKLEMEZ)
  if (pageType === 'restaurant_menu') {
    const dishes = extractMenuDishes(document, window.location.href);
    for (const dish of dishes) {
      if (!dish.element) continue;
      const alreadyMapped = cardElementToDish.has(dish.element);
      cardElementToDish.set(dish.element, dish);
      if (!alreadyMapped && intersectionObserver) {
        intersectionObserver.observe(dish.element);
      }
      // Daha önce havuza girmiş ürün artık tükendi/teslimat dışıysa durumunu güncelle
      if (tracker.pool.map.has(dish.candidateId) && dish.availability !== 'unknown') {
        tracker.pool.markAvailability(dish.candidateId, dish.availability);
      }
    }
  }

  // Açık yemek detay modalını kontrol et (konum/uyarı modalları kesinlikle dışlanır)
  if (!currentBlockingModal.isOpen && !outOfArea) {
    const modalDish = extractOpenDishModal(document, window.location.href);
    if (modalDish) {
      if (lastModalId !== modalDish.candidateId) {
        lastModalId = modalDish.candidateId;
        tracker.openDishModal(modalDish);
        persistSessionMerged();
        refreshUiAndEvaluation();
      }
    } else if (lastModalId !== null) {
      lastModalId = null;
      tracker.closeDishModal();
    }
  } else if (lastModalId !== null) {
    lastModalId = null;
    tracker.closeDishModal();
  }

  // Geçmiş siparişler sayfası (yalnızca kullanıcı açıkça izin verdiyse)
  if (pageType === 'past_orders' && settings.allowPastOrdersAnalysis) {
    const extracted = extractPastOrdersFromDom(document, window.location.origin);
    if (extracted.length > 0) {
      const merged = mergePastOrders(pastOrdersStore, extracted, Date.now());
      if (merged.addedCount > 0) {
        pastOrdersStore = { orders: merged.orders, updatedAt: merged.updatedAt };
        storage.savePastOrders(pastOrdersStore).catch(() => {});
      }
    }
  }

  refreshUiAndEvaluation();
}

function attachInteractionListeners() {
  // 1) Tıklama delegasyonu: Kart içi sepet butonları, gerçek sepet paneli, modal ve yemek kartı tıklamaları
  document.addEventListener(
    'click',
    (e) => {
      if (!settings?.enabled || tracker.isSensitive) return;
      const target = e.target;
      if (!target || target.closest?.('#sansli-tabak-root')) return;

      // Engelleyici modal durumunu tıklama anında taze değerlendir (eski önbellek tıklamayı bloklamasın)
      const liveBlocking = detectBlockingPageModal(document);
      currentBlockingModal = liveBlocking;
      const foodBrowsing = isFoodBrowsingPage(classifyPageType(window.location.href, document));
      tracker.setTrackingPaused(!foodBrowsing || liveBlocking.isOpen);

      const dishCard = findMenuDishCardFromTarget(target);

      if (liveBlocking.isOpen) {
        if (dishCard) {
          tracker.pool.recordEvent('rejected', {
            reason: `Tıklama reddedildi: ${liveBlocking.reason}`,
          });
          refreshUiAndEvaluation();
        }
        return;
      }

      if (!foodBrowsing) {
        return;
      }

      tracker.recordUserActivity();

      // A) Canlı doğrulanan yemek kartı: WeakMap'te yoksa React yeniden çizimine karşı anında DOM'dan çıkar
      if (dishCard) {
        let dish = cardElementToDish.get(dishCard);
        if (!dish) {
          dish = extractDishFromCardElement(dishCard, document, window.location.href);
          if (dish) {
            cardElementToDish.set(dishCard, dish);
            if (intersectionObserver) {
              intersectionObserver.observe(dishCard);
            }
          }
        }

        if (!dish) {
          tracker.pool.recordEvent('rejected', {
            reason: 'Yemek kartı DOM verisi çıkarılamadı (ad veya restoran bilgisi eksik)',
          });
          refreshUiAndEvaluation();
          return;
        }

        if (currentRestaurantUndeliverable || dish.availability === 'out_of_delivery_area') {
          tracker.pool.recordEvent('rejected', {
            candidateId: dish.candidateId,
            name: dish.name,
            restaurantName: dish.restaurantName,
            reason: 'Restoran teslimat bölgesi dışında',
          });
          refreshUiAndEvaluation();
          return;
        }

        const isCardRemove = Boolean(target.closest?.(SELECTORS.restaurantMenu.quantityRemoveButton));
        if (isCardRemove) {
          tracker.recordCartRemove(dish);
          persistSessionMerged();
          refreshUiAndEvaluation();
          return;
        }

        const isCardAdd = Boolean(
          target.closest?.(SELECTORS.restaurantMenu.dishAddToCartButton.join(',')) ||
            target.closest?.(SELECTORS.restaurantMenu.quantityCollapsedButton)
        );
        if (isCardAdd) {
          tracker.recordCartAdd(dish);
          persistSessionMerged();
          refreshUiAndEvaluation();
          return;
        }

        // Kartın kendisine veya overlay butonuna tıklama -> gerçek kullanıcı ilgisi
        tracker.recordDishClick(dish, 'kart tıklaması');
        persistSessionMerged();
        refreshUiAndEvaluation();
        return;
      }

      // B) Gerçek sepet paneli (yemek kartlarının DIŞINDA olmalıdır)
      const cartContainer = target.closest?.(SELECTORS.cart.container.join(','));
      if (cartContainer && !cartContainer.closest?.('[data-testid="menu-product"]')) {
        const isRemove = Boolean(target.closest?.(SELECTORS.cart.decreaseOrRemoveButton.join(',')));
        const isAdd = Boolean(target.closest?.(SELECTORS.cart.increaseButton.join(',')));
        if (isRemove) {
          tracker.recordCartRemove();
          persistSessionMerged();
          refreshUiAndEvaluation();
          return;
        }
        if (isAdd) {
          tracker.recordCartAdd();
          persistSessionMerged();
          refreshUiAndEvaluation();
          return;
        }
      }

      // C) Gerçek yemek detay modalı içi "Sepete Ekle" butonu
      const modalAddBtn = target.closest?.(SELECTORS.dishModal.addToCartButton.join(','));
      if (modalAddBtn && !currentRestaurantUndeliverable) {
        const modalDish = extractOpenDishModal(document, window.location.href);
        if (modalDish) {
          tracker.recordCartAdd(modalDish);
          persistSessionMerged();
          refreshUiAndEvaluation();
        }
      }
    },
    { capture: true, passive: true }
  );

  // 2) Tekil yemek kartı odaklanma süresi (aynı anda en fazla 1 kart; toplu DOM eklemesi yapmaz)
  document.addEventListener(
    'pointerover',
    (e) => {
      if (
        !settings?.enabled ||
        tracker.isSensitive ||
        !tracker.isTabVisible ||
        currentBlockingModal.isOpen ||
        currentRestaurantUndeliverable
      ) {
        return;
      }
      const dishCard = findMenuDishCardFromTarget(e.target);
      if (!dishCard || dishCard === hoveredCardEl) return;

      clearHoverTimer();
      const dish = cardElementToDish.get(dishCard);
      if (!dish || dish.availability === 'out_of_delivery_area' || dish.availability === 'closed') {
        return;
      }

      hoveredCardEl = dishCard;
      const startedAt = Date.now();
      hoveredCardTimer = window.setTimeout(() => {
        if (
          hoveredCardEl === dishCard &&
          tracker.isTabVisible &&
          !tracker.isSensitive &&
          !currentBlockingModal.isOpen &&
          !currentRestaurantUndeliverable
        ) {
          tracker.recordDishView(dish, Date.now() - startedAt);
          refreshUiAndEvaluation();
        }
        hoveredCardTimer = null;
      }, FOCUSED_HOVER_DWELL_MS);
    },
    { passive: true }
  );

  document.addEventListener(
    'pointerout',
    (e) => {
      if (!hoveredCardEl) return;
      const related = e.relatedTarget;
      if (!related || !hoveredCardEl.contains(related)) {
        clearHoverTimer();
      }
    },
    { passive: true }
  );

  // 3) Kaydırma yön değişimi (throttled)
  let scrollRaf = null;
  window.addEventListener(
    'scroll',
    () => {
      if (!settings?.enabled || tracker.isSensitive || currentBlockingModal.isOpen || scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null;
        tracker.recordScroll(window.scrollY || document.documentElement.scrollTop || 0);
      });
    },
    { passive: true }
  );

  // 4) Sekme görünürlüğü ve odak (arka planda aktif süre sayılmaz)
  document.addEventListener('visibilitychange', () => {
    const visible = document.visibilityState === 'visible';
    if (!visible) clearHoverTimer();
    tracker.setVisibility(visible, document.hasFocus());
  });
  window.addEventListener('focus', () => {
    tracker.setVisibility(document.visibilityState === 'visible', true);
  });
  window.addEventListener('blur', () => {
    clearHoverTimer();
    tracker.setVisibility(document.visibilityState === 'visible', false);
  });
}

async function init() {
  const [loadedSettings, savedSession, savedDismissal, savedPastOrders] = await Promise.all([
    storage.getSettings(),
    storage.getSessionState(),
    storage.getDismissalState(),
    storage.getPastOrders(),
  ]);

  settings = loadedSettings;
  dismissalState = savedDismissal;
  pastOrdersStore = savedPastOrders;
  tracker = new BehaviorTracker(savedSession);
  tracker.setVisibility(document.visibilityState === 'visible', document.hasFocus());

  // Hava durumunu arka plandan bloke etmeden al
  sendBgMessage({ type: MSG.GET_WEATHER }).then((res) => {
    if (res?.ok && res.weather) {
      cachedWeather = res.weather;
      refreshUiAndEvaluation();
    }
  });

  widget = new SansliTabakWidget({
    onLuckyClick: handleLuckyClick,
    onDismiss: handleDismiss,
    onGoToDish: handleGoToDish,
    onCopyDiagnostics: handleCopyDiagnostics,
    onOpenOptions: () => sendBgMessage({ type: MSG.OPEN_OPTIONS }),
  });
  widget.mount(document);

  setupIntersectionObserver();
  attachInteractionListeners();
  scanCurrentPageDom();

  resumePendingGoToDish({
    storage,
    win: window,
    doc: document,
    onNotice: (msg) => widget.showToast(msg),
  });

  let mutationTimer = null;
  domMutationObserver = new MutationObserver(() => {
    if (mutationTimer) return;
    mutationTimer = window.setTimeout(() => {
      mutationTimer = null;
      scanCurrentPageDom();
    }, 350);
  });
  domMutationObserver.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
  });

  observeSpaNavigation(() => {
    persistSessionMerged();
    cardElementToDish = new WeakMap();
    outOfViewportIds = new Set();
    clearHoverTimer();
    setupIntersectionObserver();
    lastModalId = null;
    tracker.closeDishModal();
    setTimeout(() => {
      scanCurrentPageDom();
      resumePendingGoToDish({
        storage,
        win: window,
        doc: document,
        onNotice: (msg) => widget.showToast(msg),
      });
    }, 400);
  });

  // Sayfadan ayrılırken bekleyen adayları kaybetmeden kaydet
  window.addEventListener('pagehide', () => {
    persistSessionMerged();
  });

  // Başka bir Yemeksepeti sekmesinde yeni aday eklendiyse mevcut sekmeyle anında birleştir
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !tracker || settings?.demoMode) return;
      const sessionChange = changes[STORAGE_KEYS.SESSION_STATE];
      if (sessionChange?.newValue) {
        const added = tracker.mergeFromStorage(sessionChange.newValue);
        if (added > 0) {
          refreshUiAndEvaluation();
        }
      }
    });
  }

  window.setInterval(() => {
    if (!settings?.enabled) return;
    if (!currentBlockingModal.isOpen && isFoodBrowsingPage(currentPageType)) {
      tracker.tick();
    }
    persistCounter += 1;
    if (persistCounter >= 5) {
      persistCounter = 0;
      persistSessionMerged();
      refreshUiAndEvaluation();
    } else if (widget?.uiState?.devPanelOpen) {
      // Geliştirici paneli açıkken aktif süre ve kararsızlık skorunun tutarlılığını her saniye senkronize tut
      refreshUiAndEvaluation();
    }
  }, ACTIVE_DWELL_TICK_MS);

  chrome.runtime.onMessage.addListener((message) => {
    if (!message?.type) return;
    if (message.type === MSG.SETTINGS_UPDATED && message.settings) {
      settings = message.settings;
      if (message.weather !== undefined) {
        cachedWeather = message.weather;
        refreshUiAndEvaluation();
      } else {
        sendBgMessage({ type: MSG.GET_WEATHER }).then((res) => {
          cachedWeather = res?.weather || null;
          refreshUiAndEvaluation();
        });
      }
      refreshUiAndEvaluation();
    } else if (message.type === MSG.DATA_CLEARED) {
      tracker.reset();
      pastOrdersStore = { orders: [], updatedAt: null };
      dismissalState = { dismissedUntil: 0, dismissedAt: 0 };
      cachedWeather = null;
      lastDecision = null;
      wasButtonVisible = false;
      widget.update({ view: 'hidden', winner: null, insufficientMessage: null });
      refreshUiAndEvaluation();
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
