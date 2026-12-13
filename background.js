const OFFSCREEN_PATH = 'offscreen/offscreen.html';
const STATIC_RULESET_ID = 'ad_network_rules';
const DYNAMIC_RULE_ID_START = 10000;
const DYNAMIC_RULE_ID_MAX = 14999;
const WHITELIST_RULE_ID_START = 20000;
const WHITELIST_RULE_ID_MAX = 24999;

const SUBRESOURCE_TYPES = [
  'script',
  'sub_frame',
  'image',
  'xmlhttprequest',
  'ping',
  'media',
  'other',
  'websocket',
];

const DEFAULT_SETTINGS = {
  enabled: true,
  blockRedirects: true,
  requireDoubleClickRedirect: true,
  blockDomAds: true,
  blockVideoAds: true,
  videoRecommender: true,
  autoFloatingVideo: true,
  premiumBrandTheme: true,
  blockNetworkAds: true,
  sensitivity: 'balanced',
  whitelist: [],
};

const DEFAULT_STATS = {
  redirectsBlocked: 0,
  domAdsBlocked: 0,
  videoAdsBlocked: 0,
  networkAdsBlocked: 0,
  aiAnalyzed: 0,
};

const FAST_AD_DOMAIN_RE = /(?:^|\.)(popads\.net|popcash\.net|propellerads\.com|propellerclick\.com|adsterra\.com|adsterratools\.com|exoclick\.com|exosrv\.com|juicyads\.com|hilltopads\.net|clickadu\.com|monetag\.com|onclickalgo\.com|onclkds\.com|pproops\.com|acscdn\.com|profitablegatecpm\.com|highperformanceformat\.com|effectivegatecpm\.com|doubleclick\.net|googlesyndication\.com|googleadservices\.com|adnxs\.com|taboola\.com|outbrain\.com|mgid\.com|revcontent\.com|criteo\.com|admaven\.com|ad-maven\.com|trafficjunky\.net|trafficfactory\.biz|trafficfactory\.com|tf-ams\.com|realsrv\.com|magsrv\.com|pemsrv\.com|tsyndicate\.com|trafficstars\.com|adtng\.com|jads\.co|xlirdr\.com|rmhfrtnd\.com|twinrdsrv\.com|twinrdengine\.com|bngpt\.com|bngprm\.com|opoxv\.com|dstmsz\.click|zline0\.com|mmcdn\.com|marzaent\.com|clickadilla\.com|adspyglass\.com|ero-advertising\.com|adxpansion\.com|exdynsrv\.com|betteradsystem\.com|wpadmngr\.com|asacdn\.com|mnaspm\.com|trackwilltrk\.com|awempire\.com|dditscdn\.com|strpst\.com|stripchat\.com|bongacams\.com|livejasmin\.com|camsoda\.com|chaturbate\.com|jerkmate\.com|xhamsterlive\.com|myfreecams\.com|flirt4free\.com|crakrevenue\.com|smartlink\.name|go2cloud\.org|voluumtrk\.com|richpush\.co|evadav\.com|galaksion\.com|a-ads\.com)$/i;

const FAST_AD_URL_RE = /(\/afu\.php|\/popunder|\/pop\.js|\/redirect\.php\?|\/click\?.*zoneid=|zoneid=\d+|idzone=\d+|popunder\d*\.js|\/venor\.php|pop_cohort=popmagic|\/v1\/d\.php\?z=|\/v1\/vast\.php|\/ad-provider\.js|\/api\/models\/vast\/|slotgacor|judionline|maxwin\d*|pragmatic.*slot|togel.*resmi|dana[-_]?kaget|rpc-php\.|clickout|live-cams|cams-widget)/i;

const TRUSTED_SAFE_DOMAIN_RE = /(?:^|\.)(google\.com|google\.co\.id|gstatic\.com|googleapis\.com|bing\.com|duckduckgo\.com|youtube\.com|youtu\.be|github\.com|githubusercontent\.com|gitlab\.com|wikipedia\.org|wikimedia\.org|microsoft\.com|live\.com|apple\.com|stackoverflow\.com|mozilla\.org|npmjs\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|reddit\.com|tiktok\.com|linkedin\.com|discord\.com|whatsapp\.com|telegram\.org|t\.me|openai\.com|chatgpt\.com|anthropic\.com|claude\.ai|gemini\.google\.com|notion\.so|figma\.com|canva\.com|spotify\.com|netflix\.com|shopee\.co\.id|tokopedia\.com|lazada\.co\.id|blibli\.com|bukalapak\.com|kompas\.com|detik\.com|cnnindonesia\.com|tempo\.co|midtrans\.com|xendit\.co|stripe\.com|paypal\.com|dana\.id|ovo\.id|bca\.co\.id|bankmandiri\.co\.id|bri\.co\.id|bni\.co\.id|go\.id|ac\.id|edu|gov)$/i;

let offscreenCreatePromise = null;
let storageWriteQueue = Promise.resolve();

function enqueueStorageWrite(task) {
  const run = async () => {
    try {
      await storageWriteQueue;
    } catch {
      // Ignore prior failed write
    }
    return await task();
  };
  const next = run();
  storageWriteQueue = next;
  return next;
}

function getHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function normalizeHistoryHost(rawHost) {
  const h = String(rawHost || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!h) return '';
  return h.replace(/^(?:www|m|mobile)\./, '');
}

