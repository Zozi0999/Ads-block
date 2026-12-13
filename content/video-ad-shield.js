(() => {
  'use strict';

  const SYNC_EVENT = 'ZOZ_ADSHIELD_SYNC_TO_MAIN';
  const VIDEO_BLOCK_EVENT = 'ZOZ_ADSHIELD_VIDEO_AD_BLOCKED_FROM_MAIN';
  const YT_META_EVENT = 'ZOZ_ADSHIELD_YT_VIDEO_META';
  const EMPTY_VAST_XML = '<?xml version="1.0" encoding="UTF-8"?><VAST version="3.0"/>';
  const EMPTY_YT_AD_BREAK_JSON = '{"adPlacements":[],"playerAds":[],"adSlots":[]}';

  const state = {
    enabled: true,
    blockVideoAds: true,
    whitelisted: false,
  };

  const DEV_HOST_SKIP_RE = /(?:^|\.)(github\.com|gitlab\.com|stackoverflow\.com|npmjs\.com|developer\.mozilla\.org|localhost\.test)$/i;
  const isYouTubeHost = /(?:^|\.)youtube\.com$/i.test((window.location?.hostname || '').toLowerCase());
  const YT_AD_BREAK_API_RE = /\/youtubei\/v1\/player\/ad_break(?:\?|$)/i;
  const YT_PLAYER_API_RE = /\/youtubei\/v1\/(?:player|get_watch|reel\/reel_item_watch)(?:\?|$)/i;
  const HLS_PLAYLIST_URL_RE = /(?:\.m3u8(?:\?|$)|\/hls\/.*manifest)/i;
  const HLS_DATERANGE_AD_RE = /(?:twitch-stitched-ad|stitched-ad|com\.apple\.hls\.interstitial|SCTE35-OUT|X-TV-AD|ad-break)/i;
  const HLS_AD_SEGMENT_RE = /(?:stitched-ad|live-ad|\/ssai\/ad|\/ad_segment|doubleclick\.net|googlesyndication\.com|amazon-adsystem\.com|springserve\.com|spotx|innovid\.com|fwmrm\.net|realsrv\.com|magsrv\.com|tsyndicate\.com|trafficfactory\.biz|trafficfactory\.com|opoxv\.com|dstmsz\.click|zline0\.com|mmcdn\.com|bkcdn\.net|marzaent\.com)/i;

  const TRUSTED_SAFE_DOMAIN_RE = /(?:^|\.)(google\.com|google\.co\.id|gstatic\.com|googleapis\.com|youtube\.com|youtu\.be|github\.com|gitlab\.com|wikipedia\.org|microsoft\.com|apple\.com|stackoverflow\.com|mozilla\.org|npmjs\.com|vimeo\.com|spotify\.com|netflix\.com|midtrans\.com|xendit\.co|stripe\.com|paypal\.com|go\.id|ac\.id|edu|gov)$/i;
  const VAST_TAG_RE = /(?:\/vast(?:_|\.xml|\.php|\.json|\.js|\?|\/)|\/v1\/vast|\/api\/models\/vast\/|\/vmap(?:\.xml|\.php|\?|\/)|[?&](?:vast|vpaid|ad_tag|adTagUrl|ad_rule)=|imasdk\.googleapis\.com|pubads\.g\.doubleclick\.net|syndication\.realsrv\.com\/.*vast|s\.magsrv\.com\/.*vast|a\.pemsrv\.com\/.*vast|trafficfactory\.biz\/.*vast|trafficfactory\.com\/.*vast|dstmsz\.click|marzaent\.com)/i;
  const AD_VIDEO_SRC_RE = /(?:doubleclick\.net|googlesyndication\.com|2mdn\.net|realsrv\.com|magsrv\.com|pemsrv\.com|tsyndicate\.com|trafficfactory\.biz|trafficfactory\.com|opoxv\.com|dstmsz\.click|zline0\.com|mmcdn\.com|bkcdn\.net|marzaent\.com|trafficjunky|exoclick|adsterra|juicyads|innovid\.com|spotx|springserve|vidoomy|fwmrm\.net|stripchat|chaturbate|bongacams|livejasmin|xlirdr|bngpt|strpst|\/vast\/|\/preroll\/|\/ad_video\/|\/video-ad\/)/i;
  const AD_CONTAINER_SELECTOR = '.vjs-ad-playing, .jw-flag-ads, .fluid_ad_playing, .ima-ad-container, .video-ad-container, #video-ad, .xv-video-ad, [class*="preroll" i], [data-ad-playing="true"]';
  const YT_SKIP_SELECTOR = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button, .ytp-skip-ad-button-slot button, button[id^="skip-button"], .videoAdUiSkipButton';
  const GENERIC_SKIP_SELECTOR = '.vjs-skip-button, .jw-skip, .fluid_skip_button, [class*="skip-ad" i], [class*="skip_ad" i], [id*="skip-ad" i]';
  const SKIP_TEXT_RE = /^(skip\s*ad|lewati\s*iklan|tutup\s*iklan|close\s*ad)/i;

  const lastEventAt = new Map();
  const savedVideoState = new WeakMap();
  const neutralizedOverlays = new WeakSet();

  let scanIntervalId = null;
  let debounceTimerId = null;

  function isActive() {
    return state.enabled && state.blockVideoAds && !state.whitelisted;
  }

  function resolveUrl(rawUrl) {
    try {
      return new URL(String(rawUrl || ''), window.location.href).href;
    } catch {
      return String(rawUrl || '');
    }
  }

  function getHost(url) {
    try {
      return new URL(url, window.location.href).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  function isSameOrigin(url) {
    try {
      return new URL(url, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function shouldInterceptVastUrl(rawUrl) {
    if (!isActive()) return false;
    const host = (window.location?.hostname || '').toLowerCase();
    if (host && DEV_HOST_SKIP_RE.test(host)) return false;
    const full = resolveUrl(rawUrl);
    return VAST_TAG_RE.test(full);
  }

  function emitVideoBlocked(url, reason) {
    const key = `${reason}|${getHost(url)}`;
    const now = Date.now();
    const prev = lastEventAt.get(key) || 0;
    if (now - prev < 1500) return;
    lastEventAt.set(key, now);

    window.dispatchEvent(
      new CustomEvent(VIDEO_BLOCK_EVENT, {
        detail: {
          url: url || window.location.href,
          domain: getHost(url) || window.location.hostname || 'unknown',
          reason,
          kind: 'video',
        },
      })
    );
  }

  window.addEventListener(SYNC_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail) return;
    if (typeof detail.enabled === 'boolean') state.enabled = detail.enabled;
    if (typeof detail.blockVideoAds === 'boolean') state.blockVideoAds = detail.blockVideoAds;
    if (typeof detail.whitelisted === 'boolean') state.whitelisted = detail.whitelisted;
    ensureScanLoop();
  });

  function pruneYouTubeAds(obj) {
    if (!obj || typeof obj !== 'object') return 0;
    let removed = 0;
    const stripFromTarget = (target) => {
      if (!target || typeof target !== 'object') return;
      for (const key of ['adPlacements', 'playerAds', 'adSlots']) {
        if (Array.isArray(target[key]) && target[key].length > 0) {
          removed += target[key].length;
          target[key] = [];
        }
      }
      for (const prop of ['adBreakHeartbeatParams', 'adBreakParams']) {
        if (prop in target) {
          delete target[prop];
        }
      }
    };
    if (Array.isArray(obj)) {
      for (const item of obj) {
        if (!item || typeof item !== 'object') continue;
        stripFromTarget(item);
        if (item.playerResponse && typeof item.playerResponse === 'object') {
          stripFromTarget(item.playerResponse);
        }
      }
      return removed;
    }
    stripFromTarget(obj);
    if (obj.playerResponse && typeof obj.playerResponse === 'object') {
      stripFromTarget(obj.playerResponse);
    }
    return removed;
  }

  function extractYtPlayerResponse(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (Array.isArray(obj)) {
      for (const item of obj) {
        if (item?.playerResponse?.videoDetails) return item.playerResponse;
        if (item?.videoDetails) return item;
      }
      return null;
    }
    if (obj.playerResponse?.videoDetails) return obj.playerResponse;
    if (obj.videoDetails) return obj;
    return null;
  }

  function publishYouTubeVideoMeta(obj) {
    if (!isYouTubeHost) return;
    const pr = extractYtPlayerResponse(obj);
    const vd = pr?.videoDetails;
    const videoId = String(vd?.videoId || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;

    const title = String(vd.title || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (title.length < 2) return;
    const channel = String(vd.author || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const category = String(pr?.microformat?.playerMicroformatRenderer?.category || '').replace(/\s+/g, ' ').trim().slice(0, 48);
    const desc = String(vd.shortDescription || '');
    const hashtagMatches = [...title.matchAll(/#([\p{L}\p{N}_]{2,36})/gu), ...desc.matchAll(/#([\p{L}\p{N}_]{2,36})/gu)];
    const seen = new Set();
    const hashtags = [];
    for (const m of hashtagMatches) {
      const tag = m[1].trim();
      const low = tag.toLowerCase();
      if (!tag || seen.has(low)) continue;
      seen.add(low);
      hashtags.push(tag);
      if (hashtags.length >= 8) break;
    }

    const tags = [...hashtags];
    const keywords = Array.isArray(vd.keywords) ? vd.keywords : [];
    for (const kw of keywords) {
      const cleaned = String(kw || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const low = cleaned.toLowerCase();
      if (!cleaned || cleaned.length < 2 || seen.has(low)) continue;
      seen.add(low);
      tags.push(cleaned);
      if (tags.length >= 16) break;
    }
    if (category) {
      const lowCat = category.toLowerCase();
      if (!seen.has(lowCat) && tags.length < 16) {
        seen.add(lowCat);
        tags.push(category);
      }
    }

    const payload = {
      videoId,
      title,
      channel,
      category,
      hashtags,
      tags,
    };
    const curWatchId = new URLSearchParams(window.location.search).get('v') || '';
    if (!curWatchId || curWatchId === videoId) {
      try {
        document.documentElement?.setAttribute('data-zoz-yt-meta', JSON.stringify(payload));
      } catch {
        // Ignore attribute error
      }
    }
    window.dispatchEvent(new CustomEvent(YT_META_EVENT, { detail: payload }));
  }

  function stripHlsLiveAds(playlistText) {
    if (typeof playlistText !== 'string' || !playlistText.includes('#EXTM3U')) {
      return null;
    }
    if (playlistText.includes('#EXT-X-STREAM-INF')) {
      return null;
    }

    const lines = playlistText.split(/\r?\n/);
    const out = [];
    let inCueAd = false;
    let skipNextSegmentLine = false;
    let removedSegments = 0;
    let keptContentSegments = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('#EXT-X-CUE-OUT')) {
        inCueAd = true;
        continue;
      }
      if (trimmed.startsWith('#EXT-X-CUE-IN')) {
        inCueAd = false;
        continue;
      }
      if (trimmed.startsWith('#EXT-X-DATERANGE') && HLS_DATERANGE_AD_RE.test(trimmed)) {
        removedSegments += 1;
        continue;
      }

      if (inCueAd) {
        if (trimmed && !trimmed.startsWith('#')) {
          removedSegments += 1;
        }
        continue;
      }

      if (trimmed.startsWith('#EXTINF')) {
        const nextLine = (lines[i + 1] || '').trim();
        if (HLS_AD_SEGMENT_RE.test(trimmed) || (nextLine && !nextLine.startsWith('#') && HLS_AD_SEGMENT_RE.test(nextLine))) {
          skipNextSegmentLine = true;
          removedSegments += 1;
          continue;
        }
      }

      if (skipNextSegmentLine) {
        skipNextSegmentLine = false;
        if (trimmed && !trimmed.startsWith('#')) continue;
      }

      if (trimmed && !trimmed.startsWith('#')) {
        if (HLS_AD_SEGMENT_RE.test(trimmed)) {
          removedSegments += 1;
          continue;
        }
        keptContentSegments += 1;
      }

      out.push(line);
    }

    if (removedSegments > 0 && keptContentSegments >= 1) {
      return { text: out.join('\n'), removedSegments };
    }
    return null;
  }

  if (isYouTubeHost) {
    let storedPlayerResp = window.ytInitialPlayerResponse;
    if (storedPlayerResp && typeof storedPlayerResp === 'object') {
      publishYouTubeVideoMeta(storedPlayerResp);
      if (isActive()) {
        const removed = pruneYouTubeAds(storedPlayerResp);
        if (removed > 0) {
          emitVideoBlocked(window.location.href, 'Iklan YouTube (adPlacements/adSlots) diblokir sebelum diputar');
        }
      }
    }
    try {
      Object.defineProperty(window, 'ytInitialPlayerResponse', {
        configurable: true,
        enumerable: true,
        get() {
          return storedPlayerResp;
        },
        set(val) {
          if (val && typeof val === 'object') {
            publishYouTubeVideoMeta(val);
            if (isActive()) {
              const removed = pruneYouTubeAds(val);
              if (removed > 0) {
                emitVideoBlocked(window.location.href, 'Iklan YouTube (adPlacements/adSlots) diblokir sebelum diputar');
              }
            }
          }
          storedPlayerResp = val;
        },
      });
    } catch {
      // Ignore if non-configurable
    }
  }

  // 1. VAST / VMAP / VPAID, YouTube Live ad_break / player API, & HLS Live .m3u8 Interception via fetch
  if (typeof window.fetch === 'function') {
    const nativeFetch = window.fetch;
    window.fetch = async function patchedFetch(input, init) {
      const reqUrl = typeof input === 'string'
        ? input
        : (input && typeof input.url === 'string' ? input.url : '');
      const fullUrl = reqUrl ? resolveUrl(reqUrl) : '';

      if (fullUrl && shouldInterceptVastUrl(fullUrl)) {
        emitVideoBlocked(fullUrl, 'Tag iklan video VAST/VPAID diblokir');
        return new Response(EMPTY_VAST_XML, {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        });
      }

      if (fullUrl && isActive() && YT_AD_BREAK_API_RE.test(fullUrl)) {
        emitVideoBlocked(fullUrl, 'Jeda iklan YouTube Live (ad_break) diblokir');
        return new Response(EMPTY_YT_AD_BREAK_JSON, {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }

      const res = await Reflect.apply(nativeFetch, this, [input, init]);

      if (fullUrl && YT_PLAYER_API_RE.test(fullUrl) && (isYouTubeHost || isActive())) {
        try {
          const clone = res.clone();
          const data = await clone.json();
          if (isYouTubeHost) {
            publishYouTubeVideoMeta(data);
          }
          if (isActive()) {
            const removed = pruneYouTubeAds(data);
            if (removed > 0) {
              emitVideoBlocked(fullUrl, 'Iklan YouTube (player API) diblokir sebelum diputar');
              const headers = new Headers(res.headers);
              headers.delete('content-length');
              return new Response(JSON.stringify(data), {
                status: res.status,
                statusText: res.statusText,
                headers,
              });
            }
          }
        } catch {
          // Return untouched response if JSON parsing fails
        }
      }

      if (fullUrl && isActive() && HLS_PLAYLIST_URL_RE.test(fullUrl)) {
        try {
          const clone = res.clone();
          const rawText = await clone.text();
          const stripped = stripHlsLiveAds(rawText);
          if (stripped) {
            emitVideoBlocked(fullUrl, `Segmen iklan live HLS (${stripped.removedSegments}) dibuang`);
            const headers = new Headers(res.headers);
            headers.delete('content-length');
            return new Response(stripped.text, {
              status: res.status,
              statusText: res.statusText,
              headers,
            });
          }
        } catch {
          // Return untouched playlist on parse failure
        }
      }

      return res;
    };
  }

  // 2. VAST / VMAP / VPAID, YouTube ad_break / player API, & HLS .m3u8 Interception via XMLHttpRequest
  if (typeof window.XMLHttpRequest === 'function') {
    const xhrProto = window.XMLHttpRequest.prototype;
    const nativeOpen = xhrProto.open;
    const nativeSend = xhrProto.send;
    const xhrUrlMap = new WeakMap();
    const xhrWrapped = new WeakSet();

    xhrProto.open = function patchedXhrOpen(method, url) {
      xhrUrlMap.set(this, resolveUrl(url));
      return Reflect.apply(nativeOpen, this, arguments);
    };

    xhrProto.send = function patchedXhrSend() {
      const targetUrl = xhrUrlMap.get(this) || '';
      if (targetUrl && shouldInterceptVastUrl(targetUrl)) {
        emitVideoBlocked(targetUrl, 'Permintaan XHR iklan video VAST/VPAID diblokir');
        const selfXhr = this;
        window.setTimeout(() => {
          let parsedXml = null;
          try {
            parsedXml = new DOMParser().parseFromString(EMPTY_VAST_XML, 'text/xml');
          } catch {
            parsedXml = null;
          }
          try {
            Object.defineProperty(selfXhr, 'readyState', { configurable: true, get: () => 4 });
            Object.defineProperty(selfXhr, 'status', { configurable: true, get: () => 200 });
            Object.defineProperty(selfXhr, 'statusText', { configurable: true, get: () => 'OK' });
            Object.defineProperty(selfXhr, 'responseText', { configurable: true, get: () => EMPTY_VAST_XML });
            Object.defineProperty(selfXhr, 'response', { configurable: true, get: () => EMPTY_VAST_XML });
            Object.defineProperty(selfXhr, 'responseXML', { configurable: true, get: () => parsedXml });
          } catch {
            // Ignore non-configurable fallback
          }
          selfXhr.dispatchEvent(new Event('readystatechange'));
          selfXhr.dispatchEvent(new ProgressEvent('load'));
          selfXhr.dispatchEvent(new ProgressEvent('loadend'));
        }, 0);
        return;
      }

      if (targetUrl && isActive() && YT_AD_BREAK_API_RE.test(targetUrl)) {
        emitVideoBlocked(targetUrl, 'Permintaan XHR jeda iklan YouTube Live (ad_break) diblokir');
        const selfXhr = this;
        window.setTimeout(() => {
          try {
            Object.defineProperty(selfXhr, 'readyState', { configurable: true, get: () => 4 });
            Object.defineProperty(selfXhr, 'status', { configurable: true, get: () => 200 });
            Object.defineProperty(selfXhr, 'statusText', { configurable: true, get: () => 'OK' });
            Object.defineProperty(selfXhr, 'responseText', { configurable: true, get: () => EMPTY_YT_AD_BREAK_JSON });
            Object.defineProperty(selfXhr, 'response', { configurable: true, get: () => EMPTY_YT_AD_BREAK_JSON });
          } catch {
            // Ignore non-configurable fallback
          }
          selfXhr.dispatchEvent(new Event('readystatechange'));
          selfXhr.dispatchEvent(new ProgressEvent('load'));
          selfXhr.dispatchEvent(new ProgressEvent('loadend'));
        }, 0);
        return;
      }

      if (targetUrl && !xhrWrapped.has(this) && ((isYouTubeHost && YT_PLAYER_API_RE.test(targetUrl)) || (isActive() && (YT_PLAYER_API_RE.test(targetUrl) || HLS_PLAYLIST_URL_RE.test(targetUrl))))) {
        xhrWrapped.add(this);
        const selfXhr = this;
        selfXhr.addEventListener('readystatechange', () => {
          if (selfXhr.readyState !== 4) return;
          try {
            if (typeof selfXhr.responseText !== 'string') return;
            if (YT_PLAYER_API_RE.test(targetUrl)) {
              const data = JSON.parse(selfXhr.responseText);
              if (isYouTubeHost) {
                publishYouTubeVideoMeta(data);
              }
              if (isActive() && pruneYouTubeAds(data) > 0) {
                const patched = JSON.stringify(data);
                Object.defineProperty(selfXhr, 'responseText', { configurable: true, get: () => patched });
                Object.defineProperty(selfXhr, 'response', { configurable: true, get: () => patched });
                emitVideoBlocked(targetUrl, 'Iklan YouTube (XHR player API) diblokir sebelum diputar');
              }
            } else if (isActive() && HLS_PLAYLIST_URL_RE.test(targetUrl)) {
              const stripped = stripHlsLiveAds(selfXhr.responseText);
              if (stripped) {
                Object.defineProperty(selfXhr, 'responseText', { configurable: true, get: () => stripped.text });
                Object.defineProperty(selfXhr, 'response', { configurable: true, get: () => stripped.text });
                emitVideoBlocked(targetUrl, `Segmen iklan live HLS XHR (${stripped.removedSegments}) dibuang`);
              }
            }
          } catch {
            // Leave XHR response untouched on parse error
          }
        });
      }

      return Reflect.apply(nativeSend, this, arguments);
    };
  }

  function clickElements(selector, root = document) {
    let clicked = false;
    const nodes = root.querySelectorAll(selector);
    for (const btn of nodes) {
      if (!(btn instanceof HTMLElement) || btn.disabled) continue;
      const st = window.getComputedStyle(btn);
      if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') continue;
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const evInit = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy };
      try {
        if (typeof PointerEvent === 'function') {
          btn.dispatchEvent(new PointerEvent('pointerdown', evInit));
        }
        btn.dispatchEvent(new MouseEvent('mousedown', evInit));
        if (typeof PointerEvent === 'function') {
          btn.dispatchEvent(new PointerEvent('pointerup', evInit));
        }
        btn.dispatchEvent(new MouseEvent('mouseup', evInit));
      } catch {
        // Fallback to native click
      }
      btn.click();
      clicked = true;
    }
    return clicked;
  }

  async function tryPlayQuietly(video) {
    try {
      await video.play();
    } catch {
      // Ignore autoplay lock
    }
  }

  function fastForwardAdVideo(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    if (!savedVideoState.has(video)) {
      savedVideoState.set(video, {
        muted: video.muted,
        playbackRate: video.playbackRate || 1,
      });
    }
    video.muted = true;
    try {
      video.playbackRate = 16;
    } catch {
      // Ignore rate clamp
    }
    if (Number.isFinite(video.duration) && video.duration > 0.2 && video.duration < 3600) {
      try {
        video.currentTime = Math.max(video.duration - 0.05, 0);
      } catch {
        // Ignore seek lock
      }
      void tryPlayQuietly(video);
    } else if (video.seekable && video.seekable.length > 0) {
      try {
        const liveEnd = video.seekable.end(video.seekable.length - 1);
        if (Number.isFinite(liveEnd) && liveEnd - video.currentTime > 0.5 && liveEnd - video.currentTime <= 120) {
          video.currentTime = Math.max(liveEnd - 0.1, 0);
        }
      } catch {
        // Ignore live seek lock
      }
    }
  }

  function restoreAdVideo(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    const prev = savedVideoState.get(video);
    if (!prev) return;
    savedVideoState.delete(video);
    video.muted = prev.muted;
    try {
      video.playbackRate = prev.playbackRate || 1;
    } catch {
      // Ignore
    }
  }

  function handleYouTubeAndPlayerAds() {
    const players = document.querySelectorAll('.html5-video-player');
    for (const player of players) {
      const isAdShowing = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
      const video = player.querySelector('video');
      if (isAdShowing) {
        if (video) fastForwardAdVideo(video);
        const skipped = clickElements(YT_SKIP_SELECTOR, player);
        emitVideoBlocked(window.location.href, skipped ? 'Iklan video in-stream dilewati otomatis' : 'Iklan video in-stream dipercepat');
      } else if (video) {
        restoreAdVideo(video);
      }
    }
  }

  function isAdVideoElement(video) {
    const src = `${video.currentSrc || ''} ${video.getAttribute('src') || ''}`;
    if (src && AD_VIDEO_SRC_RE.test(src)) return true;
    if (video.closest(AD_CONTAINER_SELECTOR)) return true;
    return false;
  }

  function handleGenericVideoAds() {
    const videos = document.querySelectorAll('video');
    for (const video of videos) {
      if (video.closest('.html5-video-player')) continue;
      if (isAdVideoElement(video)) {
        fastForwardAdVideo(video);
        const playerRoot = video.closest('[class*="player" i], [id*="player" i]') || video.parentElement || document;
        let skipped = clickElements(GENERIC_SKIP_SELECTOR, playerRoot);
        if (!skipped) {
          const btns = playerRoot.querySelectorAll('button, a, div[role="button"]');
          for (const b of btns) {
            const label = (b.textContent || '').trim();
            if (label && SKIP_TEXT_RE.test(label) && b instanceof HTMLElement) {
              b.click();
              skipped = true;
              break;
            }
          }
        }
        const src = video.currentSrc || video.getAttribute('src') || window.location.href;
        emitVideoBlocked(src, skipped ? 'Pre-roll video iklan dilewati' : 'Video iklan pre-roll dilumpuhkan');
      } else {
        restoreAdVideo(video);
      }
    }
  }

  function rectsOverlap(r1, r2) {
    const w = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left);
    const h = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top);
    return w > 24 && h > 24;
  }

  function isControlOrSafeOverlay(el) {
    const clsId = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`.toLowerCase();
    if (/(controls|control-bar|vjs-control|vjs-poster|ytp-|vjs-|jw-|plyr__|shaka-|poster|preview|play-btn|play-button|pause|buffer|spinner|loading|subtitle|caption|modal|dialog|backdrop)/i.test(clsId)) {
      return true;
    }
    return false;
  }

  function neutralizeVideoClickTrapOverlays() {
    const videos = document.querySelectorAll('video');
    if (videos.length === 0) return;

    const videoRects = [];
    const candidateSet = new Set();
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width >= 120 && r.height >= 80) {
        videoRects.push({ el: v, rect: r });
        const container = v.closest('[class*="player" i], [id*="player" i]') || v.parentElement;
        if (container) {
          for (const child of container.querySelectorAll('a[href], div, span')) {
            candidateSet.add(child);
          }
        }
      }
    }
    if (videoRects.length === 0) return;

    if (document.body) {
      for (const topChild of document.body.children) {
        candidateSet.add(topChild);
      }
    }

    const pageHost = (window.location?.hostname || '').toLowerCase();
    const onTrustedHost = Boolean(pageHost && TRUSTED_SAFE_DOMAIN_RE.test(pageHost));

    for (const el of candidateSet) {
      if (!(el instanceof HTMLElement) || neutralizedOverlays.has(el)) continue;
      if (el.tagName === 'VIDEO' || videoRects.some((v) => el.contains(v.el) || v.el.contains(el))) continue;
      if (isControlOrSafeOverlay(el)) continue;

      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') continue;
      if (style.position !== 'absolute' && style.position !== 'fixed') continue;

      const elRect = el.getBoundingClientRect();
      if (elRect.width < 40 || elRect.height < 40) continue;

      const overlapsVideo = videoRects.some((v) => rectsOverlap(elRect, v.rect));
      if (!overlapsVideo) continue;

      const link = el.tagName === 'A' ? el : el.querySelector('a[href]');
      const href = link ? resolveUrl(link.getAttribute('href')) : '';
      const linkHost = href ? getHost(href) : '';
      const hasCrossSiteAdLink = Boolean(
        href &&
        href.startsWith('http') &&
        !isSameOrigin(href) &&
        !(linkHost && TRUSTED_SAFE_DOMAIN_RE.test(linkHost))
      );
      const opacity = parseFloat(style.opacity || '1');
      const isTransparentTrap = (opacity <= 0.08 || style.backgroundColor === 'rgba(0, 0, 0, 0)') && (el.textContent || '').trim().length <= 3;

      const shouldBlockTransparentDiv = !onTrustedHost &&
        isTransparentTrap &&
        (el.tagName === 'A' || el.getAttribute('onclick') || (opacity <= 0.05 && (parseInt(style.zIndex || '0', 10) || 0) >= 50));

      if (hasCrossSiteAdLink || shouldBlockTransparentDiv) {
        neutralizedOverlays.add(el);
        el.setAttribute('data-zoz-video-hidden', '1');
        emitVideoBlocked(href || window.location.href, 'Overlay iklan/click-trap di atas video diblokir');
      }
    }
  }

  function runVideoShieldPass() {
    if (!isActive()) return;
    handleYouTubeAndPlayerAds();
    handleGenericVideoAds();
    neutralizeVideoClickTrapOverlays();
  }

  function ensureScanLoop() {
    if (!isActive()) {
      if (scanIntervalId !== null) {
        window.clearInterval(scanIntervalId);
        scanIntervalId = null;
      }
      return;
    }
    if (scanIntervalId === null) {
      scanIntervalId = window.setInterval(() => {
        if (!isActive()) return;
        if (document.querySelector('video, .html5-video-player')) {
          runVideoShieldPass();
        }
      }, 350);
    }
  }

  function scheduleVideoPass(delay = 200) {
    if (debounceTimerId !== null) return;
    debounceTimerId = window.setTimeout(() => {
      debounceTimerId = null;
      if (!isActive()) return;
      if (document.querySelector('video, .html5-video-player')) {
        runVideoShieldPass();
      }
    }, delay);
  }

  const onVideoLifecycleEvent = (event) => {
    if (!isActive()) return;
    if (!(event.target instanceof HTMLVideoElement)) return;
    handleYouTubeAndPlayerAds();
    handleGenericVideoAds();
  };

  document.addEventListener('loadedmetadata', onVideoLifecycleEvent, true);
  document.addEventListener('durationchange', onVideoLifecycleEvent, true);
  document.addEventListener('playing', onVideoLifecycleEvent, true);

  const domObserver = new MutationObserver((mutations) => {
    if (!isActive()) return;
    for (const m of mutations) {
      if (m.type === 'attributes' && m.attributeName === 'class' && m.target instanceof Element) {
        if (m.target.classList.contains('ad-showing') || m.target.classList.contains('ad-interrupting')) {
          handleYouTubeAndPlayerAds();
        }
      }
    }
    if (document.querySelector('video, .html5-video-player')) {
      scheduleVideoPass(200);
    }
  });

  if (document.documentElement) {
    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'src'],
    });
  }

  ensureScanLoop();
})();
