/**
 * Geliştirici Paneli (Yalnızca Geliştirici Modu etkinleştirildiğinde gösterilir).
 *
 * Akademik sunumda Jev / System One yaklaşımının karar mekanizmasını şeffaf biçimde
 * kanıtlamak için tasarlanmıştır. Buradaki aday listesi geliştirici denetim tablosudur;
 * normal kullanıcı arayüzünde yalnızca tek yemek gösterilir.
 *
 * Performans & Kaydırma Koruması:
 * - İlk açılışta tam panel iskeleti oluşturulur (`renderDevPanelHtml`).
 * - Sonraki canlı güncellemelerde panelin tamamı yeniden oluşturulmaz; `patchDevPanel`
 *   yalnızca gerçekten değişen metin/tablo düğümlerini günceller.
 * - Böylece `.st-dev-body` dikey `scrollTop`, `.st-dev-table-wrap` yatay `scrollLeft` ve
 *   `<details class="st-dev-details">` açık/kapalı durumu kesintisiz korunur.
 */

import { formatPriceTRY, fnv1aHash } from '../shared/normalize.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtScore(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(4);
}

function fmtClock(ts) {
  if (!ts || !Number.isFinite(ts)) return '--:--:--';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

const EVENT_TAG_MAP = {
  added: '[EKLENDİ]',
  updated: '[GÜNCELLENDİ]',
  rejected: '[REDDEDİLDİ]',
  removed: '[SİLİNDİ]',
};

function buildPoolDiagnosticsInnerHtml(diag) {
  if (!diag) {
    return '<div class="st-dev-note">Aday havuzu tanı kaydı yok.</div>';
  }

  const summary = `<div class="st-dev-note">Depolanan: <strong>${diag.totalStored}</strong> · Geçerli: <strong>${diag.validCount}</strong> · Filtrelenen: <strong>${diag.filteredCount}</strong> · Kapasite: <strong>${diag.maxCapacity}</strong></div>`;

  const filteredHtml =
    diag.filteredItems?.length > 0
      ? `<div class="st-dev-note" style="margin-top:4px;"><strong>Filtrelenenler:</strong> ${diag.filteredItems
          .map((f) => `${escapeHtml(f.name)} (${escapeHtml(f.reason)})`)
          .join('; ')}</div>`
      : '';

  const eventsHtml =
    diag.recentEvents?.length > 0
      ? `<ul style="margin:6px 0 0;padding-left:14px;font-size:10px;line-height:1.45;max-height:140px;overflow-y:auto;">${diag.recentEvents
          .slice(0, 14)
          .map((ev) => {
            const tag = EVENT_TAG_MAP[ev.type] || '[OLAY]';
            const dishPart = ev.name
              ? `<strong>${escapeHtml(ev.name)}</strong>${ev.restaurantName ? ` (${escapeHtml(ev.restaurantName)})` : ''}: `
              : '';
            return `<li><span style="color:#9ca3af;">${fmtClock(ev.at)}</span> <strong>${tag}</strong> ${dishPart}${escapeHtml(ev.reason)}</li>`;
          })
          .join('')}</ul>`
      : '<div class="st-dev-note" style="margin-top:4px;">Henüz ekleme/reddetme/silme olayı kaydedilmedi.</div>';

  return `${summary}${filteredHtml}${eventsHtml}`;
}

function computeDevPanelViewModel(state) {
  const {
    isDemo,
    hesitation,
    metrics,
    candidates = [],
    poolDiagnostics = null,
    lastDecision,
    weather,
    hasPastPreferences,
    pastOrdersCount,
    settings,
    pageType,
  } = state;

  const activeSignalsHtml =
    hesitation?.activeSignals?.length > 0
      ? hesitation.activeSignals
          .map(
            (s) =>
              `<li>${escapeHtml(s.label)}: <strong>${s.points} puan</strong> (${Math.round(
                s.intensity * 100
              )}%)</li>`
          )
          .join('')
      : '<li>Henüz aktif sinyal yok.</li>';

  const minorSignalsHtml =
    hesitation?.minorSignals?.length > 0
      ? `Eşik altı kısmi sinyaller (+${hesitation.minorSignalsSum} puan): ${hesitation.minorSignals
          .map((s) => `${escapeHtml(s.label)} (${s.points})`)
          .join(', ')}`
      : '';

  const signalSumHtml =
    hesitation && typeof hesitation.rawScore === 'number'
      ? `Sinyal toplamı: Aktif ${hesitation.activeSignalsSum ?? 0} + Kısmi ${hesitation.minorSignalsSum ?? 0} = <strong>${hesitation.rawScore}</strong> → Skor: <strong>${hesitation.score}/100</strong>`
      : '';

  const ranked = lastDecision?.rankedCandidates || [];
  const rankedById = new Map(ranked.map((entry) => [entry.candidate.candidateId, entry]));
  const winnerId = lastDecision?.winner?.candidateId || null;
  const usedExternalModel = Boolean(
    lastDecision &&
      lastDecision.providerName &&
      lastDecision.providerName !== 'local' &&
      !lastDecision.fallbackInfo?.triggered
  );

  // Gerçek aday havuzu ile tablo satırlarını her zaman %100 tutarlı tut:
  // Önce son kararda puanlanan güncel adayları sıralı göster, ardından sonradan eklenen yeni adayları ekle.
  let candidateRowsHtml = '';
  const liveIds = new Set(candidates.map((c) => c.candidateId));
  const orderedScored = ranked.filter((entry) => liveIds.has(entry.candidate.candidateId));
  const newlyAdded = candidates.filter((c) => !rankedById.has(c.candidateId));

  if (orderedScored.length > 0 || newlyAdded.length > 0) {
    const scoredRows = orderedScored.map((entry) => {
      const isWinner = entry.candidate.candidateId === winnerId;
      const fs = entry.factorScores || {};
      return `
        <tr class="${isWinner ? 'st-dev-winner-row' : ''}">
          <td class="st-dev-col-dish">
            <strong>${escapeHtml(entry.candidate.name)}</strong>${isWinner ? ' ★' : ''}
            <div style="color:#9ca3af;font-size:10px;">${escapeHtml(entry.candidate.restaurantName)} · ${escapeHtml(formatPriceTRY(entry.candidate.price))}</div>
          </td>
          <td><strong>${fmtScore(entry.totalScore)}</strong></td>
          <td>${fmtScore(entry.externalScore)}</td>
          <td>${fmtScore(entry.localScore)}</td>
          <td>${fmtScore(fs.sessionInterest)}</td>
          <td>${fmtScore(fs.pastPreference)}</td>
          <td>${fmtScore(fs.weatherFit)}</td>
          <td>${fmtScore(fs.timeOfDayFit)}</td>
          <td>${fmtScore(fs.priceFit)}</td>
        </tr>
      `;
    });

    const newRows = newlyAdded.map(
      (c) => `
        <tr>
          <td class="st-dev-col-dish">
            <strong>${escapeHtml(c.name)}</strong>
            <div style="color:#9ca3af;font-size:10px;">${escapeHtml(c.restaurantName)} · ${escapeHtml(formatPriceTRY(c.price))}</div>
          </td>
          <td colspan="8" style="color:#9ca3af;">
            Tık: ${c.clicks || 0}, Görünüm: ${c.views || 0}, Süre: ${Math.round((c.dwellTime || 0) / 1000)}sn${orderedScored.length > 0 ? ' · Yeni aday (henüz puanlanmadı)' : ''}
          </td>
        </tr>
      `
    );

    candidateRowsHtml = [...scoredRows, ...newRows].join('');
  } else {
    candidateRowsHtml =
      '<tr><td colspan="9" style="color:#9ca3af;">Aday havuzunda henüz geçerli yemek yok.</td></tr>';
  }

  const weatherText = weather
    ? `${weather.cityLabel} · ${weather.temperatureC}°C · ${weather.labelTr}${weather.isDemo ? ' (DEMO)' : ''}`
    : 'Pasif (şehir seçilmedi veya erişilemedi)';

  const prefText = hasPastPreferences
    ? `Aktif (${pastOrdersCount} geçmiş sipariş kaydı)`
    : 'Pasif (geçmiş sipariş yok — ağırlık dağıtıldı)';

  const priceFactorText = lastDecision?.factorStatus?.priceFit?.reasonTr
    ? lastDecision.factorStatus.priceFit.reasonTr
    : hasPastPreferences
      ? 'Aktif (geçmiş sipariş fiyat aralığı ile)'
      : 'Pasif (kullanıcı fiyat tercihi verisi yok — ağırlık dağıtıldı)';

  const modelDisplay = lastDecision
    ? usedExternalModel
      ? `${lastDecision.providerName} / ${lastDecision.modelName}${lastDecision.cacheHit ? ' (önbellek)' : ''}`
      : `${lastDecision.engineUsed || 'local-deterministic'}`
    : settings?.decisionEngineMode === 'external'
      ? 'Harici Sınıflandırıcı Proxy (hazır)'
      : 'Yerel Deterministik Motor';

  const tieBreakDisplay = lastDecision?.tieBreakInfo?.ruleLabelTr
    ? lastDecision.tieBreakInfo.ruleLabelTr
    : 'Henüz karar verilmedi';

  const winnerDisplay = lastDecision?.winner
    ? `${lastDecision.winner.name} (${fmtScore(lastDecision.winner.suitabilityScore)})`
    : 'Henüz karar verilmedi';

  const latencyDisplay =
    lastDecision?.decisionMs !== undefined
      ? `${lastDecision.decisionMs} ms${lastDecision.upstreamMs !== null && lastDecision.upstreamMs !== undefined ? ` (model API: ${lastDecision.upstreamMs} ms)` : ''}`
      : '—';

  const fallbackTriggered = Boolean(lastDecision?.fallbackInfo?.triggered);
  const fallbackSummary = fallbackTriggered
    ? lastDecision.fallbackInfo.summaryTr || lastDecision.fallbackInfo.messageTr || ''
    : '';
  const fallbackTechnical = fallbackTriggered
    ? lastDecision.fallbackInfo.technicalDetail || lastDecision.fallbackInfo.reason || ''
    : '';
  const fallbackKey = fallbackTriggered ? fnv1aHash(`${fallbackSummary}||${fallbackTechnical}`) : '';

  const paradigmNoteText = usedExternalModel
    ? `Not: ${lastDecision.providerName} modeli Jev / System One yaklaşımını taklit eden sınırlı aday puanlama adaptörüdür; doğrudan gerçek Jev modeli değildir.`
    : '';

  return {
    isDemo: Boolean(isDemo),
    statScore: `${hesitation?.score ?? 0} / ${hesitation?.threshold ?? settings?.hesitationThreshold ?? 55}`,
    statDuration: `${Math.round((metrics?.activeBrowsingMs || 0) / 1000)} sn`,
    statCandidates: `${candidates.length} aday · ${metrics?.totalClicks ?? 0} tık`,
    statSwitches: `${metrics?.restaurantSwitches ?? 0} geçiş · ${pageType || '-'}`,
    buttonStatusHtml: `Buton Durumu: <strong>${hesitation?.shouldShowButton ? 'GÖRÜNÜR' : 'GİZLİ'}</strong>${hesitation?.blockReason ? ` (${escapeHtml(hesitation.blockReason)})` : ''}`,
    signalsTitle: `Kararsızlık Sinyalleri (${hesitation?.activeSignals?.length ?? 0} aktif)`,
    activeSignalsHtml,
    minorSignalsHtml,
    signalSumHtml,
    weatherText,
    prefText,
    priceFactorText,
    modelDisplay,
    tieBreakDisplay,
    winnerDisplay,
    latencyDisplay,
    paradigmNoteText,
    fallbackTriggered,
    fallbackSummary,
    fallbackTechnical,
    fallbackKey,
    tableTitle: `Sınırlı Aday Havuzu & Puan Dağılımı (${candidates.length} aday)`,
    candidateRowsHtml,
    poolDiagInnerHtml: buildPoolDiagnosticsInnerHtml(poolDiagnostics),
    poolDiagSummaryLabel: poolDiagnostics
      ? `Aday Havuzu Tanı Günlüğü (${poolDiagnostics.validCount}/${poolDiagnostics.totalStored} geçerli · ${poolDiagnostics.recentEvents?.length || 0} olay)`
      : 'Aday Havuzu Tanı Günlüğü',
  };
}

function buildFallbackInnerHtml(vm, detailsOpen = false) {
  if (!vm.fallbackTriggered) return '';
  return `
    <div class="st-dev-warn">
      <div><strong>Yerel Motora Geri Dönüş:</strong> ${escapeHtml(vm.fallbackSummary)}</div>
      ${
        vm.fallbackTechnical
          ? `<details class="st-dev-details"${detailsOpen ? ' open' : ''}>
               <summary>Teknik ayrıntılar</summary>
               <code class="st-dev-code">${escapeHtml(vm.fallbackTechnical)}</code>
             </details>`
          : ''
      }
    </div>
  `;
}

export function renderDevPanelHtml(state) {
  const vm = computeDevPanelViewModel(state);

  return `
    <div class="st-dev-panel" role="region" aria-label="Şanslı Tabak Geliştirici Paneli">
      <div class="st-dev-header">
        <div class="st-dev-title">
          <span>Şanslı Tabak · Geliştirici Paneli</span>
          <span data-dev-field="demo-badge">${vm.isDemo ? '<span class="st-demo-badge">DEMO</span>' : ''}</span>
        </div>
        <button type="button" class="st-close-btn" data-action="close-dev" aria-label="Geliştirici panelini kapat" style="color:#d1d5db;">×</button>
      </div>

      <div class="st-dev-body">
        <div class="st-dev-grid">
          <div class="st-dev-stat">
            <div class="st-dev-stat-label">Kararsızlık Skoru / Eşik</div>
            <div class="st-dev-stat-val" data-dev-field="stat-score">${escapeHtml(vm.statScore)}</div>
          </div>
          <div class="st-dev-stat">
            <div class="st-dev-stat-label">Aktif İnceleme Süresi</div>
            <div class="st-dev-stat-val" data-dev-field="stat-duration">${escapeHtml(vm.statDuration)}</div>
          </div>
          <div class="st-dev-stat">
            <div class="st-dev-stat-label">Geçerli Aday / Tıklama</div>
            <div class="st-dev-stat-val" data-dev-field="stat-candidates">${escapeHtml(vm.statCandidates)}</div>
          </div>
          <div class="st-dev-stat">
            <div class="st-dev-stat-label">Restoran Geçişi / Sayfa</div>
            <div class="st-dev-stat-val" data-dev-field="stat-switches">${escapeHtml(vm.statSwitches)}</div>
          </div>
        </div>

        <div class="st-dev-note" data-dev-field="button-status">${vm.buttonStatusHtml}</div>

        <div class="st-dev-section">
          <div class="st-dev-section-title" data-dev-field="signals-title">${escapeHtml(vm.signalsTitle)}</div>
          <ul style="margin:0;padding-left:16px;" data-dev-field="signals-list">${vm.activeSignalsHtml}</ul>
          <div class="st-dev-note" data-dev-field="signals-minor"${vm.minorSignalsHtml ? '' : ' hidden'}>${vm.minorSignalsHtml}</div>
          <div class="st-dev-note" data-dev-field="signals-sum"${vm.signalSumHtml ? '' : ' hidden'}>${vm.signalSumHtml}</div>
        </div>

        <div class="st-dev-section">
          <div class="st-dev-section-title">Bağlam & Karar Motoru</div>
          <div><strong>Hava Durumu:</strong> <span data-dev-field="weather">${escapeHtml(vm.weatherText)}</span></div>
          <div><strong>Geçmiş Tercih Verisi:</strong> <span data-dev-field="prefs">${escapeHtml(vm.prefText)}</span></div>
          <div><strong>Fiyat Faktörü:</strong> <span data-dev-field="price-factor">${escapeHtml(vm.priceFactorText)}</span></div>
          <div><strong>Kullanılan Model / Motor:</strong> <span data-dev-field="model">${escapeHtml(vm.modelDisplay)}</span></div>
          <div><strong>Eşitlik Bozma Kuralı:</strong> <span data-dev-field="tie-break">${escapeHtml(vm.tieBreakDisplay)}</span></div>
          <div><strong>Seçilen Yemek:</strong> <span data-dev-field="winner">${escapeHtml(vm.winnerDisplay)}</span></div>
          <div><strong>Toplam Karar Gecikmesi:</strong> <span data-dev-field="latency">${escapeHtml(vm.latencyDisplay)}</span></div>
          <div class="st-dev-note" style="color:#93c5fd;" data-dev-field="paradigm-note"${vm.paradigmNoteText ? '' : ' hidden'}>${escapeHtml(vm.paradigmNoteText)}</div>
          <div data-dev-field="fallback" data-fallback-key="${escapeHtml(vm.fallbackKey)}">${buildFallbackInnerHtml(vm, false)}</div>
        </div>

        <div class="st-dev-section">
          <div class="st-dev-section-title" data-dev-field="table-title">${escapeHtml(vm.tableTitle)}</div>
          <p class="st-dev-note" style="margin-bottom:6px;">Geliştirici denetim tablosudur (yatay kaydırılabilir). Normal kullanıcıya yalnızca tek kazanan gösterilir. Puanlar kalibre edilmiş olasılık değil, 0–1 uygunluk puanıdır.</p>
          <div class="st-dev-table-wrap">
            <table class="st-dev-table">
              <thead>
                <tr>
                  <th>Aday</th>
                  <th>Nihai</th>
                  <th>Model</th>
                  <th>Yerel</th>
                  <th>İlgi</th>
                  <th>Geçmiş</th>
                  <th>Hava</th>
                  <th>Saat</th>
                  <th>Fiyat</th>
                </tr>
              </thead>
              <tbody data-dev-field="table-body">${vm.candidateRowsHtml}</tbody>
            </table>
          </div>

          <details class="st-dev-details" data-dev-details="pool-diag">
            <summary data-dev-field="pool-diag-summary">${escapeHtml(vm.poolDiagSummaryLabel)}</summary>
            <div data-dev-field="pool-diag-body">${vm.poolDiagInnerHtml}</div>
          </details>
        </div>

        <div class="st-dev-actions">
          <button type="button" class="st-dev-btn st-dev-btn-primary" data-action="dev-run-decision">Kararı Şimdi Test Et</button>
          <button type="button" class="st-dev-btn" data-action="dev-copy-dom">DOM Tanı Çıktısını Kopyala</button>
          <button type="button" class="st-dev-btn" data-action="dev-open-options">Ayarları Aç</button>
        </div>
      </div>
    </div>
  `;
}

function setTextIfChanged(root, field, value) {
  const el = root.querySelector(`[data-dev-field="${field}"]`);
  if (!el) return;
  const next = String(value ?? '');
  if (el.textContent !== next) {
    el.textContent = next;
  }
}

function setHtmlIfChanged(root, field, html, { toggleHidden = false } = {}) {
  const el = root.querySelector(`[data-dev-field="${field}"]`);
  if (!el) return;
  if (toggleHidden) {
    el.hidden = !html;
  }
  if (el.dataset.lastHtml !== html) {
    el.innerHTML = html;
    el.dataset.lastHtml = html;
  }
}

/**
 * Mevcut `.st-dev-panel` DOM düğümünü yeniden oluşturmadan yalnızca değişen alanları günceller.
 * Panelin `scrollTop`, tablonun `scrollLeft` ve `<details>` açık/kapalı durumunu korur.
 */
export function patchDevPanel(panelEl, state) {
  if (!panelEl) return false;
  const vm = computeDevPanelViewModel(state);

  const bodyEl = panelEl.querySelector('.st-dev-body');
  const tableWrapEl = panelEl.querySelector('.st-dev-table-wrap');
  const prevScrollTop = bodyEl ? bodyEl.scrollTop : 0;
  const prevScrollLeft = tableWrapEl ? tableWrapEl.scrollLeft : 0;

  setHtmlIfChanged(panelEl, 'demo-badge', vm.isDemo ? '<span class="st-demo-badge">DEMO</span>' : '');
  setTextIfChanged(panelEl, 'stat-score', vm.statScore);
  setTextIfChanged(panelEl, 'stat-duration', vm.statDuration);
  setTextIfChanged(panelEl, 'stat-candidates', vm.statCandidates);
  setTextIfChanged(panelEl, 'stat-switches', vm.statSwitches);
  setHtmlIfChanged(panelEl, 'button-status', vm.buttonStatusHtml);

  setTextIfChanged(panelEl, 'signals-title', vm.signalsTitle);
  setHtmlIfChanged(panelEl, 'signals-list', vm.activeSignalsHtml);
  setHtmlIfChanged(panelEl, 'signals-minor', vm.minorSignalsHtml, { toggleHidden: true });
  setHtmlIfChanged(panelEl, 'signals-sum', vm.signalSumHtml, { toggleHidden: true });

  setTextIfChanged(panelEl, 'weather', vm.weatherText);
  setTextIfChanged(panelEl, 'prefs', vm.prefText);
  setTextIfChanged(panelEl, 'price-factor', vm.priceFactorText);
  setTextIfChanged(panelEl, 'model', vm.modelDisplay);
  setTextIfChanged(panelEl, 'tie-break', vm.tieBreakDisplay);
  setTextIfChanged(panelEl, 'winner', vm.winnerDisplay);
  setTextIfChanged(panelEl, 'latency', vm.latencyDisplay);

  const paradigmEl = panelEl.querySelector('[data-dev-field="paradigm-note"]');
  if (paradigmEl) {
    paradigmEl.hidden = !vm.paradigmNoteText;
    if (paradigmEl.textContent !== vm.paradigmNoteText) {
      paradigmEl.textContent = vm.paradigmNoteText;
    }
  }

  // Teknik ayrıntılar (<details>) açık/kapalı durumunu koru; içerik değişmediyse DOM'a dokunma
  const fallbackHost = panelEl.querySelector('[data-dev-field="fallback"]');
  if (fallbackHost && fallbackHost.getAttribute('data-fallback-key') !== vm.fallbackKey) {
    const existingDetails = fallbackHost.querySelector('details.st-dev-details');
    const wasOpen = Boolean(existingDetails && existingDetails.open);
    fallbackHost.innerHTML = buildFallbackInnerHtml(vm, wasOpen);
    fallbackHost.setAttribute('data-fallback-key', vm.fallbackKey);
  }

  setTextIfChanged(panelEl, 'table-title', vm.tableTitle);
  setHtmlIfChanged(panelEl, 'table-body', vm.candidateRowsHtml);
  setTextIfChanged(panelEl, 'pool-diag-summary', vm.poolDiagSummaryLabel);
  setHtmlIfChanged(panelEl, 'pool-diag-body', vm.poolDiagInnerHtml);

  // Dikey ve yatay kaydırma konumlarını kesin olarak koru
  if (bodyEl && bodyEl.scrollTop !== prevScrollTop) {
    bodyEl.scrollTop = prevScrollTop;
  }
  if (tableWrapEl && tableWrapEl.scrollLeft !== prevScrollLeft) {
    tableWrapEl.scrollLeft = prevScrollLeft;
  }

  return true;
}

/**
 * Geliştirici paneli slot'unu yönetir:
 * - Panel henüz yoksa oluşturur (`renderDevPanelHtml`).
 * - Panel zaten varsa yalnızca değişen alanları yamalar (`patchDevPanel`), böylece kaydırma ve
 *   açılabilir ayrıntı durumları kesinlikle sıfırlanmaz.
 */
export function syncDevPanelSlot(slotEl, { visible, devData, isUserScrolling = false }) {
  if (!slotEl) return { action: 'noop' };

  if (!visible || !devData) {
    if (slotEl.firstElementChild) {
      slotEl.innerHTML = '';
    }
    return { action: 'hidden' };
  }

  const existingPanel = slotEl.querySelector('.st-dev-panel');
  if (!existingPanel) {
    slotEl.innerHTML = renderDevPanelHtml(devData);
    return { action: 'mounted' };
  }

  if (isUserScrolling) {
    return { action: 'deferred_scrolling' };
  }

  patchDevPanel(existingPanel, devData);
  return { action: 'patched' };
}
