/**
 * Şanslı Tabak — Shadow DOM İzole Kullanıcı Arayüzü
 *
 * Temel UX İlkeleri:
 * - Shadow DOM ile Yemeksepeti CSS'lerinden tamamen izole çalışır.
 * - Normal kullanıcıya yalnızca TEK BİR yemek önerir (asla liste veya rastgele yeniden seçme yok).
 * - Ekranı kaplayan veya zorlayıcı pop-up oluşturmaz.
 * - Klavye ile erişilebilir (Escape ile kapanma, odak yönetimi, ARIA etiketleri).
 * - Kalıcı DOM slotları ve hedefli yamalama (patching) sayesinde Geliştirici Paneli açıkken
 *   dikey/yatay kaydırma konumları ve açılabilir `<details>` durumları asla sıfırlanmaz.
 */

import widgetCss from './widget.css';
import { formatPriceTRY } from '../shared/normalize.js';
import { syncDevPanelSlot } from './dev-panel.js';

const SCROLL_IDLE_DEFER_MS = 450;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const PLATE_SVG = `
  <svg width="42" height="42" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <circle cx="24" cy="24" r="20" stroke="#FA0050" stroke-width="2.5" fill="#FFF0F5"/>
    <circle cx="24" cy="24" r="13" stroke="#FA0050" stroke-width="1.5" stroke-dasharray="3 3"/>
    <path d="M24 15L26 22L33 24L26 26L24 33L22 26L15 24L22 22L24 15Z" fill="#FA0050"/>
  </svg>
`;

export class SansliTabakWidget {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.host = null;
    this.shadow = null;
    this.container = null;

    // Kalıcı slot referansları (her güncellemede yeniden oluşturulmaz)
    this.toastSlot = null;
    this.workspaceEl = null;
    this.devPanelSlot = null;
    this.userSlot = null;
    this.devToggleSlot = null;

    this._lastToastHtml = '';
    this._lastUserCardHtml = '';
    this._lastDevToggleKey = '';

    // Kullanıcı aktif kaydırma yaparken otomatik güncellemeyi erteleme durumu
    this._isUserScrollingDevPanel = false;
    this._scrollIdleTimer = null;
    this._hasPendingDevUpdate = false;

    this.uiState = {
      view: 'hidden', // 'hidden' | 'prompt' | 'result'
      loading: false,
      isDemo: false,
      externalModelEnabled: false,
      winner: null,
      insufficientMessage: null,
      toastMessage: null,
      developerMode: false,
      devPanelOpen: false,
      devData: null,
    };