function isLikeClusterHost(historyHost) {
  return (
    historyHost === 'tiktok.com' ||
    historyHost.endsWith('.tiktok.com') ||
    historyHost === 'youtube.com' ||
    historyHost.endsWith('.youtube.com') ||
    historyHost === 'youtu.be' ||
    historyHost.endsWith('.youtu.be')
  );
}

function isXvideosHost(historyHost) {
  return historyHost === 'xvideos.com' || historyHost.endsWith('.xvideos.com');
}

async function getHostLikesList(storageKey, historyHost, rawHost) {
  const stored = await chrome.storage.local.get({ [storageKey]: {} });
  const byHost = stored[storageKey] || {};
  const rawHistory = byHost[historyHost] || (rawHost ? byHost[rawHost] : undefined);
  return Array.isArray(rawHistory) ? rawHistory.filter((it) => it?.title) : [];
}

async function analyzeLikesImmediately(host, historyHost, likedEntries, currentVideo = null) {
  if (!Array.isArray(likedEntries) || likedEntries.length === 0) return [];
  try {
    const res = await sendToOffscreen('AI_ANALYZE_LIKES', {
      host,
      policyOverride: 'like_cluster',
      likedEntries,
      currentVideo,
    });
    const clusters = Array.isArray(res?.clusters) ? res.clusters : [];
    const state = await getState();
    await chrome.storage.local.set({
      stats: { ...state.stats, aiAnalyzed: state.stats.aiAnalyzed + 1 },
    });
    if (clusters.length > 0 && historyHost && isLikeClusterHost(historyHost)) {
      await enqueueStorageWrite(async () => {
        const session = await getSessionData();
        const nextClusters = { ...(session.lastClustersByHost || {}), [historyHost]: clusters };
        await chrome.storage.session.set({ lastClustersByHost: nextClusters });
      });
    }
    return clusters;
  } catch {
    return [];
  }
}

async function recordWatchHistoryEntry(historyHost, rawHost, pageUrl, currentVideo, storageKey = 'watchHistoryByHost', signalType = 'like') {
  if (!historyHost || !currentVideo?.title) return [];
  const normCurrentTitle = String(currentVideo.title || '').trim().toLowerCase();
  return await enqueueStorageWrite(async () => {
    const stored = await chrome.storage.local.get({ [storageKey]: {} });
    const byHost = { ...(stored[storageKey] || {}) };
    const rawHistory = byHost[historyHost] || (rawHost ? byHost[rawHost] : undefined);
    const existingList = Array.isArray(rawHistory) ? rawHistory : [];
    const prior = existingList
      .filter((item) => {
        if (!item?.title) return false;
        const sameTitle = item.title.trim().toLowerCase() === normCurrentTitle;
        const sameUrl = item.url && pageUrl && item.url === pageUrl;
        return !sameTitle && !sameUrl;
      })
      .slice(0, 4);

    const nextEntry = {
      title: String(currentVideo.title || '').slice(0, 180),
      channel: String(currentVideo.channel || '').slice(0, 80),
      hashtags: Array.isArray(currentVideo.hashtags) ? currentVideo.hashtags.slice(0, 8) : [],
      tags: Array.isArray(currentVideo.tags) ? currentVideo.tags.slice(0, 14) : [],
      url: String(pageUrl || '').slice(0, 180),
      signalType: signalType === 'repost' ? 'repost' : 'like',
      ts: Date.now(),
    };
    const deduped = [nextEntry, ...existingList.filter((item) => {
      const t = String(item?.title || '').trim().toLowerCase();
      return t && t !== normCurrentTitle && item?.url !== nextEntry.url;
    })].slice(0, 40);

    byHost[historyHost] = deduped;
    if (rawHost && rawHost !== historyHost && byHost[rawHost]) {
      delete byHost[rawHost];
    }
    const hostKeys = Object.keys(byHost);
    if (hostKeys.length > 12) {
      hostKeys.sort((a, b) => ((byHost[b]?.[0]?.ts || 0) - (byHost[a]?.[0]?.ts || 0)));
      for (const staleKey of hostKeys.slice(12)) {
        delete byHost[staleKey];
      }
    }
    await chrome.storage.local.set({ [storageKey]: byHost });
    return deduped;
  });
}

