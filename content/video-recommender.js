(() => {
  'use strict';

  if (window !== window.top) return;

  const MAX_REC_CANDIDATES = 260;
  const YT_WATCH_DISCOVERY_INITIAL = 70;
  const YT_WATCH_DISCOVERY_STEP = 30;
  const YT_WATCH_DISCOVERY_MAX = 180;
  const YT_FEED_DISCOVERY_INITIAL = 45;
  const YT_FEED_DISCOVERY_MAX = 110;
  const XV_DISCOVERY_INITIAL = 70;
  const XV_DISCOVERY_STEP = 30;
  const XV_DISCOVERY_MAX = 180;
  const DISCOVERY_MIN_SCORE = 24;

  let config = {
    enabled: true,
    videoRecommender: true,
    whitelisted: false,
  };

  let activeUrl = window.location.href;
  let spaNavCount = 0;
  let hasPlaybackStarted = false;
  let lastPlaybackEventUrl = '';
  let strictMode = false;
  let showAllOverflow = true;
  let discoveryCollapsed = false;
  let discoveryDepth = 1;
  let discoveryDisplayLimit = YT_WATCH_DISCOVERY_INITIAL;
  let discoveryLoadingMore = false;
  let autoScrollExpanded = false;
  let lastDiscoveryAnchor = null;
  let lastInlineMode = 'watch';
  let isRanking = false;
  let pendingRank = false;
  let rankTimer = null;
  let rankScheduledAt = 0;
  let pendingForce = false;
  let lastRankedSignature = '';
  let lastRankedCollection = null;
  let lastRankedResults = null;
  let lastBannerMeta = { mode: 'watch', policy: '', anchorTitle: '', anchorVideo: null, historyCount: 0, clusters: [], branches: [], trailStats: null, likedUrls: [], likedTitles: [] };
  let activeDiscoveryKey = '';
  let lastInlineDiscovered = [];
  let lastRecordedStreamSig = '';
  const YT_META_EVENT = 'ZOZ_ADSHIELD_YT_VIDEO_META';
  const discoveryCache = new Map();
  const discoveryInFlight = new Set();
  const liveYtMetaById = new Map();

  const HOST = (window.location?.hostname || '').toLowerCase();
  const IS_YOUTUBE = /(?:^|\.)youtube\.com$/i.test(HOST);
  const IS_XVIDEOS = /(?:^|\.)xvideos\.com$/i.test(HOST);
  const IS_TIKTOK = /(?:^|\.)tiktok\.com$/i.test(HOST);
  const TIKTOK_SOUND_NOISE_RE = /^(?:original sound|suara asli|sonido original|son original|som original|suara orisinal)\b/i;

  function isActive() {
    return Boolean(config.enabled && config.videoRecommender && !config.whitelisted);
  }

  function cleanText(raw, maxLen = 180) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function extractHashtagsFromText(text, max = 8) {
    const out = [];
    const seen = new Set();
    for (const m of String(text || '').matchAll(/#([\p{L}\p{N}_]{2,36})/gu)) {
      const tag = cleanText(m[1], 36);
      const low = tag.toLowerCase();
      if (!tag || seen.has(low)) continue;
      seen.add(low);
      out.push(tag);
      if (out.length >= max) break;
    }
    return out;
  }

  function extractSlugKeywords(href, max = 8) {
    const raw = String(href || '').split(/[?#]/)[0];
    const slug = raw.split('/').slice(2).join(' ').replace(/\.[^.]+$/, '');
    const stop = new Set([
      'video', 'videos', 'hd', '1080p', '720p', '4k', 'mp4', 'full',
      'free', 'www', 'com', 'the', 'and', 'with', 'for', 'from',
    ]);
    const out = [];
    const seen = new Set();
    for (const part of slug.split(/[^a-z0-9]+/i)) {
      const low = part.toLowerCase();
      if (low.length < 3 || /^\d+$/.test(low) || stop.has(low) || seen.has(low)) continue;
      seen.add(low);
      out.push(low);
      if (out.length >= max) break;
    }
    return out;
  }

  function dedupeTags(list, max = 16) {
    const junk = new Set(['+', 'edit tags', 'show all', 'suggest', 'all tags', 'tags']);
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(list) ? list : [])) {
      const cleaned = cleanText(String(raw || '').replace(/^#+/, ''), 40);
      const low = cleaned.toLowerCase();
      if (!cleaned || cleaned.length < 2 || junk.has(low) || seen.has(low)) continue;
      seen.add(low);
      out.push(cleaned);
      if (out.length >= max) break;
    }
    return out;
  }

  function getLiveYouTubeMeta(videoId) {
    if (!videoId) return null;
    if (liveYtMetaById.has(videoId)) {
      const cached = liveYtMetaById.get(videoId);
      try {
        document.documentElement?.setAttribute('data-zoz-yt-meta', JSON.stringify(cached));
      } catch {
        // Ignore attribute error
      }
      return cached;
    }
    const attr = document.documentElement?.getAttribute('data-zoz-yt-meta');
    if (!attr) return null;
    try {
      const parsed = JSON.parse(attr);
      if (parsed?.videoId) {
        if (liveYtMetaById.size >= 25) {
          const oldest = liveYtMetaById.keys().next().value;
          if (oldest !== undefined) liveYtMetaById.delete(oldest);
        }
        liveYtMetaById.set(parsed.videoId, parsed);
        if (parsed.videoId === videoId) return parsed;
      }
    } catch {
      // Ignore malformed attribute
    }
    return null;
  }

  window.addEventListener(YT_META_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail?.videoId) return;
    if (liveYtMetaById.size >= 25) {
      const oldest = liveYtMetaById.keys().next().value;
      if (oldest !== undefined) liveYtMetaById.delete(oldest);
    }
    liveYtMetaById.set(detail.videoId, detail);
    const activeVidId = new URLSearchParams(window.location.search).get('v') || '';
    if (IS_YOUTUBE && activeVidId === detail.videoId && isActive() && hasPlaybackStarted) {
      scheduleRank(250);
    }
  });

  function detectPageMode() {
    const p = window.location?.pathname || '/';
    if (IS_YOUTUBE) {
      if (p === '/watch') return 'watch';
      if (p === '/') return 'feed';
      if (p.startsWith('/shorts/')) return 'youtube-shorts';
      return null;
    }
    if (IS_XVIDEOS) {
      if (p.startsWith('/video.')) return 'watch';
      const sp = new URLSearchParams(window.location.search || '');
      if ((p === '/' || p === '/best' || p.startsWith('/best/')) && !sp.has('k')) {
        return 'feed';
      }
      return null;
    }
    if (IS_TIKTOK) {
      if (
        p === '/explore' ||
        p.startsWith('/search') ||
        p.startsWith('/tag/') ||
        /^\/@[^/]+\/?$/.test(p) ||
        document.querySelector('[data-e2e="explore-item-list"], [data-e2e="search_top-item-list"], [data-e2e="search-common-video-list"], [data-e2e="challenge-item-list"], [data-e2e="user-post-item-list"]')
      ) {
        return 'feed';
      }
      return 'tiktok-stream';
    }
    if (document.querySelector('video')) return 'watch';
    return null;
  }

  function extractYouTubeContext() {
    const curVidId = new URLSearchParams(window.location.search).get('v') || '';
    const ytMeta = getLiveYouTubeMeta(curVidId);
    const titleEl = document.querySelector(
      'h1.ytd-watch-metadata yt-formatted-string, ytd-watch-metadata h1 yt-formatted-string, #above-the-fold #title h1, h2.slim-video-information-title, .slim-video-information-title, h1.title'
    );
    const domTitle = cleanText(titleEl?.textContent || '', 180);
    const title = domTitle || cleanText(ytMeta?.title || document.title.replace(/\s*-\s*YouTube$/i, ''), 180);
    const channelEl = document.querySelector(
      '#owner ytd-channel-name #text a, #owner ytd-channel-name a, ytd-video-owner-renderer #channel-name a, .slim-owner-icon-and-title .ytm-badge-and-byline-item-byline'
    );
    const channel = cleanText(channelEl?.textContent || ytMeta?.channel || '', 80);

    const domHashtags = Array.from(
      document.querySelectorAll(
        '#super-title a, ytd-watch-metadata a[href^="/hashtag/"], #description-inline-expander a[href^="/hashtag/"], #description a[href^="/hashtag/"]'
      )
    )
      .map((a) => cleanText(a.textContent, 40).replace(/^#/, ''))
      .filter(Boolean);

    const titleHashtags = extractHashtagsFromText(title, 6);
    const hashtags = dedupeTags([
      ...titleHashtags,
      ...domHashtags,
      ...(Array.isArray(ytMeta?.hashtags) ? ytMeta.hashtags : []),
    ], 8);

    const metaKeywords = spaNavCount === 0
      ? (document.querySelector('meta[name="keywords"]')?.getAttribute('content') || '')
      : '';
    const metaTags = metaKeywords
      .split(',')
      .map((s) => cleanText(s, 40))
      .filter(Boolean);

    const tags = dedupeTags([
      ...hashtags,
      ...(Array.isArray(ytMeta?.tags) ? ytMeta.tags : []),
      ...metaTags,
    ], 16);
    return { title, channel, hashtags, tags };
  }

  function cleanXvideosLinkLabel(el, maxLen = 40) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    for (const rm of clone.querySelectorAll('.count, .badge, .subscribers, .nb-subs, span.bg-transparent')) {
      rm.remove();
    }
    return cleanText(clone.textContent || '', maxLen)
      .replace(/\s+\d+(?:\.\d+)?[kKmMbB]?$/i, '')
      .trim();
  }

  function extractXvideosContext() {
    const h2 = document.querySelector('#main h2.page-title, h2.page-title');
    let title = '';
    if (h2) {
      const clone = h2.cloneNode(true);
      for (const rm of clone.querySelectorAll('.duration, .video-hd-mark, span.bg-transparent')) {
        rm.remove();
      }
      title = cleanText(clone.textContent || '', 180);
    }
    if (!title) {
      title = cleanText(document.title.replace(/\s*-\s*XVIDEOS\.COM$/i, ''), 180);
    }
    const channelEl = document.querySelector(
      '.main-uploader a.name, .main-uploader a, .video-metadata .uploader-tag a'
    );
    const channel = cleanXvideosLinkLabel(channelEl, 80);
    const keywordEls = document.querySelectorAll(
      '.video-tags-list a.is-keyword, .video-tags-list a[href*="/tags/"]'
    );
    const modelEls = document.querySelectorAll(
      '.video-tags-list a[href*="/models/"], .video-tags-list a[href*="/pornstars/"], .video-tags-list a.model'
    );
    const titleHashtags = extractHashtagsFromText(title, 6);
    const kwTags = Array.from(keywordEls).map((a) => cleanXvideosLinkLabel(a, 36));
    const modelTags = Array.from(modelEls).map((a) => cleanXvideosLinkLabel(a, 36));
    const tags = dedupeTags([...titleHashtags, ...kwTags, ...modelTags], 16);
    return { title, channel, hashtags: dedupeTags(titleHashtags, 6), tags };
  }

  function extractGenericContext() {
    const h1 = document.querySelector('main h1, article h1, [class*="video" i] h1, [id*="video" i] h1, h1');
    const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const title = cleanText(h1?.textContent || ogTitle || document.title, 180);
    const authorEl = document.querySelector('[class*="channel" i], [class*="author" i], [class*="uploader" i]');
    const channel = cleanText(authorEl?.textContent || '', 80);

    const kw = document.querySelector('meta[name="keywords"]')?.getAttribute('content') || '';
    const metaArticleTags = Array.from(
      document.querySelectorAll('meta[property="article:tag"], meta[property="og:video:tag"]')
    ).map((m) => m.getAttribute('content') || '');
    const domTags = Array.from(
      document.querySelectorAll('a[rel="tag"], [class*="hashtag" i], [class*="tag" i] a')
    ).map((a) => cleanText(a.textContent, 36));
    const titleHashtags = extractHashtagsFromText(title, 6);
    const splitKw = kw.split(',').map((s) => cleanText(s, 36));

    const hashtags = dedupeTags([
      ...titleHashtags,
      ...domTags.filter((t) => t.startsWith('#')),
    ], 8);
    const tags = dedupeTags([...hashtags, ...splitKw, ...metaArticleTags, ...domTags], 16);
    return { title, channel, hashtags, tags };
  }

  function parseTikTokAltCaption(rawAlt, href) {
    const raw = String(rawAlt || '').trim();
    const authorFromHref = (/\/@([^/?#]+)/.exec(String(href || '')) || [])[1] || '';
    let caption = raw;
    let authorFromAlt = '';
    let cleanSound = '';
    const m = raw.match(/(?:^|\s+)created by\s+(.+?)(?:\s+with\s+(.*))?$/i);
    if (m) {
      caption = raw.slice(0, m.index).trim();
      authorFromAlt = cleanText(m[1], 60);
      const rawSound = cleanText(m[2] || '', 80);
      const strippedSound = rawSound.replace(/^[^’'\n]{1,60}[’']s\s+/i, '').trim();
      if (strippedSound && !TIKTOK_SOUND_NOISE_RE.test(strippedSound)) {
        cleanSound = strippedSound;
      }
    }
    const spacedCaption = caption.replace(/([^\s])#/g, '$1 #');
    const channel = cleanText(authorFromAlt || authorFromHref, 60);
    const title = cleanText(spacedCaption || cleanSound || channel, 160);
    const hashtags = extractHashtagsFromText(spacedCaption, 8);
    return { title, channel, hashtags };
  }

  function extractTikTokContext(originEl = null) {
    let scope = null;
    if (originEl instanceof Element) {
      scope = originEl.closest(
        'article, [data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], [role="dialog"], [class*="DivBrowserModeContainer" i]'
      );
    }

    if (!scope) {
      const browseDesc = document.querySelector('[data-e2e="browse-video-desc"]');
      if (browseDesc) {
        scope = browseDesc.closest('[data-e2e="browse-video"], [class*="DivBrowserModeContainer" i], [role="dialog"]') || document;
      }
    }

    if (!scope) {
      const videos = Array.from(document.querySelectorAll('video'));
      let activeVideo = videos.find((v) => !v.paused && v.readyState >= 2) || null;
      if (!activeVideo && videos.length > 0) {
        let bestArea = 0;
        for (const v of videos) {
          const rect = v.getBoundingClientRect();
          const area = Math.max(0, rect.width) * Math.max(0, rect.height);
          if (area > bestArea) {
            bestArea = area;
            activeVideo = v;
          }
        }
      }
      scope = activeVideo?.closest('article, [data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], [role="dialog"]') || document;
    }

    const rawDomDesc = scope.querySelector('[data-e2e="browse-video-desc"], [data-e2e="video-desc"]')?.textContent || '';
    const domDesc = cleanText(rawDomDesc.replace(/([^\s])#/g, '$1 #'), 180);
    const scopeHref = scope.querySelector?.('a[href*="/video/"]')?.getAttribute('href') || '';
    let videoUrl = window.location.href;
    if (scopeHref) {
      try {
        videoUrl = new URL(scopeHref, window.location.origin).href;
      } catch {
        videoUrl = window.location.href;
      }
    }

    const altParsed = parseTikTokAltCaption(scope.querySelector?.('img')?.getAttribute('alt') || '', videoUrl);
    const metaDesc = cleanText(document.querySelector('meta[name="description"]')?.getAttribute('content') || '', 180);
    const docTitle = cleanText(document.title.replace(/\s*\|\s*TikTok$/i, ''), 180);
    const title = domDesc || altParsed.title || metaDesc || docTitle;
    if (!title) return null;

    const author = cleanText(
      scope.querySelector?.('[data-e2e="browse-username"], [data-e2e="video-author-uniqueid"], [data-e2e="video-author-nickname"]')?.textContent ||
        altParsed.channel ||
        (/\/@([^/?#]+)/.exec(videoUrl) || [])[1] ||
        '',
      80
    );

    const rawMusic = cleanText(
      scope.querySelector?.('[data-e2e="browse-music"], [data-e2e="video-music"]')?.textContent || '',
      80
    );
    const music = rawMusic && !TIKTOK_SOUND_NOISE_RE.test(rawMusic) ? rawMusic : '';

    const domHashtags = Array.from(
      scope.querySelectorAll?.('[data-e2e="browse-video-desc"] a[href*="/tag/"], [data-e2e="video-desc"] a[href*="/tag/"], a[data-e2e="search-common-link"][href*="/tag/"]') || []
    ).map((a) => cleanText(a.textContent, 40));

    const hashtags = dedupeTags([
      ...extractHashtagsFromText(title, 8),
      ...domHashtags,
    ], 8);
    const tags = dedupeTags([
      ...hashtags,
      ...(music ? [music] : []),
    ], 14);
    return { title, channel: author, hashtags, tags, url: videoUrl };
  }

  const TIKTOK_LIKE_BTN_SEL = 'button:has([data-e2e="like-icon"]), button:has([data-e2e="browse-like-icon"]), [data-e2e="like-icon"], [data-e2e="browse-like-icon"], button[aria-label*="like" i]:not([aria-label*="dislike" i]), button[aria-label*="suka" i]:not([aria-label*="tidak suka" i])';
  const TIKTOK_REPOST_BTN_SEL = 'button:has([data-e2e="repost-icon"]), button:has([data-e2e="browse-repost-icon"]), [data-e2e="repost-icon"], [data-e2e="browse-repost-icon"], [data-e2e="share-repost"], [data-e2e="video-repost"], button[aria-label*="repost" i], button[aria-label*="posting ulang" i], button[aria-label*="bagikan ulang" i], [role="menuitem"][data-e2e*="repost" i]';

  function isColorInRange(colorStr, checkFn) {
    const raw = String(colorStr || '').trim().toLowerCase();
    if (!raw || raw === 'none' || raw === 'transparent') return false;
    if (raw.startsWith('#')) {
      let hex = raw.slice(1);
      if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
      if (hex.length >= 6) {
        return checkFn(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16));
      }
    }
    const m = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!m) return false;
    return checkFn(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  function isPinkRedColor(colorStr) {
    return isColorInRange(colorStr, (r, g, b) => r >= 215 && g <= 95 && b <= 125);
  }

  function isYellowGoldColor(colorStr) {
    return isColorInRange(colorStr, (r, g, b) => r >= 200 && g >= 145 && b <= 95);
  }

  function hasTikTokIconColor(el, selector, colorPred) {
    const btn = el?.closest?.('button') || el;
    if (!(btn instanceof Element)) return false;
    const nodes = [btn, ...btn.querySelectorAll(selector)];
    for (const node of nodes) {
      if (colorPred(node.getAttribute('fill')) || colorPred(node.getAttribute('color'))) {
        return true;
      }
      try {
        const cs = window.getComputedStyle(node);
        if (colorPred(cs.fill) || colorPred(cs.color)) return true;
      } catch {
        // Ignore computed style error
      }
    }
    return false;
  }

  function isTikTokLikeButtonActive(el) {
    const btn = el?.closest?.('button') || el;
    if (!(btn instanceof Element)) return false;
    const pressed = btn.getAttribute('aria-pressed');
    if (pressed === 'true') return true;
    if (pressed === 'false') return false;

    const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`;
    if (/\b(?:unlike|remove like|batal suka|liked)\b/i.test(label)) return true;
    return hasTikTokIconColor(btn, 'svg, path, [data-e2e="like-icon"], [data-e2e="browse-like-icon"]', isPinkRedColor);
  }

  function isTikTokRepostButtonActive(el) {
    const btn = el?.closest?.('button, [role="menuitem"]') || el;
    if (!(btn instanceof Element)) return false;
    if (btn.getAttribute('aria-pressed') === 'true') return true;
    if (btn.dataset?.zozReposted === '1') return true;
    const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''} ${btn.textContent || ''}`;
    if (/\b(?:remove repost|cancel repost|reposted|batalkan posting ulang|hapus posting ulang|sudah diposting ulang)\b/i.test(label)) {
      return true;
    }
    return hasTikTokIconColor(btn, 'svg, path, [data-e2e="repost-icon"], [data-e2e="browse-repost-icon"]', isYellowGoldColor);
  }

  function handleTikTokInterestTransition(btn, wasActive, ctx, signalType, activeCheckFn, forceRecord = false) {
    if (!ctx || !ctx.title) return;
    window.setTimeout(async () => {
      if (!isActive()) return;
      const isNowActive = forceRecord || Boolean(activeCheckFn(btn));
      if (!wasActive && isNowActive) {
        try {
          if (btn?.dataset && signalType === 'repost') btn.dataset.zozReposted = '1';
          await chrome.runtime.sendMessage({
            type: 'RECORD_VIDEO_LIKE',
            signalType,
            url: ctx.url || window.location.href,
            currentVideo: { ...ctx, signalType },
          });
          lastRankedSignature = '';
          scheduleRank(150, true);
        } catch {
          // Ignore transient messaging errors
        }
      } else if (wasActive && !isNowActive && !forceRecord) {
        try {
          if (btn?.dataset && signalType === 'repost') btn.dataset.zozReposted = '0';
          await chrome.runtime.sendMessage({
            type: 'UNRECORD_VIDEO_LIKE',
            url: ctx.url || window.location.href,
            currentVideo: ctx,
          });
          lastRankedSignature = '';
          scheduleRank(200, true);
        } catch {
          // Ignore transient messaging errors
        }
      }
    }, 220);
  }

  const YOUTUBE_LIKE_BTN_SEL = 'like-button-view-model button, button[aria-label*="like this" i]:not([aria-label*="dislike" i]), button[aria-label*="suka video" i]:not([aria-label*="tidak suka" i]), button[aria-label*="sukai video" i]:not([aria-label*="tidak suka" i]), ytm-like-button-renderer button';
  const XVIDEOS_LIKE_BTN_SEL = 'button.vote-action-good, a.vote-action-good, .vote-actions .vote-good, button.save, a.fav-action, #v-actions-btn-fav';

  function isXvideosLikeButtonActive(el) {
    const btn = el?.closest?.('button, a') || el;
    if (!(btn instanceof Element)) return false;
    if (btn.dataset?.zozXvLiked === '1') return true;
    return btn.classList.contains('voted') || btn.classList.contains('active') || btn.classList.contains('saved') || btn.getAttribute('aria-pressed') === 'true';
  }

  function handleXvideosLikeTransition(btn, wasLiked, ctx) {
    if (!ctx || !ctx.title) return;
    window.setTimeout(async () => {
      if (!isActive()) return;
      const domActive = btn.classList.contains('voted') || btn.classList.contains('active') || btn.classList.contains('saved');
      const nextLiked = !wasLiked || (domActive && !wasLiked);
      if (btn?.dataset) btn.dataset.zozXvLiked = nextLiked ? '1' : '0';
      if (!wasLiked && nextLiked) {
        try {
          await chrome.runtime.sendMessage({
            type: 'RECORD_VIDEO_LIKE',
            signalType: 'like',
            url: window.location.href,
            currentVideo: ctx,
          });
        } catch {
          // Ignore transient bridge error
        }
      } else if (wasLiked && !nextLiked) {
        try {
          await chrome.runtime.sendMessage({
            type: 'UNRECORD_VIDEO_LIKE',
            url: window.location.href,
            currentVideo: ctx,
          });
        } catch {
          // Ignore transient bridge error
        }
      }
    }, 180);
  }

  function isYouTubeLikeButtonActive(el) {
    const btn = el?.closest?.('button') || el;
    if (!(btn instanceof Element)) return false;
    const pressed = btn.getAttribute('aria-pressed');
    if (pressed === 'true') return true;
    if (pressed === 'false') return false;
    const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`;
    if (/\b(?:unlike|remove like|batal suka|hapus tanda suka)\b/i.test(label)) return true;
    return false;
  }

  function extractYouTubeLikedContext(btn) {
    if ((window.location.pathname || '').startsWith('/shorts/')) {
      const reel = btn?.closest?.('ytd-reel-video-renderer, ytm-reel-item-renderer') || document;
      const t = cleanText(
        reel.querySelector?.('h2.title, .yt-core-attributed-string, yt-shorts-video-title-view-model')?.textContent || document.title.replace(/\s*-\s*YouTube$/i, ''),
        160
      );
      const ch = cleanText(reel.querySelector?.('#channel-name a, .ytd-channel-name a')?.textContent || '', 60);
      return t ? { title: t, channel: ch, hashtags: extractHashtagsFromText(t, 6), tags: extractHashtagsFromText(t, 8), url: window.location.href } : null;
    }
    const ctx = extractYouTubeContext();
    return ctx && ctx.title ? { ...ctx, url: window.location.href } : null;
  }

  function handleYouTubeLikeTransition(btn, wasLiked, ctx) {
    if (!ctx || !ctx.title) return;
    window.setTimeout(async () => {
      if (!isActive()) return;
      const isNowLiked = isYouTubeLikeButtonActive(btn);
      if (!wasLiked && isNowLiked) {
        try {
          await chrome.runtime.sendMessage({
            type: 'RECORD_VIDEO_LIKE',
            url: ctx.url || window.location.href,
            currentVideo: ctx,
          });
          lastRankedSignature = '';
          scheduleRank(300, true);
        } catch {
          // Ignore bridge error
        }
      } else if (wasLiked && !isNowLiked) {
        try {
          await chrome.runtime.sendMessage({
            type: 'UNRECORD_VIDEO_LIKE',
            url: ctx.url || window.location.href,
            currentVideo: ctx,
          });
          lastRankedSignature = '';
          scheduleRank(300, true);
        } catch {
          // Ignore bridge error
        }
      }
    }, 240);
  }

  function extractCurrentVideoContext() {
    if (IS_YOUTUBE) {
      if (window.location.pathname !== '/watch') return null;
      return extractYouTubeContext();
    }
    if (IS_XVIDEOS) {
      if (!window.location.pathname.startsWith('/video.')) return null;
      return extractXvideosContext();
    }
    if (IS_TIKTOK) {
      return extractTikTokContext();
    }
    if (!document.querySelector('video')) return null;
    return extractGenericContext();
  }

  function isElementHiddenByAdShield(el, allowAfterHidden = false) {
    if (!(el instanceof Element)) return true;
    if (el.getAttribute('data-zoz-ad-hidden') === '1' || el.getAttribute('data-zoz-video-hidden') === '1') {
      return true;
    }
    if (/^(YTD-AD-SLOT|YTD-IN-FEED-AD|YTD-COMPANION|AD-SLOT)/i.test(el.tagName)) return true;
    if (el.querySelector('ytd-ad-slot-renderer, ad-badge-view-model')) return true;
    if (allowAfterHidden && /\bafter-\d+\b/.test(el.className || '')) {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    return false;
  }

  function collectYouTubeCandidates(mode) {
    if (mode === 'feed') {
      const feedContainer = document.querySelector(
        'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer #contents, ytd-rich-grid-renderer #contents, ytd-two-column-browse-results-renderer #contents'
      );
      if (!feedContainer) return null;
      const directItems = Array.from(feedContainer.children).filter(
        (el) => el.tagName === 'YTD-RICH-ITEM-RENDERER' && !el.classList?.contains('zoz-rec-yt-inline')
      );
      const rawItems = directItems.length > 0
        ? directItems
        : Array.from(feedContainer.querySelectorAll('ytd-rich-item-renderer:not(.zoz-rec-yt-inline)'));
      const candidates = [];
      for (let i = 0; i < rawItems.length && candidates.length < MAX_REC_CANDIDATES; i++) {
        const el = rawItems[i];
        if (isElementHiddenByAdShield(el)) continue;
        const titleEl = el.querySelector(
          '#video-title, a#video-title-link, h3, a.ytLockupMetadataViewModelTitle, a[href*="/watch?v="][title]'
        );
        const title = cleanText(titleEl?.getAttribute('title') || titleEl?.textContent || '', 160);
        if (!title) continue;
        let channel = '';
        const metaTokens = [];
        for (const cel of el.querySelectorAll(
          'ytd-channel-name #text, #channel-name #text, .ytContentMetadataViewModelMetadataRow span, ytd-badge-supported-renderer span'
        )) {
          const txt = cleanText(cel.textContent || '', 60);
          if (!txt || txt === title) continue;
          if (!channel && cel.closest('ytd-channel-name, #channel-name, .ytContentMetadataViewModelMetadataRow')) {
            channel = txt;
          } else if (!/^(?:\d[\d.,KMB]*\s*(?:views?|ditonton|x\s*ditonton)|.*\b(?:ago|lalu|watching)\b|new|baru|4k|hd)$/i.test(txt)) {
            metaTokens.push(txt);
          }
        }
        const candTags = dedupeTags(extractHashtagsFromText(title, 6), 6);
        candidates.push({
          id: `rec-${i}`,
          el,
          title,
          channel,
          tags: candTags,
          meta: cleanText(metaTokens.join(' '), 80),
          href: el.querySelector('a[href*="/watch?v="]')?.getAttribute('href') || '',
        });
      }
      return {
        container: feedContainer,
        isGrid: true,
        manageOverflow: false,
        allowEmptyFeed: candidates.length === 0,
        initialVisibleCount: candidates.length,
        candidates,
      };
    }

    const containerSelectors = [
      'ytd-watch-next-secondary-results-renderer ytd-item-section-renderer #contents',
      'ytd-watch-next-secondary-results-renderer #contents',
      '#related ytd-item-section-renderer #contents',
      '#related #contents',
      'ytd-watch-next-secondary-results-renderer #items',
      '#related #items',
    ];
    let container = null;
    let rawItems = [];
    for (const sel of containerSelectors) {
      const node = document.querySelector(sel);
      if (!node) continue;
      const items = Array.from(node.children).filter((el) =>
        !el.classList?.contains('zoz-rec-yt-inline') &&
        /^(YTD-COMPACT-VIDEO-RENDERER|YT-LOCKUP-VIEW-MODEL|YTD-COMPACT-PLAYLIST-RENDERER)$/i.test(el.tagName)
      );
      if (items.length >= 2) {
        container = node;
        rawItems = items;
        break;
      }
    }
    if (!container) return null;

    const candidates = [];
    for (let i = 0; i < rawItems.length && candidates.length < MAX_REC_CANDIDATES; i++) {
      const el = rawItems[i];
      if (isElementHiddenByAdShield(el)) continue;
      const titleEl = el.querySelector(
        'h3, a.ytLockupMetadataViewModelTitle, a.yt-lockup-metadata-view-model__title, #video-title, a[href*="/watch?v="][title]'
      );
      const title = cleanText(titleEl?.getAttribute('title') || titleEl?.textContent || '', 160);
      if (!title) continue;
      let channel = '';
      const metaTokens = [];
      for (const cel of el.querySelectorAll(
        'ytd-channel-name #text, #channel-name #text, .ytContentMetadataViewModelMetadataRow span, .yt-content-metadata-view-model__metadata-row span, ytd-badge-supported-renderer span'
      )) {
        const txt = cleanText(cel.textContent || '', 60);
        if (!txt || txt === title) continue;
        if (!channel && cel.closest('ytd-channel-name, #channel-name, .ytContentMetadataViewModelMetadataRow, .yt-content-metadata-view-model__metadata-row')) {
          channel = txt;
        } else if (!/^(?:\d[\d.,KMB]*\s*(?:views?|ditonton|x\s*ditonton)|.*\b(?:ago|lalu|watching)\b|new|baru|4k|hd)$/i.test(txt)) {
          metaTokens.push(txt);
        }
      }
      const candTags = dedupeTags(extractHashtagsFromText(title, 6), 6);
      candidates.push({
        id: `rec-${i}`,
        el,
        title,
        channel,
        tags: candTags,
        meta: cleanText(metaTokens.join(' '), 80),
        href: el.querySelector('a[href*="/watch?v="]')?.getAttribute('href') || '',
      });
    }
    return candidates.length >= 2
      ? { container, isGrid: false, manageOverflow: false, initialVisibleCount: candidates.length, candidates }
      : null;
  }

  function collectXvideosCandidates(mode) {
    const selector = mode === 'feed'
      ? '#content .mozaique:not(.zoz-rec-xv-discovery-grid), #main .mozaique:not(.zoz-rec-xv-discovery-grid), .mozaique:not(.zoz-rec-xv-discovery-grid)'
      : '#related-videos .mozaique:not(.zoz-rec-xv-discovery-grid), .video-related .mozaique:not(.zoz-rec-xv-discovery-grid), #main .mozaique:not(.zoz-rec-xv-discovery-grid), .mozaique:not(.zoz-rec-xv-discovery-grid)';
    const container = document.querySelector(selector);
    if (!container) return null;

    const allowAfter = mode === 'watch';
    const rawItems = Array.from(container.children).filter((el) =>
      el.classList?.contains('thumb-block') &&
      !el.classList.contains('zoz-rec-xv-inline') &&
      !el.classList.contains('thumb-ad') &&
      !el.classList.contains('thumb-nat-ad') &&
      !el.classList.contains('thumb-nat-exo-ad')
    );

    let initialVisible = 0;
    let hasHiddenAfter = false;
    const candidates = [];

    for (let i = 0; i < rawItems.length && candidates.length < MAX_REC_CANDIDATES; i++) {
      const el = rawItems[i];
      if (isElementHiddenByAdShield(el, allowAfter)) continue;
      const titleLink = el.querySelector('.thumb-under p.title a, .thumb-under a[title]');
      const title = cleanText(titleLink?.getAttribute('title') || titleLink?.textContent || '', 160);
      if (!title) continue;

      const isHiddenAfter = allowAfter && /\bafter-\d+\b/.test(el.className || '');
      if (isHiddenAfter) {
        hasHiddenAfter = true;
      } else {
        initialVisible += 1;
      }

      const chanEl = el.querySelector('.thumb-under .name, .thumb-under p.metadata a');
      const channel = cleanText(chanEl?.textContent || '', 60);
      const rawHref = titleLink?.getAttribute('href') || '';
      const titleLow = title.toLowerCase();
      const slugTags = extractSlugKeywords(rawHref, 8).filter((kw) => !titleLow.includes(kw));
      const titleTags = extractHashtagsFromText(title, 6);
      const candTags = dedupeTags([...titleTags, ...slugTags], 8);
      candidates.push({
        id: `rec-${i}`,
        el,
        title,
        channel,
        tags: candTags,
        meta: '',
        href: rawHref,
      });
    }

    const minCards = mode === 'feed' ? 4 : 2;
    return candidates.length >= minCards
      ? {
          container,
          isGrid: true,
          manageOverflow: hasHiddenAfter,
          initialVisibleCount: Math.max(15, initialVisible),
          candidates,
        }
      : null;
  }

  function collectGenericCandidates() {
    const containers = document.querySelectorAll(
      '[id*="related" i], [class*="related" i], [id*="recommend" i], [class*="recommend" i], [id*="up-next" i], [class*="up-next" i], aside'
    );
    for (const container of containers) {
      if (container.closest('header, nav, #zoz-adshield-toast-host')) continue;
      if (container.querySelector('video')) continue;

      let cardList = Array.from(container.children).filter(
        (ch) => !['SCRIPT', 'STYLE', 'H1', 'H2', 'H3', 'HEADER'].includes(ch.tagName)
      );
      if (cardList.length === 1 && cardList[0].children.length >= 3) {
        const inner = cardList[0];
        cardList = Array.from(inner.children);
        const res = extractCardsFromList(inner, cardList);
        if (res) return res;
      } else if (cardList.length >= 3) {
        const res = extractCardsFromList(container, cardList);
        if (res) return res;
      }
    }
    return null;
  }

  function extractCardsFromList(container, rawItems) {
    const candidates = [];
    let isGrid = false;
    const contRect = container.getBoundingClientRect();
    for (let i = 0; i < rawItems.length && candidates.length < MAX_REC_CANDIDATES; i++) {
      const el = rawItems[i];
      if (!(el instanceof HTMLElement) || isElementHiddenByAdShield(el)) continue;
      if (!el.matches('[data-video-card], .video-card, .related-video, .recommended-video, .video-item, .thumb-block, article, li, a[href], div')) {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 36) continue;
      if (contRect.width > 0 && r.width < contRect.width * 0.55) {
        isGrid = true;
      }
      const titleEl = el.querySelector('[data-video-title], .video-title, .title, h2, h3, h4, a[title]') || el;
      const title = cleanText(titleEl.getAttribute?.('title') || el.getAttribute('data-video-title') || titleEl.textContent || '', 160);
      if (!title || title.length < 4) continue;
      const chanEl = el.querySelector('[data-channel], .channel, .author, .uploader');
      const channel = cleanText(el.getAttribute('data-channel') || chanEl?.textContent || '', 60);
      const rawAttrTags = [
        ...(el.getAttribute('data-tags') || '').split(/[,\s]+/),
        ...(el.getAttribute('data-hashtags') || '').split(/[,\s]+/),
      ];
      const domTagTexts = Array.from(
        el.querySelectorAll('[class*="tag" i], [class*="hashtag" i]')
      ).map((tEl) => cleanText(tEl.textContent, 36));
      const titleTags = extractHashtagsFromText(title, 6);
      const candTags = dedupeTags([...titleTags, ...rawAttrTags, ...domTagTexts], 12);
      const meta = cleanText([el.getAttribute('data-tags') || '', el.getAttribute('data-hashtags') || '', ...domTagTexts].filter(Boolean).join(' '), 110);
      candidates.push({ id: `rec-${i}`, el, title, channel, tags: candTags, meta });
    }
    return candidates.length >= 3
      ? { container, isGrid, manageOverflow: false, initialVisibleCount: candidates.length, candidates }
      : null;
  }

  function collectTikTokCandidates(mode = 'feed') {
    if (mode === 'tiktok-stream') {
      const rawArticles = Array.from(
        document.querySelectorAll('#main-content-homepage_hot article, [data-e2e="recommend-list-item-container"], main article')
      ).filter((el) => el instanceof HTMLElement && !isElementHiddenByAdShield(el));
      if (rawArticles.length === 0) return null;
      const streamContainer = rawArticles[0].parentElement || document.querySelector('#main-content-homepage_hot, main');
      if (!streamContainer) return null;
      const candidates = [];
      for (let i = 0; i < rawArticles.length && candidates.length < MAX_REC_CANDIDATES; i++) {
        const el = rawArticles[i];
        const ctx = extractTikTokContext(el);
        if (!ctx || !ctx.title || ctx.title.length < 2) continue;
        candidates.push({
          id: `rec-${i}`,
          el,
          title: ctx.title,
          channel: ctx.channel || '',
          tags: Array.isArray(ctx.tags) ? ctx.tags : [],
          meta: '',
          href: ctx.url || '',
        });
      }
      return candidates.length >= 1
        ? { container: streamContainer, isGrid: false, isStream: true, manageOverflow: false, initialVisibleCount: candidates.length, candidates }
        : null;
    }

    const containerSelectors = [
      '[data-e2e="explore-item-list"]',
      '[data-e2e="search_top-item-list"]',
      '[data-e2e="search-common-video-list"]',
      '[data-e2e="challenge-item-list"]',
      '[data-e2e="user-post-item-list"]',
    ];
    let container = null;
    let rawItems = [];
    for (const sel of containerSelectors) {
      const node = document.querySelector(sel);
      if (!node) continue;
      const items = Array.from(node.children).filter((ch) =>
        ch instanceof HTMLElement &&
        !ch.classList.contains('zoz-rec-banner') &&
        Boolean(ch.querySelector('a[href*="/video/"]'))
      );
      if (items.length >= 3) {
        container = node;
        rawItems = items;
        break;
      }
    }
    if (!container) return null;

    const candidates = [];
    for (let i = 0; i < rawItems.length && candidates.length < MAX_REC_CANDIDATES; i++) {
      const el = rawItems[i];
      if (isElementHiddenByAdShield(el)) continue;
      const link = el.querySelector('a[href*="/video/"]');
      if (!link) continue;
      const href = link.getAttribute('href') || '';
      const parsedAlt = parseTikTokAltCaption(el.querySelector('img')?.getAttribute('alt') || '', href);
      const domDesc = cleanText(
        el.querySelector('[data-e2e="explore-card-desc"], [data-e2e="search-card-desc"], [data-e2e="video-desc"]')?.textContent || '',
        160
      );
      const title = domDesc || parsedAlt.title || cleanText(link.getAttribute('title') || '', 160);
      if (!title || title.length < 2) continue;
      const domAuthor = cleanText(
        el.querySelector('[data-e2e="explore-card-user-name"], [data-e2e="search-card-user-unique-id"]')?.textContent || '',
        60
      );
      const channel = domAuthor || parsedAlt.channel;
      const domTags = Array.from(el.querySelectorAll('a[href*="/tag/"]')).map((a) => cleanText(a.textContent, 36));
      const candTags = dedupeTags([
        ...extractHashtagsFromText(title, 8),
        ...parsedAlt.hashtags,
        ...domTags,
      ], 10);
      candidates.push({
        id: `rec-${i}`,
        el,
        title,
        channel,
        tags: candTags,
        meta: '',
        href,
      });
    }
    return candidates.length >= 3
      ? { container, isGrid: true, manageOverflow: false, initialVisibleCount: candidates.length, candidates }
      : null;
  }

  function collectRecommendationCandidates(mode) {
    if (IS_YOUTUBE) return collectYouTubeCandidates(mode);
    if (IS_XVIDEOS) return collectXvideosCandidates(mode);
    if (IS_TIKTOK) return collectTikTokCandidates(mode);
    return mode === 'watch' ? collectGenericCandidates() : null;
  }

  function extractYouTubeVideoId(href) {
    if (!href) return '';
    try {
      const u = new URL(href, 'https://www.youtube.com');
      const v = u.searchParams.get('v');
      if (v) return v;
      const m = u.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,})/);
      return m ? m[1] : '';
    } catch {
      const m = String(href).match(/[?&]v=([A-Za-z0-9_-]{6,})/);
      return m ? m[1] : '';
    }
  }

  function applyYouTubeContainerLayout(container, isGrid) {
    if (!IS_YOUTUBE || !container) return;
    if (!isGrid) {
      container.removeAttribute('data-zoz-rec-layout');
      return;
    }
    const disp = window.getComputedStyle(container).display;
    container.setAttribute('data-zoz-rec-layout', disp === 'grid' ? 'grid' : 'flex');
  }

  function hydrateLazyThumbs(el) {
    const vidHref = IS_YOUTUBE ? (el.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]')?.getAttribute('href') || '') : '';
    const ytId = vidHref ? extractYouTubeVideoId(vidHref) : '';
    const imgs = el.querySelectorAll('img');
    if (imgs.length > 0) {
      for (const img of imgs) {
        if (img.getAttribute('loading') === 'lazy') {
          img.removeAttribute('loading');
        }
        const ds = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-thumb');
        const cur = img.getAttribute('src') || '';
        if (ds && (!cur || /blank|loader|grey|placeholder/i.test(cur))) {
          img.setAttribute('src', ds);
        } else if (IS_YOUTUBE && ytId && (!cur || (img.complete && img.naturalWidth === 0))) {
          img.setAttribute('src', `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`);
        }
      }
      return;
    }
    if (IS_YOUTUBE && ytId) {
      const thumbHost = el.querySelector('yt-thumbnail-view-model .yt-thumbnail-view-model__image, yt-img-shadow');
      if (thumbHost && !thumbHost.querySelector('img')) {
        const fallbackImg = document.createElement('img');
        fallbackImg.className = 'ytCoreImageHost ytCoreImageFillParentHeight ytCoreImageFillParentWidth ytCoreImageContentModeScaleAspectFill ytCoreImageLoaded';
        fallbackImg.src = `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
        fallbackImg.alt = '';
        thumbHost.appendChild(fallbackImg);
      }
    }
  }

  function stripCardAttributes(el) {
    if (!(el instanceof Element)) return;
    el.style.order = '';
    for (const attr of [
      'data-zoz-rec-ranked',
      'data-zoz-rec-score',
      'data-zoz-rec-branch',
      'data-zoz-rec-branch-label',
      'data-zoz-rec-ecc',
      'data-zoz-rec-wave',
      'data-zoz-rec-low',
      'data-zoz-rec-filtered',
      'data-zoz-rec-promoted',
      'data-zoz-rec-overflow',
    ]) {
      el.removeAttribute(attr);
    }
    for (const badge of el.querySelectorAll('.zoz-rec-badge, .zoz-rec-stream-pill')) {
      badge.remove();
    }
  }

  function resetRecommendations() {
    for (const el of document.querySelectorAll('[data-zoz-rec-ranked], [data-zoz-rec-promoted], [data-zoz-rec-overflow]')) {
      stripCardAttributes(el);
    }
    for (const cont of document.querySelectorAll('[data-zoz-rec-container]')) {
      cont.removeAttribute('data-zoz-rec-container');
      cont.removeAttribute('data-zoz-rec-flex');
    }
    for (const th of document.querySelectorAll('[data-zoz-rec-thumb-host]')) {
      th.removeAttribute('data-zoz-rec-thumb-host');
    }
    for (const hiddenNudge of document.querySelectorAll('ytd-feed-nudge-renderer[data-zoz-rec-filtered="1"]')) {
      hiddenNudge.removeAttribute('data-zoz-rec-filtered');
    }
    for (const badge of document.querySelectorAll('.zoz-rec-badge, .zoz-rec-stream-pill')) {
      badge.remove();
    }
    for (const banner of document.querySelectorAll('.zoz-rec-banner')) {
      banner.remove();
    }
    for (const tray of document.querySelectorAll('.zoz-rec-discovery')) {
      tray.remove();
    }
    for (const inlineCard of document.querySelectorAll('.zoz-rec-yt-inline, .zoz-rec-xv-inline, .zoz-rec-xv-discovery-grid')) {
      inlineCard.remove();
    }
    strictMode = false;
    showAllOverflow = true;
    discoveryCollapsed = false;
    discoveryDepth = 1;
    discoveryDisplayLimit = IS_XVIDEOS ? XV_DISCOVERY_INITIAL : YT_WATCH_DISCOVERY_INITIAL;
    discoveryLoadingMore = false;
    autoScrollExpanded = false;
    lastDiscoveryAnchor = null;
    lastInlineMode = 'watch';
    activeDiscoveryKey = '';
    lastInlineDiscovered = [];
    lastRankedSignature = '';
    lastRankedCollection = null;
    lastRankedResults = null;
  }

  function stripQueryNoise(raw) {
    return String(raw || '')
      .replace(/[\(\[\{]\s*(?:official\s*(?:music\s*)?(?:video|audio)|4k\s*remaster(?:ed)?|remastered|full\s*hd|hd|1080p|4k|lyrics?|mv|official|full)\s*[\)\]\}]/gi, ' ')
      .replace(/[^\p{L}\p{N}\s\-']/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function canonicalVideoKey(href) {
    if (!href) return '';
    const raw = String(href);
    if (IS_YOUTUBE) {
      const m = raw.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
      return m ? `yt:${m[1]}` : '';
    }
    if (IS_XVIDEOS) {
      const path = raw.split(/[?#]/)[0];
      const m = path.match(/^\/video\.([a-z0-9]+)/i);
      return m ? `xv:${m[1].toLowerCase()}` : (path ? `xv:${path}` : '');
    }
    if (IS_TIKTOK) {
      const m = raw.match(/\/video\/(\d+)/);
      return m ? `tt:${m[1]}` : '';
    }
    return raw.split('#')[0];
  }

  function normalizeTitleKey(raw) {
    return stripQueryNoise(raw)
      .toLowerCase()
      .replace(/\b(?:official|video|audio|lyrics?|remaster(?:ed)?|hd|hq|4k|1080p|720p|full|mv|clip|version|live|sub|indo)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function removeDiscoveryTray(container) {
    if (!container?.parentElement) return;
    for (const stale of container.parentElement.querySelectorAll(':scope > .zoz-rec-discovery')) {
      stale.remove();
    }
  }

  function removeInlineCards(container) {
    if (!container) return;
    for (const stale of container.querySelectorAll(':scope > .zoz-rec-yt-inline, :scope > .zoz-rec-xv-inline')) {
      stale.remove();
    }
    const parent = container.parentElement;
    if (parent) {
      for (const staleGrid of parent.querySelectorAll(':scope > .zoz-rec-xv-discovery-grid')) {
        staleGrid.remove();
      }
    }
  }

  function titleTokenSet(raw) {
    const cleaned = normalizeTitleKey(raw)
      .replace(/\b(?:19|20)\d{2}\b/g, ' ')
      .replace(/\b(?:extended|animated|remix|cover|acoustic|karaoke|instrumental|slowed|reverb|sped|nightcore|concert|glastonbury)\b/g, ' ');
    const tokens = cleaned.match(/[\p{L}\p{N}]{2,}/gu) || [];
    return new Set(tokens);
  }

  function isNearDuplicateTitle(setA, setB) {
    if (!setA || !setB || setA.size < 2 || setB.size < 2) return false;
    let inter = 0;
    for (const t of setA) {
      if (setB.has(t)) inter += 1;
    }
    return (inter / Math.min(setA.size, setB.size)) >= 0.85;
  }

  const QUERY_STOPWORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'how', 'what',
    'when', 'where', 'why', 'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but',
    'all', 'out', 'about', 'into', 'over', 'after', 'video', 'videos', 'official',
    'full', 'part', 'eps', 'episode', 'dan', 'yang', 'untuk', 'dengan', 'dari', 'ini',
    'itu', 'pada', 'ke', 'di', 'cara', 'lengkap', 'terbaru', 'pemula', 'tutorial',
  ]);

  const QUERY_FILLER_WORDS = new Set([
    'he', 'she', 'her', 'his', 'him', 'was', 'just', 'got', 'get', 'gets', 'very',
    'really', 'when', 'while', 'then', 'into', 'onto', 'after', 'before', 'been',
    'being', 'were', 'they', 'them', 'their', 'our', 'my', 'me', 'we', 'it', 'its',
    'thought', 'making', 'made', 'having', 'doing', 'going', 'coming', 'looks',
  ]);

  function partitionAnchorForDiscovery(currentVideo, clusterHints = []) {
    const cleanTitle = stripQueryNoise(currentVideo?.title || '');
    const words = cleanTitle
      .split(/\s+/)
      .filter((w) => {
        const low = w.toLowerCase();
        return w.length >= 3 && !QUERY_STOPWORDS.has(low) && !QUERY_FILLER_WORDS.has(low);
      });
    const splitIdx = Math.max(1, Math.ceil(words.length / 2));
    const frontWords = words.slice(0, splitIdx);
    const backWords = words.slice(splitIdx);

    const rawTags = dedupeTags([
      ...(Array.isArray(currentVideo?.hashtags) ? currentVideo.hashtags : []),
      ...(Array.isArray(currentVideo?.tags) ? currentVideo.tags : []),
    ], 10).filter((t) => t.length >= 3);

    const qChannel = cleanText(currentVideo?.channel || '', 45);
    const tailWord = words.length >= 2 ? words[words.length - 1] : (words[0] || '');

    if (IS_XVIDEOS) {
      const rareDistinctTag = rawTags.slice().reverse().find((t) => !rawTags.slice(0, 3).includes(t)) ||
        rawTags[rawTags.length - 1] ||
        '';
      return {
        exact_twin: cleanText(frontWords.slice(0, 2).join(' ') || cleanTitle.split(/\s+/).slice(0, 2).join(' '), 50),
        tag_concept: cleanText(rawTags[0] || words.slice(1, 3).join(' ') || words[0] || '', 50),
        creator_vibe: cleanText(qChannel || rawTags[1] || words[0] || '', 50),
        adjacent_bridge: cleanText(rawTags[2] || backWords.slice(0, 2).join(' ') || rawTags[0] || tailWord, 50),
        eccentric_gem: cleanText(rareDistinctTag || tailWord || rawTags[1] || words[0] || '', 50),
        usedInitialQueries: new Set(),
      };
    }

    const evenTags = rawTags.filter((_, i) => i % 2 === 0);
    const oddTags = rawTags.filter((_, i) => i % 2 === 1);
    const rareTag = rawTags.length >= 2 ? rawTags[rawTags.length - 1] : (rawTags[0] || '');
    const cleanHints = dedupeTags(clusterHints, 4).map((h) => cleanText(h, 28));
    const styleMatch = cleanTitle.match(/\b(?:live|remix|cover|acoustic|tutorial|3d|animation|ai|lofi|chill|mix|highlight|indie)\b/i);
    const styleWord = styleMatch ? styleMatch[0].toLowerCase() : 'live';

    return {
      exact_twin: cleanText(frontWords.slice(0, 4).join(' ') || cleanTitle.split(/\s+/).slice(0, 4).join(' '), 55),
      tag_concept: cleanText(evenTags.slice(0, 3).join(' ') || words[Math.min(words.length - 1, Math.floor(words.length / 2))] || cleanTitle.split(/\s+/).slice(0, 3).join(' '), 55),
      creator_vibe: cleanText(qChannel ? `${qChannel} ${styleWord}` : `${backWords[0] || frontWords[0] || ''} ${styleWord} mix`, 55),
      adjacent_bridge: cleanText(
        (cleanHints[1] ? `${cleanHints[1]} ${oddTags[0] || ''}` : `${oddTags.slice(0, 2).join(' ')} ${backWords.slice(0, 3).join(' ')}`) || `${tailWord} session`,
        55
      ),
      eccentric_gem: cleanText(
        cleanHints[2]
          ? `${cleanHints[2]} ${rareTag || tailWord}`
          : (rareTag && tailWord && !rareTag.toLowerCase().includes(tailWord.toLowerCase())
              ? `${rareTag} ${tailWord}`
              : `${rareTag || tailWord || frontWords[0] || ''} indie remix`),
        55
      ),
      usedInitialQueries: new Set(),
    };
  }

  function createDiscoveryBlackboard(anchorVideo, clusterHints = []) {
    const pools = {
      tags: new Map(),
      entities: new Map(),
      creators: new Map(),
      styleCues: new Map(),
    };
    const arrivalOrder = [];
    const usedQueries = new Set();
    const styleRe = /\b(?:live|remix|cover|acoustic|tutorial|3d|animation|ai|lofi|chill|mix|compilation|indie|experimental|studio)\b/gi;

    const addItem = (map, val, author) => {
      const k = cleanText(val, 36).toLowerCase();
      if (!k || k.length < 3 || QUERY_STOPWORDS.has(k)) return;
      let rec = map.get(k);
      if (!rec) {
        rec = { count: 0, authors: new Set() };
        map.set(k, rec);
      }
      rec.count += 1;
      if (author) rec.authors.add(author);
    };

    const seedTags = dedupeTags([
      ...(Array.isArray(anchorVideo?.hashtags) ? anchorVideo.hashtags : []),
      ...(Array.isArray(anchorVideo?.tags) ? anchorVideo.tags : []),
    ], 10);
    for (const t of seedTags) addItem(pools.tags, t, 'seed');
    if (anchorVideo?.channel) addItem(pools.creators, anchorVideo.channel, 'seed');

    const activeAuthors = new Set();

    function markQueryUsed(q) {
      const clean = cleanText(q, 65).toLowerCase();
      if (clean) usedQueries.add(clean);
    }

    function dissectAndPublish(branchId, items) {
      if (!Array.isArray(items) || items.length === 0) return;
      if (branchId && !arrivalOrder.includes(branchId)) {
        arrivalOrder.push(branchId);
      }
      if (branchId) activeAuthors.add(branchId);

      for (const it of items.slice(0, 8)) {
        for (const t of (Array.isArray(it.tags) ? it.tags : [])) {
          addItem(pools.tags, t, branchId);
        }
        const words = stripQueryNoise(it.title || '').split(/\s+/).filter((w) => w.length >= 3);
        for (const w of words.slice(0, 6)) {
          addItem(pools.entities, w, branchId);
        }
        for (const m of String(it.title || '').matchAll(styleRe)) {
          addItem(pools.styleCues, m[0], branchId);
        }
        if (it.channel) addItem(pools.creators, it.channel, branchId);
      }
    }

    function getCompleteness() {
      const score = Math.round(
        Math.min(25, (pools.entities.size / 6) * 25) +
        Math.min(25, (pools.tags.size / 10) * 25) +
        Math.min(20, (pools.creators.size / 4) * 20) +
        Math.min(15, (pools.styleCues.size / 2) * 15) +
        Math.min(15, (activeAuthors.size / 4) * 15)
      );
      return {
        score,
        isComplete: score >= 92,
        arrivalOrder: [...arrivalOrder],
        tagsCount: pools.tags.size,
      };
    }

    function pickFromOtherBranches(poolMap, receiverBranchId, { rarestFirst = false, limit = 6 } = {}) {
      const rows = [];
      for (const [k, meta] of poolMap.entries()) {
        if (Array.from(meta.authors).some((a) => a !== receiverBranchId && a !== 'seed')) {
          rows.push({ k, count: meta.count });
        }
      }
      rows.sort((a, b) => (rarestFirst ? a.count - b.count : b.count - a.count));
      return rows.slice(0, limit).map((r) => r.k);
    }

    function makeFreshQuery(candidatesList, fallbackQ) {
      for (const raw of candidatesList) {
        const q = cleanText(raw, 60);
        if (q.length >= 3 && !usedQueries.has(q.toLowerCase())) {
          markQueryUsed(q);
          return q;
        }
      }
      const fb = cleanText(fallbackQ, 60);
      if (fb) markQueryUsed(fb);
      return fb;
    }

    function buildWave2SpecsForYouTube(depth = 1) {
      const baseFallback = buildCoreTopicQuery(anchorVideo) || buildSearchQuery(anchorVideo);
      const specs = [];
      const addSpec = (branchId, qList, sp = '') => {
        const q = makeFreshQuery(qList, `${baseFallback} ${branchId.split('_')[0]}`);
        if (q) specs.push({ branchId, q, max: 14, sp });
      };

      const tTwin = pickFromOtherBranches(pools.tags, 'exact_twin', { limit: 4 });
      const eTwin = pickFromOtherBranches(pools.entities, 'exact_twin', { limit: 4 });
      addSpec('exact_twin', [
        tTwin.slice(0, 2).join(' '),
        `${eTwin[0] || ''} ${tTwin[0] || ''}`.trim(),
        `${baseFallback} best`,
      ], 'CAM=');

      const tTag = pickFromOtherBranches(pools.tags, 'tag_concept', { limit: 6 });
      addSpec('tag_concept', [
        tTag.slice(1, 4).join(' '),
        tTag.slice(0, 3).join(' '),
        `${tTag[0] || baseFallback} playlist`,
      ], 'CAI=');

      const cVibe = pickFromOtherBranches(pools.creators, 'creator_vibe', { limit: 4 });
      const sVibe = pickFromOtherBranches(pools.styleCues, 'creator_vibe', { limit: 3 });
      addSpec('creator_vibe', [
        cVibe[0] || '',
        cVibe[1] ? `${cVibe[1]} ${sVibe[0] || ''}`.trim() : '',
        `${baseFallback} ${sVibe[0] || 'live'}`,
      ]);

      const eAdj = pickFromOtherBranches(pools.entities, 'adjacent_bridge', { limit: 6 });
      const tAdj = pickFromOtherBranches(pools.tags, 'adjacent_bridge', { limit: 5 });
      addSpec('adjacent_bridge', [
        `${eAdj[1] || eAdj[0] || ''} ${tAdj[1] || tAdj[0] || ''}`.trim(),
        `${clusterHints[0] || baseFallback} guide`,
      ], depth > 1 ? 'CAM=' : '');

      const rTags = pickFromOtherBranches(pools.tags, 'eccentric_gem', { rarestFirst: true, limit: 6 });
      const rEnts = pickFromOtherBranches(pools.entities, 'eccentric_gem', { rarestFirst: true, limit: 6 });
      addSpec('eccentric_gem', [
        `${rTags[0] || ''} ${rEnts[0] || ''}`.trim(),
        `${rTags[1] || rEnts[1] || baseFallback} unique`,
      ]);

      return specs;
    }

    function buildWave2SpecsForXvideos(depth = 1) {
      const baseFallback = buildCoreTopicQuery(anchorVideo) || buildSearchQuery(anchorVideo);
      const fbTwo = cleanText(baseFallback.split(/\s+/).slice(0, 2).join(' '), 45);
      const specs = [];
      const seenU = new Set();
      const addXvSpec = (branchId, qList) => {
        const q = makeFreshQuery(qList, fbTwo || baseFallback);
        if (!q || q.length < 2) return;
        let p = Math.max(0, Number(depth) - 1);
        let u = p > 0 ? `/?k=${encodeURIComponent(q)}&p=${p}` : `/?k=${encodeURIComponent(q)}`;
        while (seenU.has(u) && p < depth + 5) {
          p += 1;
          u = `/?k=${encodeURIComponent(q)}&p=${p}`;
        }
        if (seenU.has(u)) return;
        seenU.add(u);
        specs.push({ branchId, u, max: 14 });
      };

      const tTwin = pickFromOtherBranches(pools.tags, 'exact_twin', { limit: 4 });
      addXvSpec('exact_twin', [tTwin.slice(0, 2).join(' '), tTwin[0] || '', fbTwo]);

      const tTag = pickFromOtherBranches(pools.tags, 'tag_concept', { limit: 6 });
      addXvSpec('tag_concept', [tTag[1] || '', tTag[0] || '', fbTwo]);

      const cVibe = pickFromOtherBranches(pools.creators, 'creator_vibe', { limit: 4 });
      addXvSpec('creator_vibe', [cVibe[0] || '', cVibe[1] || '', tTag[2] || '']);

      const eAdj = pickFromOtherBranches(pools.entities, 'adjacent_bridge', { limit: 5 });
      const tAdj = pickFromOtherBranches(pools.tags, 'adjacent_bridge', { limit: 4 });
      addXvSpec('adjacent_bridge', [tAdj[0] || '', `${eAdj[0] || ''} ${eAdj[1] || ''}`.trim()]);

      const rTags = pickFromOtherBranches(pools.tags, 'eccentric_gem', { rarestFirst: true, limit: 5 });
      const rEnts = pickFromOtherBranches(pools.entities, 'eccentric_gem', { rarestFirst: true, limit: 5 });
      addXvSpec('eccentric_gem', [rTags[0] || '', rTags[1] || rEnts[0] || '']);

      return specs;
    }

    return {
      markQueryUsed,
      dissectAndPublish,
      getCompleteness,
      buildWave2SpecsForYouTube,
      buildWave2SpecsForXvideos,
    };
  }

  function buildSearchQuery(currentVideo) {
    const cleanTitle = stripQueryNoise(currentVideo?.title || '');
    const words = cleanTitle
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !QUERY_STOPWORDS.has(w.toLowerCase()));
    const picked = words.slice(0, 6);
    if (picked.length > 0) {
      return cleanText(picked.join(' '), 65);
    }
    return cleanText(cleanTitle.split(/\s+/).slice(0, 5).join(' '), 65);
  }

  function buildTagSearchQuery(currentVideo) {
    const rawPool = [
      ...(Array.isArray(currentVideo?.hashtags) ? currentVideo.hashtags : []),
      ...(Array.isArray(currentVideo?.tags) ? currentVideo.tags : []),
    ];
    const cleanPool = dedupeTags(rawPool, 6).filter((t) => t.length >= 3);
    if (cleanPool.length > 0) {
      return cleanText(cleanPool.slice(0, 3).join(' '), 55);
    }
    return buildCoreTopicQuery(currentVideo);
  }

  function buildCoreTopicQuery(currentVideo) {
    const cleanTitle = stripQueryNoise(currentVideo?.title || '');
    const words = cleanTitle
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !QUERY_STOPWORDS.has(w.toLowerCase()));
    const picked = words.slice(0, 4);
    if (picked.length < 2) {
      return cleanText(cleanTitle.split(/\s+/).slice(0, 4).join(' '), 55);
    }
    return cleanText(picked.join(' '), 55);
  }

  function buildSecondaryTagQuery(currentVideo) {
    const noise = new Set([
      'video', 'videos', 'hd', '1080p', '720p', '4k', 'full', 'official',
      'youtube', 'shorts', 'viral', 'fyp', 'trending', 'education',
      'entertainment', 'music', 'gaming', 'people & blogs',
    ]);
    const rawPool = [
      ...(Array.isArray(currentVideo?.hashtags) ? currentVideo.hashtags : []),
      ...(Array.isArray(currentVideo?.tags) ? currentVideo.tags : []),
    ];
    const cleanPool = [];
    const seen = new Set();
    for (const raw of rawPool) {
      const cleaned = cleanText(String(raw || '').replace(/^#+/, ''), 32);
      const low = cleaned.toLowerCase();
      if (!cleaned || cleaned.length < 3 || noise.has(low) || seen.has(low)) continue;
      seen.add(low);
      cleanPool.push(cleaned);
    }
    if (cleanPool.length >= 4) {
      return cleanText(cleanPool.slice(3, 6).join(' '), 55);
    }
    const core = buildCoreTopicQuery(currentVideo);
    const firstTag = cleanPool[0] || '';
    if (core && firstTag && !core.toLowerCase().includes(firstTag.toLowerCase())) {
      return cleanText(`${core.split(/\s+/).slice(0, 2).join(' ')} ${firstTag}`, 55);
    }
    return '';
  }

  function buildAdjacentQuery(currentVideo, clusterHints = []) {
    const cleanHints = dedupeTags(clusterHints, 4).map((h) => cleanText(h, 30));
    const secTag = buildSecondaryTagQuery(currentVideo);
    const core = buildCoreTopicQuery(currentVideo);
    const coreHead = core.split(/\s+/).slice(0, 2).join(' ');
    if (cleanHints.length >= 2 && cleanHints[1].toLowerCase() !== cleanHints[0].toLowerCase()) {
      return cleanText(`${cleanHints[1]} mix`, 55);
    }
    if (secTag) return cleanText(`${secTag} session`, 55);
    if (coreHead) return cleanText(`${coreHead} compilation`, 55);
    return core;
  }

  function buildEccentricQuery(currentVideo, clusterHints = []) {
    const rawPool = dedupeTags([
      ...(Array.isArray(currentVideo?.hashtags) ? currentVideo.hashtags : []),
      ...(Array.isArray(currentVideo?.tags) ? currentVideo.tags : []),
    ], 10).filter((t) => t.length >= 3);
    const tailTag = rawPool.length >= 3 ? rawPool[rawPool.length - 1] : (rawPool[1] || rawPool[0] || '');
    const coreWords = buildCoreTopicQuery(currentVideo).split(/\s+/).filter(Boolean);
    const hingeWord = coreWords[coreWords.length - 1] || coreWords[0] || '';
    const thirdCluster = clusterHints[2] ? cleanText(clusterHints[2], 24) : '';
    if (thirdCluster && hingeWord && !thirdCluster.toLowerCase().includes(hingeWord.toLowerCase())) {
      return cleanText(`${thirdCluster} ${hingeWord}`, 55);
    }
    if (tailTag && hingeWord && !tailTag.toLowerCase().includes(hingeWord.toLowerCase())) {
      return cleanText(`${tailTag} ${hingeWord} remix`, 55);
    }
    if (tailTag) return cleanText(`${tailTag} unique live`, 55);
    if (coreWords.length > 0) return cleanText(`${coreWords[0]} rare indie`, 55);
    return '';
  }

  function extractYtInitialData(html) {
    const markerRe = /(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*/;
    const m = markerRe.exec(html);
    if (!m) return null;
    const startIdx = html.indexOf('{', m.index + m[0].length);
    if (startIdx < 0) return null;

    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = startIdx; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escape) {
          escape = false;
        } else if (ch === '\\') {
          escape = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(startIdx, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }

  function collectRoundRobinBranches(batches, specs, rawCap, idPrefix, waveNum = 1) {
    const seenIds = new Set();
    const items = [];
    let maxLen = 0;
    for (const b of batches) {
      if (Array.isArray(b) && b.length > maxLen) maxLen = b.length;
    }
    for (let row = 0; row < maxLen; row++) {
      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        const batch = batches[bIdx];
        if (!Array.isArray(batch) || row >= batch.length) continue;
        const item = batch[row];
        const key = canonicalVideoKey(item?.href);
        if (!key || seenIds.has(key)) continue;
        seenIds.add(key);
        items.push({
          ...item,
          discoveryBranch: specs[bIdx]?.branchId || 'exact_twin',
          discoveryWave: waveNum,
          id: `${idPrefix}-${items.length}`,
        });
        if (items.length >= rawCap) return items;
      }
    }
    return items;
  }

  async function waitForPageSettled(maxWaitMs = 3000) {
    if (document.readyState === 'complete') return;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('load', finish);
        resolve();
      };
      window.addEventListener('load', finish, { once: true });
      window.setTimeout(finish, maxWaitMs);
    });
  }

  async function fetchYouTubeSearch(query, curVidId, maxItems = 26, spParam = '') {
    if (!query || query.length < 2) return [];
    const spSuffix = spParam ? `&sp=${encodeURIComponent(spParam)}` : '';
    const res = await fetch(`/results?search_query=${encodeURIComponent(query)}${spSuffix}`, {
      credentials: 'same-origin',
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(22000) : undefined,
    });
    if (!res.ok) return [];
    const html = await res.text();
    const data = extractYtInitialData(html);
    if (!data) return [];

    const sections = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const items = [];

    for (const sec of sections) {
      const contents = sec?.itemSectionRenderer?.contents || [];
      for (const entry of contents) {
        const vr = entry?.videoRenderer;
        const vidId = String(vr?.videoId || '');
        if (!vidId || vidId === curVidId) continue;
        const title = cleanText(vr?.title?.runs?.map((r) => r.text).join('') || vr?.title?.simpleText || '', 150);
        if (!title) continue;
        const channel = cleanText(vr?.ownerText?.runs?.[0]?.text || vr?.longBylineText?.runs?.[0]?.text || '', 60);
        const duration = cleanText(vr?.lengthText?.simpleText || '', 16);
        const snippetRuns = vr?.detailedMetadataSnippets?.[0]?.snippetText?.runs ||
          vr?.descriptionSnippet?.runs || [];
        const snippetText = cleanText(snippetRuns.map((r) => r.text || '').join(''), 120);
        const candTags = dedupeTags([
          ...extractHashtagsFromText(title, 6),
          ...extractHashtagsFromText(snippetText, 6),
        ], 8);
        const metaLine = [
          cleanText(vr?.shortViewCountText?.simpleText || '', 30),
          cleanText(vr?.publishedTimeText?.simpleText || '', 30),
        ].filter(Boolean).join(' • ');
        const thumb = `https://i.ytimg.com/vi/${vidId}/mqdefault.jpg`;

        items.push({
          id: '',
          title,
          channel,
          tags: candTags,
          meta: snippetText,
          metaLine,
          duration,
          thumb,
          href: `/watch?v=${vidId}`,
        });
        if (items.length >= maxItems) return items;
      }
    }
    return items;
  }

  async function discoverYouTubeSimilar(currentVideo, depth = 1, extraChannels = [], clusterHints = [], { blackboard = null, overrideSpecs = null, waveNum = 1, diagLog = null } = {}) {
    let specs = Array.isArray(overrideSpecs) ? overrideSpecs : null;
    if (!specs) {
      const part = partitionAnchorForDiscovery(currentVideo, clusterHints);
      const qFallback = buildCoreTopicQuery(currentVideo) || buildSearchQuery(currentVideo);
      specs = [];
      const seenQ = new Set();
      const pushBranchSpec = (branchId, q, max, sp = '') => {
        const cleanQ = cleanText(q || qFallback, 65);
        if (!cleanQ || cleanQ.length < 2) return;
        const dedupKey = `${cleanQ.toLowerCase()}|${sp}`;
        const effectiveQ = seenQ.has(dedupKey) && qFallback ? `${cleanQ} mix` : cleanQ;
        seenQ.add(`${effectiveQ.toLowerCase()}|${sp}`);
        blackboard?.markQueryUsed(effectiveQ);
        specs.push({ branchId, q: effectiveQ, max, sp });
      };

      const spMain = depth > 1 ? 'CAM=' : '';
      const spTag = depth > 1 ? 'CAI=' : '';
      const perBranchMax = waveNum === 1 ? 16 : 14;
      pushBranchSpec('exact_twin', part.exact_twin, perBranchMax, spMain);
      pushBranchSpec('tag_concept', part.tag_concept, perBranchMax, spTag);
      const extraChan = (Array.isArray(extraChannels) && extraChannels[0]) ? cleanText(extraChannels[0], 45) : '';
      pushBranchSpec('creator_vibe', depth > 1 && extraChan ? extraChan : part.creator_vibe, perBranchMax, '');
      pushBranchSpec('adjacent_bridge', part.adjacent_bridge, perBranchMax, spMain);
      pushBranchSpec('eccentric_gem', part.eccentric_gem, perBranchMax, '');
    }
    if (specs.length === 0) return [];

    await waitForPageSettled(250);
    const curVidId = new URLSearchParams(window.location.search).get('v') || '';
    const batches = await Promise.all(
      specs.map((spec, idx) =>
        new Promise((r) => window.setTimeout(r, idx * 120)).then(() =>
          fetchYouTubeSearch(spec.q, curVidId, spec.max, spec.sp)
            .then((items) => {
              diagLog?.push({ b: spec.branchId, q: spec.q, n: items.length });
              blackboard?.dissectAndPublish(spec.branchId, items);
              return items;
            })
            .catch((err) => {
              diagLog?.push({ b: spec.branchId, q: spec.q, n: 0, err: String(err?.message || err).slice(0, 60) });
              return [];
            })
        )
      )
    );
    const rawCap = depth > 1 ? 70 : (waveNum === 1 ? 55 : 48);
    return collectRoundRobinBranches(batches, specs, rawCap, `disc-w${waveNum}-d${depth}`, waveNum);
  }

  async function fetchXvideosSearch(urlPath, curPath, maxItems = 32) {
    if (!urlPath) return [];
    const res = await fetch(urlPath, {
      credentials: 'same-origin',
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(22000) : undefined,
    });
    if (!res.ok) return [];
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const blocks = doc.querySelectorAll('.thumb-block:not(.thumb-ad):not(.thumb-nat-ad):not(.thumb-nat-exo-ad)');
    const items = [];
    const curNorm = String(curPath || '').split(/[?#]/)[0];
    const curKey = canonicalVideoKey(curNorm);

    for (const blk of blocks) {
      const titleLink =
        blk.querySelector('.thumb-under p.title a') ||
        blk.querySelector('.thumb-under a[title]') ||
        blk.querySelector('.thumb-under a[href*="/video."]') ||
        blk.querySelector('.thumb-under a[href*="/search-video/"]') ||
        blk.querySelector('.thumb a[href*="/video."]') ||
        blk.querySelector('.thumb a[href*="/search-video/"]');
      let rawHref = titleLink?.getAttribute('href') || '';
      const rawEid = blk.getAttribute('data-eid') ||
        (blk.id && blk.id.startsWith('video_') ? blk.id.slice(6) : '');
      const eid = String(rawEid || '').replace(/[^a-z0-9]/gi, '');

      const title = cleanText(titleLink?.getAttribute('title') || titleLink?.textContent || '', 150);
      if (!title || title.length < 3) continue;

      if (!rawHref.startsWith('/video.')) {
        if (!eid) continue;
        const slug = title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 80) || 'video';
        rawHref = `/video.${eid}/${slug}`;
      }
      const hrefPath = rawHref.split(/[?#]/)[0];
      if ((curNorm && hrefPath === curNorm) || (curKey && canonicalVideoKey(hrefPath) === curKey)) continue;

      const img = blk.querySelector('.thumb img, img');
      const rawThumb = img?.getAttribute('data-src') || img?.getAttribute('data-original') || img?.getAttribute('src') || '';
      if (!rawThumb || !/^https?:\/\//i.test(rawThumb) || /blank|loader|placeholder/i.test(rawThumb)) continue;

      const chanEl = blk.querySelector('.thumb-under .name, .thumb-under p.metadata a');
      const channel = cleanText(chanEl?.textContent || '', 60);
      const duration = cleanText(blk.querySelector('.duration')?.textContent || '', 16);
      const titleLow = title.toLowerCase();
      const slugTags = extractSlugKeywords(rawHref, 8).filter((kw) => !titleLow.includes(kw));
      const candTags = dedupeTags([...extractHashtagsFromText(title, 6), ...slugTags], 8);

      items.push({
        id: '',
        title,
        channel,
        tags: candTags,
        meta: slugTags.join(' '),
        duration,
        thumb: rawThumb,
        href: rawHref,
      });
      if (items.length >= maxItems) break;
    }
    return items;
  }

  async function discoverXvideosSimilar(currentVideo, depth = 1, { blackboard = null, overrideSpecs = null, waveNum = 1, diagLog = null } = {}) {
    let specs = Array.isArray(overrideSpecs) ? overrideSpecs : null;
    if (!specs) {
      const part = partitionAnchorForDiscovery(currentVideo, []);
      const qFallback = buildCoreTopicQuery(currentVideo) || buildSearchQuery(currentVideo);
      const basePage = Math.max(0, Number(depth) - 1);
      specs = [];
      const seenU = new Set();
      const pushBranchUrl = (branchId, queryStr, pageNum, max = 16) => {
        const qClean = cleanText(queryStr || qFallback, 50);
        if (!qClean || qClean.length < 2) return;
        let p = pageNum;
        let u = p > 0 ? `/?k=${encodeURIComponent(qClean)}&p=${p}` : `/?k=${encodeURIComponent(qClean)}`;
        while (seenU.has(u) && p < pageNum + 4) {
          p += 1;
          u = `/?k=${encodeURIComponent(qClean)}&p=${p}`;
        }
        if (seenU.has(u)) return;
        seenU.add(u);
        blackboard?.markQueryUsed(qClean);
        specs.push({ branchId, u, max });
      };

      const perBranchMax = waveNum === 1 ? 16 : 14;
      pushBranchUrl('exact_twin', part.exact_twin, basePage, perBranchMax);
      pushBranchUrl('tag_concept', part.tag_concept, basePage, perBranchMax);
      pushBranchUrl('creator_vibe', part.creator_vibe, basePage, perBranchMax);
      pushBranchUrl('adjacent_bridge', part.adjacent_bridge, basePage, perBranchMax);
      pushBranchUrl('eccentric_gem', part.eccentric_gem, basePage, perBranchMax);
    }

    if (specs.length === 0) return [];

    await waitForPageSettled(250);
    const curPath = window.location.pathname;
    // Bounded 2-worker parallel pool: XVideos edge drops >2 simultaneous search sockets.
    const batches = new Array(specs.length).fill(null).map(() => []);
    let nextIdx = 0;
    const workerCount = Math.min(2, specs.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (nextIdx < specs.length) {
          const idx = nextIdx++;
          const spec = specs[idx];
          try {
            const items = await fetchXvideosSearch(spec.u, curPath, spec.max);
            diagLog?.push({ b: spec.branchId, q: spec.u, n: items.length });
            blackboard?.dissectAndPublish(spec.branchId, items);
            batches[idx] = items;
          } catch (err) {
            diagLog?.push({ b: spec.branchId, q: spec.u, n: 0, err: String(err?.message || err).slice(0, 60) });
            batches[idx] = [];
          }
        }
      })
    );
    const rawCap = depth > 1 ? 70 : (waveNum === 1 ? 55 : 48);
    return collectRoundRobinBranches(batches, specs, rawCap, `xvdisc-w${waveNum}-d${depth}`, waveNum);
  }

  function applyBranchMetadata(el, item) {
    if (!el || !item) return;
    el.setAttribute('data-zoz-rec-ranked', '1');
    el.setAttribute('data-zoz-rec-score', String(item.matchPercent ?? item.score ?? 0));
    if (item.branchId) {
      el.setAttribute('data-zoz-rec-branch', String(item.branchId));
    } else {
      el.removeAttribute('data-zoz-rec-branch');
    }
    if (item.branchLabel) {
      el.setAttribute('data-zoz-rec-branch-label', String(item.branchLabel));
    } else {
      el.removeAttribute('data-zoz-rec-branch-label');
    }
    if (Number.isFinite(Number(item.eccentricityScore))) {
      el.setAttribute('data-zoz-rec-ecc', String(Math.round(Number(item.eccentricityScore))));
    } else {
      el.removeAttribute('data-zoz-rec-ecc');
    }
    if (item.discoveryWave) {
      el.setAttribute('data-zoz-rec-wave', String(item.discoveryWave));
    }
  }

  function interleaveNativeAndDiscovered(merged) {
    merged.sort((a, b) => {
      const aKey = (Number(a.fusionRank) || (a.origIdx + 1)) * 2 + (a.isNative ? 0 : 1);
      const bKey = (Number(b.fusionRank) || (b.origIdx + 1)) * 2 + (b.isNative ? 0 : 1);
      if (aKey !== bKey) return aKey - bKey;
      if (b.score !== a.score) return b.score - a.score;
      return a.origIdx - b.origIdx;
    });
  }

  function renderYouTubeInlineCards(container, discoveredItems, nativeResults, nativeById, isGrid = false) {
    if (!isActive() || !container) return;
    removeDiscoveryTray(container);
    applyYouTubeContainerLayout(container, isGrid);

    const nativeKeys = new Set();
    if (nativeById instanceof Map) {
      for (const cand of nativeById.values()) {
        const k = canonicalVideoKey(cand?.href);
        if (k) nativeKeys.add(k);
      }
    }

    const validItems = (Array.isArray(discoveredItems) ? discoveredItems : []).filter((it) => {
      const minAcceptable = it.branchId === 'eccentric_gem' ? 20 : DISCOVERY_MIN_SCORE;
      if ((it.matchPercent || 0) < minAcceptable || !it.href?.startsWith('/watch?v=') || !it.thumb?.startsWith('https://')) {
        return false;
      }
      const k = canonicalVideoKey(it.href);
      return !(k && nativeKeys.has(k));
    });
    if (validItems.length === 0) {
      removeInlineCards(container);
      return;
    }

    const merged = [];
    if (Array.isArray(nativeResults) && nativeById instanceof Map) {
      for (let i = 0; i < nativeResults.length; i++) {
        const r = nativeResults[i];
        const cand = nativeById.get(r.id);
        if (cand?.el) {
          merged.push({
            el: cand.el,
            score: r.matchPercent || 0,
            fusionRank: r.fusionRank || (i + 1),
            isNative: true,
            origIdx: i,
          });
        }
      }
    }

    const existingCards = Array.from(container.querySelectorAll(':scope > .zoz-rec-yt-inline'));
    const canReuse = existingCards.length === validItems.length &&
      validItems.every((it, idx) => existingCards[idx].getAttribute('href') === it.href);
    if (!canReuse) {
      removeInlineCards(container);
    }

    const frag = canReuse ? null : document.createDocumentFragment();
    for (let j = 0; j < validItems.length; j++) {
      const item = validItems[j];
      let card;
      if (canReuse) {
        card = existingCards[j];
        applyBranchMetadata(card, item);
      } else {
        card = document.createElement('a');
        card.className = isGrid ? 'zoz-rec-yt-inline zoz-rec-yt-grid' : 'zoz-rec-yt-inline';
        card.href = item.href;
        applyBranchMetadata(card, item);

        const thumbWrap = document.createElement('div');
        thumbWrap.className = 'zoz-rec-yt-inline-thumb';

        const img = document.createElement('img');
        img.className = 'zoz-rec-yt-inline-img';
        img.loading = j < 24 ? 'eager' : 'lazy';
        img.decoding = 'async';
        img.src = item.thumb;
        img.alt = item.title;
        img.addEventListener('error', () => {
          const vid = extractYouTubeVideoId(item.href);
          if (!vid) return;
          if (!img.dataset.zozFallbackTried) {
            img.dataset.zozFallbackTried = '1';
            img.src = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
          }
        });

        thumbWrap.appendChild(img);
        if (item.duration) {
          const dur = document.createElement('span');
          dur.className = 'zoz-rec-yt-inline-dur';
          dur.textContent = item.duration;
          thumbWrap.appendChild(dur);
        }

        const info = document.createElement('div');
        info.className = 'zoz-rec-yt-inline-info';

        const titleEl = document.createElement('div');
        titleEl.className = 'zoz-rec-yt-inline-title';
        titleEl.textContent = item.title;
        info.appendChild(titleEl);

        if (item.channel) {
          const chanEl = document.createElement('div');
          chanEl.className = 'zoz-rec-yt-inline-meta';
          chanEl.textContent = item.channel;
          info.appendChild(chanEl);
        }

        if (item.metaLine) {
          const metaEl = document.createElement('div');
          metaEl.className = 'zoz-rec-yt-inline-meta';
          metaEl.textContent = item.metaLine;
          info.appendChild(metaEl);
        }

        card.append(thumbWrap, info);
        frag.appendChild(card);
      }
      merged.push({
        el: card,
        score: item.matchPercent || 0,
        fusionRank: item.fusionRank || (j + 1),
        isNative: false,
        origIdx: j,
      });
    }
    if (frag) container.appendChild(frag);

    interleaveNativeAndDiscovered(merged);

    const bestTopPercent = merged.reduce((mx, x) => Math.max(mx, x.score || 0), 0);
    const strictThreshold = Math.max(24, Math.min(52, bestTopPercent - 20));
    let visibleCount = 0;
    for (let rank = 0; rank < merged.length; rank++) {
      const entry = merged[rank];
      entry.el.style.order = String(rank + 1);
      if (strictMode && rank >= 15 && entry.score < strictThreshold) {
        entry.el.setAttribute('data-zoz-rec-filtered', '1');
      } else {
        entry.el.removeAttribute('data-zoz-rec-filtered');
        visibleCount += 1;
      }
    }

    if (isGrid && validItems.length > 0) {
      for (const nudge of container.querySelectorAll('ytd-feed-nudge-renderer')) {
        nudge.setAttribute('data-zoz-rec-filtered', '1');
      }
      const outerNudge = container.closest('#primary, ytd-two-column-browse-results-renderer')?.querySelector('ytd-feed-nudge-renderer');
      if (outerNudge) outerNudge.setAttribute('data-zoz-rec-filtered', '1');
    }

    ensureBanner(container, merged.length, bestTopPercent, false, visibleCount, validItems.length);
  }

  function renderXvideosInlineCards(container, discoveredItems, nativeResults, nativeById) {
    if (!isActive() || !container) return;
    removeDiscoveryTray(container);

    const nativeKeys = new Set();
    if (nativeById instanceof Map) {
      for (const cand of nativeById.values()) {
        const k = canonicalVideoKey(cand?.href);
        if (k) nativeKeys.add(k);
      }
    }

    const validItems = (Array.isArray(discoveredItems) ? discoveredItems : []).filter((it) => {
      const minAcceptable = it.branchId === 'eccentric_gem' ? 20 : DISCOVERY_MIN_SCORE;
      if ((it.matchPercent || 0) < minAcceptable || !it.href?.startsWith('/video.') || !/^https?:\/\//i.test(it.thumb || '')) {
        return false;
      }
      const k = canonicalVideoKey(it.href);
      return !(k && nativeKeys.has(k));
    });
    if (validItems.length === 0) {
      removeInlineCards(container);
      return;
    }

    const isVirtualList = container.classList.contains('virtual-listing');
    let targetContainer = container;
    if (isVirtualList && container.parentElement) {
      let extGrid = container.parentElement.querySelector(':scope > .zoz-rec-xv-discovery-grid');
      if (!extGrid) {
        extGrid = document.createElement('div');
        extGrid.className = 'mozaique cust-nb-cols zoz-rec-xv-discovery-grid';
        extGrid.setAttribute('data-zoz-rec-flex', 'wrap');
        container.parentElement.insertBefore(extGrid, container);
      }
      targetContainer = extGrid;
    } else if (container.parentElement) {
      for (const staleGrid of container.parentElement.querySelectorAll(':scope > .zoz-rec-xv-discovery-grid')) {
        staleGrid.remove();
      }
    }

    const merged = [];
    if (!isVirtualList && Array.isArray(nativeResults) && nativeById instanceof Map) {
      for (let i = 0; i < nativeResults.length; i++) {
        const r = nativeResults[i];
        const cand = nativeById.get(r.id);
        if (cand?.el) {
          merged.push({
            el: cand.el,
            score: r.matchPercent || 0,
            fusionRank: r.fusionRank || (i + 1),
            isNative: true,
            origIdx: i,
          });
        }
      }
    }

    const existingCards = Array.from(targetContainer.querySelectorAll(':scope > .zoz-rec-xv-inline'));
    const canReuse = existingCards.length === validItems.length &&
      validItems.every((it, idx) => existingCards[idx].getAttribute('data-zoz-href') === it.href);
    if (!canReuse) {
      for (const old of existingCards) old.remove();
    }

    const frag = canReuse ? null : document.createDocumentFragment();
    for (let j = 0; j < validItems.length; j++) {
      const item = validItems[j];
      let card;
      if (canReuse) {
        card = existingCards[j];
        applyBranchMetadata(card, item);
      } else {
        card = document.createElement('div');
        card.className = 'thumb-block zoz-rec-xv-inline';
        card.setAttribute('data-zoz-href', item.href);
        applyBranchMetadata(card, item);

        const thumbInside = document.createElement('div');
        thumbInside.className = 'thumb-inside';
        const thumbBox = document.createElement('div');
        thumbBox.className = 'thumb';
        const imgLink = document.createElement('a');
        imgLink.href = item.href;
        const img = document.createElement('img');
        img.loading = j < 12 ? 'eager' : 'lazy';
        img.src = item.thumb;
        img.alt = item.title;
        imgLink.appendChild(img);
        thumbBox.appendChild(imgLink);
        if (item.duration) {
          const dur = document.createElement('span');
          dur.className = 'duration';
          dur.textContent = item.duration;
          thumbBox.appendChild(dur);
        }
        thumbInside.appendChild(thumbBox);

        const thumbUnder = document.createElement('div');
        thumbUnder.className = 'thumb-under';
        const titleP = document.createElement('p');
        titleP.className = 'title';
        const titleA = document.createElement('a');
        titleA.href = item.href;
        titleA.title = item.title;
        titleA.textContent = item.title;
        titleP.appendChild(titleA);
        thumbUnder.appendChild(titleP);

        if (item.channel) {
          const metaP = document.createElement('p');
          metaP.className = 'metadata';
          const chanSpan = document.createElement('span');
          chanSpan.className = 'name';
          chanSpan.textContent = item.channel;
          metaP.appendChild(chanSpan);
          thumbUnder.appendChild(metaP);
        }

        card.append(thumbInside, thumbUnder);
        frag.appendChild(card);
      }
      merged.push({
        el: card,
        score: item.matchPercent || 0,
        fusionRank: item.fusionRank || (j + 1),
        isNative: false,
        origIdx: j,
      });
    }
    if (frag) targetContainer.appendChild(frag);

    interleaveNativeAndDiscovered(merged);

    const bestTopPercent = merged.reduce((mx, x) => Math.max(mx, x.score || 0), 0);
    const strictThreshold = Math.max(24, Math.min(52, bestTopPercent - 20));
    let visibleCount = 0;
    for (let rank = 0; rank < merged.length; rank++) {
      const entry = merged[rank];
      entry.el.style.order = String(rank + 1);
      entry.el.removeAttribute('data-zoz-rec-overflow');
      if (strictMode && rank >= 15 && entry.score < strictThreshold) {
        entry.el.setAttribute('data-zoz-rec-filtered', '1');
      } else {
        entry.el.removeAttribute('data-zoz-rec-filtered');
        visibleCount += 1;
      }
    }

    const coll = lastRankedCollection;
    const nativeCountTotal = isVirtualList ? (Array.isArray(nativeResults) ? nativeResults.length : 0) : 0;
    const totalCount = merged.length + nativeCountTotal;
    const totalVisible = visibleCount + nativeCountTotal;
    const hasOverflow = Boolean(coll?.manageOverflow && totalCount > (coll?.initialVisibleCount || 24));
    ensureBanner(container, totalCount, bestTopPercent, hasOverflow, totalVisible, validItems.length);
  }

  function renderInlineDiscovery(collection, discoveredItems, nativeResults, mode = 'watch') {
    const latestByIdNative = new Map((collection?.candidates || []).map((c) => [c.id, c]));
    if (IS_YOUTUBE) {
      renderYouTubeInlineCards(collection.container, discoveredItems, nativeResults || [], latestByIdNative, mode === 'feed');
    } else if (IS_XVIDEOS) {
      renderXvideosInlineCards(collection.container, discoveredItems, nativeResults || [], latestByIdNative);
    }
  }

  async function runDiscoveryPass(collection, anchorVideo, nativeMeta = { mode: 'watch', topScore: 0, topKeys: new Set(), appendDepth: 0 }) {
    if (!isActive() || (!IS_YOUTUBE && !IS_XVIDEOS) || !anchorVideo?.title || !collection?.container) return;

    const mode = nativeMeta?.mode || lastInlineMode || 'watch';
    lastInlineMode = mode;
    lastDiscoveryAnchor = anchorVideo;
    const appendDepth = Number(nativeMeta?.appendDepth || 0);

    const pageUrl = window.location.href;
    const tagSig = (anchorVideo?.tags || []).slice(0, 4).join(',');
    const cacheKey = `${mode}|${pageUrl}|${anchorVideo.title}|${tagSig}`;

    const initialLimit = IS_XVIDEOS
      ? XV_DISCOVERY_INITIAL
      : (mode === 'feed' ? YT_FEED_DISCOVERY_INITIAL : YT_WATCH_DISCOVERY_INITIAL);
    const maxLimit = IS_XVIDEOS
      ? XV_DISCOVERY_MAX
      : (mode === 'feed' ? YT_FEED_DISCOVERY_MAX : YT_WATCH_DISCOVERY_MAX);

    if (appendDepth === 0 && activeDiscoveryKey === cacheKey && collection.container.querySelector('.zoz-rec-yt-inline, .zoz-rec-xv-inline')) {
      return;
    }

    const cachedEntry = discoveryCache.get(cacheKey);
    if (appendDepth === 0 && cachedEntry) {
      activeDiscoveryKey = cacheKey;
      const sliced = cachedEntry.items.slice(0, Math.min(discoveryDisplayLimit, maxLimit));
      lastInlineDiscovered = sliced;
      const latestCollection = lastRankedCollection || collection;
      if (sliced.length > 0) {
        renderInlineDiscovery(latestCollection, sliced, lastRankedResults || [], mode);
      } else {
        removeInlineCards(latestCollection.container);
      }
      return;
    }

    const flightKey = `${cacheKey}|d${appendDepth}`;
    if (discoveryInFlight.has(flightKey)) return;
    discoveryInFlight.add(flightKey);
    if (appendDepth > 0) {
      discoveryLoadingMore = true;
      const latestColl = lastRankedCollection || collection;
      const shownCount = (lastRankedResults?.length || 0) + lastInlineDiscovered.length;
      ensureBanner(latestColl.container, shownCount, lastRankedResults?.[0]?.matchPercent || 0, false, shownCount, lastInlineDiscovered.length);
    }

    try {
      const targetDepth = Math.max(1, appendDepth || discoveryDepth || 1);
      const extraChannels = Array.from(
        new Set((cachedEntry?.items || []).map((it) => it.channel).filter(Boolean))
      );
      const clusterHints = (lastBannerMeta.clusters || [])
        .map((c) => cleanText(String(c?.label || '').replace(/^#+/, ''), 28))
        .filter(Boolean);
      const blackboard = createDiscoveryBlackboard(anchorVideo, clusterHints);

      const knownKeys = new Set(nativeMeta?.topKeys instanceof Set ? nativeMeta.topKeys : []);
      for (const c of (lastRankedCollection?.candidates || collection.candidates || [])) {
        const k = canonicalVideoKey(c?.href);
        if (k) knownKeys.add(k);
      }
      for (const existing of (cachedEntry?.items || [])) {
        const k = canonicalVideoKey(existing?.href);
        if (k) knownKeys.add(k);
      }

      const rankMergeAndDedup = async (rawDiscovered, seedItems) => {
        const freshCandidates = rawDiscovered.filter((d) => {
          const key = canonicalVideoKey(d.href);
          if (key && knownKeys.has(key)) return false;
          if (key) knownKeys.add(key);
          return true;
        });

        let mergedRanked = [...seedItems];
        if (freshCandidates.length > 0) {
          const rankRes = await chrome.runtime.sendMessage({
            type: 'RANK_VIDEO_RECOMMENDATIONS',
            mode: mode === 'feed' ? 'feed' : 'watch',
            skipHistoryUpdate: true,
            url: pageUrl,
            currentVideo: anchorVideo,
            candidates: freshCandidates.map((d) => ({
              id: d.id,
              title: d.title,
              channel: d.channel,
              tags: d.tags || [],
              meta: d.meta,
              discoveryBranch: d.discoveryBranch || '',
            })),
          });

          if (!isActive() || window.location.href !== pageUrl || !rankRes?.ok || !Array.isArray(rankRes.results)) {
            return null;
          }
          if (rankRes.trailStats) {
            const bb = blackboard.getCompleteness();
            lastBannerMeta.trailStats = {
              ...rankRes.trailStats,
              discoveryCompleteness: bb.score,
              completenessScore: Math.max(rankRes.trailStats.completenessScore || 0, bb.score),
              discoveryArrivalOrder: bb.arrivalOrder,
            };
          }
          if (Array.isArray(rankRes.branches) && rankRes.branches.length > 0) {
            lastBannerMeta.branches = rankRes.branches;
          }

          const byId = new Map(freshCandidates.map((d) => [d.id, d]));
          for (const r of rankRes.results) {
            const score = r.matchPercent || 0;
            const minAcceptable = r.branchId === 'eccentric_gem' ? 20 : DISCOVERY_MIN_SCORE;
            if (score < minAcceptable) continue;
            const item = byId.get(r.id);
            if (!item) continue;
            mergedRanked.push({
              ...item,
              matchPercent: score,
              branchId: r.branchId || item.discoveryBranch || '',
              branchLabel: r.branchLabel || '',
              eccentricityScore: r.eccentricityScore || 0,
              fusionRank: r.fusionRank || 999,
            });
          }
        }

        mergedRanked.sort((a, b) => (a.fusionRank || 999) - (b.fusionRank || 999) || (b.matchPercent || 0) - (a.matchPercent || 0));

        const filteredPool = [];
        const clusters = [];
        const dedupeSeen = new Set();
        for (const item of mergedRanked) {
          const ck = canonicalVideoKey(item.href);
          if (ck && dedupeSeen.has(ck)) continue;
          if (ck) dedupeSeen.add(ck);

          const tokens = titleTokenSet(item.title);
          const matchCluster = clusters.find((cl) => isNearDuplicateTitle(cl.tokens, tokens));
          if (matchCluster) {
            if (matchCluster.count >= 3) continue;
            matchCluster.count += 1;
          } else if (tokens.size >= 2) {
            clusters.push({ tokens, count: 1 });
          }
          filteredPool.push(item);
          if (filteredPool.length >= maxLimit) break;
        }
        return filteredPool;
      };

      const renderFilteredPool = (pool) => {
        const nativeTop = nativeMeta?.topScore || 0;
        const minBestScore = Math.min(40, nativeTop >= 40 ? Math.max(DISCOVERY_MIN_SCORE, nativeTop - 30) : DISCOVERY_MIN_SCORE);
        const peakDiscScore = pool.reduce((mx, it) => Math.max(mx, it.matchPercent || 0), 0);
        const passesQuality = pool.length >= 2 && peakDiscScore >= minBestScore;

        if (discoveryCache.size >= 30) {
          const oldest = discoveryCache.keys().next().value;
          if (oldest !== undefined) discoveryCache.delete(oldest);
        }

        const latestCollection = lastRankedCollection || collection;
        if (!passesQuality) {
          discoveryCache.set(cacheKey, { items: [], maxDepthLoaded: targetDepth });
          activeDiscoveryKey = cacheKey;
          lastInlineDiscovered = [];
          removeInlineCards(latestCollection.container);
          return false;
        }

        discoveryCache.set(cacheKey, { items: pool, maxDepthLoaded: targetDepth });
        activeDiscoveryKey = cacheKey;
        const targetCap = Math.max(initialLimit, Math.min(discoveryDisplayLimit, maxLimit));
        const toRender = pool.slice(0, targetCap);
        lastInlineDiscovered = toRender;
        renderInlineDiscovery(latestCollection, toRender, lastRankedResults || [], mode);
        return true;
      };

      // Wave 1: 5 partitioned branches race in parallel & dissect trails onto blackboard
      const wave1Raw = IS_YOUTUBE
        ? await discoverYouTubeSimilar(anchorVideo, targetDepth, extraChannels, clusterHints, { blackboard, waveNum: 1 })
        : await discoverXvideosSimilar(anchorVideo, targetDepth, { blackboard, waveNum: 1 });
      if (!isActive() || window.location.href !== pageUrl) return;

      const wave1Pool = await rankMergeAndDedup(wave1Raw, [...(cachedEntry?.items || [])]);
      if (!wave1Pool || !isActive() || window.location.href !== pageUrl) return;
      renderFilteredPool(wave1Pool);

      // Wave 2: Cooperative Trail Relay using faster teammates' dissected tags/creators/entities
      if (appendDepth === 0 && wave1Pool.length < Math.min(maxLimit, initialLimit + 30)) {
        const wave2Specs = IS_YOUTUBE
          ? blackboard.buildWave2SpecsForYouTube(targetDepth)
          : blackboard.buildWave2SpecsForXvideos(targetDepth);
        if (wave2Specs.length > 0) {
          const wave2Raw = IS_YOUTUBE
            ? await discoverYouTubeSimilar(anchorVideo, targetDepth, extraChannels, clusterHints, { blackboard, overrideSpecs: wave2Specs, waveNum: 2 })
            : await discoverXvideosSimilar(anchorVideo, targetDepth, { blackboard, overrideSpecs: wave2Specs, waveNum: 2 });
          if (!isActive() || window.location.href !== pageUrl) return;

          if (wave2Raw.length > 0) {
            const wave2Pool = await rankMergeAndDedup(wave2Raw, wave1Pool);
            if (wave2Pool && wave2Pool.length > wave1Pool.length && isActive() && window.location.href === pageUrl) {
              discoveryDisplayLimit = Math.max(discoveryDisplayLimit, Math.min(maxLimit, wave2Pool.length));
              renderFilteredPool(wave2Pool);
            }
          }
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      discoveryInFlight.delete(flightKey);
      discoveryLoadingMore = false;
      const moreBtn = document.querySelector('.zoz-rec-more-btn');
      if (moreBtn) {
        moreBtn.disabled = false;
        moreBtn.textContent = '+ Lebih Banyak';
      }
    }
  }

  async function loadMoreRecommendations() {
    if (!isActive() || discoveryLoadingMore || !lastRankedCollection || !lastDiscoveryAnchor?.title) return;
    if (discoveryDepth >= 4) return;
    const step = IS_XVIDEOS ? XV_DISCOVERY_STEP : YT_WATCH_DISCOVERY_STEP;
    const maxLimit = IS_XVIDEOS
      ? XV_DISCOVERY_MAX
      : (lastInlineMode === 'feed' ? YT_FEED_DISCOVERY_MAX : YT_WATCH_DISCOVERY_MAX);
    discoveryDepth += 1;
    discoveryDisplayLimit = Math.min(maxLimit, Math.max(discoveryDisplayLimit, 28) + step);
    const topKeys = new Set();
    for (const c of (lastRankedCollection.candidates || [])) {
      const k = canonicalVideoKey(c.href);
      if (k) topKeys.add(k);
    }
    await runDiscoveryPass(lastRankedCollection, lastDiscoveryAnchor, {
      mode: lastInlineMode,
      topScore: lastRankedResults?.[0]?.matchPercent || 0,
      topKeys,
      appendDepth: discoveryDepth,
    });
  }

  function updateDomStateAttr() {
    const root = document.documentElement;
    if (!root) return;
    if (IS_YOUTUBE) {
      root.setAttribute('data-zoz-site', 'youtube');
    } else if (IS_XVIDEOS) {
      root.setAttribute('data-zoz-site', 'xvideos');
    } else if (IS_TIKTOK) {
      root.setAttribute('data-zoz-site', 'tiktok');
    } else {
      root.removeAttribute('data-zoz-site');
    }
    let isDarkBg = root.hasAttribute('dark') || root.getAttribute('data-theme') === 'dark';
    if (!isDarkBg && document.body) {
      try {
        const bg = window.getComputedStyle(document.body).backgroundColor || '';
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/);
        if (m && (m[4] === undefined || Number(m[4]) > 0.25)) {
          const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          if (lum < 128) isDarkBg = true;
        }
      } catch {}
    }
    if (isDarkBg) {
      root.setAttribute('data-zoz-dark', '1');
    } else {
      root.removeAttribute('data-zoz-dark');
    }
    if (!isActive()) {
      root.setAttribute('data-zoz-rec-disabled', '1');
      resetRecommendations();
    } else {
      root.removeAttribute('data-zoz-rec-disabled');
    }
  }

  function ensureBanner(container, rankedCount, topMatchPercent, hasOverflow, visibleCount = rankedCount, discoveredCount = 0) {
    updateDomStateAttr();
    const parent = container.parentElement;
    let banner = parent ? parent.querySelector(':scope > .zoz-rec-banner') : container.previousElementSibling;
    if (!banner || !banner.classList?.contains('zoz-rec-banner')) {
      banner = document.createElement('div');
      banner.className = 'zoz-rec-banner';

      const textSpan = document.createElement('span');
      textSpan.className = 'zoz-rec-banner-text';

      const actions = document.createElement('div');
      actions.className = 'zoz-rec-actions';

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'zoz-rec-focus-btn zoz-rec-more-btn';
      moreBtn.textContent = '+ Lebih Banyak';
      moreBtn.addEventListener('click', () => {
        void loadMoreRecommendations();
      });

      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'zoz-rec-focus-btn zoz-rec-expand-btn';
      expandBtn.addEventListener('click', () => {
        showAllOverflow = !showAllOverflow;
        if (lastRankedCollection && lastRankedResults) {
          applyRankedResults(lastRankedCollection, lastRankedResults);
        }
      });

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'zoz-rec-focus-btn zoz-rec-strict-btn';
      focusBtn.textContent = 'Fokus Mirip';
      focusBtn.addEventListener('click', () => {
        strictMode = !strictMode;
        if (lastRankedCollection && lastRankedResults) {
          applyRankedResults(lastRankedCollection, lastRankedResults);
        }
      });

      const resetXvBtn = document.createElement('button');
      resetXvBtn.type = 'button';
      resetXvBtn.className = 'zoz-rec-focus-btn zoz-rec-reset-xv-btn';
      resetXvBtn.textContent = 'Reset Like';
      resetXvBtn.style.display = 'none';
      resetXvBtn.addEventListener('click', async () => {
        try {
          await chrome.runtime.sendMessage({ type: 'CLEAR_XV_LIKES' });
          resetRecommendations();
        } catch {
          // Ignore background messaging error
        }
      });

      const offBtn = document.createElement('button');
      offBtn.type = 'button';
      offBtn.className = 'zoz-rec-off-btn';
      offBtn.textContent = 'Matikan';
      offBtn.addEventListener('click', async () => {
        try {
          await chrome.runtime.sendMessage({
            type: 'UPDATE_SETTINGS',
            patch: { videoRecommender: false },
          });
        } catch {
          // Ignore background messaging error
        }
      });

      actions.append(moreBtn, expandBtn, resetXvBtn, focusBtn, offBtn);
      banner.append(textSpan, actions);
      const anchorNode = parent?.querySelector(':scope > .zoz-rec-discovery') || container;
      parent?.insertBefore(banner, anchorNode);
    }

    const discSuffix = discoveredCount > 0 ? ` (+${discoveredCount} ditemukan)` : '';
    const labelEl = banner.querySelector('.zoz-rec-banner-text');
    if (labelEl) {
      const clusters = Array.isArray(lastBannerMeta.clusters) ? lastBannerMeta.clusters : [];
      const activeBranchCount = Array.isArray(lastBannerMeta.branches) && lastBannerMeta.branches.length > 0
        ? lastBannerMeta.branches.length
        : 5;
      const compPct = Number(lastBannerMeta.trailStats?.completenessScore || 0);
      const compSuffix = compPct > 0 ? ` • Konteks ${compPct}%` : '';
      if (lastBannerMeta.policy === 'like_cluster' && clusters.length > 0) {
        const clusterSummary = clusters
          .slice(0, 3)
          .map((c) => `${cleanText(c.label || 'Topik', 18)} (${Number(c.sharePercent || 0)}%)`)
          .join(' • ');
        labelEl.textContent = (strictMode && visibleCount < rankedCount)
          ? `Klaster Like AI • ${activeBranchCount} Cabang Kooperatif (${visibleCount}/${rankedCount} fokus${compSuffix}) • ${clusterSummary}${discSuffix}`
          : `Klaster Like AI • ${activeBranchCount} Cabang Kooperatif (${rankedCount} video${compSuffix}) • ${clusterSummary}${discSuffix}`;
      } else if (IS_XVIDEOS || lastBannerMeta.policy === 'current_watch_only') {
        labelEl.textContent = (strictMode && visibleCount < rankedCount)
          ? `AI Video Ini • ${activeBranchCount} Cabang Kooperatif (${visibleCount}/${rankedCount} fokus${compSuffix})${discSuffix}`
          : `AI Video Ini • ${activeBranchCount} Cabang Kooperatif (${rankedCount} video${compSuffix})${discSuffix}`;
      } else if (IS_TIKTOK && lastBannerMeta.mode === 'feed') {
        const likeCount = Math.max(1, lastBannerMeta.historyCount || 1);
        const shortAnchor = cleanText(lastBannerMeta.anchorTitle || '', 34);
        labelEl.textContent = likeCount > 1
          ? `Klaster Like AI • Sesuai ${likeCount} video disukai ("${shortAnchor}")`
          : `Klaster Like AI • Sesuai video disukai: "${shortAnchor}"`;
      } else if (lastBannerMeta.mode === 'feed' && lastBannerMeta.anchorTitle) {
        const shortAnchor = cleanText(lastBannerMeta.anchorTitle, 34);
        labelEl.textContent = `Klaster Like AI • ${rankedCount} feed mirip ("${shortAnchor}")${discSuffix}`;
      } else {
        labelEl.textContent = (strictMode && visibleCount < rankedCount)
          ? `AI E5 • ${visibleCount}/${rankedCount} fokus mirip${discSuffix}`
          : `AI E5 • ${rankedCount} rekomendasi mirip${discSuffix}`;
      }
    }

    const moreBtn = banner.querySelector('.zoz-rec-more-btn');
    if (moreBtn) {
      const canShowMore = (IS_YOUTUBE || IS_XVIDEOS) && Boolean(lastDiscoveryAnchor?.title) && discoveryDepth < 4;
      moreBtn.style.display = canShowMore ? '' : 'none';
      moreBtn.disabled = Boolean(discoveryLoadingMore);
      moreBtn.textContent = discoveryLoadingMore ? 'Memuat...' : '+ Lebih Banyak';
    }

    const resetXvBtn = banner.querySelector('.zoz-rec-reset-xv-btn');
    if (resetXvBtn) {
      resetXvBtn.style.display = (IS_XVIDEOS && lastBannerMeta.mode === 'feed' && lastBannerMeta.policy === 'like_cluster') ? '' : 'none';
    }

    const strictBtn = banner.querySelector('.zoz-rec-strict-btn');
    if (strictBtn) {
      strictBtn.classList.toggle('active', strictMode);
      strictBtn.textContent = strictMode ? 'Tampilkan Semua' : 'Fokus Mirip';
    }

    const expandBtn = banner.querySelector('.zoz-rec-expand-btn');
    if (expandBtn) {
      if (hasOverflow) {
        expandBtn.style.display = '';
        expandBtn.classList.toggle('active', showAllOverflow);
        expandBtn.textContent = showAllOverflow ? 'Ringkas (24)' : `Lihat Semua (${rankedCount})`;
      } else {
        expandBtn.style.display = 'none';
      }
    }
  }

  function applyRankedResults(collection, results) {
    if (!isActive()) return;
    lastRankedCollection = collection;
    lastRankedResults = results;

    const { container, isGrid, isStream, manageOverflow, initialVisibleCount, candidates } = collection;
    const byId = new Map(candidates.map((c) => [c.id, c]));

    container.setAttribute('data-zoz-rec-container', '1');
    if (IS_YOUTUBE) {
      applyYouTubeContainerLayout(container, isGrid);
    }
    if (!isStream && !container.hasAttribute('data-zoz-rec-flex')) {
      const computed = window.getComputedStyle(container);
      if (computed.display !== 'flex' && computed.display !== 'grid') {
        container.setAttribute('data-zoz-rec-flex', isGrid ? 'wrap' : 'col');
      }
    }

    let orderedResults = results;
    if (IS_TIKTOK && lastBannerMeta.mode === 'feed') {
      const likedKeys = new Set((lastBannerMeta.likedUrls || []).map((u) => canonicalVideoKey(u)).filter(Boolean));
      const likedNormTitles = new Set((lastBannerMeta.likedTitles || []).map((t) => normalizeTitleKey(t)).filter(Boolean));
      if (likedKeys.size > 0 || likedNormTitles.size > 0) {
        const freshResults = [];
        const alreadyLikedResults = [];
        for (const r of results) {
          const cand = byId.get(r.id);
          const ck = canonicalVideoKey(cand?.href || '');
          const nt = normalizeTitleKey(cand?.title || '');
          if ((ck && likedKeys.has(ck)) || (nt && likedNormTitles.has(nt))) {
            alreadyLikedResults.push(r);
          } else {
            freshResults.push(r);
          }
        }
        orderedResults = [...freshResults, ...alreadyLikedResults];
      }
    }

    const rankedSet = new Set();
    const topPercent = orderedResults[0]?.matchPercent || 0;
    const strictThreshold = Math.max(30, Math.min(55, topPercent - 18));
    let visibleCount = 0;

    for (let rank = 0; rank < orderedResults.length; rank++) {
      const r = orderedResults[rank];
      const cand = byId.get(r.id);
      if (!cand) continue;
      rankedSet.add(cand.el);

      if (!isStream) {
        cand.el.style.order = String(rank + 1);
      }
      applyBranchMetadata(cand.el, r);

      if (r.isLowMatch) {
        cand.el.setAttribute('data-zoz-rec-low', '1');
      } else {
        cand.el.removeAttribute('data-zoz-rec-low');
      }

      if (!isStream && strictMode && rank >= 12 && (r.matchPercent || 0) < strictThreshold) {
        cand.el.setAttribute('data-zoz-rec-filtered', '1');
      } else {
        cand.el.removeAttribute('data-zoz-rec-filtered');
        visibleCount += 1;
        if (IS_YOUTUBE && rank < 24) {
          hydrateLazyThumbs(cand.el);
        }
      }

      if (manageOverflow && !isStream) {
        if (showAllOverflow || rank < initialVisibleCount) {
          cand.el.setAttribute('data-zoz-rec-promoted', '1');
          cand.el.removeAttribute('data-zoz-rec-overflow');
          hydrateLazyThumbs(cand.el);
        } else {
          cand.el.removeAttribute('data-zoz-rec-promoted');
          cand.el.setAttribute('data-zoz-rec-overflow', '1');
        }
      }

      if (isStream) {
        let pill = cand.el.querySelector(':scope .zoz-rec-stream-pill');
        if (!pill) {
          pill = document.createElement('div');
          pill.className = 'zoz-rec-stream-pill';
          cand.el.appendChild(pill);
        }
        const matchPct = Math.round(Number(r.matchPercent || 0));
        const clLabel = cleanText(r.clusterLabel || lastBannerMeta.clusters?.[0]?.label || 'Klaster Like', 22);
        const brLabel = cleanText(r.branchLabel || 'AI E5', 18);
        pill.setAttribute('data-zoz-match', r.isLowMatch ? 'low' : 'high');
        pill.textContent = r.isLowMatch
          ? `Kurang Cocok (${matchPct}%) • Scroll untuk ${clLabel}`
          : `Klaster Like AI • ${matchPct}% Cocok (${clLabel} • ${brLabel})`;
      } else {
        const staleBadge = cand.el.querySelector(':scope .zoz-rec-badge');
        if (staleBadge) {
          staleBadge.remove();
        }
      }
    }

    if (!isStream) {
      for (const ch of container.children) {
        if (ch instanceof HTMLElement && !rankedSet.has(ch) && !ch.classList.contains('zoz-rec-banner') && !ch.classList.contains('zoz-rec-yt-inline') && !ch.classList.contains('zoz-rec-xv-inline')) {
          stripCardAttributes(ch);
          ch.style.order = '9999';
        }
      }
      ensureBanner(container, rankedSet.size, topPercent, Boolean(manageOverflow && rankedSet.size > initialVisibleCount), visibleCount);
    }
    if ((IS_YOUTUBE || IS_XVIDEOS) && lastInlineDiscovered.length > 0) {
      renderInlineDiscovery(collection, lastInlineDiscovered, results, lastBannerMeta.mode || 'watch');
    }
  }

  function hasActivePlayback() {
    if (hasPlaybackStarted) return true;
    const videos = document.querySelectorAll('video');
    for (const v of videos) {
      if (!v.paused || v.currentTime > 0) {
        hasPlaybackStarted = true;
        return true;
      }
    }
    return false;
  }

  async function runRecommendationPass(force = false) {
    if (!isActive()) return;
    const mode = detectPageMode();
    if (!mode || mode === 'youtube-shorts') return;

    if (mode === 'watch' && !hasActivePlayback() && !IS_YOUTUBE && !(IS_XVIDEOS && document.querySelector('#related-videos .mozaique'))) {
      return;
    }

    let currentVideo = null;
    if (mode === 'watch') {
      currentVideo = extractCurrentVideoContext();
      if (!currentVideo || !currentVideo.title) return;
    }

    const collection = collectRecommendationCandidates(mode);
    if (!collection || (!collection.allowEmptyFeed && collection.candidates.length < 1) || (collection.allowEmptyFeed && !IS_YOUTUBE)) {
      return;
    }

    const effectiveMode = mode === 'tiktok-stream' ? 'feed' : mode;
    const passUrl = window.location.href;
    const titleAnchor = currentVideo ? currentVideo.title : 'feed';
    const tagSig = currentVideo ? (currentVideo.tags || []).slice(0, 8).join(',') : '';
    const sig = `${mode}|${passUrl}|${titleAnchor}|${tagSig}|${collection.candidates.map((c) => c.title).join('|')}`;
    if (!force && sig === lastRankedSignature) return;

    if (isRanking) {
      pendingRank = true;
      return;
    }
    isRanking = true;

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'RANK_VIDEO_RECOMMENDATIONS',
        mode: effectiveMode,
        allowEmptyCandidates: Boolean(collection.allowEmptyFeed),
        skipHistoryUpdate: true,
        url: passUrl,
        currentVideo,
        candidates: collection.candidates.map((c) => ({
          id: c.id,
          title: c.title,
          channel: c.channel,
          tags: c.tags || [],
          meta: c.meta,
        })),
      });

      if (!isActive() || window.location.href !== passUrl || response?.disabled) return;
      if (response?.emptyHistory) {
        if (IS_TIKTOK || (IS_XVIDEOS && effectiveMode === 'feed') || (IS_YOUTUBE && effectiveMode === 'feed')) {
          resetRecommendations();
        }
        return;
      }
      const hasResults = Boolean(response?.ok && Array.isArray(response.results) && response.results.length > 0);
      const hasEmptyFeedAnchor = Boolean(response?.ok && collection.allowEmptyFeed && response.anchorVideo?.title);
      if (hasResults || hasEmptyFeedAnchor) {
        lastRankedSignature = sig;
        const anchorVideo = response.policy === 'like_cluster'
          ? (response.anchorVideo?.title ? response.anchorVideo : currentVideo)
          : (mode === 'watch'
            ? currentVideo
            : (response.anchorVideo?.title ? response.anchorVideo : null));
        lastBannerMeta = {
          mode: effectiveMode,
          policy: response.policy || '',
          anchorTitle: response.anchorTitle || '',
          anchorVideo,
          historyCount: Number(response.historyCount || 0),
          clusters: Array.isArray(response.clusters) ? response.clusters : [],
          branches: Array.isArray(response.branches) ? response.branches : [],
          trailStats: response.trailStats || null,
          likedUrls: Array.isArray(response.likedUrls) ? response.likedUrls : [],
          likedTitles: Array.isArray(response.likedTitles) ? response.likedTitles : [],
        };
        if (hasResults) {
          applyRankedResults(collection, response.results);
        } else {
          lastRankedCollection = collection;
          lastRankedResults = [];
          collection.container.setAttribute('data-zoz-rec-container', '1');
          applyYouTubeContainerLayout(collection.container, Boolean(collection.isGrid));
          collection.container.setAttribute('data-zoz-rec-flex', 'wrap');
          ensureBanner(collection.container, 0, 0, false, 0);
        }
        if ((IS_YOUTUBE || IS_XVIDEOS) && anchorVideo?.title) {
          const topKeys = new Set();
          for (const c of collection.candidates) {
            const k = canonicalVideoKey(c.href);
            if (k) topKeys.add(k);
          }
          const topScore = response.results?.[0]?.matchPercent || 0;
          void runDiscoveryPass(collection, anchorVideo, { mode: effectiveMode, topScore, topKeys });
        }
      }
    } catch {
      // Offscreen warming up or service worker restarting
    } finally {
      isRanking = false;
      if (pendingRank) {
        pendingRank = false;
        scheduleRank(350);
      }
    }
  }

  function scheduleRank(delay = 450, force = false) {
    pendingForce = pendingForce || Boolean(force);
    if (rankTimer && rankScheduledAt > 0 && (Date.now() - rankScheduledAt) >= 1200) {
      return;
    }
    if (rankTimer) window.clearTimeout(rankTimer);
    if (!rankScheduledAt) rankScheduledAt = Date.now();
    rankTimer = window.setTimeout(() => {
      rankTimer = null;
      rankScheduledAt = 0;
      const runForce = pendingForce;
      pendingForce = false;
      void runRecommendationPass(runForce);
    }, delay);
  }

  const onPlaybackSignal = (event) => {
    if (event?.target instanceof HTMLVideoElement) {
      hasPlaybackStarted = true;
      lastPlaybackEventUrl = window.location.href;
      if (isActive()) scheduleRank(300);
    }
  };

  document.addEventListener('play', onPlaybackSignal, true);
  document.addEventListener('playing', onPlaybackSignal, true);
  document.addEventListener('loadedmetadata', () => {
    if (hasActivePlayback() && isActive()) scheduleRank(450);
  }, true);

  const onUrlChange = () => {
    if (window.location.href !== activeUrl) {
      activeUrl = window.location.href;
      spaNavCount += 1;
      hasPlaybackStarted = lastPlaybackEventUrl === activeUrl;
      lastRankedSignature = '';
      lastRecordedStreamSig = '';
      resetRecommendations();
    }
    if (isActive()) scheduleRank(700);
  };

  window.addEventListener('yt-navigate-finish', onUrlChange);
  window.addEventListener('yt-page-data-updated', () => {
    if (isActive() && (detectPageMode() === 'feed' || detectPageMode() === 'watch' || hasActivePlayback())) {
      scheduleRank(550);
    }
  });
  window.addEventListener('popstate', onUrlChange);

  if (IS_YOUTUBE) {
    document.addEventListener('click', (event) => {
      if (!isActive()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const likeBtn = target.closest(YOUTUBE_LIKE_BTN_SEL);
      if (likeBtn) {
        const wasLiked = isYouTubeLikeButtonActive(likeBtn);
        const ctx = extractYouTubeLikedContext(likeBtn);
        handleYouTubeLikeTransition(likeBtn, wasLiked, ctx);
      }
    }, true);
  }

  if (IS_XVIDEOS) {
    document.addEventListener('click', (event) => {
      if (!isActive()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const xvLikeBtn = target.closest(XVIDEOS_LIKE_BTN_SEL);
      if (xvLikeBtn && window.location.pathname.startsWith('/video.')) {
        const wasLiked = isXvideosLikeButtonActive(xvLikeBtn);
        const ctx = extractXvideosContext();
        handleXvideosLikeTransition(xvLikeBtn, wasLiked, ctx);
        return;
      }
      if (target.closest('#related-videos')) {
        scheduleRank(700);
      }
    }, true);
  }

  if (IS_YOUTUBE || IS_XVIDEOS) {
    let scrollExpandTimer = null;
    window.addEventListener('scroll', () => {
      if (!isActive() || autoScrollExpanded || discoveryDepth !== 1 || discoveryLoadingMore) return;
      const cont = lastRankedCollection?.container;
      if (!cont || !lastDiscoveryAnchor?.title) return;
      if (scrollExpandTimer) return;
      scrollExpandTimer = window.setTimeout(() => {
        scrollExpandTimer = null;
        if (!isActive() || autoScrollExpanded || discoveryDepth !== 1 || discoveryLoadingMore) return;
        const rect = lastRankedCollection?.container?.getBoundingClientRect();
        if (rect && rect.height > 200 && rect.bottom <= window.innerHeight * 1.45) {
          autoScrollExpanded = true;
          void loadMoreRecommendations();
        }
      }, 300);
    }, { passive: true });
  }

  if (IS_TIKTOK) {
    window.addEventListener('scroll', () => {
      const m = detectPageMode();
      if (isActive() && (m === 'feed' || m === 'tiktok-stream')) {
        scheduleRank(550);
      }
    }, { passive: true });
    document.addEventListener('click', (event) => {
      if (!isActive()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const likeBtn = target.closest(TIKTOK_LIKE_BTN_SEL);
      if (likeBtn) {
        const wasLiked = isTikTokLikeButtonActive(likeBtn);
        const ctx = extractTikTokContext(likeBtn);
        handleTikTokInterestTransition(likeBtn, wasLiked, ctx, 'like', isTikTokLikeButtonActive);
        return;
      }
      const repostBtn = target.closest(TIKTOK_REPOST_BTN_SEL);
      if (repostBtn) {
        const wasReposted = isTikTokRepostButtonActive(repostBtn);
        const ctx = extractTikTokContext(repostBtn);
        const isShareRepost = Boolean(repostBtn.matches('[data-e2e="share-repost"], [role="menuitem"]'));
        handleTikTokInterestTransition(repostBtn, wasReposted, ctx, 'repost', isTikTokRepostButtonActive, isShareRepost);
        return;
      }
      const clickedItem = target.closest('button, [role="menuitem"], [role="button"], li, div');
      const clickedText = cleanText(clickedItem?.textContent || '', 32);
      if (/^(?:repost|posting ulang|bagikan ulang)$/i.test(clickedText)) {
        const ctx = extractTikTokContext(clickedItem);
        handleTikTokInterestTransition(clickedItem, false, ctx, 'repost', isTikTokRepostButtonActive, true);
        return;
      }
      if (target.closest('[data-e2e="explore-category-chip"]')) {
        lastRankedSignature = '';
        scheduleRank(1100, true);
      }
    }, true);
    document.addEventListener('dblclick', (event) => {
      if (!isActive()) return;
      const target = event.target instanceof Element ? event.target : null;
      const scope = target?.closest('video, [data-e2e="browse-video"], [data-e2e="recommend-list-item-container"], article');
      if (!scope) return;
      const containerScope = scope.closest('[data-e2e="browse-video"], [data-e2e="recommend-list-item-container"], article, [role="dialog"]') || document;
      const likeBtn = containerScope.querySelector(TIKTOK_LIKE_BTN_SEL);
      if (!likeBtn) return;
      const wasLiked = isTikTokLikeButtonActive(likeBtn);
      const ctx = extractTikTokContext(likeBtn);
      handleTikTokInterestTransition(likeBtn, wasLiked, ctx, 'like', isTikTokLikeButtonActive);
    }, true);
    document.addEventListener('keydown', (event) => {
      if (!isActive() || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.key || '').toLowerCase() !== 'l') return;
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest('input, textarea, [contenteditable="true"]')) return;
      const scope = document.querySelector('[data-e2e="browse-video"], [role="dialog"]') || document;
      const likeBtn = scope.querySelector(TIKTOK_LIKE_BTN_SEL);
      if (!likeBtn) return;
      const wasLiked = isTikTokLikeButtonActive(likeBtn);
      const ctx = extractTikTokContext(likeBtn);
      handleTikTokInterestTransition(likeBtn, wasLiked, ctx, 'like', isTikTokLikeButtonActive);
    }, true);
    document.addEventListener('load', (event) => {
      if (!isActive() || isRanking || detectPageMode() !== 'feed') return;
      const img = event.target instanceof HTMLImageElement ? event.target : null;
      const cont = img?.closest('[data-zoz-rec-container="1"]');
      if (!cont) return;
      const card = img.parentElement?.closest('[data-zoz-rec-container="1"] > *');
      if (card && card.getAttribute('data-zoz-rec-ranked') !== '1') {
        scheduleRank(350);
      }
    }, true);
    window.setInterval(() => {
      const m = detectPageMode();
      if (document.hidden || !isActive() || isRanking || (m !== 'feed' && m !== 'tiktok-stream')) return;
      const cont = document.querySelector('[data-zoz-rec-container="1"]');
      if (!cont) return;
      const rankedLen = cont.querySelectorAll(':scope > [data-zoz-rec-ranked="1"]').length;
      if (rankedLen >= MAX_REC_CANDIDATES) return;
      const hasUnrankedCard = m === 'tiktok-stream'
        ? cont.querySelector('article:not([data-zoz-rec-ranked="1"]), [data-e2e="recommend-list-item-container"]:not([data-zoz-rec-ranked="1"])')
        : cont.querySelector(':scope > :not([data-zoz-rec-ranked="1"]):not(.zoz-rec-banner) a[href*="/video/"]');
      if (hasUnrankedCard) {
        scheduleRank(250);
      }
    }, 1800);
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.settings?.newValue) {
      const next = changes.settings.newValue;
      config = {
        enabled: Boolean(next.enabled),
        videoRecommender: next.videoRecommender !== false,
        whitelisted: Boolean(HOST && Array.isArray(next.whitelist) && next.whitelist.includes(HOST)),
      };
      updateDomStateAttr();
      if (isActive()) {
        scheduleRank(250, true);
      }
    } else if ((changes.watchHistoryByHost || changes.xvLikedByHost) && isActive()) {
      const m = detectPageMode();
      if (m === 'feed' || m === 'tiktok-stream') {
        lastRankedSignature = '';
        scheduleRank(200, true);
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
          videoRecommender: cfg.settings?.videoRecommender !== false,
          whitelisted: Boolean(cfg.whitelisted),
        };
      }
    } catch {
      // Keep default active config until storage sync
    }
    updateDomStateAttr();

    const triggerInitial = () => {
      if (!isActive()) return;
      const mode = detectPageMode();
      if (mode === 'feed' || ((IS_YOUTUBE || IS_XVIDEOS) && mode === 'watch') || ((mode === 'watch' || mode === 'tiktok-stream') && hasActivePlayback())) {
        scheduleRank(300);
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', triggerInitial, { once: true });
    } else {
      triggerInitial();
    }

    const observer = new MutationObserver((mutations) => {
      if (!isActive()) return;
      if (IS_TIKTOK && window.location.href !== activeUrl) {
        onUrlChange();
        return;
      }
      const mode = detectPageMode();
      if (!mode) return;
      if ((mode === 'watch' || mode === 'tiktok-stream') && !IS_YOUTUBE && !IS_XVIDEOS && !hasActivePlayback()) return;

      let relevant = false;
      for (const m of mutations) {
        if (m.type === 'childList') {
          const target = m.target instanceof Element ? m.target : null;
          if (target && !target.closest('.zoz-rec-banner, .zoz-rec-badge, .zoz-rec-discovery, .zoz-rec-yt-inline, .zoz-rec-xv-inline, .zoz-rec-xv-discovery-grid, #zoz-adshield-toast-host, ytd-comments, #comments, #chat, ytd-live-chat-frame, .html5-video-player, #movie_player, #masthead, ytd-masthead')) {
            for (const n of m.addedNodes) {
              if (n instanceof Element && !n.classList.contains('zoz-rec-banner') && !n.classList.contains('zoz-rec-badge') && !n.classList.contains('zoz-rec-discovery') && !n.classList.contains('zoz-rec-yt-inline') && !n.classList.contains('zoz-rec-xv-inline') && !n.classList.contains('zoz-rec-xv-discovery-grid')) {
                relevant = true;
                break;
              }
            }
          }
        }
        if (relevant) break;
      }
      if (relevant) scheduleRank(550);
    });

    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  void init();
})();