    this._onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (this.uiState.view === 'result') {
          this.handlers.onDismiss?.();
        } else if (this.uiState.devPanelOpen) {
          this.uiState.devPanelOpen = false;
          this.render({ forceDevPatch: true });
        }
      }
    };
  }

  mount(doc = document) {
    if (this.host && doc.contains(this.host)) return;

    this.host = doc.createElement('div');
    this.host.id = 'sansli-tabak-root';
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const styleEl = doc.createElement('style');
    styleEl.textContent = widgetCss;
    this.shadow.appendChild(styleEl);

    this.container = doc.createElement('div');
    this.container.className = 'st-container';

    this.toastSlot = doc.createElement('div');
    this.toastSlot.className = 'st-slot-toast';

    this.workspaceEl = doc.createElement('div');
    this.workspaceEl.className = 'st-workspace';

    this.devPanelSlot = doc.createElement('div');
    this.devPanelSlot.className = 'st-slot-dev';

    this.userSlot = doc.createElement('div');
    this.userSlot.className = 'st-user-slot';

    this.workspaceEl.appendChild(this.devPanelSlot);
    this.workspaceEl.appendChild(this.userSlot);

    this.devToggleSlot = doc.createElement('div');
    this.devToggleSlot.className = 'st-slot-dev-toggle';

    this.container.appendChild(this.toastSlot);
    this.container.appendChild(this.workspaceEl);
    this.container.appendChild(this.devToggleSlot);
    this.shadow.appendChild(this.container);

    this.container.addEventListener('click', (e) => this.#handleClick(e));

    // Geliştirici paneli dikey (.st-dev-body) veya tablo yatay (.st-dev-table-wrap) kaydırma koruması
    this.devPanelSlot.addEventListener(
      'scroll',
      () => {
        this._isUserScrollingDevPanel = true;
        clearTimeout(this._scrollIdleTimer);
        this._scrollIdleTimer = setTimeout(() => {
          this._isUserScrollingDevPanel = false;
          if (this._hasPendingDevUpdate) {
            this._hasPendingDevUpdate = false;
            this.render({ forceDevPatch: true });
          }
        }, SCROLL_IDLE_DEFER_MS);
      },
      { capture: true, passive: true }
    );

    doc.addEventListener('keydown', this._onKeyDown);
    (doc.body || doc.documentElement).appendChild(this.host);
    this.render({ forceDevPatch: true });
  }

  unmount(doc = document) {
    clearTimeout(this._scrollIdleTimer);
    clearTimeout(this._toastTimer);
    doc.removeEventListener('keydown', this._onKeyDown);
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.host = null;
    this.shadow = null;
    this.container = null;
    this.toastSlot = null;
    this.workspaceEl = null;
    this.devPanelSlot = null;
    this.userSlot = null;
    this.devToggleSlot = null;
  }

  update(partial, options = {}) {
    Object.assign(this.uiState, partial);
    this.render(options);
  }

  showToast(message) {
    this.uiState.toastMessage = message;
    this.render();
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.uiState.toastMessage = null;
      this.render();
    }, 6500);
  }

  #handleClick(e) {
    const btn = e.target?.closest?.('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');

    switch (action) {
      case 'trigger-lucky':
        this.handlers.onLuckyClick?.();
        break;
      case 'dismiss':
        this.handlers.onDismiss?.();
        break;
      case 'go-to-dish':
        this.handlers.onGoToDish?.(this.uiState.winner);
        break;
      case 'toggle-dev':
        this.uiState.devPanelOpen = !this.uiState.devPanelOpen;
        this._isUserScrollingDevPanel = false;
        this.render({ forceDevPatch: true });
        break;
      case 'close-dev':
        this.uiState.devPanelOpen = false;
        this._isUserScrollingDevPanel = false;
        this.render({ forceDevPatch: true });
        break;
      case 'dev-run-decision':
        this._isUserScrollingDevPanel = false;
        this.handlers.onLuckyClick?.({ forceFromDev: true });
        break;
      case 'dev-copy-dom':
        this.handlers.onCopyDiagnostics?.();
        break;
      case 'dev-open-options':
        this.handlers.onOpenOptions?.();
        break;
      case 'close-toast':
        this.uiState.toastMessage = null;
        this.render();
        break;
    }
  }

  #buildUserCardHtml() {
    if (this.uiState.view === 'prompt') {
      const externalNote = this.uiState.externalModelEnabled
        ? '<p class="st-disclaimer">Harici model açık: yalnızca anonim aday özellikleri yerel proxy üzerinden Groq\'a iletilir.</p>'
        : '';
      return `
        <section class="st-prompt-box" role="region" aria-label="Şanslı Tabak Karar Yardımcısı">
          <div class="st-prompt-header">
            <div class="st-brand-row">
              <span class="st-brand-dot" aria-hidden="true"></span>
              <span>Şanslı Tabak</span>
              ${this.uiState.isDemo ? '<span class="st-demo-badge">DEMO</span>' : ''}
            </div>
            <button type="button" class="st-close-btn" data-action="dismiss" aria-label="Öneriyi kapat">×</button>
          </div>
          <p class="st-prompt-copy">Ne yiyeceğine karar veremedin mi? Bugün senin için biz seçelim.</p>
          <button type="button" class="st-primary-btn" data-action="trigger-lucky" ${this.uiState.loading ? 'disabled' : ''}>
            ${this.uiState.loading ? 'Seçiliyor...' : 'Kendimi Şanslı Hissediyorum'}
          </button>
          <p class="st-disclaimer">Şanslı Tabak · Bağımsız karar yardımcısı eklentisi</p>
          ${externalNote}
        </section>
      `;
    }

    if (this.uiState.view === 'result') {
      const winner = this.uiState.winner;
      if (winner) {
        const mediaHtml = winner.imageUrl
          ? `<img src="${escapeHtml(winner.imageUrl)}" alt="${escapeHtml(winner.name)}" loading="lazy" />`
          : `<div class="st-dish-placeholder">${PLATE_SVG}<span>Görsel mevcut değil</span></div>`;

        return `
          <section class="st-result-card" role="region" aria-live="polite" aria-label="Şanslı Tabak Tek Yemek Önerisi">
            <div class="st-result-top">
              <h2 class="st-result-title">
                Bugün senin için seçtik!
                ${this.uiState.isDemo ? '<span class="st-demo-badge">DEMO</span>' : ''}
              </h2>
              <button type="button" class="st-close-btn" data-action="dismiss" aria-label="Öneri kartını kapat">×</button>
            </div>
            <div class="st-dish-media">${mediaHtml}</div>
            <div class="st-result-body">
              <h3 class="st-dish-name">${escapeHtml(winner.name)}</h3>
              <div class="st-dish-meta">
                <span class="st-restaurant-name" title="${escapeHtml(winner.restaurantName)}">${escapeHtml(winner.restaurantName)}</span>
                <span class="st-dish-price">${escapeHtml(formatPriceTRY(winner.price))}</span>
              </div>
              <p class="st-rationale">${escapeHtml(winner.explanation)}</p>
              <button type="button" class="st-primary-btn" data-action="go-to-dish">Yemeğe Git</button>
              <p class="st-disclaimer">Otomatik sipariş veya sepete ekleme yapılmaz.</p>
            </div>
          </section>
        `;
      }

      if (this.uiState.insufficientMessage) {
        return `
          <section class="st-prompt-box" role="region" aria-live="polite" aria-label="Şanslı Tabak Bilgilendirme">
            <div class="st-prompt-header">
              <div class="st-brand-row">
                <span class="st-brand-dot" aria-hidden="true"></span>
                <span>Şanslı Tabak</span>
              </div>
              <button type="button" class="st-close-btn" data-action="dismiss" aria-label="Kapat">×</button>
            </div>
            <div class="st-notice">${escapeHtml(this.uiState.insufficientMessage)}</div>
          </section>
        `;
      }
    }

    return '';
  }

  render({ forceDevPatch = false } = {}) {
    if (!this.container) return;

    // 1. Toast slot (yalnızca mesaj değiştiyse güncelle)
    const toastHtml = this.uiState.toastMessage
      ? `
        <div class="st-toast" role="status" aria-live="polite">
          <span>${escapeHtml(this.uiState.toastMessage)}</span>
          <button type="button" data-action="close-toast" aria-label="Bildirimi kapat">×</button>
        </div>
      `
      : '';
    if (toastHtml !== this._lastToastHtml) {
      this._lastToastHtml = toastHtml;
      this.toastSlot.innerHTML = toastHtml;
    }

    // 2. Geliştirici Paneli slot (yeniden oluşturmadan hedefli yamalama + kaydırma koruması)
    const showDevPanel = Boolean(
      this.uiState.developerMode && this.uiState.devPanelOpen && this.uiState.devData
    );
    const devResult = syncDevPanelSlot(this.devPanelSlot, {
      visible: showDevPanel,
      devData: this.uiState.devData,
      isUserScrolling: !forceDevPatch && this._isUserScrollingDevPanel,
    });
    if (devResult.action === 'deferred_scrolling') {
      this._hasPendingDevUpdate = true;
    }

    // 3. Kullanıcı öneri kartı slot (yalnızca içeriği değiştiyse güncelle)
    const userCardHtml = this.#buildUserCardHtml();
    if (userCardHtml !== this._lastUserCardHtml) {
      this._lastUserCardHtml = userCardHtml;
      this.userSlot.innerHTML = userCardHtml;
      this.userSlot.hidden = !userCardHtml;

      const img = this.userSlot.querySelector('.st-dish-media img');
      if (img) {
        img.addEventListener(
          'error',
          () => {
            const media = img.closest('.st-dish-media');
            if (media) {
              media.innerHTML = `<div class="st-dish-placeholder">${PLATE_SVG}<span>Görsel mevcut değil</span></div>`;
            }
          },
          { once: true }
        );
      }
    }

    this.workspaceEl.hidden = !showDevPanel && !userCardHtml;

    // 4. Geliştirici Modu aç/kapat düğmesi (yalnızca puan veya durum değiştiyse güncelle)
    const scoreLabel = this.uiState.devData?.hesitation?.score ?? 0;
    const toggleKey = this.uiState.developerMode
      ? `${this.uiState.devPanelOpen}|${scoreLabel}|${this.uiState.isDemo}`
      : 'hidden';

    if (toggleKey !== this._lastDevToggleKey) {
      this._lastDevToggleKey = toggleKey;
      if (!this.uiState.developerMode) {
        this.devToggleSlot.innerHTML = '';
      } else {
        const existingBtn = this.devToggleSlot.querySelector('.st-dev-toggle');
        if (existingBtn) {
          existingBtn.setAttribute('aria-expanded', String(this.uiState.devPanelOpen));
          const scoreEl = existingBtn.querySelector('[data-dev-toggle-score]');
          if (scoreEl) scoreEl.textContent = `(${scoreLabel}/100)`;
          const demoEl = existingBtn.querySelector('[data-dev-toggle-demo]');
          if (demoEl) demoEl.innerHTML = this.uiState.isDemo ? '<span class="st-demo-badge">DEMO</span>' : '';
        } else {
          this.devToggleSlot.innerHTML = `
            <button type="button" class="st-dev-toggle" data-action="toggle-dev" aria-expanded="${this.uiState.devPanelOpen}">
              <span>Geliştirici Paneli</span>
              <span style="color:#fda4af;" data-dev-toggle-score>(${scoreLabel}/100)</span>
              <span data-dev-toggle-demo>${this.uiState.isDemo ? '<span class="st-demo-badge">DEMO</span>' : ''}</span>
            </button>
          `;
        }
      }
    }
  }
}