async function removeWatchHistoryEntry(historyHost, rawHost, pageUrl, currentVideo, storageKey = 'watchHistoryByHost') {
  if (!historyHost) return { removed: false, remaining: [] };
  const normCurrentTitle = String(currentVideo?.title || '').trim().toLowerCase();
  const cleanPageUrl = String(pageUrl || '').split(/[?#]/)[0];
  const pageVidMatch = cleanPageUrl.match(/\/(?:video\/(\d+)|video\.([a-z0-9]+))/i);
  const pageVidId = pageVidMatch ? (pageVidMatch[1] || pageVidMatch[2] || '') : '';
  return await enqueueStorageWrite(async () => {
    const stored = await chrome.storage.local.get({ [storageKey]: {} });
    const byHost = { ...(stored[storageKey] || {}) };
    const rawHistory = byHost[historyHost] || (rawHost ? byHost[rawHost] : undefined);
    const existingList = Array.isArray(rawHistory) ? rawHistory : [];
    const filtered = existingList.filter((item) => {
      if (!item) return false;
      const itemTitle = String(item.title || '').trim().toLowerCase();
      const itemUrl = String(item.url || '').split(/[?#]/)[0];
      const sameTitle = Boolean(normCurrentTitle && itemTitle === normCurrentTitle);
      const sameUrl = Boolean(cleanPageUrl && itemUrl && itemUrl === cleanPageUrl);
      const itemVidMatch = itemUrl.match(/\/(?:video\/(\d+)|video\.([a-z0-9]+))/i);
      const itemVidId = itemVidMatch ? (itemVidMatch[1] || itemVidMatch[2] || '') : '';
      const sameVidId = Boolean(pageVidId && itemVidId && itemVidId === pageVidId);
      return !(sameTitle || sameUrl || sameVidId);
    });
    if (filtered.length > 0) {
      byHost[historyHost] = filtered;
    } else {
      delete byHost[historyHost];
    }
    if (rawHost && rawHost !== historyHost && byHost[rawHost]) {
      delete byHost[rawHost];
    }
    await chrome.storage.local.set({ [storageKey]: byHost });
    return { removed: filtered.length !== existingList.length, remaining: filtered };
  });
}

function isFastAdUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const host = getHostname(url);
  if (host && FAST_AD_DOMAIN_RE.test(host)) return true;
  return FAST_AD_URL_RE.test(url);
}

async function getState() {
  const stored = await chrome.storage.local.get({
    settings: DEFAULT_SETTINGS,
    stats: DEFAULT_STATS,
    logs: [],
  });
  return {
    settings: { ...DEFAULT_SETTINGS, ...(stored.settings || {}) },
    stats: { ...DEFAULT_STATS, ...(stored.stats || {}) },
    logs: Array.isArray(stored.logs) ? stored.logs : [],
  };
}

async function getSessionData() {
  const data = await chrome.storage.session.get({
    aiAdDomains: [],
    aiAdUrls: [],
    allowOnceUrls: [],
    verdictCache: {},
    tabCounts: {},
    dynamicRuleDomains: {},
    lastClustersByHost: {},
    lastBranchesByHost: {},
    lastTrailStatsByHost: {},
  });
  return data;
}

async function ensureOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  if (contexts.length > 0) return;

  if (offscreenCreatePromise) {
    await offscreenCreatePromise;
    return;
  }

  offscreenCreatePromise = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_PATH,
        reasons: ['WORKERS'],
        justification: 'Menjalankan model embedding lokal zoz_e5_small via ONNX Runtime WASM untuk mendeteksi iklan dan redirect berbahaya.',
      });
    } finally {
      offscreenCreatePromise = null;
    }
  })();

  await offscreenCreatePromise;
}

async function sendToOffscreen(type, payload = {}) {
  await ensureOffscreenDocument();
  let lastErr;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return await chrome.runtime.sendMessage({
        target: 'offscreen',
        type,
        ...payload,
      });
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      if (attempt < 7 && (msg.includes('Receiving end does not exist') || msg.includes('port closed'))) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function syncStaticRuleset(settings) {
  const shouldEnable = Boolean(settings.enabled && settings.blockNetworkAds);
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: shouldEnable ? [STATIC_RULESET_ID] : [],
      disableRulesetIds: shouldEnable ? [] : [STATIC_RULESET_ID],
    });
  } catch (err) {
    console.warn('[ZOZ AdShield E5] Failed updating ruleset:', err);
  }
}

async function syncWhitelistSessionRules(whitelist) {
  const existingRules = await chrome.declarativeNetRequest.getSessionRules();
  const removeRuleIds = existingRules
    .filter((r) => r.id >= WHITELIST_RULE_ID_START && r.id <= WHITELIST_RULE_ID_MAX)
    .map((r) => r.id);

  const addRules = (whitelist || []).slice(0, 500).map((domain, idx) => ({
    id: WHITELIST_RULE_ID_START + idx,
    priority: 100,
    action: { type: 'allow' },
    condition: {
      initiatorDomains: [domain],
      resourceTypes: SUBRESOURCE_TYPES,
    },
  }));

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds,
    addRules,
  });
}

async function addDynamicAdDomainRule(domain) {
  if (!domain || domain.length < 4) return;
  return enqueueStorageWrite(async () => {
    const session = await getSessionData();
    const map = { ...(session.dynamicRuleDomains || {}) };
    if (map[domain]) return;

    const usedIds = new Set(Object.values(map));
    let nextId = DYNAMIC_RULE_ID_START;
    while (usedIds.has(nextId) && nextId <= DYNAMIC_RULE_ID_MAX) {
      nextId++;
    }
    if (nextId > DYNAMIC_RULE_ID_MAX) return;

    map[domain] = nextId;
    await chrome.storage.session.set({ dynamicRuleDomains: map });

    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        addRules: [
          {
            id: nextId,
            priority: 2,
            action: { type: 'block' },
            condition: {
              urlFilter: `||${domain}`,
              resourceTypes: SUBRESOURCE_TYPES,
            },
          },
        ],
        removeRuleIds: [],
      });
      const state = await getState();
      const stats = { ...state.stats };
      stats.networkAdsBlocked += 1;
      await chrome.storage.local.set({ stats });
    } catch (err) {
      console.warn('[ZOZ AdShield E5] Failed adding dynamic DNR rule:', err);
    }
  });
}

