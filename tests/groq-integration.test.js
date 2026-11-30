import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createProxyRequestHandler } from '../server/proxy.js';
import {
  DEFAULT_GROQ_MODEL,
  computeCompletionTokenBudget,
  buildStrictScoresObjectSchema,
} from '../server/providers.js';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';
import { decideFromSnapshot } from '../extension/src/decision/engine.js';
import { executeDecision, clearClassifierCache } from '../extension/src/adapters/classifier-adapter.js';
import { renderDevPanelHtml } from '../extension/src/ui/dev-panel.js';

function makeSnapshotWithCount(count) {
  const ts = 1_764_430_000_000;
  const candidates = Array.from({ length: count }, (_, i) => ({
    candidateId: `cand-${String(i + 1).padStart(3, '0')}`,
    name: `Örnek Yemek ${i + 1}`,
    restaurantName: `Restoran ${(i % 4) + 1}`,
    restaurantId: `r-${(i % 4) + 1}`,
    restaurantUrl: `https://www.yemeksepeti.com/restaurant/r-${(i % 4) + 1}/rest`,
    category: i % 2 === 0 ? 'Pideler' : 'Çorbalar',
    price: 120 + i * 12,
    clicks: (i % 4) + 1,
    views: (i % 5) + 1,
    dwellTime: 5000 + i * 700,
    lastViewedAt: ts - i * 1000,
    addedToCart: i === 0,
    availability: 'available',
  }));

  return createDecisionSnapshot({
    timestamp: ts,
    timeOfDay: { hour: 20 },
    weather: { cityLabel: 'Samsun', temperatureC: 9.7, isRainy: true, condition: 'rain' },
    preferences: null,
    pricePreference: null,
    candidates,
  });
}

function createInProcessProxyFetch(handler, { remoteAddress = '127.0.0.1', origin } = {}) {
  return async (urlString, opts = {}) => {
    const parsed = new URL(urlString);
    const bodyText = opts.body ? String(opts.body) : '';
    const req = Readable.from(bodyText ? [Buffer.from(bodyText, 'utf8')] : []);
    req.method = (opts.method || 'GET').toUpperCase();
    req.url = `${parsed.pathname}${parsed.search}`;
    req.headers = { ...(opts.headers || {}), ...(origin ? { origin } : {}) };
    req.socket = { remoteAddress };

    let statusCode = 200;
    let respHeaders = {};
    let respBody = '';

    await new Promise((resolve, reject) => {
      const res = {
        writeHead(code, headers = {}) {
          statusCode = code;
          respHeaders = headers;
        },
        end(chunk = '') {
          respBody += chunk ? String(chunk) : '';
          resolve();
        },
      };
      Promise.resolve(handler(req, res)).catch(reject);
    });

    return {
      ok: statusCode >= 200 && statusCode < 300,
      status: statusCode,
      headers: respHeaders,
      text: async () => respBody,
      json: async () => JSON.parse(respBody),
    };
  };
}

test('Güvenlik: .env dosyası .gitignore içindedir ve extension/ ile dist/ içinde API anahtarı yoktur', () => {
  const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
  assert.match(gitignore, /^\.env$/m, '.env .gitignore içinde olmalıdır');

  const scanDirs = [path.resolve('extension'), path.resolve('dist')];
  const secretRe = /\bgsk_[A-Za-z0-9]{10,}\b/;

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(js|json|html|css|mjs)$/i.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        assert.equal(secretRe.test(content), false, `API anahtarı sızıntısı bulundu: ${full}`);
      }
    }
  }

  for (const d of scanDirs) walk(d);
});

