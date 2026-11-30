import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  renderDevPanelHtml,
  patchDevPanel,
  syncDevPanelSlot,
} from '../extension/src/ui/dev-panel.js';

function makeDevState(overrides = {}) {
  const candidates = overrides.candidates || [
    {
      candidateId: 'cand-1',
      name: 'Sucuklu Pide',
      restaurantName: 'Pideci',
      price: 442,
      clicks: 3,
      views: 4,
      dwellTime: 18000,
    },
    {
      candidateId: 'cand-2',
      name: 'Mercimek Çorbası',
      restaurantName: 'Çorbacı',
      price: 130,
      clicks: 1,
      views: 2,
      dwellTime: 7000,
    },
  ];

  return {
    isDemo: false,
    hesitation: overrides.hesitation || {
      score: 52,
      rawScore: 52.0,
      activeSignalsSum: 47.3,
      minorSignalsSum: 4.7,
      threshold: 55,
      shouldShowButton: false,
      blockReason: 'Kararsızlık skoru eşiğin altında (52/55)',
      activeSignals: [
        { key: 'distinctDishes', label: 'Çok sayıda farklı yemek inceleme', intensity: 1, points: 25 },
        { key: 'restaurantSwitches', label: 'Restoranlar arasında geçiş yapma', intensity: 0.67, points: 13.3 },
        { key: 'activeDuration', label: 'Siparişe geçmeden aktif gezinme süresi', intensity: 0.6, points: 9.0 },
      ],
      minorSignals: [
        { key: 'repeatViews', label: 'Aynı yemeklere tekrar bakma', intensity: 0.2, points: 4.7 },
      ],
    },
    metrics: overrides.metrics || {
      activeBrowsingMs: 142_000,
      totalClicks: 6,
      restaurantSwitches: 2,
    },
    candidates,
    lastDecision: overrides.lastDecision || {
      ok: true,
      providerName: 'local',
      modelName: 'local-deterministic',
      engineUsed: 'local-deterministic (geri dönüş)',
      decisionMs: 1.2,
      winner: {
        candidateId: 'cand-1',
        name: 'Sucuklu Pide',
        suitabilityScore: 0.8542,
      },
      tieBreakInfo: {
        hadTie: false,
        ruleLabelTr: 'En yüksek uygunluk puanı — eşitlik yok (0.8542 > 0.6100)',
      },
      factorStatus: {
        priceFit: { active: false, reasonTr: 'Pasif: Kullanıcı fiyat tercihi yok.' },
      },
      fallbackInfo: {
        triggered: true,
        reason: 'MISSING_CANDIDATES',
        summaryTr: 'Model 3 adayı eksik bıraktığı için yerel deterministik motor kullanıldı.',
        technicalDetail: 'UPSTREAM_SCHEMA_VIOLATION:MISSING_CANDIDATES:a,b,c',
      },
      rankedCandidates: [
        {
          candidate: candidates[0],
          totalScore: 0.8542,
          externalScore: null,
          localScore: 0.8542,
          factorScores: { sessionInterest: 0.9, pastPreference: null, weatherFit: 0.8, timeOfDayFit: 0.88, priceFit: null },
        },
        {
          candidate: candidates[1],
          totalScore: 0.61,
          externalScore: null,
          localScore: 0.61,
          factorScores: { sessionInterest: 0.4, pastPreference: null, weatherFit: 0.95, timeOfDayFit: 0.76, priceFit: null },
        },
      ],
    },
    weather: { cityLabel: 'Samsun', temperatureC: 9.7, labelTr: 'Yağmurlu', isDemo: false },
    hasPastPreferences: false,
    pastOrdersCount: 0,
    settings: { hesitationThreshold: 55, decisionEngineMode: 'external' },
    pageType: 'restaurant_menu',
  };
}