async function recordBlockedEvent({ kind, url, domain, reason, category, sourceHost, tabId }) {
  return enqueueStorageWrite(async () => {
    const state = await getState();
    const stats = { ...state.stats };
    if (kind === 'redirect') stats.redirectsBlocked += 1;
    else if (kind === 'dom') stats.domAdsBlocked += 1;
    else if (kind === 'video') stats.videoAdsBlocked += 1;
    else if (kind === 'network') stats.networkAdsBlocked += 1;

    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: Date.now(),
      kind,
      domain: domain || getHostname(url) || 'unknown',
      url: String(url || '').slice(0, 180),
      reason: reason || 'Diblokir',
      category: category || kind,
      sourceHost: sourceHost || '',
    };

    const logs = [entry, ...state.logs].slice(0, 100);
    await chrome.storage.local.set({ stats, logs });

    if (typeof tabId === 'number' && tabId >= 0) {
      const session = await getSessionData();
      const tabCounts = { ...(session.tabCounts || {}) };
      const nextCount = (tabCounts[tabId] || 0) + 1;
      tabCounts[tabId] = nextCount;
      await chrome.storage.session.set({ tabCounts });
      try {
        await chrome.action.setBadgeText({
          tabId,
          text: nextCount > 99 ? '99+' : String(nextCount),
        });
        await chrome.action.setBadgeBackgroundColor({
          tabId,
          color: '#10b981',
        });
      } catch {
        // Tab may already be closed
      }
    }
  });
}

async function classifyWithE5(items, sensitivity) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const session = await getSessionData();
  const verdictCache = { ...(session.verdictCache || {}) };
  const aiAdDomains = new Set(session.aiAdDomains || []);
  const aiAdUrls = new Set(session.aiAdUrls || []);

  const toQuery = [];
  const resolved = new Map();

  for (const item of items) {
    const key = `${sensitivity}|${item.kind}|${item.url || ''}|${(item.text || '').slice(0, 120)}`;
    if (verdictCache[key]) {
      resolved.set(item.id, { ...verdictCache[key], id: item.id, cached: true });
    } else {
      toQuery.push({ item, key });
    }
  }

  if (toQuery.length > 0) {
    const res = await sendToOffscreen('AI_CLASSIFY_BATCH', {
      items: toQuery.map((q) => q.item),
      sensitivity,
    });

    if (res?.ok && Array.isArray(res.results)) {
      const domainsToRule = [];
      await enqueueStorageWrite(async () => {
        const state = await getState();
        const stats = { ...state.stats };
        stats.aiAnalyzed += res.results.length;
        await chrome.storage.local.set({ stats });

        const freshSession = await getSessionData();
        const freshCache = { ...(freshSession.verdictCache || {}) };
        const freshDomains = new Set(freshSession.aiAdDomains || []);
        const freshUrls = new Set(freshSession.aiAdUrls || []);

        for (let i = 0; i < res.results.length; i++) {
          const verdict = res.results[i];
          const { item, key } = toQuery[i];
          freshCache[key] = verdict;
          resolved.set(item.id, verdict);

          if (verdict.isAd && item.url) {
            const host = getHostname(item.url);
            if (host && !TRUSTED_SAFE_DOMAIN_RE.test(host) && verdict.margin >= 0.06) {
              freshUrls.add(item.url);
              freshDomains.add(host);
              domainsToRule.push(host);
            }
          }
        }

        const trimmedKeys = Object.keys(freshCache);
        if (trimmedKeys.length > 1000) {
          for (const k of trimmedKeys.slice(0, trimmedKeys.length - 1000)) {
            delete freshCache[k];
          }
        }

        await chrome.storage.session.set({
          verdictCache: freshCache,
          aiAdDomains: Array.from(freshDomains).slice(-500),
          aiAdUrls: Array.from(freshUrls).slice(-500),
        });
      });

      for (const host of new Set(domainsToRule)) {
        await addDynamicAdDomainRule(host);
      }
    }
  }

  return items.map((item) => resolved.get(item.id) || {
    id: item.id,
    isAd: false,
    adScore: 0,
    safeScore: 0,
    margin: 0,
    category: 'unknown',
  });
}

