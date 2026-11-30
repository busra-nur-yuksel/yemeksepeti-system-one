import { TURKEY_CITIES, findCityByCode } from '../weather/cities-tr.js';
import {
  DEFAULT_DECISION_WEIGHTS,
  DEFAULT_SETTINGS,
} from '../config/defaults.js';
import { MSG } from '../shared/messages.js';
import { StorageManager } from '../storage/storage-manager.js';

const $ = (id) => document.getElementById(id);
const storage = new StorageManager();

let currentGeoCoords = null;
let useGeolocation = false;
let lastSavedCityCode = '';
let lastWeather = null;

function sendBg(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false });
        }
      });
    } catch {
      resolve({ ok: false });
    }
  });
}

function normalizeCityCode(code) {
  const raw = String(code ?? '').trim();
  if (!raw) return '';
  return raw.padStart(2, '0');
}

function populateCities() {
  const select = $('cityCode');
  for (const city of TURKEY_CITIES) {
    const opt = document.createElement('option');
    opt.value = city.code;
    opt.textContent = `${city.code} — ${city.name}`;
    select.appendChild(opt);
  }
}

function updateDevSectionVisibility() {
  const isDev = $('developerMode').checked;
  $('devSection').hidden = !isDev;
  const isExternal = $('decisionEngineMode').value === 'external';
  $('externalConfigRow').style.display = isExternal ? 'grid' : 'none';
}

/**
 * Şehir seçimi ve hava durumu durum metnini tutarlı biçimde üretir.
 * Şehir seçiliyken asla "Henüz şehir seçilmedi" göstermez.
 */
export function formatWeatherStatusMessage({
  weatherEnabled,
  selectedCityCode,
  savedCityCode,
  useGeo,
  geoCoords,
  weather,
  weatherStatus,
}) {
  if (!weatherEnabled) {
    return 'Hava durumu faktörü devre dışı.';
  }

  const normSelected = normalizeCityCode(selectedCityCode);
  const normSaved = normalizeCityCode(savedCityCode);

  // Kullanıcı açılır listeden yeni bir il seçti ama henüz kaydetmediyse
  if (normSelected && normSelected !== normSaved) {
    const city = findCityByCode(normSelected);
    const label = city ? `${city.code} — ${city.name}` : normSelected;
    return `Seçilen şehir: ${label} (Henüz kaydedilmedi — "Ayarları Kaydet" butonuna basın).`;
  }

  if (useGeo && geoCoords && !normSelected) {
    if (weather) {
      return `Güncel hava durumu: ${weather.cityLabel} · ${weather.temperatureC}°C · ${weather.labelTr}`;
    }
    if (weatherStatus === 'fetch_failed') {
      return 'Tarayıcı konumu seçili ancak Open-Meteo hava durumu servisine şu an ulaşılamadı.';
    }
    return 'Tarayıcı konumu seçili; hava durumu verisi yükleniyor...';
  }

  if (normSelected) {
    const city = findCityByCode(normSelected);
    const cityName = city?.name || normSelected;
    const expectedKey = `city:${normSelected}`;
    if (weather && weather.locationKey === expectedKey) {
      return `Güncel hava durumu: ${weather.cityLabel} · ${weather.temperatureC}°C · ${weather.labelTr}`;
    }
    if (weatherStatus === 'fetch_failed') {
      return `${cityName} seçili, ancak Open-Meteo hava durumu servisine şu an ulaşılamadı (sistem hava durumu olmadan çalışmaya devam eder).`;
    }
    return `${cityName} seçili; hava durumu Open-Meteo üzerinden güncelleniyor...`;
  }

  return 'Henüz şehir seçilmedi. Hava durumu puanlaması şehir seçildiğinde etkinleşir.';
}

function renderWeatherStatus(weather, settings, weatherStatus = null) {
  const el = $('weatherStatus');
  if (!el) return;
  el.textContent = formatWeatherStatusMessage({
    weatherEnabled: $('weatherEnabled')?.checked ?? Boolean(settings?.weatherEnabled),
    selectedCityCode: $('cityCode')?.value ?? settings?.cityCode ?? '',
    savedCityCode: lastSavedCityCode,
    useGeo: useGeolocation,
    geoCoords: currentGeoCoords,
    weather,
    weatherStatus,
  });
  el.classList.add('visible');
}

function showBanner(msg, isError = false) {
  const banner = $('saveBanner');
  if (!banner) return;
  banner.textContent = msg;
  banner.style.color = isError ? '#dc2626' : '#047857';
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => {
    banner.textContent = '';
  }, 4500);
}

