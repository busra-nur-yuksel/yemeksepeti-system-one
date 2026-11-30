/**
 * Harici Yapay Zekâ Sınıflandırma Adaptörü (Groq / Google AI Studio Yerel Proxy İstemcisi)
 *
 * ÖNEMLİ AKADEMİK AYRIM:
 * - Bu adaptör doğrudan eğitilmiş bir Jev modeli değildir; Jev / System One yaklaşımını taklit eden
 *   sınırlı aday havuzu puanlama mekanizmasıdır.
 * - Yalnızca anonimleştirilmiş aday özelliklerini ve bağlamsal faktörleri gönderir (PII, yemek adı,
 *   restoran URL'si ve oturum verisi GÖNDERİLMEZ).
 * - API anahtarı eklentide bulunmaz; yalnızca localhost (`127.0.0.1`) proxy sunucusu üzerinden çalışır.
 * - Aynı snapshotHash için doğrulanmış sonuçları önbelleğe alır.
 * - Hata, zaman aşımı, kota/hız sınırı aşımı (429) veya şema ihlali durumunda yerel deterministik
 *   karar motoruna otomatik geri döner.
 * - Nihai tek aday seçimini her koşulda merkezi karar motoru (`decideFromSnapshot`) yapar.
 */

import { decideFromSnapshot } from '../decision/engine.js';
import { scorePastPreference } from '../decision/factors.js';
import { isCandidateEligible } from '../tracking/candidate-pool.js';
import { validateClassifierResponse } from './validator.js';
import { inferDishTags } from '../shared/normalize.js';

const verifiedScoreCache = new Map();
const inFlightByHash = new Map();

export function clearClassifierCache() {
  verifiedScoreCache.clear();
  inFlightByHash.clear();
}

function buildFallbackDetails(rawErrorCode, timeoutMs) {
  const detail = String(rawErrorCode || 'UNKNOWN_ERROR');

  if (detail === 'TIMEOUT' || detail.startsWith('GROQ_TIMEOUT') || detail.startsWith('GEMINI_TIMEOUT')) {
    return {
      reason: 'TIMEOUT',
      summaryTr: `Harici model ${timeoutMs} ms içinde yanıt vermedi; yerel deterministik motor kullanıldı.`,
      technicalDetail: detail,
    };
  }
  if (/TRUNCATED_LENGTH/i.test(detail)) {
    return {
      reason: 'TRUNCATED_LENGTH',
      summaryTr: 'Model yanıtı uzunluk sınırında kesildiği için yerel deterministik motor kullanıldı.',
      technicalDetail: detail,
    };
  }
  if (/RATE_LIMIT|QUOTA|HTTP_429/i.test(detail)) {
    return {
      reason: 'GROQ_RATE_LIMIT_OR_QUOTA',
      summaryTr: 'Harici model kota/hız sınırına ulaştığı için yerel deterministik motor kullanıldı.',
      technicalDetail: detail,
    };
  }
  if (/MISSING_.*API_KEY|AUTH_ERROR/i.test(detail)) {
    return {
      reason: 'AUTH_ERROR',
      summaryTr: 'Yerel proxy API anahtarı doğrulanamadığı için yerel deterministik motor kullanıldı.',
      technicalDetail: detail,
    };
  }
  if (/MISSING_CANDIDATES/i.test(detail)) {
    const match = detail.match(/MISSING_CANDIDATES:(.+)$/i);
    const missingCount = match ? match[1].split(',').filter(Boolean).length : 0;
    return {
      reason: 'MISSING_CANDIDATES',
      summaryTr:
        missingCount > 0
          ? `Model ${missingCount} adayı eksik bıraktığı için yerel deterministik motor kullanıldı.`
          : 'Model tüm adayları puanlamadığı için yerel deterministik motor kullanıldı.',
      technicalDetail: detail,
    };
  }
  if (/OUT_OF_POOL_CANDIDATE|DUPLICATE_CANDIDATE|SCORE_OUT_OF_RANGE|VALIDATION_FAILED|SCHEMA_VIOLATION|INVALID_JSON/i.test(detail)) {
    return {
      reason: detail.includes('OUT_OF_POOL_CANDIDATE')
        ? 'OUT_OF_POOL_CANDIDATE'
        : 'SCHEMA_VALIDATION_FAILED',
      summaryTr: 'Model çıktısı aday havuzu doğrulamasından geçemediği için yerel deterministik motor kullanıldı.',
      technicalDetail: detail,
    };
  }
  if (/NON_LOCALHOST_PROXY_BLOCKED/i.test(detail)) {
    return {
      reason: 'NON_LOCALHOST_PROXY_BLOCKED',
      summaryTr: 'Yalnızca yerel (localhost) proxy desteklendiği için yerel deterministik motor kullanıldı.',
      technicalDetail: detail,
    };
  }
  return {
    reason: detail.slice(0, 64),
    summaryTr: 'Harici modele ulaşılamadığı için yerel deterministik motor kullanıldı.',
    technicalDetail: detail,
  };
}