test('Groq Token Bütçesi & Strict Nesne Şeması: 2, 6, 14, 25 ve 50 adaylı havuzlarda her aday zorunlu kılınır ve eksiksiz doğrulanır', async () => {
  const poolSizes = [2, 6, 14, 25, 50];

  for (const size of poolSizes) {
    clearClassifierCache();
    const expectedBudget = computeCompletionTokenBudget(size, DEFAULT_GROQ_MODEL);
    assert.ok(expectedBudget >= 768, `${size} aday için token bütçesi yeterli olmalı`);
    if (size >= 14) {
      assert.ok(expectedBudget > 1000, `${size} aday için token bütçesi 512 sınırını aşmalı (${expectedBudget})`);
    }

    let capturedReqBody = null;
    const mockGroqFetch = async (_url, opts) => {
      capturedReqBody = JSON.parse(opts.body);
      const userPayload = JSON.parse(capturedReqBody.messages[1].content);
      const scoresById = {};
      userPayload.candidates.forEach((c, idx) => {
        scoresById[c.candidateId] = Math.round((0.92 - idx * 0.01) * 10000) / 10000;
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: `chatcmpl-size-${size}`,
          model: DEFAULT_GROQ_MODEL,
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify({ scoresById }) },
            },
          ],
        }),
      };
    };

    const handler = createProxyRequestHandler({
      provider: 'groq',
      groqApiKey: 'gsk_test_only_never_leaked_1234567890',
      groqModel: DEFAULT_GROQ_MODEL,
      fetchImpl: mockGroqFetch,
    });
    const proxyFetch = createInProcessProxyFetch(handler, { remoteAddress: '127.0.0.1' });

    const snapshot = makeSnapshotWithCount(size);
    const decision = await executeDecision(snapshot, {
      mode: 'external',
      proxyUrl: 'http://127.0.0.1:8787',
      timeoutMs: 3500,
      fetchImpl: proxyFetch,
      useCache: false,
    });

    assert.equal(decision.ok, true);
    assert.equal(decision.fallbackInfo, null);
    assert.equal(decision.providerName, 'groq');
    assert.equal(decision.modelName, DEFAULT_GROQ_MODEL);
    assert.equal(decision.rankedCandidates.length, size);
    assert.equal(decision.winner.candidateId, 'cand-001');

    // Gönderilen şema ve token bütçesi doğrulaması
    assert.equal(capturedReqBody.max_completion_tokens, expectedBudget);
    assert.equal(capturedReqBody.reasoning_effort, 'low');
    assert.equal(capturedReqBody.response_format.type, 'json_schema');
    assert.equal(capturedReqBody.response_format.json_schema.strict, true);
    const scoresSchema = capturedReqBody.response_format.json_schema.schema.properties.scoresById;
    assert.equal(scoresSchema.type, 'object');
    assert.equal(scoresSchema.additionalProperties, false);
    assert.equal(scoresSchema.required.length, size);

    // Anonim yük kontrolü (isim / restoran / URL sızmaz)
    const sentPayload = JSON.parse(capturedReqBody.messages[1].content);
    assert.equal(sentPayload.candidates[0].name, undefined);
    assert.equal(sentPayload.candidates[0].restaurantName, undefined);
    assert.equal(sentPayload.candidates[0].restaurantUrl, undefined);
  }

  // buildStrictScoresObjectSchema birim doğrulaması
  const schema = buildStrictScoresObjectSchema(['a', 'b']);
  assert.deepEqual(schema.properties.scoresById.required, ['a', 'b']);
});

