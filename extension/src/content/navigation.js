/**
 * SPA (Single Page Application) Navigasyon Gözlemcisi.
 * History API (pushState / replaceState / popstate) ve URL değişim kontrolü ile
 * sayfa yenilenmeden yapılan Yemeksepeti gezinmelerini güvenilir biçimde yakalar.
 */

export function observeSpaNavigation(onUrlChange, win = window) {
  let lastUrl = win.location.href;
  let stopped = false;

  const notifyIfChanged = () => {
    if (stopped) return;
    const current = win.location.href;
    if (current !== lastUrl) {
      const prev = lastUrl;
      lastUrl = current;
      onUrlChange(current, prev);
    }
  };

  const origPushState = win.history.pushState;
  const origReplaceState = win.history.replaceState;

  win.history.pushState = function patchedPushState(...args) {
    const res = origPushState.apply(this, args);
    notifyIfChanged();
    return res;
  };

  win.history.replaceState = function patchedReplaceState(...args) {
    const res = origReplaceState.apply(this, args);
    notifyIfChanged();
    return res;
  };

  win.addEventListener('popstate', notifyIfChanged);
  win.addEventListener('hashchange', notifyIfChanged);

  // Bazı çerçeveler content-script izole dünyası dışında history çağrısı yapabildiğinden
  // hafif bir URL kontrol döngüsü yedek olarak tutulur.
  const pollTimer = win.setInterval(notifyIfChanged, 700);

  return function stopObserving() {
    stopped = true;
    win.history.pushState = origPushState;
    win.history.replaceState = origReplaceState;
    win.removeEventListener('popstate', notifyIfChanged);
    win.removeEventListener('hashchange', notifyIfChanged);
    win.clearInterval(pollTimer);
  };
}
