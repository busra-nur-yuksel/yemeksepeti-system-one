import { MSG } from '../shared/messages.js';

chrome.runtime.sendMessage({ type: MSG.GET_STATUS }, (res) => {
  const box = document.getElementById('statusBox');
  if (!res?.ok) {
    box.textContent = 'Eklenti durumu okunamadı.';
    return;
  }
  const s = res.settings;
  const lines = [
    `Durum: ${s.enabled ? 'Aktif' : 'Devre Dışı'}${s.demoMode ? ' (DEMO)' : ''}`,
    `Oturumdaki aday sayısı: ${res.candidateCount}`,
    `Hava durumu: ${res.weather ? `${res.weather.cityLabel}, ${res.weather.temperatureC}°C` : 'Seçilmedi'}`,
    `Motor: ${s.decisionEngineMode === 'external' ? 'Harici Proxy + Yerel Yedek' : 'Yerel Deterministik'}`,
  ];
  box.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
});

document.getElementById('openOptionsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