test('Geliştirici Paneli hedefli yamalama: dikey scrollTop, yatay scrollLeft ve sabit DOM düğümleri canlı güncellemelerde korunur', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="slot"></div></body></html>');
  const slot = dom.window.document.getElementById('slot');

  // 1) İlk mount
  const state1 = makeDevState();
  const r1 = syncDevPanelSlot(slot, { visible: true, devData: state1, isUserScrolling: false });
  assert.equal(r1.action, 'mounted');

  const panelEl = slot.querySelector('.st-dev-panel');
  const headerEl = slot.querySelector('.st-dev-header');
  const closeBtnEl = slot.querySelector('[data-action="close-dev"]');
  const bodyEl = slot.querySelector('.st-dev-body');
  const tableWrapEl = slot.querySelector('.st-dev-table-wrap');
  const tbodyEl = slot.querySelector('[data-dev-field="table-body"]');

  assert.ok(panelEl && headerEl && closeBtnEl && bodyEl && tableWrapEl && tbodyEl);

  // Kullanıcı paneli dikey ve tabloyu yatay kaydırıyor
  bodyEl.scrollTop = 260;
  tableWrapEl.scrollLeft = 180;

  // 2) 1 saniye sonra otomatik güncelleme: kararsızlık skoru 52 -> 56, süre 142 -> 143 sn
  const state2 = makeDevState({
    hesitation: { ...state1.hesitation, score: 56, rawScore: 56.0, shouldShowButton: true, blockReason: null },
    metrics: { ...state1.metrics, activeBrowsingMs: 143_000 },
  });
  const r2 = syncDevPanelSlot(slot, { visible: true, devData: state2, isUserScrolling: false });
  assert.equal(r2.action, 'patched');

  // Aynı DOM referansları korunmuş olmalı (panel sıfırdan yeniden oluşturulmadı!)
  assert.equal(slot.querySelector('.st-dev-panel'), panelEl);
  assert.equal(slot.querySelector('.st-dev-header'), headerEl);
  assert.equal(slot.querySelector('[data-action="close-dev"]'), closeBtnEl);
  assert.equal(slot.querySelector('.st-dev-body'), bodyEl);
  assert.equal(slot.querySelector('.st-dev-table-wrap'), tableWrapEl);

  // Kaydırma konumları bozulmamış olmalı
  assert.equal(bodyEl.scrollTop, 260);
  assert.equal(tableWrapEl.scrollLeft, 180);

  // Canlı kararsızlık skoru ve süre gerçekten güncellenmiş olmalı
  assert.equal(panelEl.querySelector('[data-dev-field="stat-score"]').textContent, '56 / 55');
  assert.equal(panelEl.querySelector('[data-dev-field="stat-duration"]').textContent, '143 sn');
});

test('Kullanıcı aktif kaydırma yaparken otomatik güncelleme ertelenir ve kaydırma konumuna müdahale etmez', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="slot"></div></body></html>');
  const slot = dom.window.document.getElementById('slot');

  const state1 = makeDevState();
  syncDevPanelSlot(slot, { visible: true, devData: state1, isUserScrolling: false });

  const bodyEl = slot.querySelector('.st-dev-body');
  const tableWrapEl = slot.querySelector('.st-dev-table-wrap');
  bodyEl.scrollTop = 315;
  tableWrapEl.scrollLeft = 95;

  // Kullanıcı aktif kaydırırken gelen güncelleme ertelenmeli
  const state2 = makeDevState({
    metrics: { ...state1.metrics, activeBrowsingMs: 145_000 },
  });
  const deferred = syncDevPanelSlot(slot, { visible: true, devData: state2, isUserScrolling: true });
  assert.equal(deferred.action, 'deferred_scrolling');
  assert.equal(bodyEl.scrollTop, 315);
  assert.equal(tableWrapEl.scrollLeft, 95);
  // Kaydırma sırasında DOM metni değiştirilmedi
  assert.equal(slot.querySelector('[data-dev-field="stat-duration"]').textContent, '142 sn');

  // Kaydırma bittikten sonra bekleyen güncelleme uygulanır ve scroll konumu hâlâ korunur
  const applied = syncDevPanelSlot(slot, { visible: true, devData: state2, isUserScrolling: false });
  assert.equal(applied.action, 'patched');
  assert.equal(slot.querySelector('[data-dev-field="stat-duration"]').textContent, '145 sn');
  assert.equal(bodyEl.scrollTop, 315);
  assert.equal(tableWrapEl.scrollLeft, 95);
});

test('Açılabilir Teknik Ayrıntılar (<details>) açık/kapalı durumu canlı güncellemelerde korunur', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const root = dom.window.document.getElementById('root');

  const state1 = makeDevState();
  root.innerHTML = renderDevPanelHtml(state1);
  const panelEl = root.querySelector('.st-dev-panel');
  const detailsEl = panelEl.querySelector('details.st-dev-details');
  assert.ok(detailsEl);
  assert.equal(detailsEl.open, false);

  // Kullanıcı "Teknik ayrıntılar" bölümünü açar
  detailsEl.open = true;

  // 1) Aynı fallback ile periyodik güncelleme -> <details> düğümü bile değişmeden açık kalır
  const state2 = makeDevState({ metrics: { ...state1.metrics, activeBrowsingMs: 150_000 } });
  patchDevPanel(panelEl, state2);
  assert.equal(panelEl.querySelector('details.st-dev-details'), detailsEl);
  assert.equal(panelEl.querySelector('details.st-dev-details').open, true);

  // 2) Farklı bir fallback detayına geçişte bile kullanıcının açık bıraktığı durum korunur
  const state3 = makeDevState({
    lastDecision: {
      ...state1.lastDecision,
      fallbackInfo: {
        triggered: true,
        reason: 'TIMEOUT',
        summaryTr: 'Harici model zamanında yanıt vermedi; yerel deterministik motor kullanıldı.',
        technicalDetail: 'GROQ_TIMEOUT',
      },
    },
  });
  patchDevPanel(panelEl, state3);
  const nextDetails = panelEl.querySelector('details.st-dev-details');
  assert.ok(nextDetails);
  assert.equal(nextDetails.open, true);
  assert.match(nextDetails.textContent, /GROQ_TIMEOUT/);
});
