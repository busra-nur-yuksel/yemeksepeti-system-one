/**
 * Kararsızlık Tespit Mekanizması (0-100 Davranışsal Tahmin Skoru)
 *
 * NOT:
 * - Bu skor kesin bir psikolojik teşhis değildir; kullanıcının yemek seçme sayfalarındaki
 *   gezinme örüntülerinden elde edilen davranışsal bir kararsızlık tahminidir.
 * - Skor ve tüm sinyal detayları AYNI hesaplama anlık görüntüsünden üretilir; aktif ve
 *   eşik altı sinyal katkılarının toplamı her zaman gösterilen kararsızlık skoruyla tutarlıdır.
 * - Tek başına sayfada uzun süre kalmak kararsızlık olarak kabul edilmez.
 */

import {
  DEFAULT_HESITATION_WEIGHTS,
  DEFAULT_HESITATION_LIMITS,
  HYSTERESIS_DROP_BUFFER,
} from '../config/defaults.js';

function clamp01(val) {
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (val >= 1) return 1;
  return val;
}

export const SIGNAL_LABELS_TR = Object.freeze({
  distinctDishes: 'Çok sayıda farklı yemek inceleme',
  repeatViews: 'Aynı yemeklere tekrar bakma',
  restaurantSwitches: 'Restoranlar arasında geçiş yapma',
  activeDuration: 'Siparişe geçmeden aktif gezinme süresi',
  cartChurn: 'Sepete ürün ekleyip çıkarma',
  scrollReversals: 'Tekrarlanan ileri-geri kaydırma',
});

/**
 * Verilen davranış metrikleri için 0-100 kararsızlık skoru ve buton görünürlüğü hesaplar.
 * Tamamen saf (pure) ve deterministiktir.
 */
export function evaluateHesitation(metrics, context = {}) {
  const {
    validCandidateCount = 0,
    threshold = 55,
    weights = DEFAULT_HESITATION_WEIGHTS,
    limits = DEFAULT_HESITATION_LIMITS,
    enabled = true,
    isSensitivePage = false,
    isFoodBrowsingPage = true,
    isBlockingModalOpen = false,
    blockingModalReason = null,
    dismissedUntil = 0,
    now = 0,
    wasButtonVisible = false,
  } = context;

  const mergedWeights = { ...DEFAULT_HESITATION_WEIGHTS, ...weights };
  const weightSum =
    Object.values(mergedWeights).reduce((acc, w) => acc + Math.max(0, Number(w) || 0), 0) || 1;

  const normalizedSignals = {
    distinctDishes: clamp01((metrics.distinctDishes || 0) / limits.distinctDishesTarget),
    repeatViews: clamp01((metrics.repeatViews || 0) / limits.repeatViewsTarget),
    restaurantSwitches: clamp01((metrics.restaurantSwitches || 0) / limits.restaurantSwitchesTarget),
    activeDuration: clamp01((metrics.activeBrowsingMs || 0) / limits.activeDurationMsTarget),
    cartChurn: clamp01((metrics.cartChurnEvents || 0) / limits.cartChurnTarget),
    scrollReversals: clamp01((metrics.scrollReversals || 0) / limits.scrollReversalsTarget),
  };

  let exactTotalFromRounded = 0;
  let activeSignalsSum = 0;
  let minorSignalsSum = 0;
  const contributions = {};
  const allSignals = [];
  const activeSignals = [];
  const minorSignals = [];

  for (const [key, val] of Object.entries(normalizedSignals)) {
    const normWeight = Math.max(0, Number(mergedWeights[key]) || 0) / weightSum;
    const pts = Math.round(val * normWeight * 100 * 10) / 10;
    contributions[key] = pts;
    exactTotalFromRounded += pts;

    const isActive = val >= limits.signalActivationFloor;
    const entry = {
      key,
      label: SIGNAL_LABELS_TR[key] || key,
      intensity: Math.round(val * 100) / 100,
      points: pts,
      isActive,
    };
    allSignals.push(entry);

    if (isActive) {
      activeSignals.push(entry);
      activeSignalsSum += pts;
    } else if (pts > 0) {
      minorSignals.push(entry);
      minorSignalsSum += pts;
    }
  }

  activeSignalsSum = Math.round(activeSignalsSum * 10) / 10;
  minorSignalsSum = Math.round(minorSignalsSum * 10) / 10;
  const rawScore = Math.round(exactTotalFromRounded * 10) / 10;
  const score = Math.min(100, Math.max(0, Math.round(rawScore)));

  const inCooldown = dismissedUntil > 0 && now < dismissedUntil;
  const hasMinSignals = activeSignals.length >= limits.minActiveSignals;
  const hasMinCandidates = validCandidateCount >= limits.minValidCandidates;

  // Hysteresis: Buton bir kez göründüyse küçük dalgalanmalarda sürekli açılıp kapanmaz
  const effectiveThreshold = wasButtonVisible
    ? Math.max(0, threshold - HYSTERESIS_DROP_BUFFER)
    : threshold;

  const thresholdMet = score >= effectiveThreshold;

  const shouldShowButton =
    Boolean(enabled) &&
    !isSensitivePage &&
    Boolean(isFoodBrowsingPage) &&
    !isBlockingModalOpen &&
    !inCooldown &&
    hasMinSignals &&
    hasMinCandidates &&
    thresholdMet;

  let blockReason = null;
  if (!enabled) blockReason = 'Eklenti devre dışı';
  else if (isSensitivePage) blockReason = 'Hassas sayfa (ödeme/giriş/adres/profil)';
  else if (!isFoodBrowsingPage) blockReason = 'Yemek seçme sayfası dışında öneri gösterilmez';
  else if (isBlockingModalOpen) blockReason = blockingModalReason || 'Engelleyici pencere açık';
  else if (inCooldown) blockReason = 'Kapatma sonrası bekleme süresi aktif';
  else if (!hasMinCandidates) blockReason = `Yetersiz geçerli aday (${validCandidateCount}/${limits.minValidCandidates})`;
  else if (!hasMinSignals) blockReason = `En az ${limits.minActiveSignals} farklı davranış sinyali gerekli (${activeSignals.length})`;
  else if (!thresholdMet) blockReason = `Kararsızlık skoru eşiğin altında (${score}/${threshold})`;

  return {
    score,
    rawScore,
    activeSignalsSum,
    minorSignalsSum,
    threshold,
    effectiveThreshold,
    shouldShowButton,
    blockReason,
    inCooldown,
    cooldownRemainingMs: inCooldown ? Math.max(0, dismissedUntil - now) : 0,
    hasMinSignals,
    hasMinCandidates,
    allSignals,
    activeSignals,
    minorSignals,
    normalizedSignals,
    contributions,
  };
}
