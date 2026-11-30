/**
 * Karar Anı Snapshot Oluşturucu (DecisionSnapshot)
 * Karar motorunun girdisi tamamen dondurulmuş (immutable) bir anlık görüntüdür.
 * Karar fonksiyonunun içinde sistem saati (Date.now) kullanılmaz; zaman bilgisi snapshot üzerinden gelir.
 */

import { DEFAULT_DECISION_WEIGHTS } from '../config/defaults.js';
import { fnv1aHash } from '../shared/normalize.js';

export function deriveTimeOfDay(timestampMs, explicitHour = null) {
  const hour =
    typeof explicitHour === 'number' && Number.isFinite(explicitHour)
      ? ((Math.floor(explicitHour) % 24) + 24) % 24
      : typeof timestampMs === 'number' && Number.isFinite(timestampMs)
        ? new Date(timestampMs).getHours()
        : null;

  if (hour === null) return null;

  let period = 'dinner';
  let labelTr = 'Akşam';
  if (hour >= 6 && hour < 11) {
    period = 'morning';
    labelTr = 'Sabah';
  } else if (hour >= 11 && hour < 15) {
    period = 'lunch';
    labelTr = 'Öğle';
  } else if (hour >= 15 && hour < 18) {
    period = 'afternoon';
    labelTr = 'İkindi';
  } else if (hour >= 18 && hour < 22) {
    period = 'dinner';
    labelTr = 'Akşam';
  } else {
    period = 'late_night';
    labelTr = 'Gece';
  }

  return Object.freeze({ hour, period, labelTr });
}

function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

/**
 * Snapshot içeriğinden deterministik özet kimliği üretir (harici model önbelleklemesi için).
 */
export function computeSnapshotHash(snapshot) {
  const canonical = {
    candidates: (snapshot.candidates || [])
      .map((c) => ({
        id: c.candidateId,
        p: c.price,
        c: c.clicks,
        v: c.views,
        d: Math.round((c.dwellTime || 0) / 500),
        a: c.addedToCart ? 1 : 0,
        av: c.availability,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    weather: snapshot.weather
      ? { t: Math.round(snapshot.weather.temperatureC ?? 0), cond: snapshot.weather.condition }
      : null,
    timePeriod: snapshot.timeOfDay?.period || null,
    prefCount: snapshot.preferences?.totalOrders || 0,
    priceMed: snapshot.pricePreference?.medianPrice ?? null,
    weights: snapshot.weights,
  };
  return `snap-${fnv1aHash(JSON.stringify(canonical))}`;
}

export function createDecisionSnapshot(input = {}) {
  const timestamp =
    typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
      ? input.timestamp
      : 0;

  const candidates = Array.isArray(input.candidates)
    ? input.candidates.map((c) => ({ ...c }))
    : [];

  const timeOfDay =
    input.timeOfDay === null
      ? null
      : input.timeOfDay && typeof input.timeOfDay.hour === 'number'
        ? deriveTimeOfDay(timestamp, input.timeOfDay.hour)
        : deriveTimeOfDay(timestamp);

  const weights = {
    ...DEFAULT_DECISION_WEIGHTS,
    ...(input.weights || {}),
  };

  const snapshot = {
    timestamp,
    candidates,
    behavior: input.behavior ? { ...input.behavior } : {},
    preferences: input.preferences ? structuredClone(input.preferences) : null,
    weather: input.weather ? { ...input.weather } : null,
    timeOfDay,
    pricePreference: input.pricePreference ? { ...input.pricePreference } : null,
    weights,
    excludeNonMainItems:
      typeof input.excludeNonMainItems === 'boolean' ? input.excludeNonMainItems : true,
  };

  snapshot.snapshotHash = computeSnapshotHash(snapshot);
  return deepFreeze(snapshot);
}