/**
 * Harici modele gönderilecek anonimleştirilmiş aday havuzu yükünü hazırlar.
 * Restoran adı/URL'si, yemek adı, kullanıcı adresi, oturum bilgisi gibi hiçbir hassas alan eklenmez.
 */
export function buildAnonymizedClassifierPayload(snapshot) {
  const validCandidates = (snapshot.candidates || []).filter((c) =>
    isCandidateEligible(c, { excludeNonMainItems: snapshot.excludeNonMainItems ?? true })
  );

  return {
    snapshotHash: snapshot.snapshotHash,
    context: {
      timePeriod: snapshot.timeOfDay?.period || null,
      weather: snapshot.weather
        ? {
            temperatureC: snapshot.weather.temperatureC,
            isRainy: Boolean(snapshot.weather.isRainy),
            condition: snapshot.weather.condition,
          }
        : null,
      hasPastPreferences: Boolean(snapshot.preferences?.totalOrders > 0),
      medianOrderPrice: snapshot.pricePreference?.medianPrice ?? null,
      weights: snapshot.weights,
    },
    candidates: validCandidates.map((c) => {
      const prefScore =
        typeof c.preferenceMatch === 'number'
          ? c.preferenceMatch
          : scorePastPreference(c, snapshot.preferences);

      return {
        candidateId: c.candidateId,
        dishTags: inferDishTags(c.name, c.category),
        category: c.category || 'genel',
        price: c.price,
        clicks: c.clicks || 0,
        views: c.views || 0,
        dwellSeconds: Math.round((c.dwellTime || 0) / 1000),
        addedToCart: Boolean(c.addedToCart),
        preferenceMatch: prefScore,
      };
    }),
  };
}

/**
 * Merkezi karar orkestratörü:
 * - `mode === 'local'` -> Doğrudan yerel deterministik motor.
 * - `mode === 'external'` -> Yerel localhost proxy üzerinden sınıflandırıcı çağrısı -> katı doğrulama ->
 *   merkezi karar motoru ile tek seçim; hata/zaman aşımı/kota aşımında yerel motora geri dönüş.
 */
