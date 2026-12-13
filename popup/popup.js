const els = {
  enabled: document.getElementById('toggle-enabled'),
  redirects: document.getElementById('toggle-redirects'),
  doubleClick: document.getElementById('toggle-double-click'),
  dom: document.getElementById('toggle-dom'),
  videoAds: document.getElementById('toggle-video-ads'),
  videoRecommender: document.getElementById('toggle-video-recommender'),
  floatingVideo: document.getElementById('toggle-floating-video'),
  premiumBrand: document.getElementById('toggle-premium-brand'),
  network: document.getElementById('toggle-network'),
  whitelistBtn: document.getElementById('btn-whitelist'),
  siteHost: document.getElementById('site-host'),
  modelDot: document.getElementById('model-dot'),
  modelText: document.getElementById('model-text'),
  statRedirects: document.getElementById('stat-redirects'),
  statDom: document.getElementById('stat-dom'),
  statAi: document.getElementById('stat-ai'),
  sensButtons: Array.from(document.querySelectorAll('.seg-btn')),
  testInput: document.getElementById('test-input'),
  testBtn: document.getElementById('btn-test'),
  testResult: document.getElementById('test-result'),
  logList: document.getElementById('log-list'),
  clearLogsBtn: document.getElementById('btn-clear-logs'),
  clearRecHistoryBtn: document.getElementById('btn-clear-rec-history'),
  clusterLikeCounts: document.getElementById('cluster-like-counts'),
  clusterBranches: document.getElementById('cluster-branches'),
  clusterChips: document.getElementById('cluster-chips'),
};

let currentHost = '';

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function renderAiStatus(aiStatus) {
  els.modelDot.className = 'dot';
  els.modelDot.parentElement.title = aiStatus?.error || '';
  if (aiStatus?.ready) {
    els.modelDot.classList.add('ready');
    els.modelText.textContent = `zoz_e5_small Siap (${aiStatus.prototypeCount || 63} prototipe)`;
  } else if (aiStatus?.error) {
    els.modelDot.classList.add('error');
    els.modelText.textContent = `Model E5 gagal: ${String(aiStatus.error).slice(0, 42)}`;
  } else {
    els.modelDot.classList.add('loading');
    els.modelText.textContent = 'Memuat zoz_e5_small...';
  }
}

function renderWhitelistButton(isWhitelisted) {
  if (!currentHost) {
    els.whitelistBtn.disabled = true;
    els.whitelistBtn.textContent = 'Halaman Internal';
    els.whitelistBtn.classList.remove('active');
    return;
  }
  els.whitelistBtn.disabled = false;
  if (isWhitelisted) {
    els.whitelistBtn.textContent = 'Dikecualikan';
    els.whitelistBtn.classList.add('active');
  } else {
    els.whitelistBtn.textContent = 'Izinkan Situs';
    els.whitelistBtn.classList.remove('active');
  }
}

function renderLogs(logs) {
  els.logList.innerHTML = '';
  if (!Array.isArray(logs) || logs.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'log-empty';
    empty.textContent = 'Belum ada iklan atau redirect yang diblokir.';
    els.logList.appendChild(empty);
    return;
  }

  for (const item of logs.slice(0, 25)) {
    const li = document.createElement('li');
    const isVisual = item.kind === 'dom' || item.kind === 'video';
    li.className = `log-item ${isVisual ? 'dom' : 'redirect'}`;

    const top = document.createElement('div');
    top.className = 'log-top';

    const tag = document.createElement('span');
    tag.className = 'log-tag';
    if (item.kind === 'video') tag.textContent = 'IKLAN VIDEO';
    else if (item.kind === 'dom') tag.textContent = 'IKLAN DOM';
    else tag.textContent = 'REDIRECT DITOLAK';

    const time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = formatTime(item.ts);

    top.append(tag, time);

    const target = document.createElement('div');
    target.className = 'log-target';
    target.textContent = `${item.domain || '-'} • ${item.reason || ''}`;
    target.title = item.url || item.domain || '';

    li.append(top, target);
    els.logList.appendChild(li);
  }
}

function renderSensitivity(value) {
  for (const btn of els.sensButtons) {
    btn.classList.toggle('active', btn.dataset.sens === value);
  }
}