test('14 adaydan 9 eksik geldiğinde sahte puan atanmaz, yerel motora dönülür ve panelde kısa özet + açılabilir teknik ayrıntı gösterilir', async () => {
  clearClassifierCache();
  const mockIncompleteGroq = async (_url, opts) => {
    const req = JSON.parse(opts.body);
    const userPayload = JSON.parse(req.messages[1].content);
    // 14 adaydan yalnızca ilk 5'ini döndür (9 aday eksik)
    const partial = {};
    for (const c of userPayload.candidates.slice(0, 5)) {
      partial[c.candidateId] = 0.8;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'chatcmpl-incomplete',
        model: DEFAULT_GROQ_MODEL,
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ scoresById: partial }) } }],
      }),
    };
  };

  const handler = createProxyRequestHandler({
    provider: 'groq',
    groqApiKey: 'gsk_test_only_incomplete_1234567890',
    fetchImpl: mockIncompleteGroq,
  });
  const proxyFetch = createInProcessProxyFetch(handler, { remoteAddress: '127.0.0.1' });
  const snapshot = makeSnapshotWithCount(14);

  const decision = await executeDecision(snapshot, {
    mode: 'external',
    proxyUrl: 'http://127.0.0.1:8787',
    fetchImpl: proxyFetch,
    useCache: false,
  });

  assert.equal(decision.ok, true);
  assert.equal(decision.fallbackInfo?.triggered, true);
  assert.equal(decision.fallbackInfo.reason, 'MISSING_CANDIDATES');
  assert.match(decision.fallbackInfo.summaryTr, /Model 9 adayı eksik bıraktığı için yerel deterministik motor kullanıldı/);
  assert.match(decision.fallbackInfo.technicalDetail, /MISSING_CANDIDATES/);

  // Hiçbir adaya sahte model puanı atanmamış olmalıdır
  for (const row of decision.rankedCandidates) {
    assert.equal(row.externalScore, null);
  }

  // Geliştirici panelinde kısa özet görünür, teknik kod <details> içinde gizlidir ve tekrar etmez
  const panelHtml = renderDevPanelHtml({
    isDemo: false,
    hesitation: { score: 62, threshold: 55, shouldShowButton: true, activeSignals: [] },
    metrics: { activeBrowsingMs: 120000, totalClicks: 14, restaurantSwitches: 3 },
    candidates: snapshot.candidates,
    lastDecision: decision,
    weather: snapshot.weather,
    hasPastPreferences: false,
    pastOrdersCount: 0,
    settings: { hesitationThreshold: 55, decisionEngineMode: 'external' },
    pageType: 'restaurant_menu',
  });
  assert.match(panelHtml, /Model 9 adayı eksik bıraktığı için yerel deterministik motor kullanıldı/);
  assert.match(panelHtml, /<details class="st-dev-details">/);
  assert.match(panelHtml, /Teknik ayrıntılar/);
  const occurrences = (panelHtml.match(/MISSING_CANDIDATES/g) || []).length;
  assert.equal(occurrences, 1, 'Teknik hata kodu panelde yalnızca <details> içinde bir kez yer almalı');
});

test('finish_reason === "length" kesilmesi tespit edilir ve yerel motora güvenli dönülür', async () => {
  clearClassifierCache();
  const mockTruncated = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      id: 'chatcmpl-trunc',
      model: DEFAULT_GROQ_MODEL,
      choices: [{ finish_reason: 'length', message: { content: '{"scoresById":{"cand-001":0.8' } }],
    }),
  });

  const handler = createProxyRequestHandler({
    provider: 'groq',
    groqApiKey: 'gsk_test_only_trunc_1234567890',
    fetchImpl: mockTruncated,
  });
  const proxyFetch = createInProcessProxyFetch(handler, { remoteAddress: '127.0.0.1' });
  const snapshot = makeSnapshotWithCount(14);

  const decision = await executeDecision(snapshot, {
    mode: 'external',
    proxyUrl: 'http://127.0.0.1:8787',
    fetchImpl: proxyFetch,
    useCache: false,
  });

  assert.equal(decision.ok, true);
  assert.equal(decision.fallbackInfo?.triggered, true);
  assert.equal(decision.fallbackInfo.reason, 'TRUNCATED_LENGTH');
  assert.match(decision.fallbackInfo.summaryTr, /uzunluk sınırında kesildiği için/);
});

