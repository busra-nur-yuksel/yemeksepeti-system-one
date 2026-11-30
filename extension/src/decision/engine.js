/**
 * Jev / System One Yerel Deterministik Karar Motoru
 *
 * Temel garantiler:
 * - Chrome API'lerinden ve DOM/arayüz kodundan tamamen bağımsızdır.
 * - Rastgele sayı üretmez (Math.random yok).
 * - Doğrudan sistem saati okumaz (zaman bilgisi yalnızca snapshot'tan gelir).
 * - Aday havuzunun dışına kesinlikle çıkamaz; yeni yemek veya serbest metin üretmez.
 * - Her adaya 0-1 arası sayısal "uygunluk puanı" (kalibre edilmiş olasılık değildir) atar.
 * - Eksik faktörlerde kalan ağırlıkları otomatik olarak toplam 1.0 olacak şekilde yeniden normalize eder.
 * - Eşit puan durumunda 4 kademeli deterministik eşitlik bozma uygular ve hangi kuralın
 *   belirleyici olduğunu şeffaf biçimde raporlar (`tieBreakInfo`):
 *   1. Toplam uygunluk puanı (azalan)
 *   2. Mevcut oturum ilgisi (azalan)
 *   3. Son inceleme zamanı (azalan)
 *   4. Benzersiz aday kimliği (artan)
 */

import { isCandidateEligible } from '../tracking/candidate-pool.js';
import {
  scoreSessionInterest,
  scorePastPreference,
  scoreWeatherFit,
  scoreTimeOfDayFit,
  scorePriceFit,
  evaluatePricePreferenceStatus,
} from './factors.js';
import { buildExplanation } from './explanation.js';
import { DEFAULT_DECISION_WEIGHTS, CANDIDATE_MAX_AGE_MS } from '../config/defaults.js';

const FACTOR_KEYS = [
  'sessionInterest',
  'pastPreference',
  'weatherFit',
  'timeOfDayFit',
  'priceFit',
];

function nowHighRes() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Verilen aktif faktör kümesine göre ağırlıkları toplam 1.0 olacak şekilde normalize eder.
 */
export function normalizeActiveWeights(baseWeights, availableFlags) {
  const merged = { ...DEFAULT_DECISION_WEIGHTS, ...(baseWeights || {}) };
  let activeSum = 0;
  for (const key of FACTOR_KEYS) {
    if (availableFlags[key]) {
      activeSum += Math.max(0, Number(merged[key]) || 0);
    }
  }

  const effective = {};
  if (activeSum <= 0) {
    const availableKeys = FACTOR_KEYS.filter((k) => availableFlags[k]);
    const equalW = availableKeys.length > 0 ? 1 / availableKeys.length : 0;
    for (const key of FACTOR_KEYS) {
      effective[key] = availableFlags[key] ? equalW : 0;
    }
    return effective;
  }

  for (const key of FACTOR_KEYS) {
    effective[key] = availableFlags[key]
      ? Math.max(0, Number(merged[key]) || 0) / activeSum
      : 0;
  }
  return effective;
}

/**
 * 4 kademeli deterministik karşılaştırıcı (4 ondalık hassasiyetle tutarlı).
 */
export function compareScoredCandidates(a, b) {
  const scoreDiff = Math.round(b.totalScore * 1e4) - Math.round(a.totalScore * 1e4);
  if (scoreDiff !== 0) return scoreDiff;

  const interestDiff =
    Math.round((b.factorScores.sessionInterest || 0) * 1e4) -
    Math.round((a.factorScores.sessionInterest || 0) * 1e4);
  if (interestDiff !== 0) return interestDiff;

  const lastViewedDiff = (b.candidate.lastViewedAt || 0) - (a.candidate.lastViewedAt || 0);
  if (lastViewedDiff !== 0) return lastViewedDiff;

  return String(a.candidate.candidateId).localeCompare(String(b.candidate.candidateId));
}

/**
 * Sıralanmış adaylar arasında en üst puanda eşitlik olup olmadığını ve
 * kazananı hangi deterministik kuralın ayırdığını belirler.
 */