function renderClusterStatus(res) {
  if (!els.clusterLikeCounts || !els.clusterChips) return;
  const tt = Number(res?.likeCounts?.tiktok || 0);
  const yt = Number(res?.likeCounts?.youtube || 0);
  els.clusterLikeCounts.textContent = `Like Tersimpan — TikTok: ${tt} • YouTube: ${yt}`;

  els.clusterChips.innerHTML = '';
  const byHost = res?.activeClusters || {};
  const normHost = String(res?.activeHost || '').toLowerCase().replace(/^(?:www|m|mobile)\./, '');
  const likeHosts = Object.keys(byHost).filter(
    (k) => (k === 'tiktok.com' || k === 'youtube.com' || k === 'youtu.be') && Array.isArray(byHost[k]) && byHost[k].length > 0
  );
  let clusters = likeHosts.includes(normHost) ? byHost[normHost] : [];
  if (clusters.length === 0 && likeHosts.length > 0) {
    clusters = byHost[likeHosts[0]];
  }
  if (!Array.isArray(clusters) || clusters.length === 0) return;

  for (const c of clusters.slice(0, 4)) {
    const span = document.createElement('span');
    span.className = 'cluster-chip';
    span.textContent = `${c.label || 'Topik'} (${Number(c.sharePercent || 0)}%)`;
    els.clusterChips.appendChild(span);
  }

  if (els.clusterBranches) {
    const branchesByHost = res?.activeBranches || {};
    const trailsByHost = res?.activeTrailStats || {};
    const branchHosts = Object.keys(branchesByHost).filter(
      (k) => (k === 'tiktok.com' || k === 'youtube.com' || k === 'youtu.be') && Array.isArray(branchesByHost[k]) && branchesByHost[k].length > 0
    );
    const branchHostKey = branchHosts.includes(normHost) ? normHost : branchHosts[0];
    const branches = branchHostKey ? branchesByHost[branchHostKey] : [];
    const trail = branchHostKey ? trailsByHost[branchHostKey] : null;
    if (Array.isArray(branches) && branches.length > 0) {
      const prefix = trail && Number(trail.completenessScore || 0) > 0
        ? `5 Cabang Kooperatif (Konteks ${Number(trail.completenessScore)}% • ${Number(trail.handoffCount || 0)} jejak): `
        : '5 Cabang: ';
      els.clusterBranches.textContent = `${prefix}${branches.map((b) => `${b.label} (${Number(b.count || 0)})`).join(' • ')}`;
    } else {
      els.clusterBranches.textContent = '5 Cabang Paralel Kooperatif: Inti • Tagar • Kreator • Eksplorasi • Eksentrisitas';
    }
  }
}

async function refreshPopupState() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_POPUP_STATE' });
  if (!res?.ok) return null;

  currentHost = res.activeHost || '';
  els.siteHost.textContent = currentHost || '(tab browser)';

  els.enabled.checked = Boolean(res.settings?.enabled);
  els.redirects.checked = Boolean(res.settings?.blockRedirects);
  els.doubleClick.checked = res.settings?.requireDoubleClickRedirect !== false;
  els.dom.checked = Boolean(res.settings?.blockDomAds);
  els.videoAds.checked = res.settings?.blockVideoAds !== false;
  els.videoRecommender.checked = res.settings?.videoRecommender !== false;
  if (els.floatingVideo) {
    els.floatingVideo.checked = res.settings?.autoFloatingVideo !== false;
  }
  if (els.premiumBrand) {
    els.premiumBrand.checked = res.settings?.premiumBrandTheme !== false;
  }
  els.network.checked = Boolean(res.settings?.blockNetworkAds);

  els.statRedirects.textContent = String(res.stats?.redirectsBlocked || 0);
  els.statDom.textContent = String((res.stats?.domAdsBlocked || 0) + (res.stats?.videoAdsBlocked || 0) + (res.stats?.networkAdsBlocked || 0));
  els.statAi.textContent = String(res.stats?.aiAnalyzed || 0);

  renderSensitivity(res.settings?.sensitivity || 'balanced');
  renderWhitelistButton(Boolean(res.isWhitelisted));
  renderAiStatus(res.aiStatus);
  renderClusterStatus(res);
  renderLogs(res.logs || []);
  return res;
}

