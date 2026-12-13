(() => {
  'use strict';

  const SYNC_EVENT = 'ZOZ_ADSHIELD_SYNC_TO_MAIN';
  const BLOCK_EVENT = 'ZOZ_ADSHIELD_BLOCKED_FROM_MAIN';
  const VERIFY_REQ_EVENT = 'ZOZ_ADSHIELD_VERIFY_LINK_FROM_MAIN';
  const VERIFY_RES_EVENT = 'ZOZ_ADSHIELD_VERIFY_RESULT_TO_MAIN';
  const ARM_DOUBLE_CLICK_EVENT = 'ZOZ_ADSHIELD_DOUBLE_CLICK_ARMED_FROM_MAIN';
  const DOUBLE_CLICK_WINDOW_MS = 4000;

  const isSubframe = (() => {
    try {
      return window !== window.top;
    } catch {
      return true;
    }
  })();

  const state = {
    enabled: true,
    blockRedirects: true,
    requireDoubleClickRedirect: true,
    whitelisted: false,
    blockedDomains: new Set(),
    blockedUrls: new Set(),
    safeDomains: new Set(),
    safeUrls: new Set(),
    allowOnceUrls: new Set(),
  };

  let lastUserGestureTime = 0;
  let lastHijackOverlayTime = 0;
  let lastClickedAnchor = null;
  let lastSubmittedForm = null;
  let pendingDoubleClick = null;
  let verifySeq = 0;

  const pendingVerifications = new Map();
  const hoveredAnchorHref = new WeakMap();

  const FAST_AD_DOMAIN_RE = /(?:^|\.)(popads\.net|popcash\.net|propellerads\.com|propellerclick\.com|adsterra\.com|adsterratools\.com|exoclick\.com|exosrv\.com|juicyads\.com|hilltopads\.net|clickadu\.com|monetag\.com|onclickalgo\.com|onclkds\.com|pproops\.com|acscdn\.com|profitablegatecpm\.com|highperformanceformat\.com|effectivegatecpm\.com|doubleclick\.net|googlesyndication\.com|googleadservices\.com|adnxs\.com|taboola\.com|outbrain\.com|mgid\.com|revcontent\.com|criteo\.com|admaven\.com|ad-maven\.com|trafficjunky\.net|trafficfactory\.biz|trafficfactory\.com|tf-ams\.com|realsrv\.com|magsrv\.com|pemsrv\.com|tsyndicate\.com|trafficstars\.com|adtng\.com|jads\.co|xlirdr\.com|rmhfrtnd\.com|twinrdsrv\.com|twinrdengine\.com|bngpt\.com|bngprm\.com|opoxv\.com|dstmsz\.click|zline0\.com|mmcdn\.com|marzaent\.com|clickadilla\.com|adspyglass\.com|ero-advertising\.com|adxpansion\.com|exdynsrv\.com|betteradsystem\.com|wpadmngr\.com|asacdn\.com|mnaspm\.com|trackwilltrk\.com|awempire\.com|dditscdn\.com|strpst\.com|stripchat\.com|bongacams\.com|livejasmin\.com|camsoda\.com|chaturbate\.com|jerkmate\.com|xhamsterlive\.com|myfreecams\.com|flirt4free\.com|crakrevenue\.com|smartlink\.name|go2cloud\.org|voluumtrk\.com|richpush\.co|evadav\.com|galaksion\.com|a-ads\.com)$/i;
  const FAST_AD_URL_RE = /(\/afu\.php|\/popunder|\/pop\.js|\/redirect\.php\?|\/click\?.*zoneid=|zoneid=\d+|idzone=\d+|popunder\d*\.js|\/venor\.php|pop_cohort=popmagic|\/v1\/d\.php\?z=|\/v1\/vast\.php|\/ad-provider\.js|\/api\/models\/vast\/|slotgacor|judionline|maxwin\d*|pragmatic.*slot|togel.*resmi|dana[-_]?kaget|rpc-php\.|clickout|live-cams|cams-widget)/i;
  const SUSPICIOUS_REDIRECT_PATH_RE = /(?:\/(?:go|out|redirect|click|away|exit|visit|afu\.php|popunder|trk|clickout)(?:\/|\?|$)|[?&](?:url|dest|target|redirect|redir|goto|u)=https?:|zoneid=\d+|idzone=\d+|\/v1\/d\.php\?|clickid=)/i;

  const TRUSTED_SAFE_DOMAIN_RE = /(?:^|\.)(google\.com|google\.co\.id|gstatic\.com|googleapis\.com|bing\.com|duckduckgo\.com|youtube\.com|youtu\.be|github\.com|githubusercontent\.com|gitlab\.com|wikipedia\.org|wikimedia\.org|microsoft\.com|live\.com|apple\.com|stackoverflow\.com|mozilla\.org|npmjs\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|reddit\.com|tiktok\.com|linkedin\.com|discord\.com|whatsapp\.com|telegram\.org|t\.me|openai\.com|chatgpt\.com|anthropic\.com|claude\.ai|gemini\.google\.com|notion\.so|figma\.com|canva\.com|spotify\.com|netflix\.com|shopee\.co\.id|tokopedia\.com|lazada\.co\.id|blibli\.com|bukalapak\.com|kompas\.com|detik\.com|cnnindonesia\.com|tempo\.co|midtrans\.com|xendit\.co|stripe\.com|paypal\.com|dana\.id|ovo\.id|bca\.co\.id|bankmandiri\.co\.id|bri\.co\.id|bni\.co\.id|go\.id|ac\.id|edu|gov)$/i;

  const SECOND_LEVEL_TLDS = new Set(['co', 'ac', 'go', 'or', 'net', 'org', 'com', 'sch', 'web', 'biz']);

  function resolveUrl(rawUrl) {
    try {
      return new URL(String(rawUrl || ''), window.location.href).href;
    } catch {
      return '';
    }
  }

  function getHost(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  function getSiteRoot(host) {
    if (!host) return '';
    const parts = host.split('.').filter(Boolean);
    if (parts.length <= 2) return host;
    const sld = parts[parts.length - 2];
    if (parts[parts.length - 1].length === 2 && SECOND_LEVEL_TLDS.has(sld) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return parts.slice(-2).join('.');
  }

  function isSameSite(url) {
    try {
      const target = new URL(url);
      if (target.origin === window.location.origin) return true;
      if (target.protocol !== window.location.protocol) return false;
      const rootA = getSiteRoot(window.location.hostname.toLowerCase());
      const rootB = getSiteRoot(target.hostname.toLowerCase());
      return Boolean(rootA && rootA === rootB);
    } catch {
      return false;
    }
  }

  function isCurrentPageTrustedHost() {
    if (isSubframe) return false;
    return TRUSTED_SAFE_DOMAIN_RE.test((window.location?.hostname || '').toLowerCase());
  }

  function isAdNetworkFrame() {
    return isSubframe && FAST_AD_DOMAIN_RE.test((window.location?.hostname || '').toLowerCase());
  }

  function isCrossSiteNavigation(url) {
    if (isSubframe && !TRUSTED_SAFE_DOMAIN_RE.test((window.location?.hostname || '').toLowerCase())) {
      return true;
    }
    return !isSameSite(url);
  }

  function isSuspiciousRedirectPath(url) {
    return SUSPICIOUS_REDIRECT_PATH_RE.test(String(url || ''));
  }

  function isFlaggedAdDestination(url) {
    if (!url) return false;
    if (state.blockedUrls.has(url)) return true;
    const host = getHost(url);
    if (!host) return false;
    if (state.blockedDomains.has(host)) return true;
    if (FAST_AD_DOMAIN_RE.test(host)) return true;
    if (FAST_AD_URL_RE.test(url)) return true;
    return false;
  }

  function isTrustedOrCachedSafe(url) {
    if (!url) return false;
    if (state.safeUrls.has(url)) return true;
    const host = getHost(url);
    if (!host) return false;
    if (state.safeDomains.has(host)) return true;
    return TRUSTED_SAFE_DOMAIN_RE.test(host);
  }

  function isProtectionActive() {
    return state.enabled && state.blockRedirects && !state.whitelisted;
  }

  function notifyBlocked(url, reason, method) {
    window.dispatchEvent(
      new CustomEvent(BLOCK_EVENT, {
        detail: {
          url,
          domain: getHost(url) || 'unknown',
          reason,
          method,
        },
      })
    );
  }

  const nativeOpen = window.open;
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  const nativeFormSubmit = HTMLFormElement.prototype.submit;

  function clearPendingDoubleClick() {
    if (!pendingDoubleClick) return;
    if (pendingDoubleClick.timerId) {
      window.clearTimeout(pendingDoubleClick.timerId);
    }
    try {
      pendingDoubleClick.anchor?.removeAttribute?.('data-zoz-confirm-click');
    } catch {
      // Ignore detached anchor
    }
    pendingDoubleClick = null;
  }

  function requestAiLinkVerification(url, text, openInNewTab, skipAiSafe = false) {
    const requestId = `v-${++verifySeq}-${Date.now()}`;
    pendingVerifications.set(requestId, { url, openInNewTab });
    window.dispatchEvent(
      new CustomEvent(VERIFY_REQ_EVENT, {
        detail: { requestId, url, text, openInNewTab, skipAiSafe },
      })
    );
  }

  function isTransparentHijackElement(el) {
    if (!(el instanceof Element)) return false;
    if (isCurrentPageTrustedHost()) {
      if (el.tagName === 'A') {
        const href = resolveUrl(el.getAttribute('href'));
        if (href && isFlaggedAdDestination(href)) return true;
      }
      return false;
    }

    const hint = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('role') || ''}`.toLowerCase();
    if (el.tagName !== 'A' && /(backdrop|modal|dialog|drawer|scrim|popover|dropdown|menu|lightbox)/.test(hint)) {
      return false;
    }

    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const areaRatio = (rect.width * rect.height) / (vw * vh);
    const opacity = parseFloat(style.opacity || '1');
    const isPositioned = style.position === 'fixed' || style.position === 'absolute';
    const zIndex = parseInt(style.zIndex || '0', 10) || 0;
    const hasVisibleText = (el.textContent || '').trim().length > 2;

    if (isPositioned && areaRatio > 0.35 && opacity <= 0.08 && !hasVisibleText) {
      return true;
    }
    if (isPositioned && areaRatio > 0.65 && zIndex >= 999 && !hasVisibleText && style.backgroundColor === 'rgba(0, 0, 0, 0)') {
      return true;
    }
    if (el.tagName === 'A' && isPositioned && areaRatio > 0.35 && !hasVisibleText) {
      const href = resolveUrl(el.getAttribute('href'));
      if (href && isCrossSiteNavigation(href)) return true;
    }
    return false;
  }

  // Sync state from ISOLATED world
  window.addEventListener(SYNC_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail) return;
    if (typeof detail.enabled === 'boolean') state.enabled = detail.enabled;
    if (typeof detail.blockRedirects === 'boolean') state.blockRedirects = detail.blockRedirects;
    if (typeof detail.requireDoubleClickRedirect === 'boolean') {
      state.requireDoubleClickRedirect = detail.requireDoubleClickRedirect;
      if (!state.requireDoubleClickRedirect) clearPendingDoubleClick();
    }
    if (typeof detail.whitelisted === 'boolean') state.whitelisted = detail.whitelisted;
    if (Array.isArray(detail.blockedDomains)) {
      for (const d of detail.blockedDomains) state.blockedDomains.add(String(d).toLowerCase());
    }
    if (Array.isArray(detail.blockedUrls)) {
      for (const u of detail.blockedUrls) state.blockedUrls.add(String(u));
    }
    if (Array.isArray(detail.safeDomains)) {
      for (const d of detail.safeDomains) state.safeDomains.add(String(d).toLowerCase());
    }
    if (Array.isArray(detail.safeUrls)) {
      for (const u of detail.safeUrls) state.safeUrls.add(String(u));
    }
    if (detail.allowOnceUrl) {
      state.allowOnceUrls.add(String(detail.allowOnceUrl));
    }
    if (pendingDoubleClick && isFlaggedAdDestination(pendingDoubleClick.url)) {
      clearPendingDoubleClick();
    }
  });

  // Receive AI verdict from ISOLATED world for held links
  window.addEventListener(VERIFY_RES_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail?.requestId) return;
    const pending = pendingVerifications.get(detail.requestId);
    pendingVerifications.delete(detail.requestId);
    if (!pending) return;

    const url = detail.url || pending.url;
    const host = getHost(url);

    if (detail.isAd) {
      if (url) state.blockedUrls.add(url);
      if (host && typeof detail.margin === 'number' && detail.margin >= 0.04) {
        state.blockedDomains.add(host);
      }
      return;
    }

    if (url) {
      state.safeUrls.add(url);
      state.allowOnceUrls.add(url);
    }

    if (pending.openInNewTab) {
      Reflect.apply(nativeOpen, window, [url, '_blank', 'noopener']);
    } else {
      window.location.assign(url);
    }
  });

  // Track original anchor href on hover/focus before ad scripts mutate it on click
  const recordAnchorOrigin = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest('a[href]');
    if (anchor && !hoveredAnchorHref.has(anchor)) {
      hoveredAnchorHref.set(anchor, resolveUrl(anchor.getAttribute('href')));
    }
  };
  window.addEventListener('pointerover', recordAnchorOrigin, true);
  window.addEventListener('focusin', recordAnchorOrigin, true);

  const handlePointerDown = (event) => {
    if (!isProtectionActive()) return;
    lastUserGestureTime = Date.now();
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (isAdNetworkFrame()) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      notifyBlocked(window.location.href, 'Klik di dalam iframe jaringan iklan ditolak', 'ad-iframe');
      return;
    }

    if (isTransparentHijackElement(target)) {
      lastHijackOverlayTime = Date.now();
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const targetHref = resolveUrl(target.getAttribute('href') || target.dataset?.href || '');
      target.style.setProperty('display', 'none', 'important');
      target.style.setProperty('pointer-events', 'none', 'important');
      notifyBlocked(targetHref || window.location.href, 'Overlay click-hijack transparan dilumpuhkan', 'click-hijack');
    }
  };

  const handleClickCapture = (event) => {
    if (!isProtectionActive()) return;
    lastUserGestureTime = Date.now();

    if (isAdNetworkFrame()) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      notifyBlocked(window.location.href, 'Redirect dari iframe jaringan iklan ditolak', 'ad-iframe');
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      lastClickedAnchor = null;
      return;
    }

    if (isTransparentHijackElement(target)) {
      lastHijackOverlayTime = Date.now();
      lastClickedAnchor = null;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const targetHref = resolveUrl(target.getAttribute('href') || target.dataset?.href || '');
      target.style.setProperty('display', 'none', 'important');
      target.style.setProperty('pointer-events', 'none', 'important');
      notifyBlocked(targetHref || window.location.href, 'Overlay click-hijack transparan dilumpuhkan', 'click-hijack');
      return;
    }

    const anchor = target.closest('a[href]');
    if (!anchor) {
      lastClickedAnchor = null;
      return;
    }

    const rawAttr = anchor.getAttribute('href') || '';
    if (!rawAttr || rawAttr.startsWith('#') || rawAttr.startsWith('javascript:')) {
      lastClickedAnchor = null;
      return;
    }

    const href = resolveUrl(rawAttr);
    if (!href) {
      lastClickedAnchor = null;
      return;
    }

    const prevHref = hoveredAnchorHref.get(anchor);
    if (prevHref && prevHref !== href && isCrossSiteNavigation(href)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      lastClickedAnchor = null;
      notifyBlocked(href, 'Skrip iklan memanipulasi tujuan tautan saat diklik', 'href-hijack');
      return;
    }

    if (state.allowOnceUrls.has(href)) {
      lastClickedAnchor = { url: href, time: Date.now() };
      return;
    }

    if (isFlaggedAdDestination(href)) {
      clearPendingDoubleClick();
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      lastClickedAnchor = null;
      notifyBlocked(href, 'Tautan iklan diblokir sebelum navigasi', 'anchor-click');
      return;
    }

    // Intentional user modifier-click (Ctrl/Cmd/Shift/middle-click) to open a non-ad link
    const isIntentionalTabModifier = Boolean(event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1);
    if (isIntentionalTabModifier && !isSubframe) {
      lastClickedAnchor = { url: href, time: Date.now() };
      return;
    }

    // Normal 1-click browsing on trusted top-level hosts (Google Search, GitHub, YouTube, etc.)
    if (isCurrentPageTrustedHost()) {
      lastClickedAnchor = { url: href, time: Date.now() };
      return;
    }

    const crossSite = isCrossSiteNavigation(href);
    const suspiciousPath = isSuspiciousRedirectPath(href);
    const openInNewTab = anchor.target === '_blank';
    const text = (anchor.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140);

    if (crossSite || suspiciousPath) {
      if (state.requireDoubleClickRedirect) {
        const isSecondClick = Boolean(
          pendingDoubleClick &&
          pendingDoubleClick.url === href &&
          (Date.now() - pendingDoubleClick.time <= DOUBLE_CLICK_WINDOW_MS)
        );

        if (!isSecondClick) {
          clearPendingDoubleClick();
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          lastClickedAnchor = null;

          anchor.setAttribute('data-zoz-confirm-click', '1');
          const timerId = window.setTimeout(clearPendingDoubleClick, DOUBLE_CLICK_WINDOW_MS);
          pendingDoubleClick = { url: href, time: Date.now(), anchor, timerId };

          window.dispatchEvent(
            new CustomEvent(ARM_DOUBLE_CLICK_EVENT, {
              detail: {
                url: href,
                domain: getHost(href) || 'unknown',
                text,
              },
            })
          );
          return;
        }

        clearPendingDoubleClick();
        if (isTrustedOrCachedSafe(href)) {
          state.allowOnceUrls.add(href);
          lastClickedAnchor = { url: href, time: Date.now() };
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        lastClickedAnchor = null;
        requestAiLinkVerification(href, text, openInNewTab, false);
        return;
      }

      if (openInNewTab || !isTrustedOrCachedSafe(href)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        lastClickedAnchor = null;
        requestAiLinkVerification(href, text, openInNewTab, false);
        return;
      }
    }

    clearPendingDoubleClick();
    lastClickedAnchor = { url: href, time: Date.now() };
  };

  window.addEventListener('pointerdown', handlePointerDown, true);
  window.addEventListener('click', handleClickCapture, true);
  window.addEventListener('auxclick', handleClickCapture, true);

  window.addEventListener('submit', (event) => {
    if (!isProtectionActive()) return;
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    if (!form) return;
    const actionUrl = resolveUrl(form.getAttribute('action') || window.location.href);
    if (actionUrl && isCrossSiteNavigation(actionUrl) && isFlaggedAdDestination(actionUrl)) {
      event.preventDefault();
      event.stopPropagation();
      notifyBlocked(actionUrl, 'Pengiriman form redirect iklan ditolak', 'form-submit');
      return;
    }
    lastSubmittedForm = { action: actionUrl, time: Date.now() };
  }, true);

  // Navigation API intercept (zero-refresh rejection of location.href / assign / replace / script redirects)
  if (window.navigation && typeof window.navigation.addEventListener === 'function') {
    window.navigation.addEventListener('navigate', (event) => {
      if (!isProtectionActive() || event.downloadRequest) return;
      const destUrl = resolveUrl(event.destination?.url);
      if (!destUrl) return;

      if (isAdNetworkFrame()) {
        if (event.cancelable) event.preventDefault();
        notifyBlocked(destUrl, 'Navigasi dari iframe jaringan iklan ditolak', 'ad-iframe');
        return;
      }

      if (state.allowOnceUrls.has(destUrl)) {
        state.allowOnceUrls.delete(destUrl);
        return;
      }

      const crossSite = isCrossSiteNavigation(destUrl);
      const suspiciousPath = isSuspiciousRedirectPath(destUrl);

      if (!crossSite && !suspiciousPath && !state.blockedUrls.has(destUrl)) {
        return;
      }

      let rejectReason = null;
      if (isFlaggedAdDestination(destUrl)) {
        rejectReason = 'Tujuan terdeteksi sebagai iklan / redirect berbahaya';
      } else {
        const now = Date.now();
        if (now - lastHijackOverlayTime < 1500) {
          rejectReason = 'Click-hijack overlay mencoba mengalihkan halaman';
        } else {
          const matchedRealAnchor = lastClickedAnchor && lastClickedAnchor.url === destUrl && (now - lastClickedAnchor.time < 900);
          const matchedRealForm = lastSubmittedForm && lastSubmittedForm.action === destUrl && (now - lastSubmittedForm.time < 900);

          if (!matchedRealAnchor && !matchedRealForm) {
            if (!(event.userInitiated && isTrustedOrCachedSafe(destUrl))) {
              rejectReason = 'Skrip halaman mencoba mengalihkan pengguna tanpa tautan asli';
            }
          } else if (matchedRealAnchor && !isTrustedOrCachedSafe(destUrl) && !isCurrentPageTrustedHost() && event.cancelable) {
            event.preventDefault();
            requestAiLinkVerification(destUrl, '', false, false);
            return;
          }
        }
      }

      if (rejectReason && event.cancelable) {
        event.preventDefault();
        notifyBlocked(destUrl, rejectReason, 'navigation-api');
      }
    });
  }

  // window.open intercept (rejects popups & popunders outright)
  window.open = function patchedWindowOpen(url, target, features) {
    if (!isProtectionActive()) {
      return Reflect.apply(nativeOpen, this, [url, target, features]);
    }

    if (isAdNetworkFrame()) {
      notifyBlocked(url || window.location.href, 'Popup dari iframe jaringan iklan ditolak', 'ad-iframe');
      return null;
    }

    const destUrl = url ? resolveUrl(url) : 'about:blank';
    if (state.allowOnceUrls.has(destUrl)) {
      state.allowOnceUrls.delete(destUrl);
      return Reflect.apply(nativeOpen, this, [url, target, features]);
    }

    if (!destUrl || destUrl === 'about:blank' || destUrl.startsWith('javascript:') || destUrl.startsWith('blob:') || destUrl.startsWith('data:')) {
      notifyBlocked(destUrl, 'Popup kosong / skrip popunder ditolak mentah-mentah', 'window-open');
      return null;
    }

    if (isFlaggedAdDestination(destUrl)) {
      notifyBlocked(destUrl, 'Popup iklan ditolak tanpa refresh', 'window-open');
      return null;
    }

    if (isCurrentPageTrustedHost() && (Date.now() - lastUserGestureTime < 800)) {
      return Reflect.apply(nativeOpen, this, [url, target, features]);
    }

    if (isCrossSiteNavigation(destUrl) || isSuspiciousRedirectPath(destUrl)) {
      notifyBlocked(destUrl, 'Popup/popunder lintas-domain ditolak tanpa refresh', 'window-open');
      return null;
    }

    return Reflect.apply(nativeOpen, this, [url, target, features]);
  };

  // Synthetic HTMLAnchorElement.prototype.click intercept
  HTMLAnchorElement.prototype.click = function patchedAnchorClick() {
    if (isProtectionActive()) {
      if (isAdNetworkFrame()) {
        notifyBlocked(window.location.href, 'Klik sintetis di iframe iklan ditolak', 'ad-iframe');
        return;
      }
      const destUrl = resolveUrl(this.getAttribute('href'));
      if (destUrl && !state.allowOnceUrls.has(destUrl) && (isCrossSiteNavigation(destUrl) || isSuspiciousRedirectPath(destUrl))) {
        const detachedOrHidden = !document.documentElement?.contains(this) ||
          this.offsetWidth === 0 ||
          this.offsetHeight === 0;
        if (isFlaggedAdDestination(destUrl) || detachedOrHidden || (!isTrustedOrCachedSafe(destUrl) && !isCurrentPageTrustedHost())) {
          notifyBlocked(destUrl, 'Klik tautan tersembunyi (synthetic redirect) ditolak', 'synthetic-click');
          return;
        }
      }
    }
    return Reflect.apply(nativeAnchorClick, this, arguments);
  };

  // Synthetic HTMLFormElement.prototype.submit intercept
  HTMLFormElement.prototype.submit = function patchedFormSubmit() {
    if (isProtectionActive()) {
      const actionUrl = resolveUrl(this.getAttribute('action') || window.location.href);
      if (actionUrl && isCrossSiteNavigation(actionUrl) && isFlaggedAdDestination(actionUrl)) {
        notifyBlocked(actionUrl, 'Pengiriman form redirect iklan ditolak', 'form-submit');
        return;
      }
    }
    return Reflect.apply(nativeFormSubmit, this, arguments);
  };

  // Remove injected <meta http-equiv="refresh"> cross-site / ad redirects
  const stripMetaRefresh = (root) => {
    if (!isProtectionActive() || !root?.querySelectorAll) return;
    const metas = root.querySelectorAll('meta[http-equiv="refresh" i]');
    for (const meta of metas) {
      const content = meta.getAttribute('content') || '';
      const match = content.match(/url\s*=\s*['"]?([^'"\s>]+)/i);
      if (match?.[1]) {
        const destUrl = resolveUrl(match[1]);
        if (destUrl && (isCrossSiteNavigation(destUrl) || isFlaggedAdDestination(destUrl))) {
          meta.remove();
          notifyBlocked(destUrl, 'Meta-refresh redirect otomatis dihapus', 'meta-refresh');
        }
      }
    }
  };

  const metaObserver = new MutationObserver((mutations) => {
    if (!isProtectionActive()) return;
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node instanceof Element) {
          if (node.matches('meta[http-equiv="refresh" i]')) {
            stripMetaRefresh(node.parentNode || document);
          } else if (node.querySelector) {
            stripMetaRefresh(node);
          }
        }
      }
    }
  });

  if (document.documentElement) {
    stripMetaRefresh(document.documentElement);
    metaObserver.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