export function analyzeTieBreak(scoredList) {
  if (!Array.isArray(scoredList) || scoredList.length === 0) {
    return {
      hadTie: false,
      tiedCount: 0,
      tiedScore: null,
      rule: 'none',
      ruleLabelTr: '—',
    };
  }

  const top = scoredList[0];
  const topScoreKey = Math.round(top.totalScore * 1e4);
  const topTied = scoredList.filter((item) => Math.round(item.totalScore * 1e4) === topScoreKey);

  if (topTied.length <= 1) {
    const second = scoredList[1];
    const marginNote = second
      ? ` (${top.totalScore.toFixed(4)} > ${second.totalScore.toFixed(4)})`
      : '';
    return {
      hadTie: false,
      tiedCount: 1,
      tiedScore: top.totalScore,
      rule: 'unique_top_score',
      ruleLabelTr: `En yüksek uygunluk puanı — eşitlik yok${marginNote}`,
    };
  }

  const second = scoredList[1];
  const interestDiff =
    Math.round((top.factorScores.sessionInterest || 0) * 1e4) -
    Math.round((second.factorScores.sessionInterest || 0) * 1e4);
  if (interestDiff !== 0) {
    return {
      hadTie: true,
      tiedCount: topTied.length,
      tiedScore: top.totalScore,
      rule: 'session_interest',
      ruleLabelTr: `Eşitlik bozma (${topTied.length} aday · ${top.totalScore.toFixed(4)}): Mevcut oturum ilgisi (${(top.factorScores.sessionInterest || 0).toFixed(4)} > ${(second.factorScores.sessionInterest || 0).toFixed(4)})`,
    };
  }

  const lastViewedDiff = (top.candidate.lastViewedAt || 0) - (second.candidate.lastViewedAt || 0);
  if (lastViewedDiff !== 0) {
    return {
      hadTie: true,
      tiedCount: topTied.length,
      tiedScore: top.totalScore,
      rule: 'last_viewed_at',
      ruleLabelTr: `Eşitlik bozma (${topTied.length} aday · ${top.totalScore.toFixed(4)}): En son inceleme zamanı`,
    };
  }

  return {
    hadTie: true,
    tiedCount: topTied.length,
    tiedScore: top.totalScore,
    rule: 'candidate_id',
    ruleLabelTr: `Eşitlik bozma (${topTied.length} aday · ${top.totalScore.toFixed(4)}): Deterministik aday kimliği sırası`,
  };
}

/**
 * Dondurulmuş DecisionSnapshot üzerinden tek kazanan adayı seçer.
 */
