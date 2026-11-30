/**
 * Harici Sınıflandırıcı Çıktısı Katı Doğrulayıcısı (Strict Output Validator)
 *
 * Jev / System One güvenilirlik garantisi:
 * - Tüm candidateId değerleri dondurulmuş aday havuzuna ait olmalıdır.
 * - Havuzdaki her aday TAM OLARAK BİR KEZ puanlanmalıdır (eksik veya tekrarlı ID reddedilir).
 * - Tüm score değerleri [0, 1] aralığında sonlu sayılar olmalıdır.
 * - Serbest metin, yeni yemek adı veya havuz dışı kimlikler kesinlikle reddedilir.
 */

export function validateClassifierResponse(rawPayload, validCandidateIds) {
  if (!Array.isArray(validCandidateIds) || validCandidateIds.length === 0) {
    return { ok: false, error: 'EMPTY_CANDIDATE_POOL' };
  }

  let parsed = rawPayload;
  if (typeof rawPayload === 'string') {
    const trimmed = rawPayload.trim();
    // Serbest metin içeren veya saf JSON olmayan yanıtı reddet
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
      return { ok: false, error: 'FREE_TEXT_OR_NON_JSON' };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'INVALID_JSON' };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'INVALID_ROOT_OBJECT' };
  }

  if (!Array.isArray(parsed.scores)) {
    return { ok: false, error: 'MISSING_SCORES_ARRAY' };
  }

  const allowedSet = new Set(validCandidateIds);
  const seenSet = new Set();
  const scoresMap = {};

  for (const entry of parsed.scores) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'INVALID_SCORE_ENTRY' };
    }

    const { candidateId, score } = entry;
    if (typeof candidateId !== 'string' || !allowedSet.has(candidateId)) {
      return { ok: false, error: `OUT_OF_POOL_CANDIDATE:${String(candidateId)}` };
    }

    if (seenSet.has(candidateId)) {
      return { ok: false, error: `DUPLICATE_CANDIDATE:${candidateId}` };
    }

    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
      return { ok: false, error: `SCORE_OUT_OF_RANGE:${String(score)}` };
    }

    seenSet.add(candidateId);
    scoresMap[candidateId] = Math.round(score * 10000) / 10000;
  }

  if (seenSet.size !== allowedSet.size) {
    const missing = validCandidateIds.filter((id) => !seenSet.has(id));
    return { ok: false, error: `MISSING_CANDIDATES:${missing.join(',')}` };
  }

  return { ok: true, scoresMap };
}