async function handlePotentialAdTab(tabId, targetUrl, openerTabId) {
  if (!targetUrl || targetUrl === 'about:blank' || !targetUrl.startsWith('http')) return;
  if (typeof openerTabId !== 'number' || openerTabId < 0) return;

  const state = await getState();
  if (!state.settings.enabled || !state.settings.blockRedirects) return;

  let openerTab;
  try {
    openerTab = await chrome.tabs.get(openerTabId);
  } catch {
    return;
  }

  const openerHost = getHostname(openerTab?.url || '');
  const targetHost = getHostname(targetUrl);
  if (!targetHost || targetHost === openerHost) return;
  if (openerHost && state.settings.whitelist.includes(openerHost)) return;
  if (TRUSTED_SAFE_DOMAIN_RE.test(targetHost)) return;
  if (openerHost && TRUSTED_SAFE_DOMAIN_RE.test(openerHost) && !isFastAdUrl(targetUrl)) return;

  const wasAllowedOnce = await enqueueStorageWrite(async () => {
    const fresh = await getSessionData();
    const list = fresh.allowOnceUrls || [];
    if (!list.includes(targetUrl)) return false;
    await chrome.storage.session.set({
      allowOnceUrls: list.filter((u) => u !== targetUrl),
    });
    return true;
  });
  if (wasAllowedOnce) return;

  const session = await getSessionData();

  const knownDomains = new Set(session.aiAdDomains || []);
  const knownUrls = new Set(session.aiAdUrls || []);

  let shouldBlock = isFastAdUrl(targetUrl) || knownDomains.has(targetHost) || knownUrls.has(targetUrl);
  let category = 'redirect';
  let reason = 'Popunder / tab redirect iklan otomatis';

  if (!shouldBlock) {
    try {
      const [verdict] = await classifyWithE5(
        [{ id: 'tab-nav', kind: 'url', url: targetUrl, text: '' }],
        state.settings.sensitivity
      );
      if (verdict?.isAd && verdict.margin >= 0.06) {
        shouldBlock = true;
        category = verdict.category || 'redirect';
        reason = `AI E5 mendeteksi redirect iklan (${category}, margin ${verdict.margin})`;
      }
    } catch {
      // Offscreen still warming up; fast-path already checked
    }
  }

  if (!shouldBlock) return;

  try {
    await chrome.tabs.remove(tabId);
  } catch {
    return;
  }

  try {
    await chrome.tabs.update(openerTabId, { active: true });
  } catch {
    // Ignore if opener closed
  }

  await recordBlockedEvent({
    kind: 'redirect',
    url: targetUrl,
    domain: targetHost,
    reason,
    category,
    sourceHost: openerHost,
    tabId: openerTabId,
  });

  try {
    await chrome.tabs.sendMessage(openerTabId, {
      type: 'SHOW_BLOCKED_TOAST',
      url: targetUrl,
      domain: targetHost,
      reason,
    });
  } catch {
    // Content script may not be ready
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(null);
  const next = {
    settings: { ...DEFAULT_SETTINGS, ...(existing.settings || {}) },
    stats: { ...DEFAULT_STATS, ...(existing.stats || {}) },
    logs: Array.isArray(existing.logs) ? existing.logs : [],
  };
  await chrome.storage.local.set(next);
  await syncStaticRuleset(next.settings);
  await syncWhitelistSessionRules(next.settings.whitelist);
  await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
  try {
    await sendToOffscreen('AI_WARMUP');
  } catch (err) {
    console.warn('[ZOZ AdShield E5] Initial warmup deferred:', err);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  await syncStaticRuleset(state.settings);
  await syncWhitelistSessionRules(state.settings.whitelist);
  try {
    await sendToOffscreen('AI_WARMUP');
  } catch (err) {
    console.warn('[ZOZ AdShield E5] Startup warmup deferred:', err);
  }
});

chrome.webNavigation.onCreatedNavigationTarget.addListener(async (details) => {
  await handlePotentialAdTab(details.tabId, details.url, details.sourceTabId);
});

chrome.tabs.onCreated.addListener(async (tab) => {
  const targetUrl = tab.pendingUrl || tab.url || '';
  if (targetUrl && typeof tab.openerTabId === 'number') {
    await handlePotentialAdTab(tab.id, targetUrl, tab.openerTabId);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    await enqueueStorageWrite(async () => {
      const session = await getSessionData();
      const tabCounts = { ...(session.tabCounts || {}) };
      if (tabId in tabCounts) {
        delete tabCounts[tabId];
        await chrome.storage.session.set({ tabCounts });
      }
    });
    try {
      await chrome.action.setBadgeText({ tabId, text: '' });
    } catch {
      // Ignore closed tab
    }
  }
  if (changeInfo.url && typeof tab.openerTabId === 'number') {
    await handlePotentialAdTab(tabId, changeInfo.url, tab.openerTabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await enqueueStorageWrite(async () => {
    const session = await getSessionData();
    const tabCounts = { ...(session.tabCounts || {}) };
    if (tabId in tabCounts) {
      delete tabCounts[tabId];
      await chrome.storage.session.set({ tabCounts });
    }
  });
});

// Auto Floating Picture-in-Picture coordination (tab switch, minimize, window blur, Alt+P)
const activeTabByWindow = new Map();
let lastFocusedWindowId = null;

async function sendTabMessageSafe(tabId, payload) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    await chrome.tabs.sendMessage(tabId, payload);
  } catch {
    // Tab has no content script (e.g. chrome://) or already closed
  }
}

async function seedActiveTabsMap() {
  try {
    const activeTabs = await chrome.tabs.query({ active: true });
    for (const t of activeTabs) {
      if (typeof t.windowId === 'number' && typeof t.id === 'number') {
        activeTabByWindow.set(t.windowId, t.id);
      }
    }
    const win = await chrome.windows.getLastFocused();
    if (typeof win?.id === 'number') lastFocusedWindowId = win.id;
  } catch {
    // Ignore startup query edge errors
  }
}
void seedActiveTabsMap();

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  const prevTabId = activeTabByWindow.get(activeInfo.windowId);
  activeTabByWindow.set(activeInfo.windowId, activeInfo.tabId);
  const state = await getState();
  if (!state.settings.enabled || !state.settings.autoFloatingVideo) return;

  if (typeof prevTabId === 'number' && prevTabId !== activeInfo.tabId) {
    void sendTabMessageSafe(prevTabId, { type: 'ZOZ_AUTO_PIP_LEAVE', reason: 'tab_switch' });
  }
  void sendTabMessageSafe(activeInfo.tabId, { type: 'ZOZ_AUTO_PIP_RETURN', reason: 'tab_return' });
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  const state = await getState();
  if (!state.settings.enabled || !state.settings.autoFloatingVideo) return;

  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    let targetTabId = typeof lastFocusedWindowId === 'number' ? activeTabByWindow.get(lastFocusedWindowId) : undefined;
    if (typeof targetTabId !== 'number') {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
      targetTabId = activeTab?.id;
    }
    if (typeof targetTabId === 'number') {
      void sendTabMessageSafe(targetTabId, { type: 'ZOZ_AUTO_PIP_LEAVE', reason: 'window_blur' });
    }
    return;
  }

  if (typeof lastFocusedWindowId === 'number' && lastFocusedWindowId !== windowId) {
    const prevTabId = activeTabByWindow.get(lastFocusedWindowId);
    if (typeof prevTabId === 'number') {
      void sendTabMessageSafe(prevTabId, { type: 'ZOZ_AUTO_PIP_LEAVE', reason: 'window_switch' });
    }
  }
  lastFocusedWindowId = windowId;

  try {
    const win = await chrome.windows.get(windowId, { populate: true });
    const activeTab = win?.tabs?.find((t) => t.active);
    if (activeTab?.id) {
      activeTabByWindow.set(windowId, activeTab.id);
      if (win.state === 'minimized') {
        void sendTabMessageSafe(activeTab.id, { type: 'ZOZ_AUTO_PIP_LEAVE', reason: 'window_minimized' });
      } else {
        void sendTabMessageSafe(activeTab.id, { type: 'ZOZ_AUTO_PIP_RETURN', reason: 'window_focus' });
      }
    }
  } catch {
    // Ignore transient window lookup errors
  }
});