function fillForm(settings) {
  const cityCode = normalizeCityCode(settings.cityCode);
  lastSavedCityCode = cityCode;

  $('enabled').checked = Boolean(settings.enabled);
  $('cityCode').value = cityCode;
  $('weatherEnabled').checked = Boolean(settings.weatherEnabled);
  $('allowPastOrdersAnalysis').checked = Boolean(settings.allowPastOrdersAnalysis);
  $('demoMode').checked = Boolean(settings.demoMode);
  $('developerMode').checked = Boolean(settings.developerMode);

  currentGeoCoords = settings.geoCoords || null;
  useGeolocation = Boolean(settings.useGeolocation);

  $('hesitationThreshold').value = settings.hesitationThreshold;
  $('cooldownMinutes').value = settings.cooldownMinutes;
  $('decisionEngineMode').value = settings.decisionEngineMode || 'local';
  $('externalProxyUrl').value = settings.externalProxyUrl || DEFAULT_SETTINGS.externalProxyUrl;
  $('externalTimeoutMs').value = settings.externalTimeoutMs || DEFAULT_SETTINGS.externalTimeoutMs;

  const w = settings.decisionWeights || DEFAULT_DECISION_WEIGHTS;
  $('wSessionInterest').value = Math.round((w.sessionInterest ?? 0.45) * 100);
  $('wPastPreference').value = Math.round((w.pastPreference ?? 0.25) * 100);
  $('wWeatherFit').value = Math.round((w.weatherFit ?? 0.15) * 100);
  $('wTimeOfDayFit').value = Math.round((w.timeOfDayFit ?? 0.10) * 100);
  $('wPriceFit').value = Math.round((w.priceFit ?? 0.05) * 100);

  updateDevSectionVisibility();
}

async function loadState() {
  let status = await sendBg({ type: MSG.GET_STATUS });
  if (!status?.ok || !status.settings) {
    // Service worker uykudaysa yerel depolamadan doğrudan oku
    const [settings, session, pastOrders, weather] = await Promise.all([
      storage.getSettings(),
      storage.getSessionState(),
      storage.getPastOrders(),
      storage.getWeatherCache(),
    ]);
    status = {
      ok: true,
      settings,
      candidateCount: Array.isArray(session?.candidates) ? session.candidates.length : 0,
      pastOrdersCount: Array.isArray(pastOrders?.orders) ? pastOrders.orders.length : 0,
      weather,
    };
  }

  fillForm(status.settings);
  lastWeather = status.weather || null;
  renderWeatherStatus(lastWeather, status.settings);
  $('dataSummary').textContent = `Yerel kayıtlar: ${status.candidateCount} aday, ${status.pastOrdersCount} geçmiş sipariş özeti.`;

  // Kayıtlı şehir/konum varsa ve eşleşen güncel hava verisi yoksa açılışta hemen yenile
  const normCity = normalizeCityCode(status.settings.cityCode);
  const expectedKey = normCity ? `city:${normCity}` : null;
  if (
    status.settings.weatherEnabled &&
    (normCity || status.settings.useGeolocation) &&
    (!lastWeather || (expectedKey && lastWeather.locationKey !== expectedKey))
  ) {
    const refreshed = await sendBg({ type: MSG.REFRESH_WEATHER });
    if (refreshed?.ok) {
      lastWeather = refreshed.weather || null;
      renderWeatherStatus(lastWeather, status.settings, refreshed.status);
    }
  }
}

async function saveForm() {
  const mode = $('decisionEngineMode').value;

  if (mode === 'external' && chrome.permissions?.request) {
    try {
      await chrome.permissions.request({ origins: ['http://127.0.0.1/*', 'http://localhost/*'] });
    } catch {
      // Kullanıcı izni reddederse yerel motor geri dönüşü yine çalışır
    }
  }

  const cityCode = normalizeCityCode($('cityCode').value);
  if (cityCode) {
    useGeolocation = false;
  }

  const payload = {
    enabled: $('enabled').checked,
    cityCode,
    useGeolocation,
    geoCoords: useGeolocation ? currentGeoCoords : null,
    weatherEnabled: $('weatherEnabled').checked,
    allowPastOrdersAnalysis: $('allowPastOrdersAnalysis').checked,
    demoMode: $('demoMode').checked,
    developerMode: $('developerMode').checked,
    hesitationThreshold: Math.min(100, Math.max(10, Number($('hesitationThreshold').value) || 55)),
    cooldownMinutes: Math.min(120, Math.max(1, Number($('cooldownMinutes').value) || 10)),
    decisionEngineMode: mode,
    externalProxyUrl: $('externalProxyUrl').value.trim() || DEFAULT_SETTINGS.externalProxyUrl,
    externalTimeoutMs: Math.min(10000, Math.max(500, Number($('externalTimeoutMs').value) || 2500)),
    decisionWeights: {
      sessionInterest: Math.max(0, Number($('wSessionInterest').value) || 0) / 100,
      pastPreference: Math.max(0, Number($('wPastPreference').value) || 0) / 100,
      weatherFit: Math.max(0, Number($('wWeatherFit').value) || 0) / 100,
      timeOfDayFit: Math.max(0, Number($('wTimeOfDayFit').value) || 0) / 100,
      priceFit: Math.max(0, Number($('wPriceFit').value) || 0) / 100,
    },
  };

  showBanner('Kaydediliyor...');
  let res = await sendBg({ type: MSG.SAVE_SETTINGS, payload });

  // Service worker yanıt vermezse yerel depolamaya doğrudan yaz
  if (!res?.ok) {
    const saved = await storage.saveSettings(payload);
    res = { ok: true, settings: saved, weather: null, weatherStatus: 'fetch_failed' };
  }

  lastSavedCityCode = normalizeCityCode(res.settings.cityCode);
  lastWeather = res.weather || null;
  showBanner('Ayarlar kaydedildi.');
  renderWeatherStatus(lastWeather, res.settings, res.weatherStatus);
}

