(() => {
  'use strict';

  const CMD_EVENT = 'ZOZ_PIP_CMD';
  const CONFIG_EVENT = 'ZOZ_PIP_CONFIG';
  const STATE_EVENT = 'ZOZ_PIP_STATE';
  const ATTR_DISABLED = 'data-zoz-pip-disabled';
  const HOST = (window.location?.hostname || '').toLowerCase();

  let config = {
    enabled: true,
    autoFloatingVideo: true,
    whitelisted: false,
  };

  let pipState = {
    inPip: false,
    hasVideo: false,
    playing: false,
    videoRect: null,
  };

  let fabHost = null;
  let fabBtn = null;
  let hintBanner = null;
  let hoverActive = false;
  let lastNeedGestureToastAt = 0;

  function isActive() {
    return Boolean(config.enabled && config.autoFloatingVideo && !config.whitelisted);
  }

  function syncConfigToMain() {
    const active = isActive();
    if (document.documentElement) {
      if (active) {
        document.documentElement.removeAttribute(ATTR_DISABLED);
      } else {
        document.documentElement.setAttribute(ATTR_DISABLED, '1');
      }
    }
    window.dispatchEvent(new CustomEvent(CONFIG_EVENT, { detail: { active } }));
    updateFabAppearance();
  }

  function sendMainCommand(action, reason = 'ui') {
    window.dispatchEvent(new CustomEvent(CMD_EVENT, { detail: { action, reason } }));
  }

  function showGestureHintToast() {
    if (window !== window.top || !document.body) return;
    const now = Date.now();
    if (now - lastNeedGestureToastAt < 18000) return;
    lastNeedGestureToastAt = now;

    if (hintBanner) hintBanner.remove();
    const toast = document.createElement('div');
    toast.className = 'zoz-pip-toast';

    const msg = document.createElement('span');
    msg.textContent = 'Browser membatasi PiP otomatis tanpa klik terbaru — tekan Alt+P atau klik Mengambang pada video.';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'zoz-pip-toast-btn';
    pinBtn.textContent = 'Aktifkan Sekarang';
    pinBtn.addEventListener('click', () => {
      sendMainCommand('enter_manual', 'toast_btn');
      toast.remove();
    });

    toast.append(msg, pinBtn);
    document.body.appendChild(toast);
    hintBanner = toast;
    window.setTimeout(() => {
      if (hintBanner === toast) {
        toast.remove();
        hintBanner = null;
      }
    }, 5200);
  }

  function ensureFab() {
    if (window !== window.top || fabHost || !document.body) return;
    fabHost = document.createElement('div');
    fabHost.className = 'zoz-pip-fab-wrap';
    fabHost.setAttribute('data-zoz-hidden', '1');

    fabBtn = document.createElement('button');
    fabBtn.type = 'button';
    fabBtn.className = 'zoz-pip-fab';
    fabBtn.title = 'Popup Video Mengambang Always On Top (Alt+P)';
    fabBtn.textContent = '⧉ Mengambang';

    fabBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      sendMainCommand('toggle_manual', 'fab_click');
    });

    fabHost.addEventListener('mouseenter', () => {
      hoverActive = true;
      updateFabAppearance();
    });

    fabHost.appendChild(fabBtn);
    document.body.appendChild(fabHost);
  }

  function updateFabAppearance() {
    if (!fabHost || !fabBtn) return;
    const fsActive = Boolean(document.fullscreenElement);
    if (!isActive() || fsActive || (!pipState.inPip && (!pipState.hasVideo || !hoverActive))) {
      fabHost.setAttribute('data-zoz-hidden', '1');
      return;
    }

    const r = pipState.videoRect;
    if (r && r.width >= 140 && r.height >= 80) {
      const top = Math.max(8, Math.round(r.top + 10));
      const right = Math.max(10, Math.round(window.innerWidth - r.right + 10));
      fabHost.style.top = `${top}px`;
      fabHost.style.right = `${right}px`;
      fabHost.style.bottom = 'auto';
    } else {
      fabHost.setAttribute('data-zoz-hidden', '1');
      return;
    }

    fabBtn.textContent = pipState.inPip ? '✕ Kembalikan Video' : '⧉ Mengambang';
    fabBtn.classList.toggle('active', Boolean(pipState.inPip));
    fabHost.removeAttribute('data-zoz-hidden');
  }

  let hoverTimer = null;
  let lastPointerPos = { x: -1, y: -1 };

  function isPointerInsideVideo(x, y) {
    const r = pipState.videoRect;
    if (!r || r.width < 140 || r.height < 80) return false;
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  document.addEventListener('mousemove', (e) => {
    if (window !== window.top || !isActive()) return;
    lastPointerPos = { x: e.clientX, y: e.clientY };
    const t = e.target;
    const onVideoSurface = (t instanceof Element && (
      t.tagName === 'VIDEO' ||
      Boolean(t.closest('#movie_player, .html5-video-player, #video-player-bg, .video-js, .jwplayer, .plyr, .zoz-pip-fab-wrap'))
    )) || isPointerInsideVideo(e.clientX, e.clientY);

    if (onVideoSurface) {
      ensureFab();
      if (!hoverActive) {
        hoverActive = true;
        sendMainCommand('probe', 'hover');
        updateFabAppearance();
      }
      if (hoverTimer) window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(() => {
        if (!fabHost?.matches(':hover') && !isPointerInsideVideo(lastPointerPos.x, lastPointerPos.y)) {
          hoverActive = false;
          updateFabAppearance();
        }
      }, 4500);
    } else if (hoverActive && !fabHost?.matches(':hover')) {
      hoverActive = false;
      updateFabAppearance();
    }
  }, { passive: true });

  document.addEventListener('mouseleave', () => {
    if (hoverActive) {
      hoverActive = false;
      updateFabAppearance();
    }
  });

  window.addEventListener(STATE_EVENT, (ev) => {
    const d = ev?.detail || {};
    pipState = {
      inPip: Boolean(d.inPip),
      hasVideo: Boolean(d.hasVideo),
      playing: Boolean(d.playing),
      videoRect: d.videoRect || pipState.videoRect,
    };
    if (d.needsGesture && d.reason && (d.reason === 'window_blur' || d.reason === 'window_minimized')) {
      // Wait for user to look back at tab before showing subtle tip
      const onBack = () => {
        if (document.visibilityState === 'visible') {
          showGestureHintToast();
        }
      };
      window.addEventListener('focus', onBack, { once: true });
    }
    if (pipState.inPip) ensureFab();
    updateFabAppearance();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return undefined;
    if (message.type === 'ZOZ_AUTO_PIP_LEAVE') {
      if (isActive()) {
        sendMainCommand('leave', message.reason || 'bg_leave');
      }
      sendResponse({ ok: true });
      return true;
    }
    if (message.type === 'ZOZ_AUTO_PIP_RETURN') {
      if (isActive()) {
        sendMainCommand('return', message.reason || 'bg_return');
      }
      sendResponse({ ok: true });
      return true;
    }
    if (message.type === 'ZOZ_PIP_TOGGLE_MANUAL') {
      if (isActive()) {
        sendMainCommand('toggle_manual', 'shortcut');
      }
      sendResponse({ ok: true });
      return true;
    }
    return undefined;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.settings?.newValue) return;
    const s = changes.settings.newValue;
    config = {
      enabled: Boolean(s.enabled),
      autoFloatingVideo: s.autoFloatingVideo !== false,
      whitelisted: Boolean(HOST && Array.isArray(s.whitelist) && s.whitelist.includes(HOST)),
    };
    syncConfigToMain();
  });

  function init() {
    syncConfigToMain();

    chrome.storage.local.get({ settings: null }).then((stored) => {
      if (stored?.settings) {
        const s = stored.settings;
        config = {
          enabled: Boolean(s.enabled),
          autoFloatingVideo: s.autoFloatingVideo !== false,
          whitelisted: Boolean(HOST && Array.isArray(s.whitelist) && s.whitelist.includes(HOST)),
        };
        syncConfigToMain();
      }
    }).catch(() => {});

    chrome.runtime.sendMessage({
      type: 'GET_PAGE_CONFIG',
      url: window.location.href,
    }).then((cfg) => {
      if (cfg?.ok) {
        config = {
          enabled: Boolean(cfg.settings?.enabled),
          autoFloatingVideo: cfg.settings?.autoFloatingVideo !== false,
          whitelisted: Boolean(cfg.whitelisted),
        };
        syncConfigToMain();
      }
    }).catch(() => {});
  }

  init();
})();
