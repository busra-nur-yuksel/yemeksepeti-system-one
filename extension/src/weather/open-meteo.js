/**
 * Open-Meteo Hava Durumu Entegrasyonu
 * - API anahtarı gerektirmez.
 * - ~30 dakika önbellekleme desteği sağlar.
 * - Şehir seçilmeden konum varsaymaz.
 * - Ağ/API hatasında sistemin çalışmasını engellemez (null döner).
 */

import { WEATHER_CACHE_TTL_MS } from '../config/defaults.js';
import { findCityByCode } from './cities-tr.js';

export function mapWmoCodeToTurkish(code) {
  const c = Number(code);
  if (c === 0) return { condition: 'clear', labelTr: 'Açık', isRainy: false };
  if ([1, 2, 3].includes(c)) return { condition: 'cloudy', labelTr: 'Parçalı / Çok Bulutlu', isRainy: false };
  if ([45, 48].includes(c)) return { condition: 'fog', labelTr: 'Sisli', isRainy: false };
  if ([51, 53, 55, 56, 57].includes(c)) return { condition: 'drizzle', labelTr: 'Çiseleyen Yağmur', isRainy: true };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(c)) return { condition: 'rain', labelTr: 'Yağmurlu', isRainy: true };
  if ([71, 73, 75, 77, 85, 86].includes(c)) return { condition: 'snow', labelTr: 'Karlı', isRainy: true };
  if ([95, 96, 99].includes(c)) return { condition: 'storm', labelTr: 'Fırtınalı / Sağanak', isRainy: true };
  return { condition: 'unknown', labelTr: 'Bilinmiyor', isRainy: false };
}

export function resolveLocation(settings) {
  if (!settings || !settings.weatherEnabled) return null;

  if (settings.useGeolocation && settings.geoCoords && Number.isFinite(settings.geoCoords.lat)) {
    return {
      key: `geo:${settings.geoCoords.lat.toFixed(2)},${settings.geoCoords.lon.toFixed(2)}`,
      label: settings.geoCoords.label || 'Tarayıcı Konumu',
      lat: settings.geoCoords.lat,
      lon: settings.geoCoords.lon,
    };
  }

  if (settings.cityCode) {
    const city = findCityByCode(settings.cityCode);
    if (city) {
      return {
        key: `city:${city.code}`,
        label: city.name,
        lat: city.lat,
        lon: city.lon,
      };
    }
  }

  // Kullanıcı şehir seçmediyse veya konum izni vermediyse kesin konum varsayma
  return null;
}

export function isWeatherCacheValid(cached, locationKey, now = Date.now()) {
  if (!cached || !locationKey) return false;
  if (cached.locationKey !== locationKey) return false;
  if (typeof cached.fetchedAt !== 'number') return false;
  return now - cached.fetchedAt < WEATHER_CACHE_TTL_MS;
}

export async function fetchWeatherFromOpenMeteo(location, options = {}) {
  if (!location) return null;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs || 4000;
  const now = options.now || Date.now();

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(location.lat)}` +
    `&longitude=${encodeURIComponent(location.lon)}` +
    `&current=temperature_2m,precipitation,weather_code&timezone=auto`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: controller?.signal,
    });
    if (!res.ok) {
      return null;
    }
    const data = await res.json();
    const cur = data?.current;
    if (!cur || typeof cur.temperature_2m !== 'number') {
      return null;
    }
    const mapped = mapWmoCodeToTurkish(cur.weather_code);
    const precipitationMm = typeof cur.precipitation === 'number' ? cur.precipitation : 0;

    return {
      locationKey: location.key,
      cityLabel: location.label,
      temperatureC: Math.round(cur.temperature_2m * 10) / 10,
      precipitationMm,
      weatherCode: cur.weather_code,
      condition: mapped.condition,
      labelTr: mapped.labelTr,
      isRainy: mapped.isRainy || precipitationMm > 0.2,
      fetchedAt: now,
      source: 'open-meteo',
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
