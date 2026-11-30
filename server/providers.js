/**
 * Harici Yapay Zekâ Sağlayıcıları (Groq ve Google AI Studio / Gemini)
 *
 * ÖNEMLİ:
 * - Bu modül yalnızca yerel Node.js proxy sunucusu tarafından çalıştırılır; Chrome eklenti
 *   paketine (dist/) dahil edilmez.
 * - Groq entegrasyonu doğrudan bir Jev modeli değildir; Jev / System One yaklaşımını taklit eden
 *   sınırlı aday havuzu puanlama adaptörüdür.
 * - API anahtarları hiçbir koşulda loglanmaz veya hata mesajlarına yansıtılmaz.
 */

export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';

function buildSystemPrompt(candidateCount) {
  return [
    'You are a bounded-candidate food scoring classifier inspired by the System One / Jev paradigm.',
    'You MUST NOT generate dish names, explanations, commentary, or free text.',
    `You MUST assign a numeric suitability score between 0.0 and 1.0 to ALL ${candidateCount} provided candidateIds, each exactly once.`,
    'Weight priority: session interest (clicks, dwellSeconds, views, addedToCart) highest, then preferenceMatch, weather fit, timePeriod fit, and price fit.',
    'Return ONLY valid JSON conforming strictly to the provided schema.',
  ].join(' ');
}

/**
 * Her candidateId'yi `required` ve `additionalProperties: false` ile tekil anahtar olarak zorunlu kılan
 * strict JSON Schema üretir. Token seviyesinde kısıtlı çözümleme sayesinde eksik, mükerrer veya
 * havuz dışı aday üretimi yapısal olarak engellenir ve dizi formatına göre ~%50 daha az çıktı tokeni tüketir.
 */
export function buildStrictScoresObjectSchema(validCandidateIds) {
  const properties = {};
  for (const id of validCandidateIds) {
    properties[id] = { type: 'number' };
  }
  return {
    type: 'object',
    properties: {
      scoresById: {
        type: 'object',
        properties,
        required: [...validCandidateIds],
        additionalProperties: false,
      },
    },
    required: ['scoresById'],
    additionalProperties: false,
  };
}

/**
 * Aday havuzu büyüklüğüne ve model tipine göre güvenli `max_completion_tokens` bütçesi hesaplar.
 * Reasoning modelleri (openai/gpt-oss-*) akıl yürütme + JSON çıktısını aynı bütçeden tükettiği için
 * aday sayısına orantılı yeterli pay ayrılır.
 */
export function computeCompletionTokenBudget(candidateCount, model = DEFAULT_GROQ_MODEL) {
  const count = Math.max(1, Number(candidateCount) || 1);
  const isReasoningModel = /^openai\/gpt-oss-/i.test(model);
  if (isReasoningModel) {
    return Math.min(4096, Math.max(768, 640 + count * 42));
  }
  return Math.min(3072, Math.max(512, 256 + count * 32));
}

function supportsStrictJsonSchemaOnGroq(model) {
  return /^openai\/gpt-oss-/i.test(model) || /llama-4/i.test(model);
}

function classifyHttpError(prefix, status) {
  if (status === 429) return `${prefix}_RATE_LIMIT_OR_QUOTA`;
  if (status === 401 || status === 403) return `${prefix}_AUTH_ERROR`;
  if (status >= 500) return `${prefix}_SERVER_ERROR_${status}`;
  return `${prefix}_HTTP_${status}`;
}

/**
 * Model yanıtındaki `scoresById` nesnesini (veya eski `scores` dizisini) sahte puan EKLEMEDEN
 * standart `[{ candidateId, score }]` biçimine dönüştürür.
 * Eksik / mükerrer / havuz dışı tüm hatalar üst katmandaki katı doğrulayıcı tarafından yakalanır.
 */
function normalizeParsedScores(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  if (parsed.scoresById && typeof parsed.scoresById === 'object' && !Array.isArray(parsed.scoresById)) {
    return Object.entries(parsed.scoresById).map(([candidateId, score]) => ({
      candidateId,
      score,
    }));
  }
  if (Array.isArray(parsed.scores)) {
    return parsed.scores;
  }
  return null;
}

/**
 * Groq Chat Completions API ile sınırlı aday havuzunu puanlar.
 */
