/**
 * Şanslı Tabak — Güvenli Yerel Sınıflandırıcı Proxy Sunucusu
 *
 * Güvenlik ve Gizlilik Kuralları:
 * - YALNIZCA loopback (`127.0.0.1`) üzerinde dinler ve dış ağ adreslerinden gelen istekleri reddeder.
 * - API anahtarları yalnızca yerel `.env` / ortam değişkenlerinden okunur; Chrome eklentisine,
 *   HTTP yanıtlarına veya konsol loglarına ASLA yazılmaz.
 * - Yalnızca sınırlı aday havuzuna ait anonim özellikleri kabul eder; model çıktısını istemciye
 *   dönmeden önce katı biçimde doğrular (`validateClassifierResponse`).
 * - Doğrudan bir Jev modeli değil, Jev / System One yaklaşımını taklit eden sınırlı aday puanlama katmanıdır.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreWithGroq, scoreWithGemini, DEFAULT_GROQ_MODEL } from './providers.js';
import { validateClassifierResponse } from '../extension/src/adapters/validator.js';

export function loadDotEnv(envFilePath = path.resolve('.env')) {
  if (!fs.existsSync(envFilePath)) return;
  const lines = fs.readFileSync(envFilePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env) || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

function isLoopbackAddress(addr) {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function resolveAllowedOrigin(originHeader) {
  if (!originHeader) return 'http://127.0.0.1';
  if (
    originHeader.startsWith('chrome-extension://') ||
    originHeader === 'https://www.yemeksepeti.com' ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(originHeader)
  ) {
    return originHeader;
  }
  return null;
}

function sanitizeErrorCode(raw) {
  // Herhangi bir gizli anahtar parçası içerebilecek metinleri asla dışarı sızdırma
  const str = String(raw || 'PROXY_ERROR');
  if (/gsk_|AIza|Bearer/i.test(str)) return 'UPSTREAM_ERROR';
  return str.slice(0, 320);
}

function sendJson(req, res, statusCode, data) {
  const allowedOrigin = resolveAllowedOrigin(req.headers.origin);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Vary'] = 'Origin';
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON_BODY'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Test edilebilir ve soketsiz de çağrılabilen yerel proxy istek işleyicisi.
 */
export function createProxyRequestHandler(overrides = {}) {
  const provider = (overrides.provider || process.env.CLASSIFIER_PROVIDER || 'groq').toLowerCase();
  const config = {
    groqApiKey: overrides.groqApiKey ?? process.env.GROQ_API_KEY ?? '',
    groqModel: overrides.groqModel || process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '',
    geminiModel: overrides.geminiModel || process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    timeoutMs: Number(overrides.timeoutMs || process.env.CLASSIFIER_TIMEOUT_MS || 3500),
  };
  const fetchImpl = overrides.fetchImpl || globalThis.fetch;

  return async function handleRequest(req, res) {
    // Yalnızca localhost / loopback istemcilerine izin ver
    const remoteAddr = req.socket?.remoteAddress || '';
    if (!isLoopbackAddress(remoteAddr)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'LOCALHOST_ONLY' }));
      return;
    }

    if (req.headers.origin && !resolveAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'ORIGIN_NOT_ALLOWED' }));
      return;
    }

    if (req.method === 'OPTIONS') {
      const allowedOrigin = resolveAllowedOrigin(req.headers.origin);
      res.writeHead(204, {
        ...(allowedOrigin ? { 'Access-Control-Allow-Origin': allowedOrigin } : {}),
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      const keyConfigured =
        provider === 'gemini' ? Boolean(config.geminiApiKey) : Boolean(config.groqApiKey);
      const activeModel = provider === 'gemini' ? config.geminiModel : config.groqModel;
      sendJson(req, res, 200, {
        ok: true,
        service: 'sansli-tabak-classifier-proxy',
        paradigm: 'system-one-bounded-scorer',
        provider,
        model: activeModel,
        keyConfigured,
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/classify') {
      try {
        const payload = await readJsonBody(req);
        const validIds = Array.isArray(payload?.candidates)
          ? payload.candidates.map((c) => c.candidateId).filter(Boolean)
          : [];

        if (validIds.length === 0) {
          sendJson(req, res, 400, { error: 'EMPTY_CANDIDATES' });
          return;
        }

        const result =
          provider === 'gemini'
            ? await scoreWithGemini(payload, config, { fetchImpl })
            : await scoreWithGroq(payload, config, { fetchImpl });

        const validation = validateClassifierResponse({ scores: result.scores }, validIds);
        if (!validation.ok) {
          sendJson(req, res, 502, { error: `UPSTREAM_SCHEMA_VIOLATION:${validation.error}` });
          return;
        }

        sendJson(req, res, 200, {
          provider: result.provider,
          model: result.model,
          requestId: result.requestId,
          finishReason: result.finishReason || null,
          upstreamMs: result.upstreamMs,
          scores: Object.entries(validation.scoresMap).map(([candidateId, score]) => ({
            candidateId,
            score,
          })),
        });
      } catch (err) {
        const status = Number(err?.statusCode) || 502;
        sendJson(req, res, status, { error: sanitizeErrorCode(err?.message) });
      }
      return;
    }

    sendJson(req, res, 404, { error: 'NOT_FOUND' });
  };
}

/**
 * Yeniden kullanılabilir ve test edilebilir yerel proxy sunucusu üreticisi.
 */
export function createProxyServer(overrides = {}) {
  return http.createServer(createProxyRequestHandler(overrides));
}

// Doğrudan `node server/proxy.js` olarak çalıştırıldığında localhost sunucusunu başlat
const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  loadDotEnv();
  const port = Number(process.env.PROXY_PORT || 8787);
  const provider = (process.env.CLASSIFIER_PROVIDER || 'groq').toLowerCase();
  const model =
    provider === 'gemini'
      ? process.env.GEMINI_MODEL || 'gemini-2.0-flash'
      : process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
  const keyConfigured =
    provider === 'gemini' ? Boolean(process.env.GEMINI_API_KEY) : Boolean(process.env.GROQ_API_KEY);

  const server = createProxyServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(
      `[Şanslı Tabak Proxy] http://127.0.0.1:${port} üzerinde çalışıyor (Sağlayıcı: ${provider}, Model: ${model}, Anahtar: ${keyConfigured ? 'yapılandırıldı' : 'EKSİK'}).`
    );
  });
}