function requestBrowserGeolocation() {
  if (!navigator.geolocation) {
    showBanner('Tarayıcınız konum servisini desteklemiyor.', true);
    return;
  }
  showBanner('Konum izni bekleniyor...');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      currentGeoCoords = {
        lat: Math.round(pos.coords.latitude * 1000) / 1000,
        lon: Math.round(pos.coords.longitude * 1000) / 1000,
        label: 'Tarayıcı Konumu',
      };
      useGeolocation = true;
      $('cityCode').value = '';
      renderWeatherStatus(null, { weatherEnabled: $('weatherEnabled').checked });
      showBanner('Konum alındı. Etkinleştirmek için "Ayarları Kaydet" butonuna basın.');
    },
    () => {
      showBanner('Konum izni verilmedi. İsterseniz listeden il seçebilirsiniz.', true);
    },
    { timeout: 6000 }
  );
}

async function clearAllLocalData() {
  const confirmed = window.confirm(
    'İncelenen yemek adayları, oturum davranışları, geçmiş sipariş özetleri, hava durumu önbelleği ve demo kayıtlarının tamamı silinecek. Onaylıyor musunuz?'
  );
  if (!confirmed) return;

  const res = await sendBg({ type: MSG.CLEAR_ALL_DATA, payload: { resetSettings: false } });
  if (res?.ok) {
    showBanner('Tüm yerel verileriniz silindi.');
    await loadState();
  } else {
    showBanner('Veriler silinirken bir hata oluştu.', true);
  }
}

function resetDevDefaults() {
  $('hesitationThreshold').value = DEFAULT_SETTINGS.hesitationThreshold;
  $('cooldownMinutes').value = DEFAULT_SETTINGS.cooldownMinutes;
  $('wSessionInterest').value = 45;
  $('wPastPreference').value = 25;
  $('wWeatherFit').value = 15;
  $('wTimeOfDayFit').value = 10;
  $('wPriceFit').value = 5;
  $('decisionEngineMode').value = 'local';
  $('externalProxyUrl').value = DEFAULT_SETTINGS.externalProxyUrl;
  $('externalTimeoutMs').value = DEFAULT_SETTINGS.externalTimeoutMs;
  updateDevSectionVisibility();
  showBanner('Varsayılan değerler yüklendi. Kaydetmek için "Ayarları Kaydet" butonuna basın.');
}

// Tarayıcı ortamında (options.html) formu başlat; birim testlerinde saf fonksiyon import edilebilir
if (typeof document !== 'undefined' && $('cityCode')) {
  populateCities();
  loadState();

  $('cityCode').addEventListener('change', () => {
    if ($('cityCode').value) {
      useGeolocation = false;
    }
    renderWeatherStatus(lastWeather, {
      weatherEnabled: $('weatherEnabled').checked,
      cityCode: $('cityCode').value,
    });
  });
  $('weatherEnabled').addEventListener('change', () => {
    renderWeatherStatus(lastWeather, {
      weatherEnabled: $('weatherEnabled').checked,
      cityCode: $('cityCode').value,
    });
  });
  $('developerMode').addEventListener('change', updateDevSectionVisibility);
  $('decisionEngineMode').addEventListener('change', updateDevSectionVisibility);
  $('saveBtn').addEventListener('click', saveForm);
  $('useGeoBtn').addEventListener('click', requestBrowserGeolocation);
  $('clearDataBtn').addEventListener('click', clearAllLocalData);
  $('resetDevDefaultsBtn').addEventListener('click', resetDevDefaults);
}
