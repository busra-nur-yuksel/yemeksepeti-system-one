/**
 * Şanslı Tabak — Manifest V3 Arka Plan Servis Çalışanı (Background Service Worker)
 *
 * Sorumluluklar:
 * - Ayar yönetimi ve açık Yemeksepeti sekmelerine bildirim.
 * - Open-Meteo hava durumu verisini önbellekleme (kullanıcı karar anında bekletilmez).
 * - Harici sınıflandırıcı yerel proxy çağrılarını güvenli biçimde yürütme.
 * - Tüm yerel verileri tek tıkla silme.
 */

import { MSG } from '../shared/messages.js';
import { StorageManager } from '../storage/storage-manager.js';
import {
  resolveLocation,
  isWeatherCacheValid,
  fetchWeatherFromOpenMeteo,
} from '../weather/open-meteo.js';
import { executeDecision, clearClassifierCache } from '../adapters/classifier-adapter.js';
import { createDecisionSnapshot } from '../decision/snapshot.js';

const storage = new StorageManager();

async function notifyYemeksepetiTabs(message) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.yemeksepeti.com/*' });
    await Promise.allSettled(
      tabs.map((tab) => (tab.id ? chrome.tabs.sendMessage(tab.id, message) : Promise.resolve()))
    );
  } catch {
    // Sekme sorgulama başarısız olursa sessizce geç (minimum izin)
  }
}

async function getWeatherNonBlocking(forceRefresh = false, settingsOverride = null) {
  const settings = settingsOverride || (await storage.getSettings());
  const location = resolveLocation(settings);
  if (!location) {
    return { weather: null, status: 'location_not_selected' };
  }

  const cached = await storage.getWeatherCache();
  const cacheValid = isWeatherCacheValid(cached, location.key, Date.now());

  if (cacheValid && !forceRefresh) {
    return { weather: cached, status: 'cache_hit' };
  }

  if (forceRefresh) {
    const fresh = await fetchWeatherFromOpenMeteo(location);
    if (fresh) {
      await storage.saveWeatherCache(fresh);
      return { weather: fresh, status: 'fetched' };
    }
    return {
      weather: cached?.locationKey === location.key ? cached : null,
      status: 'fetch_failed',
    };
  }

  // Kullanıcıyı bekletme: varsa aynı şehrin önbelleğini dön, arka planda yenile
  fetchWeatherFromOpenMeteo(location)
    .then(async (fresh) => {
      if (fresh) {
        await storage.saveWeatherCache(fresh);
        await notifyYemeksepetiTabs({
          type: MSG.SETTINGS_UPDATED,
          settings,
          weather: fresh,
        });
      }
    })
    .catch(() => {});

  return {
    weather: cached?.locationKey === location.key ? cached : null,
    status: 'refreshing_in_background',
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await storage.getSettings();
  await storage.saveSettings(settings);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    switch (message.type) {
      case MSG.GET_SETTINGS: {
        const settings = await storage.getSettings();
        sendResponse({ ok: true, settings });
        break;
      }

      case MSG.SAVE_SETTINGS: {
        const payload = { ...(message.payload || {}) };
        if (payload.cityCode !== undefined && payload.cityCode !== '') {
          payload.cityCode = String(payload.cityCode).trim().padStart(2, '0');
        }
        const next = await storage.saveSettings(payload);

        // Şehir seçildiyse güncel hava durumunu bekleyerek al; şehir temizlendiyse önbelleği sıfırla
        let weatherResult = { weather: null, status: 'location_not_selected' };
        const loc = resolveLocation(next);
        if (!loc) {
          await storage.saveWeatherCache(null);
        } else {
          weatherResult = await getWeatherNonBlocking(true, next);
        }

        await notifyYemeksepetiTabs({
          type: MSG.SETTINGS_UPDATED,
          settings: next,
          weather: weatherResult.weather,
        });

        sendResponse({
          ok: true,
          settings: next,
          weather: weatherResult.weather,
          weatherStatus: weatherResult.status,
        });
        break;
      }

      case MSG.GET_WEATHER: {
        const result = await getWeatherNonBlocking(false);
        sendResponse({ ok: true, ...result });
        break;
      }

      case MSG.REFRESH_WEATHER: {
        const result = await getWeatherNonBlocking(true);
        sendResponse({ ok: true, ...result });
        break;
      }

      case MSG.RUN_EXTERNAL_CLASSIFIER: {
        const settings = await storage.getSettings();
        const rawSnapshot = message.payload?.snapshot;
        const snapshot = createDecisionSnapshot(rawSnapshot);
        const decision = await executeDecision(snapshot, {
          mode: settings.decisionEngineMode,
          proxyUrl: settings.externalProxyUrl,
          timeoutMs: settings.externalTimeoutMs,
        });
        sendResponse({ ok: true, decision });
        break;
      }

      case MSG.CLEAR_ALL_DATA: {
        const resetSettings = Boolean(message.payload?.resetSettings);
        await storage.clearAllUserData({ resetSettings });
        clearClassifierCache();
        await notifyYemeksepetiTabs({ type: MSG.DATA_CLEARED });
        sendResponse({ ok: true });
        break;
      }

      case MSG.GET_STATUS: {
        const [settings, session, pastOrders, cachedWeather] = await Promise.all([
          storage.getSettings(),
          storage.getSessionState(),
          storage.getPastOrders(),
          storage.getWeatherCache(),
        ]);

        // Yalnızca seçili şehre ait önbelleği döndür; farklı şehrin eski önbelleğini gösterme
        const loc = resolveLocation(settings);
        const matchingWeather =
          loc && cachedWeather?.locationKey === loc.key ? cachedWeather : null;

        sendResponse({
          ok: true,
          settings,
          candidateCount: Array.isArray(session?.candidates) ? session.candidates.length : 0,
          pastOrdersCount: Array.isArray(pastOrders?.orders) ? pastOrders.orders.length : 0,
          weather: matchingWeather,
        });
        break;
      }

      case MSG.OPEN_OPTIONS: {
        chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'UNKNOWN_MESSAGE_TYPE' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || 'INTERNAL_ERROR' });
  });

  return true;
});
