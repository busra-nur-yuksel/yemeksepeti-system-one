/**
 * Canlı Groq Sınıflandırıcı Doğrulama Betiği (`npm run test:groq`)
 *
 * Amaç:
 * - `.env` dosyasındaki GROQ_API_KEY ile yerel localhost proxy üzerinden gerçek Groq API'sine
 *   tek bir anonimleştirilmiş sınırlı aday havuzu isteği göndererek entegrasyonu uçtan uca doğrulamak.
 * - API anahtarını ASLA konsola yazdırmaz.
 * - Ücretli kullanım başlatmaz (ücretsiz katmandaki `openai/gpt-oss-20b` ile tek çağrı).
 */

import { loadDotEnv, createProxyServer } from '../server/proxy.js';
import { createDecisionSnapshot } from '../extension/src/decision/snapshot.js';
import { executeDecision, clearClassifierCache } from '../extension/src/adapters/classifier-adapter.js';
import { DEFAULT_GROQ_MODEL } from '../server/providers.js';

loadDotEnv();

const apiKey = (process.env.GROQ_API_KEY || '').trim();
if (!apiKey) {
  console.error('GROQ_API_KEY boş görünüyor.');
  console.error('Lütfen proje kök dizinindeki .env dosyasında GROQ_API_KEY= satırına kendi anahtarınızı ekleyip tekrar çalıştırın:');
  console.error('  npm run test:groq');
  process.exit(1);
}

const model = process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
const server = createProxyServer({
  provider: 'groq',
  groqApiKey: apiKey,
  groqModel: model,
  timeoutMs: 6000,
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const proxyUrl = `http://127.0.0.1:${port}`;

try {
  // 1. Sağlık kontrolü
  const health = await fetch(`${proxyUrl}/health`).then((r) => r.json());
  if (!health.ok || !health.keyConfigured) {
    throw new Error('Proxy sağlık kontrolü başarısız oldu.');
  }

  // 2. Dondurulmuş sınırlı aday havuzu (3 örnek yemek)
  const ts = Date.now();
  const snapshot = createDecisionSnapshot({
    timestamp: ts,
    timeOfDay: { hour: 19 },
    weather: { temperatureC: 10, isRainy: true, condition: 'rain' },
    preferences: {
      totalOrders: 2,
      dishFrequency: { 'suzme mercimek corbasi': 2 },
      restaurantFrequency: { 'r-corba': 2 },
      categoryFrequency: { soup: 2 },
      recentDishNames: [],
    },
    pricePreference: { medianPrice: 160, averagePrice: 165 },
    candidates: [
      {
        candidateId: 'cand-soup-01',
        name: 'Süzme Mercimek Çorbası',
        restaurantName: 'Anadolu Sofrası',
        restaurantId: 'r-corba',
        category: 'Çorbalar',
        price: 135,
        clicks: 3,
        views: 4,
        dwellTime: 22000,
        lastViewedAt: ts - 15000,
        addedToCart: false,
        availability: 'available',
      },
      {
        candidateId: 'cand-burger-02',
        name: 'Klasik Burger',
        restaurantName: 'Burger Evi',
        restaurantId: 'r-burger',
        category: 'Burger',
        price: 290,
        clicks: 2,
        views: 2,
        dwellTime: 11000,
        lastViewedAt: ts - 45000,
        addedToCart: false,
        availability: 'available',
      },
      {
        candidateId: 'cand-salad-03',
        name: 'Sezar Salata',
        restaurantName: 'Yeşil Kase',
        restaurantId: 'r-salata',
        category: 'Salata',
        price: 230,
        clicks: 1,
        views: 1,
        dwellTime: 5000,
        lastViewedAt: ts - 90000,
        addedToCart: false,
        availability: 'available',
      },
    ],
  });

  clearClassifierCache();
  const decision = await executeDecision(snapshot, {
    mode: 'external',
    proxyUrl,
    timeoutMs: 6000,
    useCache: false,
  });

  if (!decision.ok) {
    throw new Error(`Karar başarısız: ${decision.reason}`);
  }
  if (decision.fallbackInfo?.triggered) {
    throw new Error(
      `Groq yerine yerel motora geri dönüldü! Neden: ${decision.fallbackInfo.reason} — ${decision.fallbackInfo.messageTr}`
    );
  }
  if (decision.providerName !== 'groq') {
    throw new Error(`Beklenen sağlayıcı 'groq', gelen: '${decision.providerName}'`);
  }

  console.log('=== Şanslı Tabak — Canlı Groq Sınıflandırıcı Doğrulaması BAŞARILI ===');
  console.log(`Paradigma Notu : Jev / System One yaklaşımını taklit eden sınırlı aday puanlayıcı (doğrudan gerçek Jev modeli değildir)`);
  console.log(`Sağlayıcı      : ${decision.providerName}`);
  console.log(`Gerçek Model   : ${decision.modelName}`);
  console.log(`Groq İstek ID  : ${decision.externalRequestId || '(yok)'}`);
  console.log(`Toplam Gecikme : ${decision.decisionMs} ms (Groq API: ${decision.upstreamMs} ms)`);
  console.log(`Kazanan Aday   : ${decision.winner.name} (${decision.winner.candidateId}) -> Puan: ${decision.winner.suitabilityScore}`);
  console.log('Aday Puanları  :');
  for (const row of decision.rankedCandidates) {
    console.log(
      `  - ${row.candidate.candidateId} (${row.candidate.name}): Groq=${row.externalScore} | Yerel=${row.localScore}`
    );
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}