export async function scoreWithGroq(payload, config, options = {}) {
  const apiKey = config.groqApiKey;
  if (!apiKey) {
    const err = new Error('MISSING_GROQ_API_KEY');
    err.statusCode = 503;
    throw err;
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(config.timeoutMs || 3500);
  const model = config.groqModel || DEFAULT_GROQ_MODEL;
  const validCandidateIds = Array.isArray(payload?.candidates)
    ? payload.candidates.map((c) => c.candidateId).filter(Boolean)
    : [];

  const maxCompletionTokens = computeCompletionTokenBudget(validCandidateIds.length, model);

  const body = {
    model,
    temperature: 0,
    max_completion_tokens: maxCompletionTokens,
    messages: [
      { role: 'system', content: buildSystemPrompt(validCandidateIds.length) },
      { role: 'user', content: JSON.stringify(payload) },
    ],
  };

  if (/^openai\/gpt-oss-/i.test(model)) {
    body.reasoning_effort = 'low';
  }

  if (supportsStrictJsonSchemaOnGroq(model) && validCandidateIds.length > 0) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: 'bounded_candidate_scores',
        strict: true,
        schema: buildStrictScoresObjectSchema(validCandidateIds),
      },
    };
  } else {
    body.response_format = { type: 'json_object' };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    const res = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller?.signal,
    });

    if (!res.ok) {
      const err = new Error(classifyHttpError('GROQ', res.status));
      err.statusCode = res.status === 429 ? 429 : 502;
      throw err;
    }

    const data = await res.json();
    const choice = data?.choices?.[0];
    const finishReason = choice?.finish_reason || null;
    const content = choice?.message?.content;

    if (finishReason === 'length') {
      const err = new Error(`GROQ_TRUNCATED_LENGTH:max_tokens=${maxCompletionTokens}`);
      err.statusCode = 502;
      throw err;
    }

    if (!content) {
      const err = new Error('GROQ_EMPTY_CONTENT');
      err.statusCode = 502;
      throw err;
    }

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      const err = new Error('GROQ_INVALID_JSON');
      err.statusCode = 502;
      throw err;
    }

    const scores = normalizeParsedScores(parsed);
    const upstreamMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 1000) / 1000;

    return {
      scores,
      provider: 'groq',
      model: data?.model || model,
      requestId: data?.id || null,
      finishReason,
      maxCompletionTokens,
      upstreamMs,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('GROQ_TIMEOUT');
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function scoreWithGemini(payload, config, options = {}) {
  const apiKey = config.geminiApiKey;
  if (!apiKey) {
    const err = new Error('MISSING_GEMINI_API_KEY');
    err.statusCode = 503;
    throw err;
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(config.timeoutMs || 3500);
  const model = config.geminiModel || 'gemini-2.0-flash';
  const validCandidateIds = Array.isArray(payload?.candidates)
    ? payload.candidates.map((c) => c.candidateId).filter(Boolean)
    : [];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemPrompt(validCandidateIds.length) }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(payload) }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: computeCompletionTokenBudget(validCandidateIds.length, model),
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              scores: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    candidateId: { type: 'STRING' },
                    score: { type: 'NUMBER' },
                  },
                  required: ['candidateId', 'score'],
                },
              },
            },
            required: ['scores'],
          },
        },
      }),
      signal: controller?.signal,
    });

    if (!res.ok) {
      const err = new Error(classifyHttpError('GEMINI', res.status));
      err.statusCode = res.status === 429 ? 429 : 502;
      throw err;
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];
    if (candidate?.finishReason === 'MAX_TOKENS') {
      const err = new Error('GEMINI_TRUNCATED_LENGTH');
      err.statusCode = 502;
      throw err;
    }
    const text = candidate?.content?.parts?.[0]?.text;
    if (!text) {
      const err = new Error('GEMINI_EMPTY_CONTENT');
      err.statusCode = 502;
      throw err;
    }

    const parsed = JSON.parse(text);
    const upstreamMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 1000) / 1000;

    return {
      scores: normalizeParsedScores(parsed),
      provider: 'gemini',
      model,
      requestId: null,
      finishReason: candidate?.finishReason || null,
      upstreamMs,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('GEMINI_TIMEOUT');
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