if (chrome.windows.onBoundsChanged) {
  chrome.windows.onBoundsChanged.addListener(async (win) => {
    if (win?.state !== 'minimized' || typeof win.id !== 'number') return;
    const state = await getState();
    if (!state.settings.enabled || !state.settings.autoFloatingVideo) return;
    const tabId = activeTabByWindow.get(win.id);
    if (typeof tabId === 'number') {
      void sendTabMessageSafe(tabId, { type: 'ZOZ_AUTO_PIP_LEAVE', reason: 'window_minimized' });
    }
  });
}

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== 'toggle-floating-pip') return;
    const state = await getState();
    if (!state.settings.enabled || !state.settings.autoFloatingVideo) return;
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    if (activeTab?.id) {
      void sendTabMessageSafe(activeTab.id, { type: 'ZOZ_PIP_TOGGLE_MANUAL' });
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === 'offscreen') {
    return undefined;
  }

  (async () => {
    try {
      if (message.type === 'GET_PAGE_CONFIG') {
        const state = await getState();
        const session = await getSessionData();
        const host = getHostname(message.url || sender?.tab?.url || '');
        const whitelisted = Boolean(host && state.settings.whitelist.includes(host));
        sendResponse({
          ok: true,
          settings: state.settings,
          whitelisted,
          aiAdDomains: session.aiAdDomains || [],
          aiAdUrls: session.aiAdUrls || [],
        });
        return;
      }

      if (message.type === 'CLASSIFY_ITEMS') {
        const state = await getState();
        const results = await classifyWithE5(message.items || [], state.settings.sensitivity);
        sendResponse({ ok: true, results });
        return;
      }

      if (message.type === 'REPORT_BLOCKED') {
        await recordBlockedEvent({
          kind: message.kind || 'redirect',
          url: message.url || '',
          domain: message.domain || '',
          reason: message.reason || 'Diblokir oleh ZOZ AdShield E5',
          category: message.category || 'redirect',
          sourceHost: message.sourceHost || getHostname(sender?.tab?.url || ''),
          tabId: sender?.tab?.id,
        });
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'GET_POPUP_STATE') {
        const state = await getState();
        const session = await getSessionData();
        const historyData = await chrome.storage.local.get({ watchHistoryByHost: {} });
        const byHost = historyData.watchHistoryByHost || {};
        const ytCount =
          (Array.isArray(byHost['youtube.com']) ? byHost['youtube.com'].length : 0) +
          (Array.isArray(byHost['youtu.be']) ? byHost['youtu.be'].length : 0);
        const ttCount = Array.isArray(byHost['tiktok.com']) ? byHost['tiktok.com'].length : 0;
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const activeHost = getHostname(activeTab?.url || '');
        let aiStatus = { ready: false, loading: true, error: null, prototypeCount: 0 };
        try {
          aiStatus = await sendToOffscreen('AI_STATUS');
        } catch (err) {
          aiStatus = { ready: false, loading: false, error: String(err?.message || err), prototypeCount: 0 };
        }
        const filterLikeMap = (rawMap) => {
          const out = {};
          for (const [k, v] of Object.entries(rawMap || {})) {
            if (isLikeClusterHost(k) && v && (Array.isArray(v) ? v.length > 0 : typeof v === 'object')) {
              out[k] = v;
            }
          }
          return out;
        };
        sendResponse({
          ok: true,
          ...state,
          activeHost,
          isWhitelisted: Boolean(activeHost && state.settings.whitelist.includes(activeHost)),
          likeCounts: { tiktok: ttCount, youtube: ytCount },
          activeClusters: filterLikeMap(session.lastClustersByHost),
          activeBranches: filterLikeMap(session.lastBranchesByHost),
          activeTrailStats: filterLikeMap(session.lastTrailStatsByHost),
          aiStatus,
        });
        return;
      }

      if (message.type === 'UPDATE_SETTINGS') {
        const state = await getState();
        const nextSettings = { ...state.settings, ...(message.patch || {}) };
        await chrome.storage.local.set({ settings: nextSettings });
        await syncStaticRuleset(nextSettings);
        sendResponse({ ok: true, settings: nextSettings });
        return;
      }

      if (message.type === 'TOGGLE_WHITELIST') {
        const host = String(message.host || '').toLowerCase();
        if (!host) {
          sendResponse({ ok: false, error: 'Host kosong' });
          return;
        }
        const state = await getState();
        const list = new Set(state.settings.whitelist || []);
        let isWhitelisted;
        if (list.has(host)) {
          list.delete(host);
          isWhitelisted = false;
        } else {
          list.add(host);
          isWhitelisted = true;
        }
        const nextSettings = { ...state.settings, whitelist: Array.from(list) };
        await chrome.storage.local.set({ settings: nextSettings });
        await syncWhitelistSessionRules(nextSettings.whitelist);
        sendResponse({ ok: true, isWhitelisted, settings: nextSettings });
        return;
      }

      if (message.type === 'CLEAR_LOGS') {
        await chrome.storage.local.set({ logs: [] });
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'ALLOW_ONCE_URL') {
        const allowUrl = String(message.url || '');
        if (allowUrl) {
          await enqueueStorageWrite(async () => {
            const session = await getSessionData();
            const nextAllow = Array.from(new Set([...(session.allowOnceUrls || []), allowUrl])).slice(-50);
            await chrome.storage.session.set({ allowOnceUrls: nextAllow });
          });
        }
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'CLEAR_REC_HISTORY') {
        await enqueueStorageWrite(async () => {
          await chrome.storage.local.set({ watchHistoryByHost: {}, xvLikedByHost: {} });
          await chrome.storage.session.set({ lastClustersByHost: {}, lastBranchesByHost: {}, lastTrailStatsByHost: {} });
        });
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'CLEAR_XV_LIKES') {
        await enqueueStorageWrite(async () => {
          await chrome.storage.local.set({ xvLikedByHost: {} });
        });
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'RECORD_VIDEO_WATCH' || message.type === 'RECORD_VIDEO_LIKE') {
        const state = await getState();
        const pageUrl = String(message.url || sender?.tab?.url || '');
        const host = getHostname(pageUrl);
        if (!state.settings.enabled || !state.settings.videoRecommender || (host && state.settings.whitelist.includes(host))) {
          sendResponse({ ok: true, disabled: true, recorded: false });
          return;
        }
        const historyHost = normalizeHistoryHost(host);
        const isPublicLikeHost = Boolean(historyHost && isLikeClusterHost(historyHost));
        const isXv = Boolean(historyHost && isXvideosHost(historyHost));
        if (!isPublicLikeHost && !isXv) {
          sendResponse({ ok: true, recorded: false });
          return;
        }
        const currentVideo = message.currentVideo;
        if (!currentVideo?.title) {
          sendResponse({ ok: true, recorded: false });
          return;
        }
        const storageKey = isXv ? 'xvLikedByHost' : 'watchHistoryByHost';
        const signalType = message.signalType || currentVideo.signalType || 'like';
        const updatedList = await recordWatchHistoryEntry(historyHost, host, pageUrl, currentVideo, storageKey, signalType);
        const clusters = await analyzeLikesImmediately(host, historyHost, updatedList, currentVideo);
        sendResponse({ ok: true, recorded: true, signalType, clusters, count: updatedList.length });
        return;
      }

      if (message.type === 'UNRECORD_VIDEO_WATCH' || message.type === 'UNRECORD_VIDEO_LIKE') {
        const state = await getState();
        const pageUrl = String(message.url || sender?.tab?.url || '');
        const host = getHostname(pageUrl);
        if (!state.settings.enabled || !state.settings.videoRecommender || (host && state.settings.whitelist.includes(host))) {
          sendResponse({ ok: true, disabled: true, removed: false });
          return;
        }
        const historyHost = normalizeHistoryHost(host);
        if (!historyHost) {
          sendResponse({ ok: true, removed: false });
          return;
        }
        const storageKey = isXvideosHost(historyHost) ? 'xvLikedByHost' : 'watchHistoryByHost';
        const { removed, remaining } = await removeWatchHistoryEntry(historyHost, host, pageUrl, message.currentVideo, storageKey);
        if (remaining.length > 0) {
          await analyzeLikesImmediately(host, historyHost, remaining, null);
        } else if (isLikeClusterHost(historyHost)) {
          await enqueueStorageWrite(async () => {
            const session = await getSessionData();
            const nextClusters = { ...(session.lastClustersByHost || {}) };
            const nextBranches = { ...(session.lastBranchesByHost || {}) };
            const nextTrails = { ...(session.lastTrailStatsByHost || {}) };
            delete nextClusters[historyHost];
            delete nextBranches[historyHost];
            delete nextTrails[historyHost];
            await chrome.storage.session.set({
              lastClustersByHost: nextClusters,
              lastBranchesByHost: nextBranches,
              lastTrailStatsByHost: nextTrails,
            });
          });
        }
        sendResponse({ ok: true, removed });
        return;
      }

      if (message.type === 'RANK_VIDEO_RECOMMENDATIONS') {
        const state = await getState();
        const pageUrl = String(message.url || sender?.tab?.url || '');
        const host = getHostname(pageUrl);
        if (!state.settings.enabled || !state.settings.videoRecommender || (host && state.settings.whitelist.includes(host))) {
          sendResponse({ ok: true, disabled: true, results: [] });
          return;
        }

        const mode = message.mode === 'feed' ? 'feed' : 'watch';
        const allowEmptyCandidates = Boolean(message.allowEmptyCandidates && mode === 'feed');
        const historyHost = normalizeHistoryHost(host);
        const candidates = Array.isArray(message.candidates) ? message.candidates : [];
        if (candidates.length === 0 && !allowEmptyCandidates) {
          sendResponse({ ok: true, results: [] });
          return;
        }

        const isTikTokHost = historyHost === 'tiktok.com' || historyHost.endsWith('.tiktok.com');
        const isYtFeed = isLikeClusterHost(historyHost) && !isTikTokHost && mode === 'feed';
        const isXvFeed = isXvideosHost(historyHost) && mode === 'feed';

        if (isTikTokHost || isYtFeed || isXvFeed) {
          const storageKey = isXvFeed ? 'xvLikedByHost' : 'watchHistoryByHost';
          const likedList = await getHostLikesList(storageKey, historyHost, host);

          if (mode === 'feed' && likedList.length === 0) {
            sendResponse({
              ok: true,
              policy: isXvFeed ? 'current_watch_only' : 'like_cluster',
              clusters: [],
              results: [],
              emptyHistory: true,
            });
            return;
          }

          const currentVideo = message.currentVideo || null;
          if (likedList.length === 0 && !currentVideo?.title) {
            sendResponse({ ok: true, policy: 'like_cluster', clusters: [], results: [] });
            return;
          }

          const res = await sendToOffscreen('AI_RANK_VIDEOS', {
            host,
            mode,
            policyOverride: 'like_cluster',
            allowEmptyCandidates,
            currentVideo,
            likedEntries: likedList,
            candidates,
          });
          const clusters = Array.isArray(res?.clusters) ? res.clusters : [];
          const branches = Array.isArray(res?.branches) ? res.branches : [];
          const trailStats = res?.trailStats || null;

          // Strictly exclude XVideos from Popup/global session state for privacy
          if (!isXvFeed && (clusters.length > 0 || branches.length > 0 || trailStats) && historyHost && isLikeClusterHost(historyHost)) {
            await enqueueStorageWrite(async () => {
              const session = await getSessionData();
              const nextClusters = clusters.length > 0
                ? { ...(session.lastClustersByHost || {}), [historyHost]: clusters }
                : (session.lastClustersByHost || {});
              const nextBranches = branches.length > 0
                ? { ...(session.lastBranchesByHost || {}), [historyHost]: branches }
                : (session.lastBranchesByHost || {});
              const nextTrails = trailStats
                ? { ...(session.lastTrailStatsByHost || {}), [historyHost]: trailStats }
                : (session.lastTrailStatsByHost || {});
              await chrome.storage.session.set({
                lastClustersByHost: nextClusters,
                lastBranchesByHost: nextBranches,
                lastTrailStatsByHost: nextTrails,
              });
            });
          }

          const anchorVideo = likedList[0] || currentVideo;
          sendResponse({
            ok: Boolean(res?.ok),
            policy: res?.policy || 'like_cluster',
            clusters,
            branches,
            parallelBranches: res?.parallelBranches || 5,
            parallelTimingMs: res?.parallelTimingMs || 0,
            trailStats,
            results: res?.results || [],
            anchorTitle: anchorVideo?.title || '',
            anchorVideo: anchorVideo
              ? {
                  title: anchorVideo.title || '',
                  channel: anchorVideo.channel || '',
                  hashtags: Array.isArray(anchorVideo.hashtags) ? anchorVideo.hashtags : [],
                  tags: Array.isArray(anchorVideo.tags) ? anchorVideo.tags : [],
                }
              : null,
            likedUrls: likedList.map((item) => item?.url || '').filter(Boolean),
            likedTitles: likedList.map((item) => item?.title || '').filter(Boolean),
            historyCount: likedList.length,
            error: res?.error,
          });
          return;
        }

        // YouTube /watch, XVideos /video.*, or other video watch pages: 100% focused on currently watched video
        const currentVideo = message.currentVideo;
        if (!currentVideo?.title) {
          sendResponse({ ok: true, policy: 'current_watch_only', clusters: [], branches: [], results: [], parallelBranches: 5, trailStats: null });
          return;
        }

        const res = await sendToOffscreen('AI_RANK_VIDEOS', {
          host,
          mode: 'watch',
          policyOverride: 'current_watch_only',
          currentVideo,
          likedEntries: [],
          candidates,
        });
        const clusters = Array.isArray(res?.clusters) ? res.clusters : [];
        const branches = Array.isArray(res?.branches) ? res.branches : [];
        sendResponse({
          ok: Boolean(res?.ok),
          policy: res?.policy || 'current_watch_only',
          clusters,
          branches,
          parallelBranches: res?.parallelBranches || 5,
          parallelTimingMs: res?.parallelTimingMs || 0,
          trailStats: res?.trailStats || null,
          results: res?.results || [],
          anchorTitle: currentVideo.title,
          error: res?.error,
        });
        return;
      }

      if (message.type === 'TEST_TEXT_E5') {
        const state = await getState();
        const text = String(message.text || '').trim();
        const isUrlLike = /^https?:\/\//i.test(text);
        const [verdict] = await classifyWithE5(
          [
            {
              id: 'manual-test',
              kind: isUrlLike ? 'url' : 'dom',
              url: isUrlLike ? text : '',
              text,
            },
          ],
          state.settings.sensitivity
        );
        sendResponse({ ok: true, verdict });
        return;
      }

      sendResponse({ ok: false, error: 'Tipe pesan tidak dikenal' });
    } catch (err) {
      sendResponse({ ok: false, error: String(err?.message || err) });
    }
  })();

  return true;
});