export function decideFromSnapshot(snapshot, options = {}) {
  const t0 = nowHighRes();
  const {
    externalScoresMap = null,
    engineLabel = 'local-deterministic',
    enforceFreshness = false,
    maxCandidateAgeMs = CANDIDATE_MAX_AGE_MS,
  } = options;

  if (!snapshot || !Array.isArray(snapshot.candidates)) {
    return {
      ok: false,
      reason: 'INVALID_SNAPSHOT',
      message: 'Karar için geçerli bir anlık görüntü bulunamadı.',
      winner: null,
      rankedCandidates: [],
      tieBreakInfo: null,
      factorStatus: null,
      decisionMs: Math.round((nowHighRes() - t0) * 1000) / 1000,
      engineUsed: engineLabel,
    };
  }

  const validCandidates = snapshot.candidates.filter((c) =>
    isCandidateEligible(c, {
      excludeNonMainItems: snapshot.excludeNonMainItems ?? true,
      referenceTimestamp: enforceFreshness ? snapshot.timestamp : null,
      maxAgeMs: maxCandidateAgeMs,
    })
  );

  if (validCandidates.length === 0) {
    return {
      ok: false,
      reason: 'NO_VALID_CANDIDATES',
      message: 'Henüz öneri oluşturmak için yeterli yemek incelemedin. Birkaç yemeğe daha göz at.',
      winner: null,
      rankedCandidates: [],
      tieBreakInfo: null,
      factorStatus: null,
      decisionMs: Math.round((nowHighRes() - t0) * 1000) / 1000,
      engineUsed: engineLabel,
    };
  }

  const priceStatus = evaluatePricePreferenceStatus(snapshot.pricePreference);
  const usedExternalModel = Boolean(externalScoresMap);
  const scoredList = [];

  for (const candidate of validCandidates) {
    const rawFactors = {
      sessionInterest: scoreSessionInterest(candidate, validCandidates, snapshot.timestamp),
      pastPreference: scorePastPreference(candidate, snapshot.preferences),
      weatherFit: scoreWeatherFit(candidate, snapshot.weather),
      timeOfDayFit: scoreTimeOfDayFit(candidate, snapshot.timeOfDay),
      priceFit: scorePriceFit(candidate, snapshot.pricePreference),
    };

    const availableFlags = {};
    for (const key of FACTOR_KEYS) {
      availableFlags[key] = rawFactors[key] !== null && Number.isFinite(rawFactors[key]);
    }

    const effectiveWeights = normalizeActiveWeights(snapshot.weights, availableFlags);

    let localScore = 0;
    for (const key of FACTOR_KEYS) {
      if (availableFlags[key]) {
        localScore += rawFactors[key] * effectiveWeights[key];
      }
    }
    localScore = Math.round(localScore * 10000) / 10000;

    let finalScore = localScore;
    let externalScore = null;

    if (externalScoresMap && Object.prototype.hasOwnProperty.call(externalScoresMap, candidate.candidateId)) {
      externalScore = externalScoresMap[candidate.candidateId];
      finalScore = Math.round(externalScore * 10000) / 10000;
    }

    scoredList.push({
      candidate,
      totalScore: finalScore,
      localScore,
      externalScore,
      factorScores: rawFactors,
      effectiveWeights,
      activeFactors: FACTOR_KEYS.filter((k) => availableFlags[k]),
    });
  }

  scoredList.sort(compareScoredCandidates);
  const top = scoredList[0];

  // Sınır garantisi: Kazanan kesinlikle dondurulmuş geçerli aday havuzunda yer almalıdır
  const inPool = validCandidates.some((c) => c.candidateId === top.candidate.candidateId);
  if (!inPool) {
    throw new Error('KRİTİK İHLAL: Seçilen aday mevcut havuzun dışında.');
  }

  const tieBreakInfo = analyzeTieBreak(scoredList);
  const explanation = buildExplanation(top, snapshot, {
    usedExternalModel,
    tieBreakInfo,
  });

  const factorStatus = {
    priceFit: priceStatus,
    pastPreference: {
      active: Boolean(snapshot.preferences?.totalOrders > 0),
      reasonTr:
        snapshot.preferences?.totalOrders > 0
          ? `Aktif: ${snapshot.preferences.totalOrders} geçmiş sipariş özeti kullanılıyor.`
          : 'Pasif: Geçmiş sipariş verisi yok (ağırlık diğer faktörlere dağıtıldı).',
    },
    weatherFit: {
      active: Boolean(snapshot.weather && Number.isFinite(snapshot.weather.temperatureC)),
      reasonTr: snapshot.weather
        ? `Aktif: ${snapshot.weather.cityLabel || 'Seçili şehir'} (${snapshot.weather.temperatureC}°C)`
        : 'Pasif: Hava durumu verisi yok (ağırlık diğer faktörlere dağıtıldı).',
    },
  };

  const decisionMs = Math.round((nowHighRes() - t0) * 1000) / 1000;

  return {
    ok: true,
    reason: 'SELECTED',
    winner: {
      ...top.candidate,
      suitabilityScore: top.totalScore,
      localScore: top.localScore,
      externalScore: top.externalScore,
      factorScores: top.factorScores,
      effectiveWeights: top.effectiveWeights,
      explanation,
      explanationSource: usedExternalModel ? 'external-score-template' : 'local-factor-template',
    },
    rankedCandidates: scoredList,
    poolSize: validCandidates.length,
    snapshotHash: snapshot.snapshotHash,
    tieBreakInfo,
    factorStatus,
    decisionMs,
    engineUsed: usedExternalModel ? engineLabel : 'local-deterministic',
    timestamp: snapshot.timestamp,
  };
}