async function patchSettings(patch) {
  await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', patch });
}

document.addEventListener('DOMContentLoaded', async () => {
  const initialState = await refreshPopupState();
  if (initialState?.aiStatus && !initialState.aiStatus.ready && !initialState.aiStatus.error) {
    let pollTicks = 0;
    const pollTimer = window.setInterval(async () => {
      pollTicks += 1;
      const nextState = await refreshPopupState();
      if (!nextState || nextState.aiStatus?.ready || nextState.aiStatus?.error || pollTicks >= 20) {
        window.clearInterval(pollTimer);
      }
    }, 1500);
    window.addEventListener('unload', () => window.clearInterval(pollTimer), { once: true });
  }

  els.enabled.addEventListener('change', async () => {
    await patchSettings({ enabled: els.enabled.checked });
  });
  els.redirects.addEventListener('change', async () => {
    await patchSettings({ blockRedirects: els.redirects.checked });
  });
  els.doubleClick.addEventListener('change', async () => {
    await patchSettings({ requireDoubleClickRedirect: els.doubleClick.checked });
  });
  els.dom.addEventListener('change', async () => {
    await patchSettings({ blockDomAds: els.dom.checked });
  });
  els.videoAds.addEventListener('change', async () => {
    await patchSettings({ blockVideoAds: els.videoAds.checked });
  });
  els.videoRecommender.addEventListener('change', async () => {
    await patchSettings({ videoRecommender: els.videoRecommender.checked });
  });
  els.floatingVideo?.addEventListener('change', async () => {
    await patchSettings({ autoFloatingVideo: els.floatingVideo.checked });
  });
  els.premiumBrand?.addEventListener('change', async () => {
    await patchSettings({ premiumBrandTheme: els.premiumBrand.checked });
  });
  els.network.addEventListener('change', async () => {
    await patchSettings({ blockNetworkAds: els.network.checked });
  });

  for (const btn of els.sensButtons) {
    btn.addEventListener('click', async () => {
      const sens = btn.dataset.sens;
      renderSensitivity(sens);
      await patchSettings({ sensitivity: sens });
    });
  }

  els.whitelistBtn.addEventListener('click', async () => {
    if (!currentHost) return;
    const res = await chrome.runtime.sendMessage({
      type: 'TOGGLE_WHITELIST',
      host: currentHost,
    });
    if (res?.ok) renderWhitelistButton(res.isWhitelisted);
  });

  els.clearLogsBtn.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_LOGS' });
    renderLogs([]);
  });

  els.clearRecHistoryBtn.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_REC_HISTORY' });
    await refreshPopupState();
    els.clearRecHistoryBtn.textContent = 'Minat Direset';
    window.setTimeout(() => {
      els.clearRecHistoryBtn.textContent = 'Reset Minat';
    }, 1500);
  });

  els.testInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      els.testBtn.click();
    }
  });

  els.testBtn.addEventListener('click', async () => {
    const text = els.testInput.value.trim();
    if (!text) return;
    els.testBtn.disabled = true;
    els.testBtn.textContent = '...';
    els.testResult.className = 'test-result';
    els.testResult.textContent = 'Menghitung embedding zoz_e5_small...';

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'TEST_TEXT_E5',
        text,
      });
      if (res?.ok && res.verdict) {
        const v = res.verdict;
        els.testResult.className = `test-result ${v.isAd ? 'ad' : 'safe'}`;
        els.testResult.textContent = `${v.isAd ? 'BLOKIR IKLAN' : 'AMAN'} (${v.category}) | Ad: ${v.adScore} | Safe: ${v.safeScore} | Margin: ${v.margin >= 0 ? '+' : ''}${v.margin}`;
        await refreshPopupState();
      } else {
        els.testResult.className = 'test-result ad';
        els.testResult.textContent = `Gagal menguji: ${res?.error || 'unknown error'}`;
      }
    } catch (err) {
      els.testResult.className = 'test-result ad';
      els.testResult.textContent = `Error: ${err?.message || err}`;
    } finally {
      els.testBtn.disabled = false;
      els.testBtn.textContent = 'Uji';
    }
  });
});