test('Puan Hassasiyeti & Eşitlik Bozma: 0.8542 vs 0.8511 panelde 4 ondalıkla ayrılır; gerçek 0.8500 eşitliğinde kural gösterilir', () => {
  const snapshot = makeSnapshotWithCount(3);

  // Durum A: 2 ondalıkta 0.85 görünen ama 4 ondalıkta farklı olan puanlar (gerçek eşitlik yok)
  const nearScores = { 'cand-001': 0.8542, 'cand-002': 0.8511, 'cand-003': 0.8489 };
  const dNear = decideFromSnapshot(snapshot, { externalScoresMap: nearScores, engineLabel: 'groq:openai/gpt-oss-20b' });
  assert.equal(dNear.tieBreakInfo.hadTie, false);
  assert.match(dNear.tieBreakInfo.ruleLabelTr, /0\.8542 > 0\.8511/);

  const nearPanel = renderDevPanelHtml({
    isDemo: false,
    hesitation: { score: 60, threshold: 55, shouldShowButton: true, activeSignals: [] },
    metrics: { activeBrowsingMs: 90000, totalClicks: 5, restaurantSwitches: 2 },
    candidates: snapshot.candidates,
    lastDecision: { ...dNear, providerName: 'groq', modelName: DEFAULT_GROQ_MODEL },
    weather: snapshot.weather,
    hasPastPreferences: false,
    pastOrdersCount: 0,
    settings: { hesitationThreshold: 55, decisionEngineMode: 'external' },
    pageType: 'restaurant_menu',
  });
  assert.match(nearPanel, /0\.8542/);
  assert.match(nearPanel, /0\.8511/);
  assert.match(nearPanel, /0\.8489/);

  // Durum B: Gerçek 4 ondalık eşitlik (0.8500) -> deterministik kural açıkça gösterilir
  const exactTie = { 'cand-001': 0.85, 'cand-002': 0.85, 'cand-003': 0.85 };
  const dTie = decideFromSnapshot(snapshot, { externalScoresMap: exactTie, engineLabel: 'groq:openai/gpt-oss-20b' });
  assert.equal(dTie.tieBreakInfo.hadTie, true);
  assert.equal(dTie.tieBreakInfo.tiedCount, 3);
  assert.match(dTie.tieBreakInfo.ruleLabelTr, /Eşitlik bozma \(3 aday · 0\.8500\): Mevcut oturum ilgisi/);
});

test('Kota aşımı (HTTP 429), dış IP erişimi ve localhost dışı proxy adresi güvenli yönetilir', async () => {
  clearClassifierCache();
  const mockRateLimitedFetch = async () => ({
    ok: false,
    status: 429,
    json: async () => ({ error: { message: 'Rate limit reached' } }),
  });

  const handler = createProxyRequestHandler({
    provider: 'groq',
    groqApiKey: 'gsk_test_only_429_1234567890',
    fetchImpl: mockRateLimitedFetch,
  });

  // Dış IP engeli
  const remoteFetch = createInProcessProxyFetch(handler, { remoteAddress: '192.168.1.50' });
  const blockedRes = await remoteFetch('http://127.0.0.1:8787/health');
  assert.equal(blockedRes.status, 403);
  assert.equal((await blockedRes.json()).error, 'LOCALHOST_ONLY');

  const proxyFetch = createInProcessProxyFetch(handler, { remoteAddress: '127.0.0.1' });
  const snapshot = makeSnapshotWithCount(2);

  const res429 = await executeDecision(snapshot, {
    mode: 'external',
    proxyUrl: 'http://127.0.0.1:8787',
    timeoutMs: 3000,
    fetchImpl: proxyFetch,
    useCache: false,
  });

  assert.equal(res429.ok, true);
  assert.equal(res429.fallbackInfo?.triggered, true);
  assert.equal(res429.fallbackInfo.reason, 'GROQ_RATE_LIMIT_OR_QUOTA');
  assert.match(res429.fallbackInfo.summaryTr, /kota\/hız sınırına/i);

  const nonLocalRes = await executeDecision(snapshot, {
    mode: 'external',
    proxyUrl: 'https://example.com:8787',
    fetchImpl: proxyFetch,
    useCache: false,
  });
  assert.equal(nonLocalRes.ok, true);
  assert.equal(nonLocalRes.fallbackInfo?.reason, 'NON_LOCALHOST_PROXY_BLOCKED');
});
