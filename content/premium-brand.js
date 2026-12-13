(() => {
  'use strict';

  if (window !== window.top) return;

  const HOST = (window.location?.hostname || '').toLowerCase();
  const IS_YOUTUBE = /(?:^|\.)youtube\.com$/i.test(HOST);
  const IS_XVIDEOS = /(?:^|\.)xvideos\d*\.(?:com|es|red|xxx)$/i.test(HOST);
  if (!IS_YOUTUBE && !IS_XVIDEOS) return;

  const BRAND_TEXT = 'Premium Ultra VIP';
  const ATTR_BRAND_ACTIVE = 'data-zoz-premium-brand';
  const ATTR_BRAND_SITE = 'data-zoz-brand-site';
  const ATTR_BRAND_THEME = 'data-zoz-brand-theme';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let brandConfig = {
    enabled: true,
    premiumBrandTheme: true,
    whitelisted: false,
  };
  let applyRaf = null;
  let sweepTimers = [];

  function isBrandActive() {
    return Boolean(brandConfig.enabled && brandConfig.premiumBrandTheme && !brandConfig.whitelisted);
  }

  function detectDarkSurface() {
    const root = document.documentElement;
    if (!root) return false;
    if (IS_YOUTUBE) {
      if (root.hasAttribute('dark')) return true;
      const mast = document.querySelector('ytd-masthead, #masthead');
      if (mast?.hasAttribute('dark')) return true;
    }
    if (IS_XVIDEOS) {
      const siteLogo = document.querySelector('#site-logo, a.head__logo img');
      const src = (siteLogo?.getAttribute('src') || '').toLowerCase();
      if (src.includes('.white.')) return true;
      if (src.includes('.black.')) return false;
      if (root.getAttribute('data-zoz-dark') === '1' || root.classList.contains('dark')) return true;
    }
    const surfaceEl = document.body || root;
    try {
      const bg = window.getComputedStyle(surfaceEl).backgroundColor || '';
      const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/);
      if (m && (m[4] === undefined || Number(m[4]) > 0.25)) {
        const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
        return lum < 128;
      }
    } catch {
      // ignore style read error
    }
    return false;
  }

  function ensureSvgGradient(svg, isDark) {
    if (!svg || !(svg instanceof SVGElement)) return;
    let defs = svg.querySelector('defs[data-zoz-brand-defs="1"]');
    if (!defs) {
      defs = document.createElementNS(SVG_NS, 'defs');
      defs.setAttribute('data-zoz-brand-defs', '1');
      svg.insertBefore(defs, svg.firstChild);
    }

    const themeKey = isDark ? 'dark' : 'light';
    const iconStops = isDark
      ? [
          ['0%', '#f6f3ff'],
          ['32%', '#dcd2ff'],
          ['68%', '#a78bfa'],
          ['100%', '#cbd5e1'],
        ]
      : [
          ['0%', '#e8e2ff'],
          ['30%', '#b99cff'],
          ['68%', '#7c5cbf'],
          ['100%', '#98a1b5'],
        ];

    const wordStops = isDark
      ? [
          ['0%', '#f8fafc'],
          ['40%', '#ddd6fe'],
          ['75%', '#c4b5fd'],
          ['100%', '#e2e8f0'],
        ]
      : [
          ['0%', '#6d589c'],
          ['40%', '#8b74bd'],
          ['75%', '#646c82'],
          ['100%', '#4c3e75'],
        ];

    const upsertGrad = (id, stops) => {
      let grad = defs.querySelector(`#${id}`);
      if (!grad) {
        grad = document.createElementNS(SVG_NS, 'linearGradient');
        grad.setAttribute('id', id);
        grad.setAttribute('x1', '0%');
        grad.setAttribute('y1', '0%');
        grad.setAttribute('x2', '100%');
        grad.setAttribute('y2', '100%');
        defs.appendChild(grad);
      }
      if (grad.childElementCount !== stops.length || grad.getAttribute('data-theme') !== themeKey) {
        grad.innerHTML = '';
        grad.setAttribute('data-theme', themeKey);
        for (const [offset, color] of stops) {
          const stop = document.createElementNS(SVG_NS, 'stop');
          stop.setAttribute('offset', offset);
          stop.setAttribute('stop-color', color);
          grad.appendChild(stop);
        }
      }
    };

    upsertGrad('zoz-sp-icon-grad', iconStops);
    upsertGrad('zoz-sp-word-grad', wordStops);
  }

  function collectDeepSvgs(rootEl) {
    const out = [];
    if (!rootEl) return out;
    for (const s of rootEl.querySelectorAll('svg')) {
      out.push(s);
    }
    const queue = [rootEl];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur.shadowRoot) {
        for (const s of cur.shadowRoot.querySelectorAll('svg')) {
          out.push(s);
        }
        for (const ch of cur.shadowRoot.querySelectorAll('*')) {
          if (ch.shadowRoot) queue.push(ch);
        }
      }
      for (const ch of cur.children || []) {
        if (ch.shadowRoot) queue.push(ch);
      }
    }
    return Array.from(new Set(out));
  }

  function buildConnectedVipBadge(variant) {
    const wrap = document.createElement('span');
    wrap.className = `zoz-brand-vip-connector zoz-brand-vip-${variant}`;
    wrap.setAttribute('aria-label', BRAND_TEXT);

    const sep = document.createElement('span');
    sep.className = 'zoz-brand-vip-sep';
    sep.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'zoz-brand-vip-label';
    text.textContent = BRAND_TEXT;

    wrap.append(sep, text);
    return wrap;
  }

  function colorYouTubeSvg(svg, isDark) {
    if (!svg || !(svg instanceof SVGElement)) return;
    ensureSvgGradient(svg, isDark);
    const groups = Array.from(svg.querySelectorAll(':scope > g'));
    const badgeGroup = groups.find((g) => !g.id?.startsWith('youtube-paths')) || groups[0];
    if (badgeGroup) {
      const paths = Array.from(badgeGroup.querySelectorAll('path, polygon, rect'));
      if (paths[0]) {
        if (!paths[0].hasAttribute('data-zoz-orig-fill')) {
          paths[0].setAttribute('data-zoz-orig-fill', paths[0].getAttribute('fill') || '');
        }
        paths[0].setAttribute('fill', 'url(#zoz-sp-icon-grad)');
      }
      if (paths[1]) {
        if (!paths[1].hasAttribute('data-zoz-orig-fill')) {
          paths[1].setAttribute('data-zoz-orig-fill', paths[1].getAttribute('fill') || '');
        }
        paths[1].setAttribute('fill', '#f8f6ff');
      }
    }
    const wordGroup = svg.querySelector('g[id^="youtube-paths"]') || groups[1];
    if (wordGroup) {
      for (const wp of wordGroup.querySelectorAll('path')) {
        if (!wp.hasAttribute('data-zoz-orig-fill')) {
          wp.setAttribute('data-zoz-orig-fill', wp.getAttribute('fill') || '');
        }
        wp.setAttribute('fill', 'url(#zoz-sp-word-grad)');
      }
    }
    svg.setAttribute('data-zoz-svg-colored', '1');
  }

  function applyYouTubeBrand(isDark) {
    const renderers = document.querySelectorAll(
      '#masthead ytd-topbar-logo-renderer, ytd-masthead ytd-topbar-logo-renderer, tp-yt-app-drawer ytd-topbar-logo-renderer, ytm-mobile-topbar-renderer ytm-home-logo, ytmusic-nav-bar a.ytmusic-logo'
    );
    for (const renderer of renderers) {
      const svgs = collectDeepSvgs(renderer);
      for (const svg of svgs) {
        if (svg.closest('ytd-yoodle-renderer')) continue;
        colorYouTubeSvg(svg, isDark);
      }

      if (renderer.closest('tp-yt-app-drawer, #guide, ytd-guide-renderer, ytd-mini-guide-renderer')) {
        continue;
      }
      const logoLink = renderer.matches('a')
        ? renderer
        : (renderer.querySelector('a#logo, a[href="/"]') || null);
      if (!logoLink) continue;

      if (!logoLink.querySelector(':scope > .zoz-brand-vip-connector')) {
        const isMobile = Boolean(renderer.closest('ytm-mobile-topbar-renderer'));
        logoLink.appendChild(buildConnectedVipBadge(isMobile ? 'ytm' : 'yt'));
      }
    }
  }

  function applyXvideosBrand() {
    const candidates = document.querySelectorAll(
      '#site-logo-link, a.head__logo, header.head__top__container a[href="/"], #header a[href="/"]'
    );
    const seen = new Set();
    for (const el of candidates) {
      if (!(el instanceof HTMLAnchorElement) || seen.has(el)) continue;
      if (!el.querySelector('img#site-logo, img[src*="xvideos" i], svg')) continue;
      seen.add(el);
      if (!el.querySelector(':scope > .zoz-brand-vip-connector')) {
        el.appendChild(buildConnectedVipBadge('xv'));
      }
    }
  }

  function clearBrandArtifacts() {
    const root = document.documentElement;
    if (root) {
      root.removeAttribute(ATTR_BRAND_ACTIVE);
      root.removeAttribute(ATTR_BRAND_SITE);
      root.removeAttribute(ATTR_BRAND_THEME);
    }
    for (const node of document.querySelectorAll('.zoz-brand-vip-connector')) {
      node.remove();
    }
    for (const defs of document.querySelectorAll('defs[data-zoz-brand-defs="1"]')) {
      defs.remove();
    }
    for (const svg of document.querySelectorAll('svg[data-zoz-svg-colored="1"]')) {
      svg.removeAttribute('data-zoz-svg-colored');
    }
    for (const p of document.querySelectorAll('[data-zoz-orig-fill]')) {
      const orig = p.getAttribute('data-zoz-orig-fill');
      if (orig) {
        p.setAttribute('fill', orig);
      } else {
        p.removeAttribute('fill');
      }
      p.removeAttribute('data-zoz-orig-fill');
    }
  }

  function applyBrandTheme() {
    const root = document.documentElement;
    if (!root) return;
    if (!isBrandActive()) {
      clearBrandArtifacts();
      return;
    }

    const isDark = detectDarkSurface();
    root.setAttribute(ATTR_BRAND_ACTIVE, '1');
    root.setAttribute(ATTR_BRAND_SITE, IS_YOUTUBE ? 'youtube' : 'xvideos');
    root.setAttribute(ATTR_BRAND_THEME, isDark ? 'dark' : 'light');

    if (IS_YOUTUBE) {
      applyYouTubeBrand(isDark);
    } else if (IS_XVIDEOS) {
      applyXvideosBrand();
    }
  }

  function scheduleApply() {
    if (applyRaf !== null) return;
    applyRaf = window.requestAnimationFrame(() => {
      applyRaf = null;
      applyBrandTheme();
    });
  }

  function runHydrationSweeps() {
    for (const t of sweepTimers) {
      window.clearTimeout(t);
      window.clearInterval(t);
    }
    sweepTimers = [];
    for (const delay of [200, 600, 1200, 2000, 3200, 4800, 7000, 10000]) {
      sweepTimers.push(window.setTimeout(() => {
        if (isBrandActive()) applyBrandTheme();
      }, delay));
    }
    let checks = 0;
    const pollId = window.setInterval(() => {
      checks += 1;
      if (!isBrandActive() || checks >= 36) {
        window.clearInterval(pollId);
        return;
      }
      if (IS_YOUTUBE) {
        const hostEl = document.querySelector('#masthead ytd-topbar-logo-renderer, ytd-masthead ytd-topbar-logo-renderer');
        const svgs = hostEl ? collectDeepSvgs(hostEl).filter((s) => !s.closest('ytd-yoodle-renderer')) : [];
        const hasUncoloredSvg = svgs.length === 0 || svgs.some((s) => s.getAttribute('data-zoz-svg-colored') !== '1');
        const missingVip = !hostEl || !hostEl.querySelector('.zoz-brand-vip-connector');
        if (hasUncoloredSvg || missingVip) {
          applyBrandTheme();
        } else {
          window.clearInterval(pollId);
        }
      } else {
        applyBrandTheme();
        if (document.querySelector('#site-logo-link .zoz-brand-vip-connector')) {
          window.clearInterval(pollId);
        }
      }
    }, 350);
    sweepTimers.push(pollId);
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.settings?.newValue) return;
    const next = changes.settings.newValue;
    brandConfig = {
      enabled: Boolean(next.enabled),
      premiumBrandTheme: next.premiumBrandTheme !== false,
      whitelisted: Boolean(HOST && Array.isArray(next.whitelist) && next.whitelist.includes(HOST)),
    };
    applyBrandTheme();
    if (isBrandActive()) runHydrationSweeps();
  });

  function init() {
    applyBrandTheme();

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        applyBrandTheme();
        runHydrationSweeps();
      }, { once: true });
    } else {
      runHydrationSweeps();
    }

    window.addEventListener('load', () => applyBrandTheme(), { once: true });
    if (IS_YOUTUBE) {
      window.addEventListener('yt-navigate-finish', () => {
        scheduleApply();
        runHydrationSweeps();
      });
      window.addEventListener('yt-page-data-updated', () => scheduleApply());
    }
    window.addEventListener('popstate', () => {
      scheduleApply();
      runHydrationSweeps();
    });

    const observer = new MutationObserver((mutations) => {
      if (!isBrandActive()) return;
      for (const m of mutations) {
        if (m.type === 'attributes') {
          scheduleApply();
          return;
        }
        if (m.type === 'childList') {
          const target = m.target instanceof Element ? m.target : null;
          if (target && !target.closest('.zoz-brand-vip-connector')) {
            if (target.closest('ytd-topbar-logo-renderer, ytm-home-logo, #masthead, ytmusic-nav-bar, header.head__top__container, #header, #site-logo-link, a.head__logo')) {
              scheduleApply();
              return;
            }
            for (const n of m.addedNodes) {
              if (n instanceof Element && !n.classList.contains('zoz-brand-vip-connector') && (
                n.matches('ytd-topbar-logo-renderer, ytm-home-logo, #masthead, header.head__top__container, #site-logo-link, a.head__logo, a#logo') ||
                n.querySelector?.('ytd-topbar-logo-renderer, ytm-home-logo, #site-logo-link, a.head__logo, a#logo')
              )) {
                scheduleApply();
                return;
              }
            }
          }
        }
      }
    });

    if (document.documentElement) {
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['dark', 'class', 'src'],
      });
    }

    // Sync real stored config asynchronously without delaying observer setup
    chrome.storage.local.get({ settings: null }).then((stored) => {
      if (stored?.settings) {
        const s = stored.settings;
        brandConfig = {
          enabled: Boolean(s.enabled),
          premiumBrandTheme: s.premiumBrandTheme !== false,
          whitelisted: Boolean(HOST && Array.isArray(s.whitelist) && s.whitelist.includes(HOST)),
        };
        applyBrandTheme();
      }
    }).catch(() => {});

    chrome.runtime.sendMessage({
      type: 'GET_PAGE_CONFIG',
      url: window.location.href,
    }).then((cfg) => {
      if (cfg?.ok) {
        brandConfig = {
          enabled: Boolean(cfg.settings?.enabled),
          premiumBrandTheme: cfg.settings?.premiumBrandTheme !== false,
          whitelisted: Boolean(cfg.whitelisted),
        };
        applyBrandTheme();
      }
    }).catch(() => {});
  }

  init();
})();