export async function executeDecision(snapshot, options = {}) {
  const {
    mode = 'local',
    proxyUrl = 'http://127.0.0.1:8787',
    timeoutMs = 3500,
    fetchImpl = globalThis.fetch,
    useCache = true,
  } = options;

  if (mode !== 'external') {
    const localResult = decideFromSnapshot(snapshot, { engineLabel: 'local-deterministic' });
    return {
      ...localResult,
      providerName: 'local',
      modelName: 'local-deterministic',
      externalRequestId: null,
      upstreamMs: null,
      fallbackInfo: null,
    };
  }

  const validCandidates = (snapshot.candidates || []).filter((c) =>
    isCandidateEligible(c, { excludeNonMainItems: snapshot.excludeNonMainItems ?? true })
  );
  const validIds = validCandidates.map((c) => c.candidateId);

  if (validIds.length === 0) {
    return {
      ...decideFromSnapshot(snapshot),
      providerName: 'local',
      modelName: 'local-deterministic',
      externalRequestId: null,
      upstreamMs: null,
      fallbackInfo: null,
    };
  }

  // Önbellek kontrolü (aynı snapshotHash için doğrulanmış model sonucu)
  if (useCache && snapshot.snapshotHash && verifiedScoreCache.has(snapshot.snapshotHash)) {
    const cached = verifiedScoreCache.get(snapshot.snapshotHash);
    const result = decideFromSnapshot(snapshot, {
      externalScoresMap: cached.scoresMap,
      engineLabel: `${cached.provider}:${cached.model} (önbellek)`,
    });
    return {
      ...result,
      providerName: cached.provider,
      modelName: cached.model,
      externalRequestId: cached.requestId || null,
      upstreamMs: cached.upstreamMs ?? null,
      fallbackInfo: null,
      cacheHit: true,
    };
  }

  // Eşzamanlı aynı snapshot isteği varsa ikinci gereksiz API çağrısını engelle
  if (useCache && snapshot.snapshotHash && inFlightByHash.has(snapshot.snapshotHash)) {
    return inFlightByHash.get(snapshot.snapshotHash);
  }

  const runPromise = (async () => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const payload = buildAnonymizedClassifierPayload(snapshot);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      // Güvenlik: Yalnızca localhost / 127.0.0.1 proxy adreslerine izin ver
      const parsedProxy = new URL(proxyUrl);
      if (parsedProxy.hostname !== '127.0.0.1' && parsedProxy.hostname !== 'localhost') {
        throw new Error('NON_LOCALHOST_PROXY_BLOCKED');
      }

      const endpoint = `${proxyUrl.replace(/\/$/, '')}/classify`;
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller?.signal,
      });

      if (!response.ok) {
        let proxyErrCode = `HTTP_${response.status}`;
        try {
          const errBody = await response.json();
          if (errBody?.error) proxyErrCode = String(errBody.error);
        } catch {
          // JSON gövdesi yoksa HTTP kodunu koru
        }
        throw new Error(proxyErrCode);
      }

      const body = await response.json();
      const validation = validateClassifierResponse(body, validIds);
      if (!validation.ok) {
        throw new Error(`VALIDATION_FAILED:${validation.error}`);
      }

      const providerName = body.provider || 'external';
      const modelName = body.model || body.provider || 'external-classifier';
      const engineLabel = body.model ? `${providerName}:${modelName}` : `external-${providerName}`;

      if (useCache && snapshot.snapshotHash) {
        verifiedScoreCache.set(snapshot.snapshotHash, {
          scoresMap: validation.scoresMap,
          provider: providerName,
          model: modelName,
          requestId: body.requestId || null,
          upstreamMs: body.upstreamMs ?? null,
        });
      }

      const finalDecision = decideFromSnapshot(snapshot, {
        externalScoresMap: validation.scoresMap,
        engineLabel,
      });

      const totalMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 1000) / 1000;

      return {
        ...finalDecision,
        providerName,
        modelName,
        externalRequestId: body.requestId || null,
        upstreamMs: body.upstreamMs ?? null,
        decisionMs: totalMs,
        fallbackInfo: null,
        cacheHit: false,
      };
    } catch (err) {
      const rawErrorCode = err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'UNKNOWN_ERROR';
      const fallback = buildFallbackDetails(rawErrorCode, timeoutMs);
      const totalMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 1000) / 1000;
      const localResult = decideFromSnapshot(snapshot, {
        engineLabel: 'local-deterministic (geri dönüş)',
      });
      return {
        ...localResult,
        providerName: 'local',
        modelName: 'local-deterministic',
        externalRequestId: null,
        upstreamMs: null,
        decisionMs: totalMs,
        fallbackInfo: {
          triggered: true,
          reason: fallback.reason,
          summaryTr: fallback.summaryTr,
          messageTr: fallback.summaryTr,
          technicalDetail: fallback.technicalDetail,
        },
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (snapshot.snapshotHash) {
        inFlightByHash.delete(snapshot.snapshotHash);
      }
    }
  })();

  if (useCache && snapshot.snapshotHash) {
    inFlightByHash.set(snapshot.snapshotHash, runPromise);
  }
  return runPromise;
}
