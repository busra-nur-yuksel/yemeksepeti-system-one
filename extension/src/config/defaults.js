/**
 * Merkezi yapılandırma ve varsayılan değerler — Şanslı Tabak
 * Geliştirici modundan eşik değerleri ve ağırlıklar güvenli biçimde değiştirilebilir.
 */

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'st_settings_v1',
  SESSION_STATE: 'st_session_state_v1',
  PAST_ORDERS: 'st_past_orders_v1',
  WEATHER_CACHE: 'st_weather_cache_v1',
  DISMISSAL_STATE: 'st_dismissal_state_v1',
  PENDING_NAV: 'st_pending_nav_v1',
  // Demo modu verileri gerçek kullanıcı verilerinden tamamen izole tutulur
  DEMO_STATE: 'st_demo_state_v1',
});

export const DEFAULT_HESITATION_WEIGHTS = Object.freeze({
  distinctDishes: 0.25,     // Farklı yemekleri inceleme (%25)
  repeatViews: 0.20,        // Aynı yemekleri tekrar inceleme (%20)
  restaurantSwitches: 0.20, // Restoranlar arasında geçiş (%20)
  activeDuration: 0.15,     // Siparişe ilerlemeden geçen aktif süre (%15)
  cartChurn: 0.15,          // Sepete ürün ekleyip çıkarma (%15)
  scrollReversals: 0.05,    // Tekrarlanan ileri-geri kaydırma (%5)
});

export const DEFAULT_DECISION_WEIGHTS = Object.freeze({
  sessionInterest: 0.45, // Mevcut oturumdaki kullanıcı ilgisi (%45)
  pastPreference: 0.25,  // Geçmiş sipariş ve tercih uyumu (%25)
  weatherFit: 0.15,      // Hava durumuna uygunluk (%15)
  timeOfDayFit: 0.10,    // Günün saatine uygunluk (%10)
  priceFit: 0.05,        // Fiyat tercihlerine uygunluk (%5)
});

export const DEFAULT_HESITATION_LIMITS = Object.freeze({
  distinctDishesTarget: 6,      // 6 farklı yemek incelemesi tam sinyal verir
  repeatViewsTarget: 3,         // 3 tekrar inceleme tam sinyal verir
  restaurantSwitchesTarget: 3,  // 3 restoran geçişi tam sinyal verir
  activeDurationMsTarget: 240000, // 4 dakika aktif gezinme tam sinyal verir
  cartChurnTarget: 2,           // 2 ekle-çıkar olayı tam sinyal verir
  scrollReversalsTarget: 8,     // 8 yön değişimi tam sinyal verir
  minActiveSignals: 2,          // En az 2 farklı anlamlı davranış sinyali zorunlu
  minValidCandidates: 2,        // En az 2 geçerli yemek adayı zorunlu
  signalActivationFloor: 0.25,  // Bir sinyalin "aktif" sayılması için alt eşik (0-1)
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  cityCode: '',                 // Kullanıcı seçmeden konum varsayılmaz
  useGeolocation: false,
  geoCoords: null,              // { lat, lon, label } yalnızca açık izinle
  weatherEnabled: true,
  allowPastOrdersAnalysis: false, // Açık kullanıcı izni gerektirir
  developerMode: false,
  demoMode: false,

  // Geliştirici ayarları
  hesitationThreshold: 55,      // 0-100 arası başlangıç eşiği
  cooldownMinutes: 10,          // Kapatma sonrası bekleme süresi (varsayılan 10 dk)
  decisionEngineMode: 'local',  // 'local' | 'external'
  externalProxyUrl: 'http://127.0.0.1:8787',
  externalTimeoutMs: 3500,
  decisionWeights: { ...DEFAULT_DECISION_WEIGHTS },
  hesitationWeights: { ...DEFAULT_HESITATION_WEIGHTS },
  excludeNonMainItems: true,    // Sos, ekstra ve tekil içecekleri hariç tut
});

export const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000; // 30 dakika
export const ACTIVE_DWELL_TICK_MS = 1000;           // 1 sn aktif süre sayacı
export const IDLE_CUTOFF_MS = 45 * 1000;            // 45 sn etkileşimsiz kalınca aktif sayma
export const CARD_VISIBLE_MIN_MS = 1200;            // Bir kartın gerçek görüntülenme sayılması için en az 1.2 sn görünürlük
export const HYSTERESIS_DROP_BUFFER = 8;            // Buton açıldıktan sonra sürekli yanıp sönmeyi önleme tamponu
export const MAX_CANDIDATES_STORED = 80;
export const CANDIDATE_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 saat: doğrulanamayan eski oturum adaylarını süresiz tutma

export function mergeSettings(partial = {}) {
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    decisionWeights: {
      ...DEFAULT_DECISION_WEIGHTS,
      ...(partial?.decisionWeights || {}),
    },
    hesitationWeights: {
      ...DEFAULT_HESITATION_WEIGHTS,
      ...(partial?.hesitationWeights || {}),
    },
  };
}
