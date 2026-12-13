(() => {
  'use strict';

  const SYNC_EVENT = 'ZOZ_ADSHIELD_SYNC_TO_MAIN';
  const BLOCK_EVENT = 'ZOZ_ADSHIELD_BLOCKED_FROM_MAIN';
  const VIDEO_BLOCK_EVENT = 'ZOZ_ADSHIELD_VIDEO_AD_BLOCKED_FROM_MAIN';
  const VERIFY_REQ_EVENT = 'ZOZ_ADSHIELD_VERIFY_LINK_FROM_MAIN';
  const VERIFY_RES_EVENT = 'ZOZ_ADSHIELD_VERIFY_RESULT_TO_MAIN';
  const ARM_DOUBLE_CLICK_EVENT = 'ZOZ_ADSHIELD_DOUBLE_CLICK_ARMED_FROM_MAIN';
  const MAX_DOM_CANDIDATES = 60;
  const HIDE_BATCH_SIZE = 20;
  const MAX_BLOCK_TOASTS_PER_PAGE = 5;
  let blockToastsShownOnPage = 0;
  let lastToastPageUrl = window.location.href;
  let lastVideoToastAt = 0;
  const SUSPICIOUS_FALLBACK_RE = /(popads|popcash|propeller|adsterra|exoclick|monetag|onclick|afu\.php|popunder|slot|gacor|maxwin|judi|togel|casino|promo|bonus|sponsor|zoneid=|trafficfactory|trafficfactory\.com|realsrv|magsrv|pemsrv|tsyndicate|xlirdr|bngpt|zline0|opoxv|dstmsz|mmcdn|marzaent|bkcdn|ad-provider\.js|\/v1\/d\.php\?z=|idzone=|popmagic|nutaku-games|stripchat|chaturbate|bongacams|livejasmin|camsoda|jerkmate)/i;
  const TRUSTED_EMBED_DOMAIN_RE = /(?:^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|google\.com|gstatic\.com|recaptcha\.net|challenges\.cloudflare\.com|hcaptcha\.com|stripe\.com|paypal\.com|midtrans\.com|xendit\.co|spotify\.com|codepen\.io|codesandbox\.io)$/i;
  const TRUSTED_PAGE_HOST_RE = /(?:^|\.)(google\.com|google\.co\.id|bing\.com|duckduckgo\.com|youtube\.com|github\.com|gitlab\.com|wikipedia\.org|microsoft\.com|live\.com|apple\.com|stackoverflow\.com|mozilla\.org|npmjs\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|reddit\.com|tiktok\.com|linkedin\.com|discord\.com|whatsapp\.com|telegram\.org|openai\.com|chatgpt\.com|anthropic\.com|claude\.ai|gemini\.google\.com|notion\.so|figma\.com|canva\.com|spotify\.com|netflix\.com|shopee\.co\.id|tokopedia\.com|lazada\.co\.id|blibli\.com|bukalapak\.com|kompas\.com|detik\.com|cnnindonesia\.com|tempo\.co|go\.id|ac\.id|edu|gov)$/i;
  const FAST_AD_IFRAME_HOST_RE = /(?:^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|adnxs\.com|criteo\.com|popads\.net|popcash\.net|adsterra\.com|exoclick\.com|mgid\.com|taboola\.com|outbrain\.com|propellerads\.com|monetag\.com|hilltopads\.net|clickadu\.com|onclickalgo\.com|trafficfactory\.biz|trafficfactory\.com|tf-ams\.com|realsrv\.com|magsrv\.com|pemsrv\.com|tsyndicate\.com|trafficstars\.com|adtng\.com|jads\.co|xlirdr\.com|rmhfrtnd\.com|twinrdsrv\.com|bngpt\.com|bngprm\.com|opoxv\.com|dstmsz\.click|zline0\.com|mmcdn\.com|marzaent\.com|bkcdn\.net|stripchat\.com|chaturbate\.com|bongacams\.com|livejasmin\.com|camsoda\.com|jerkmate\.com|awempire\.com|mnaspm\.com|trackwilltrk\.com|adspyglass\.com|clickadilla\.com|trafficjunky\.net)$/i;

  const IAB_BANNER_SIZES = [
    [728, 90],
    [300, 250],
    [320, 50],
    [320, 100],
    [468, 60],
    [160, 600],
    [300, 600],
    [970, 90],
    [970, 250],
    [250, 250],
  ];

  let config = {
    enabled: true,
    blockRedirects: true,
    requireDoubleClickRedirect: true,
    blockDomAds: true,
    blockVideoAds: true,
    whitelisted: false,
  };

  const scannedElements = new WeakSet();
  let scanTimer = null;
  let toastContainer = null;
  let isScanning = false;
  let pendingRescan = false;

  function updateCosmeticCssState() {
    const root = document.documentElement;
    if (!root) return;
    if (!config.enabled || config.whitelisted || !config.blockDomAds) {
      root.setAttribute('data-zoz-disabled', '1');
    } else {
      root.removeAttribute('data-zoz-disabled');
    }
    if (!config.enabled || config.whitelisted || !config.blockVideoAds) {
      root.setAttribute('data-zoz-video-disabled', '1');
    } else {
      root.removeAttribute('data-zoz-video-disabled');
    }
  }

  function syncToMain(extra = {}) {
    window.dispatchEvent(
      new CustomEvent(SYNC_EVENT, {
        detail: {
          enabled: config.enabled,
          blockRedirects: config.blockRedirects,
          requireDoubleClickRedirect: config.requireDoubleClickRedirect,
          blockVideoAds: config.blockVideoAds,
          whitelisted: config.whitelisted,
          ...extra,
        },
      })
    );
  }

  function resetToastQuotaIfNavigated() {
    if (window.location.href !== lastToastPageUrl) {
      lastToastPageUrl = window.location.href;
      blockToastsShownOnPage = 0;
    }
  }

  function showToast(domain, url, reason, variant = 'danger') {
    if (!document.body && !document.documentElement) return;
    resetToastQuotaIfNavigated();
    if (variant !== 'warn') {
      if (blockToastsShownOnPage >= MAX_BLOCK_TOASTS_PER_PAGE) {
        return;
      }
      blockToastsShownOnPage += 1;
    }

    if (!toastContainer || !document.documentElement.contains(toastContainer)) {
      toastContainer = document.createElement('div');
      toastContainer.id = 'zoz-adshield-toast-host';
      toastContainer.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;pointer-events:none;';
      const shadow = toastContainer.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = `
        .wrap { display:flex; flex-direction:column; gap:8px; max-width:330px; font-family:system-ui,-apple-system,sans-serif; }
        .toast { pointer-events:auto; background:rgba(8,13,26,0.96); color:#e2e8f0; border:1px solid #10b981; border-radius:10px; padding:10px 12px; box-shadow:0 10px 28px rgba(0,0,0,0.45); font-size:12px; animation:slideIn .18s ease-out; }
        .toast.warn { border-color:#f59e0b; }
        .head { display:flex; align-items:center; justify-content:space-between; gap:8px; font-weight:700; color:#34d399; margin-bottom:3px; }
        .toast.warn .head { color:#fbbf24; }
        .dom { color:#22d3ee; font-weight:600; word-break:break-all; }
        .reason { color:#94a3b8; font-size:11px; margin-top:2px; }
        .actions { display:flex; justify-content:flex-end; gap:8px; margin-top:6px; }
        button { background:#1e293b; color:#e2e8f0; border:1px solid #334155; border-radius:6px; padding:3px 8px; font-size:11px; cursor:pointer; }
        button:hover { border-color:#22d3ee; }
        @keyframes slideIn { from { transform:translateY(10px); opacity:0; } to { transform:translateY(0); opacity:1; } }
      `;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      shadow.append(style, wrap);
      (document.body || document.documentElement).appendChild(toastContainer);
      toastContainer._wrap = wrap;
    }

    toastContainer.setAttribute('data-zoz-toast-count', String(blockToastsShownOnPage));

    const wrap = toastContainer._wrap;
    while (wrap.children.length >= 2) {
      wrap.firstElementChild?.remove();
    }

    const card = document.createElement('div');
    card.className = variant === 'warn' ? 'toast warn' : 'toast';

    const head = document.createElement('div');
    head.className = 'head';
    if (variant === 'warn') {
      head.textContent = 'ZOZ AdShield E5 • Klik 1x Diblokir';
    } else if (variant === 'video') {
      head.textContent = 'ZOZ AdShield E5 • Iklan Video Diblokir';
    } else {
      head.textContent = 'ZOZ AdShield E5 • Redirect Ditolak';
    }

    const domEl = document.createElement('div');
    domEl.className = 'dom';
    domEl.textContent = domain || 'iklan-terblokir';

    const baseReason = variant === 'warn' || variant === 'video'
      ? String(reason || '')
      : `${reason} — Halaman aman tanpa refresh.`;
    const reasonText = (variant !== 'warn' && blockToastsShownOnPage === MAX_BLOCK_TOASTS_PER_PAGE)
      ? `${baseReason} (Notifikasi dibatasi maks. 5/halaman — lihat total di ikon ekstensi)`
      : baseReason;

    const reasonEl = document.createElement('div');
    reasonEl.className = 'reason';
    reasonEl.textContent = reasonText;

    card.append(head, domEl, reasonEl);

    if (variant !== 'warn' && variant !== 'video' && url && url.startsWith('http')) {
      const actions = document.createElement('div');
      actions.className = 'actions';
      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.textContent = 'Izinkan Sekali';
      allowBtn.addEventListener('click', async () => {
        try {
          await chrome.runtime.sendMessage({ type: 'ALLOW_ONCE_URL', url });
        } catch {
          // Ignore if background unavailable
        }
        syncToMain({ allowOnceUrl: url });
        card.remove();
        window.open(url, '_blank', 'noopener');
      });
      actions.appendChild(allowBtn);
      card.appendChild(actions);
    }

    wrap.appendChild(card);
    window.setTimeout(() => card.remove(), 4200);
  }

  async function hideElementsInBatches(elements) {
    for (let i = 0; i < elements.length; i += HIDE_BATCH_SIZE) {
      const batch = elements.slice(i, i + HIDE_BATCH_SIZE);
      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          for (const el of batch) {
            if (el && el.setAttribute) {
              el.setAttribute('data-zoz-ad-hidden', '1');
            }
          }
          resolve();
        });
      });
      if (globalThis.scheduler?.yield) {
        await globalThis.scheduler.yield();
      }
    }
  }

  function unlockScrollIfHijacked() {
    const htmlStyle = document.documentElement && getComputedStyle(document.documentElement);
    const bodyStyle = document.body && getComputedStyle(document.body);
    if (htmlStyle?.overflow === 'hidden' && document.querySelector('[data-zoz-ad-hidden="1"]')) {
      document.documentElement.style.setProperty('overflow', 'auto', 'important');
    }
    if (bodyStyle?.overflow === 'hidden' && document.querySelector('[data-zoz-ad-hidden="1"]')) {
      document.body.style.setProperty('overflow', 'auto', 'important');
    }
  }

  function isIabBannerRect(rect) {
    if (!rect || rect.width === 0 || rect.height === 0) return false;
    return IAB_BANNER_SIZES.some(([w, h]) => Math.abs(rect.width - w) <= 18 && Math.abs(rect.height - h) <= 12);
  }

  function isProtectedVideoSection(el, { allowParentThumbGrid = false } = {}) {
    if (!(el instanceof Element)) return false;
    if (['related-videos', 'related', 'main', 'content', 'page', 'video-tabs', 'masthead-container', 'masthead', 'header', 'site-header'].includes(el.id)) {
      return true;
    }
    if (
      el.id !== 'masthead-ad' &&
      !YT_AD_TAG_RE.test(el.tagName) &&
      (el.matches('header, nav, [role="banner"], [role="navigation"]') || el.closest('#masthead-container, #masthead'))
    ) {
      return true;
    }
    if (el.hasAttribute('data-zoz-rec-container') || el.hasAttribute('data-zoz-rec-ranked')) {
      return true;
    }
    if (
      el.classList?.contains('mozaique') ||
      el.classList?.contains('related-content') ||
      el.classList?.contains('related-content__tabs') ||
      el.classList?.contains('zoz-rec-banner') ||
      el.classList?.contains('zoz-rec-yt-inline') ||
      el.classList?.contains('zoz-rec-xv-inline')
    ) {
      return true;
    }
    if (allowParentThumbGrid && el.querySelectorAll('.thumb-block').length >= 2) {
      return true;
    }
    return Boolean(el.querySelector?.('.mozaique .thumb-block, [data-zoz-rec-container="1"], [data-zoz-rec-ranked="1"], ytd-masthead, ytd-topbar-logo-renderer, #site-logo-link'));
  }

  function findCollapsibleAdWrapper(el) {
    let target = el;
    const elTextLen = (el.textContent || '').trim().length;
    for (let depth = 0; depth < 2; depth++) {
      const parent = target.parentElement;
      if (!parent) break;
      if (['HTML', 'BODY', 'MAIN', 'ARTICLE', 'HEADER', 'NAV', 'FOOTER', 'FORM', 'TABLE'].includes(parent.tagName)) {
        break;
      }
      if (!['DIV', 'ASIDE', 'SECTION', 'FIGURE', 'LI', 'SPAN', 'CENTER'].includes(parent.tagName)) {
        break;
      }
      if (parent.id === 'contents' || isProtectedVideoSection(parent, { allowParentThumbGrid: true })) {
        break;
      }
      if (parent.querySelector('video, audio, input, textarea, select')) {
        break;
      }
      const pHint = `${parent.id || ''} ${typeof parent.className === 'string' ? parent.className : ''}`.toLowerCase();
      if (/(player|video-wrap|video-container|video-js|jwplayer|plyr|header-links|main-menu|navbar|topbar|navigation|masthead)/i.test(pHint)) {
        break;
      }
      const parentTextLen = (parent.textContent || '').trim().length;
      if (parentTextLen > elTextLen + 25) break;
      target = parent;
    }
    return target;
  }

  function getHostSafe(url) {
    try {
      return new URL(url, window.location.href).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  const YT_AD_TAG_RE = /^(YTD-AD-SLOT-RENDERER|YTD-PROMOTED-|YTD-DISPLAY-AD-RENDERER|YTD-IN-FEED-AD-|YTD-BANNER-PROMO-RENDERER|YTD-ACTION-COMPANION-AD-RENDERER|YTD-MASTHEAD-AD-)/;

  function isCandidateAdElement(el) {
    if (!(el instanceof Element)) return false;
    if (el.id === 'zoz-adshield-toast-host' || el.getAttribute('data-zoz-ad-hidden') === '1') return false;
    if (['HTML', 'HEAD', 'BODY', 'SCRIPT', 'STYLE', 'LINK', 'META'].includes(el.tagName)) return false;
    if (isProtectedVideoSection(el)) return false;

    const onTrustedHost = TRUSTED_PAGE_HOST_RE.test(window.location.hostname.toLowerCase());
    if (onTrustedHost) {
      if (/^(YT-|YTD-|YTP-|TP-YT-)/.test(el.tagName) && !YT_AD_TAG_RE.test(el.tagName)) {
        return false;
      }
      if (YT_AD_TAG_RE.test(el.tagName)) return true;
    }

    const sanitizedClass = (typeof el.className === 'string' ? el.className : '').replace(/\bis-loading-[\w-]+\b/gi, '');
    const hint = `${el.id || ''} ${sanitizedClass} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-ad-slot') || ''}`.toLowerCase();
    const adHintPattern = onTrustedHost
      ? /(^|[\s_-])(adsense|adsby|ad-slot|ad-banner|ad-footer|video-ad|square-ad|thumb-ad|iklan|sponsored|taboola|outbrain|mgid|exo-native|slot-gacor|judi)([\s_-]|$)/
      : /(^|[\s_-])(ad|ads|adsense|adsby|ad-slot|ad-banner|ad-footer|video-ad|square-ad|thumb-ad|iklan|sponsor|sponsored|promo|popup|popunder|overlay|interstitial|taboola|outbrain|mgid|exo-native|cam-widget|live-cams|slot-gacor|judi)([\s_-]|$)/;
    if (adHintPattern.test(hint)) {
      return true;
    }

    if (el.tagName === 'IFRAME') {
      const src = el.getAttribute('src') || '';
      const host = src ? getHostSafe(src) : '';
      if (host && TRUSTED_EMBED_DOMAIN_RE.test(host)) return false;
      if (host && host !== window.location.hostname.toLowerCase()) return true;
      if (isIabBannerRect(el.getBoundingClientRect())) return true;
    }

    if (el.tagName === 'A') {
      const href = el.getAttribute('href') || '';
      if (!href.startsWith('http')) return false;
      const host = getHostSafe(href);
      if (!host || host === window.location.hostname.toLowerCase()) return false;
      if (TRUSTED_PAGE_HOST_RE.test(host)) return false;

      const text = (el.textContent || '').trim();
      if (SUSPICIOUS_FALLBACK_RE.test(`${href} ${hint} ${text}`)) {
        return true;
      }

      const media = el.querySelector('img, video, canvas, svg');
      if (media && !TRUSTED_PAGE_HOST_RE.test(window.location.hostname.toLowerCase())) {
        const imgSrc = (media.getAttribute?.('src') || '').toLowerCase();
        if (imgSrc.includes('.gif') || isIabBannerRect(media.getBoundingClientRect()) || isIabBannerRect(el.getBoundingClientRect()) || text.length <= 40) {
          return true;
        }
      }
      return false;
    }

    if (!onTrustedHost) {
      const style = window.getComputedStyle(el);
      if ((style.position === 'fixed' || style.position === 'sticky') && parseInt(style.zIndex || '0', 10) >= 500) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 180 && rect.height > 36) return true;
      }
    }

    return false;
  }

  function buildElementDescriptor(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id || '';
    const cls = typeof el.className === 'string' ? el.className : '';
    const href = el.getAttribute('href') || el.getAttribute('src') || '';
    let hostPath = '';
    if (href && href.startsWith('http')) {
      try {
        const u = new URL(href);
        hostPath = `${u.hostname} ${u.pathname}`.replace(/[/?&=_\-+.]+/g, ' ');
      } catch {
        hostPath = href;
      }
    }
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    let imgHint = '';
    if (img) {
      const alt = img.getAttribute('alt') || '';
      const title = img.getAttribute('title') || '';
      const imgSrc = img.getAttribute('src') || '';
      const isGif = imgSrc.toLowerCase().includes('.gif') ? 'gif banner' : '';
      const rect = img.getBoundingClientRect();
      const bannerTag = isIabBannerRect(rect) ? `banner ${Math.round(rect.width)}x${Math.round(rect.height)}` : '';
      imgHint = `${alt} ${title} ${isGif} ${bannerTag}`.trim();
    }
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    return `${tag} ${id} ${cls} ${hostPath} ${imgHint} ${text}`.replace(/\s+/g, ' ').trim();
  }

  async function runDomAndLinkScan() {
    if (!config.enabled || config.whitelisted || !config.blockDomAds) return;
    if (!document.body) return;
    if (isScanning) {
      pendingRescan = true;
      return;
    }
    isScanning = true;

    try {
      const candidates = [];
      const instantHide = [];
      const seen = new Set();
      let hitCandidateLimit = false;

    const selector = 'iframe, ins.adsbygoogle, a[href^="http"], [id*="ad" i], [class*="ad" i], [id*="iklan" i], [class*="iklan" i], [class*="sponsor" i], [class*="promo" i], [class*="popup" i], [class*="overlay" i], [class*="cam-widget" i], [class*="live-cams" i], [data-ad-slot], [data-zoneid]';
    const nodeList = document.body.querySelectorAll(selector);

    for (const el of nodeList) {
      if (candidates.length >= MAX_DOM_CANDIDATES) {
        hitCandidateLimit = true;
        break;
      }
      if (scannedElements.has(el) || seen.has(el)) continue;
      if (!isCandidateAdElement(el)) {
        scannedElements.add(el);
        continue;
      }

      seen.add(el);
      const href = el.tagName === 'A' || el.tagName === 'IFRAME'
        ? (el.getAttribute('href') || el.getAttribute('src') || '')
        : '';

      if (el.tagName === 'IFRAME') {
        const iframeHost = href ? getHostSafe(href) : '';
        const isAdHost = iframeHost && FAST_AD_IFRAME_HOST_RE.test(iframeHost);
        const isUntrustedIab = isIabBannerRect(el.getBoundingClientRect()) &&
          (!iframeHost || (iframeHost !== window.location.hostname.toLowerCase() && !TRUSTED_EMBED_DOMAIN_RE.test(iframeHost)));
        if (isAdHost || isUntrustedIab) {
          scannedElements.add(el);
          instantHide.push(findCollapsibleAdWrapper(el));
          continue;
        }
      }

      candidates.push({
        el,
        item: {
          id: `dom-${candidates.length}`,
          kind: el.tagName === 'A' && href.startsWith('http') ? 'url' : 'dom',
          url: href.startsWith('http') ? href : '',
          text: buildElementDescriptor(el),
        },
      });
    }

    if (instantHide.length > 0) {
      await hideElementsInBatches(instantHide);
      unlockScrollIfHijacked();
      try {
        await chrome.runtime.sendMessage({
          type: 'REPORT_BLOCKED',
          kind: 'dom',
          url: window.location.href,
          domain: window.location.hostname,
          reason: `${instantHide.length} iframe iklan IAB/jaringan iklan disembunyikan`,
          category: 'ad-iframe',
          sourceHost: window.location.hostname,
        });
      } catch {
        // Ignore transient error
      }
    }

    if (candidates.length < MAX_DOM_CANDIDATES && config.blockVideoAds) {
      const videos = document.body.querySelectorAll('video');
      const videoRects = [];
      const overlaySet = new Set();
      for (const v of videos) {
        const r = v.getBoundingClientRect();
        if (r.width >= 120 && r.height >= 80) {
          videoRects.push({ el: v, rect: r });
          const container = v.closest('[class*="player" i], [id*="player" i]') || v.parentElement;
          if (container) {
            for (const ch of container.querySelectorAll('div, a, aside, section')) {
              overlaySet.add(ch);
            }
          }
        }
      }
      if (videoRects.length > 0) {
        for (const topChild of document.body.children) {
          overlaySet.add(topChild);
        }
        for (const ov of overlaySet) {
          if (candidates.length >= MAX_DOM_CANDIDATES) {
            hitCandidateLimit = true;
            break;
          }
          if (scannedElements.has(ov) || seen.has(ov)) continue;
          if (ov.id === 'zoz-adshield-toast-host' || ov.getAttribute('data-zoz-ad-hidden') === '1') continue;
          const style = window.getComputedStyle(ov);
          if (style.position !== 'absolute' && style.position !== 'fixed') continue;
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const clsId = `${ov.id || ''} ${typeof ov.className === 'string' ? ov.className : ''}`.toLowerCase();
          if (/(controls|control-bar|vjs-control|vjs-poster|ytp-|vjs-|jw-|plyr__|shaka-|poster|preview|subtitle|caption|modal|dialog)/i.test(clsId)) continue;
          const text = (ov.textContent || '').replace(/\s+/g, ' ').trim();
          if (text.length < 4 || text.length > 200) continue;
          const r = ov.getBoundingClientRect();
          const overlaps = videoRects.some((v) => {
            if (v.el.contains(ov) || ov.contains(v.el)) return false;
            const w = Math.min(r.right, v.rect.right) - Math.max(r.left, v.rect.left);
            const h = Math.min(r.bottom, v.rect.bottom) - Math.max(r.top, v.rect.top);
            return w > 24 && h > 24;
          });
          if (!overlaps) continue;
          seen.add(ov);
          const link = ov.tagName === 'A' ? ov : ov.querySelector('a[href]');
          const ovUrl = link?.getAttribute('href') || '';
          candidates.push({
            el: ov,
            item: {
              id: `vid-ov-${candidates.length}`,
              kind: ovUrl.startsWith('http') ? 'url' : 'dom',
              url: ovUrl.startsWith('http') ? ovUrl : '',
              text: buildElementDescriptor(ov),
            },
          });
        }
      }
    }

    if (hitCandidateLimit) {
      pendingRescan = true;
    }

    if (candidates.length === 0) return;

    const response = await chrome.runtime.sendMessage({
        type: 'CLASSIFY_ITEMS',
        items: candidates.map((c) => c.item),
      });

      if (!response?.ok || !Array.isArray(response.results)) {
        scheduleScan(1000);
        return;
      }

      for (const c of candidates) {
        scannedElements.add(c.el);
      }

      const toHide = [];
      const flaggedUrls = [];
      const flaggedDomains = [];

      for (let i = 0; i < response.results.length; i++) {
        const verdict = response.results[i];
        const candidate = candidates[i];
        if (!verdict?.isAd || !candidate) continue;

        if (candidate.item.url) {
          flaggedUrls.push(candidate.item.url);
          try {
            const h = new URL(candidate.item.url).hostname.toLowerCase();
            if (h && h !== window.location.hostname.toLowerCase() && !TRUSTED_PAGE_HOST_RE.test(h) && (verdict.margin ?? 0) >= 0.04) {
              flaggedDomains.push(h);
            }
          } catch {
            // Ignore malformed URL
          }
        }

        if (candidate.el.tagName !== 'BODY' && candidate.el.tagName !== 'MAIN') {
          const hideTarget = (candidate.el.tagName === 'A' || candidate.el.tagName === 'IFRAME')
            ? findCollapsibleAdWrapper(candidate.el)
            : candidate.el;
          toHide.push(hideTarget);
        }
      }

      if (flaggedUrls.length > 0 || flaggedDomains.length > 0) {
        syncToMain({
          blockedUrls: flaggedUrls,
          blockedDomains: flaggedDomains,
        });
      }

      if (toHide.length > 0) {
        await hideElementsInBatches(toHide);
        unlockScrollIfHijacked();
        await chrome.runtime.sendMessage({
          type: 'REPORT_BLOCKED',
          kind: 'dom',
          url: flaggedUrls[0] || window.location.href,
          domain: flaggedDomains[0] || window.location.hostname,
          reason: `${toHide.length} elemen iklan DOM diblokir oleh zoz_e5_small`,
          category: 'dom',
          sourceHost: window.location.hostname,
        });
      }
    } catch {
      // Service worker asleep or page unloading
    } finally {
      isScanning = false;
      if (pendingRescan) {
        pendingRescan = false;
        scheduleScan(300);
      }
    }
  }

  function scheduleScan(delay = 350) {
    if (scanTimer) window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(() => {
      void runDomAndLinkScan();
    }, delay);
  }

  // Handle 1st-click double-click guard: warn user & pre-classify destination with zoz_e5_small
  window.addEventListener(ARM_DOUBLE_CLICK_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail?.url) return;
    const { url, domain = 'unknown', text = '' } = detail;

    showToast(
      domain,
      url,
      'Klik 1x diblokir — klik 1x lagi dalam 4 detik jika benar ingin pindah.',
      'warn'
    );

    void (async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'REPORT_BLOCKED',
          kind: 'redirect',
          url,
          domain,
          reason: 'Klik 1x ke luar situs ditahan (wajib klik 2x)',
          category: 'double-click-guard',
          sourceHost: window.location.hostname,
        });

        const res = await chrome.runtime.sendMessage({
          type: 'CLASSIFY_ITEMS',
          items: [{ id: `pre-${Date.now()}`, kind: 'url', url, text }],
        });
        const v = res?.results?.[0];
        if (!v) return;

        if (v.isAd) {
          syncToMain({
            blockedUrls: [url],
            blockedDomains: domain && v.margin >= 0.03 ? [domain] : [],
          });
          showToast(
            domain,
            url,
            `AI E5 mendeteksi iklan (${v.category}, margin ${v.margin}) — diblokir permanen!`,
            'danger'
          );
        } else {
          syncToMain({ safeUrls: [url] });
        }
      } catch {
        // Ignore transient messaging error
      }
    })();
  });

  // Handle held cross-site link verification requests from MAIN world using zoz_e5_small
  window.addEventListener(VERIFY_REQ_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail?.requestId || !detail?.url) return;

    const { requestId, url, text = '', openInNewTab = false, skipAiSafe = false } = detail;

    void (async () => {
      if (skipAiSafe) {
        if (openInNewTab) {
          try {
            await chrome.runtime.sendMessage({ type: 'ALLOW_ONCE_URL', url });
          } catch {
            // Ignore transient error
          }
        }
        window.dispatchEvent(
          new CustomEvent(VERIFY_RES_EVENT, {
            detail: { requestId, url, isAd: false, margin: -1, category: 'safe', openInNewTab },
          })
        );
        return;
      }

      let verdict = null;
      try {
        const classifyPromise = chrome.runtime.sendMessage({
          type: 'CLASSIFY_ITEMS',
          items: [{ id: requestId, kind: 'url', url, text }],
        });
        const timeoutPromise = new Promise((resolve) => {
          window.setTimeout(() => resolve(null), 2500);
        });
        const response = await Promise.race([classifyPromise, timeoutPromise]);
        if (response?.ok && Array.isArray(response.results)) {
          verdict = response.results[0] || null;
        }
      } catch {
        verdict = null;
      }

      const isAd = verdict
        ? Boolean(verdict.isAd)
        : SUSPICIOUS_FALLBACK_RE.test(`${url} ${text}`);

      let domain = '';
      try {
        domain = new URL(url).hostname;
      } catch {
        domain = 'unknown';
      }

      if (isAd) {
        const reason = verdict
          ? `AI E5 menolak redirect (${verdict.category}, margin ${verdict.margin})`
          : 'Tautan redirect mencurigakan ditolak';
        showToast(domain, url, reason);
        try {
          await chrome.runtime.sendMessage({
            type: 'REPORT_BLOCKED',
            kind: 'redirect',
            url,
            domain,
            reason,
            category: verdict?.category || 'redirect',
            sourceHost: window.location.hostname,
          });
        } catch {
          // Ignore transient error
        }
      } else if (openInNewTab) {
        try {
          await chrome.runtime.sendMessage({ type: 'ALLOW_ONCE_URL', url });
        } catch {
          // Ignore transient error
        }
      }

      window.dispatchEvent(
        new CustomEvent(VERIFY_RES_EVENT, {
          detail: {
            requestId,
            url,
            isAd,
            margin: verdict?.margin ?? 0,
            category: verdict?.category || 'safe',
            openInNewTab,
          },
        })
      );
    })();
  });

  // Listen for neutralized video ads from video-ad-shield.js (MAIN world)
  window.addEventListener(VIDEO_BLOCK_EVENT, (event) => {
    const detail = event?.detail || {};
    const now = Date.now();
    if (now - lastVideoToastAt >= 5000) {
      lastVideoToastAt = now;
      showToast(
        detail.domain || window.location.hostname,
        detail.url || '',
        detail.reason || 'Iklan video diblokir',
        'video'
      );
    }

    void (async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'REPORT_BLOCKED',
          kind: 'video',
          url: detail.url || window.location.href,
          domain: detail.domain || window.location.hostname,
          reason: detail.reason || 'Iklan video diblokir',
          category: 'video',
          sourceHost: window.location.hostname,
        });
      } catch {
        // Ignore transient messaging errors
      }
    })();
  });

  // Listen for blocked-redirect notifications from MAIN world
  window.addEventListener(BLOCK_EVENT, (event) => {
    const detail = event?.detail || {};
    showToast(detail.domain, detail.url, detail.reason || 'Redirect iklan diblokir');

    void (async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'REPORT_BLOCKED',
          kind: 'redirect',
          url: detail.url || '',
          domain: detail.domain || '',
          reason: detail.reason || 'Redirect ditolak tanpa refresh',
          category: detail.method || 'redirect',
          sourceHost: window.location.hostname,
        });

        if (detail.url && detail.url.startsWith('http')) {
          const detailHost = getHostSafe(detail.url);
          const isCrossOrigin = detailHost && detailHost !== window.location.hostname.toLowerCase();
          if (isCrossOrigin && !TRUSTED_PAGE_HOST_RE.test(detailHost)) {
            const res = await chrome.runtime.sendMessage({
              type: 'CLASSIFY_ITEMS',
              items: [{ id: 'redirect-learn', kind: 'url', url: detail.url, text: '' }],
            });
            const v = res?.results?.[0];
            if (v?.isAd) {
              syncToMain({
                blockedUrls: [detail.url],
                blockedDomains: detail.domain ? [detail.domain] : [],
              });
            }
          }
        }
      } catch {
        // Ignore transient messaging errors
      }
    })();
  });

  // Listen for messages from background (e.g., browser-level popunder tab killed)
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'SHOW_BLOCKED_TOAST') {
      showToast(message.domain, message.url, message.reason || 'Popunder diblokir');
    }
  });

  // Live settings/whitelist updates without needing page reload
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.settings?.newValue) {
      const next = changes.settings.newValue;
      const host = window.location.hostname.toLowerCase();
      config = {
        enabled: Boolean(next.enabled),
        blockRedirects: Boolean(next.blockRedirects),
        requireDoubleClickRedirect: next.requireDoubleClickRedirect !== false,
        blockDomAds: Boolean(next.blockDomAds),
        blockVideoAds: next.blockVideoAds !== false,
        whitelisted: Boolean(host && Array.isArray(next.whitelist) && next.whitelist.includes(host)),
      };
      updateCosmeticCssState();
      syncToMain();
      if (config.enabled && !config.whitelisted && config.blockDomAds) {
        scheduleScan(200);
      }
    }
  });

  async function init() {
    try {
      const cfg = await chrome.runtime.sendMessage({
        type: 'GET_PAGE_CONFIG',
        url: window.location.href,
      });
      if (cfg?.ok) {
        config = {
          enabled: Boolean(cfg.settings?.enabled),
          blockRedirects: Boolean(cfg.settings?.blockRedirects),
          requireDoubleClickRedirect: cfg.settings?.requireDoubleClickRedirect !== false,
          blockDomAds: Boolean(cfg.settings?.blockDomAds),
          blockVideoAds: cfg.settings?.blockVideoAds !== false,
          whitelisted: Boolean(cfg.whitelisted),
        };
        updateCosmeticCssState();
        syncToMain({
          blockedDomains: cfg.aiAdDomains || [],
          blockedUrls: cfg.aiAdUrls || [],
        });
      }
    } catch {
      updateCosmeticCssState();
      syncToMain();
      if (config.enabled && !config.whitelisted && config.blockDomAds) {
        scheduleScan(200);
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => scheduleScan(250), { once: true });
    } else {
      scheduleScan(250);
    }

    window.addEventListener('yt-navigate-finish', resetToastQuotaIfNavigated);
    window.addEventListener('popstate', resetToastQuotaIfNavigated);

    const IGNORE_MUTATION_SELECTOR = '#zoz-adshield-toast-host, .zoz-rec-banner, .zoz-rec-yt-inline, ytd-comments, #comments, #chat, ytd-live-chat-frame, .ytp-time-display, .ytp-tooltip';
    const observer = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
        const target = m.target instanceof Element ? m.target : null;
        if (target && target.closest(IGNORE_MUTATION_SELECTOR)) continue;
        for (const node of m.addedNodes) {
          if (node instanceof Element && !node.matches(IGNORE_MUTATION_SELECTOR)) {
            relevant = true;
            break;
          }
        }
        if (relevant) break;
      }
      if (relevant) scheduleScan(700);
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  void init();
})();
