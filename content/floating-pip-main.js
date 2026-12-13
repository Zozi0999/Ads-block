(() => {
  'use strict';

  const CMD_EVENT = 'ZOZ_PIP_CMD';
  const CONFIG_EVENT = 'ZOZ_PIP_CONFIG';
  const STATE_EVENT = 'ZOZ_PIP_STATE';

  let featureActive = true;
  let lastWatchedVideo = null;
  let lastPlayTimestamp = 0;
  let enteredByAutoPip = false;
  let enteredManualPip = false;
  let enteredPipAt = 0;
  let lastLeaveAttemptAt = 0;
  let siteEnterPipHandler = null;
  let mediaSessionWrapped = false;

  const observedVideos = new WeakSet();

  function isRealVideo(video) {
    if (!(video instanceof HTMLVideoElement)) return false;
    if (video.getAttribute('data-zoz-video-hidden') === '1' || video.getAttribute('data-zoz-ad-hidden') === '1') {
      return false;
    }
    const rect = video.getBoundingClientRect();
    if (rect.width < 140 || rect.height < 80) return false;
    if (video.readyState < 1 && !video.currentSrc && !video.srcObject) return false;
    return true;
  }

  function unlockPipOnVideo(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    try {
      if (video.hasAttribute('disablepictureinpicture')) {
        video.removeAttribute('disablepictureinpicture');
      }
      if (video.disablePictureInPicture) {
        video.disablePictureInPicture = false;
      }
    } catch {
      // Ignore read-only edge cases
    }
  }

  function scoreVideoCandidate(video) {
    if (!isRealVideo(video)) return -1;
    const rect = video.getBoundingClientRect();
    const area = Math.min(rect.width * rect.height, 1920 * 1080);
    let score = area / 1000;
    if (!video.paused && !video.ended) score += 10000;
    if (!video.muted && video.volume > 0) score += 2500;
    if (video === lastWatchedVideo) score += 1800;
    if (video.readyState >= 2) score += 600;
    return score;
  }

  function findBestVideo(requirePlayingOrRecent = false) {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    let bestScore = -1;
    for (const v of videos) {
      unlockPipOnVideo(v);
      const s = scoreVideoCandidate(v);
      if (s > bestScore) {
        bestScore = s;
        best = v;
      }
    }
    if (!best && lastWatchedVideo && document.contains(lastWatchedVideo)) {
      best = lastWatchedVideo;
    }
    if (!best) return null;
    if (requirePlayingOrRecent) {
      const playingNow = !best.paused && !best.ended && best.readyState >= 2;
      const playedRecently = lastWatchedVideo === best && (Date.now() - lastPlayTimestamp) <= 1800 && best.readyState >= 2;
      if (!playingNow && !playedRecently) return null;
    }
    return best;
  }

  let lastValidVideoRect = null;

  function emitState(extra = {}) {
    const pipEl = document.pictureInPictureElement;
    const activeVid = pipEl || findBestVideo(false);
    const playing = Boolean(activeVid && !activeVid.paused && !activeVid.ended);
    const rawRect = activeVid ? activeVid.getBoundingClientRect() : null;
    if (rawRect && rawRect.width >= 140 && rawRect.height >= 80) {
      lastValidVideoRect = {
        top: rawRect.top,
        right: rawRect.right,
        bottom: rawRect.bottom,
        left: rawRect.left,
        width: rawRect.width,
        height: rawRect.height,
      };
    } else if (!activeVid) {
      lastValidVideoRect = null;
    }
    window.dispatchEvent(new CustomEvent(STATE_EVENT, {
      detail: {
        inPip: Boolean(pipEl),
        enteredByAutoPip,
        enteredManualPip,
        hasVideo: Boolean(activeVid),
        playing,
        videoRect: lastValidVideoRect,
        ...extra,
      },
    }));
  }

  function registerAutoPipActionHandler() {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession?.setActionHandler !== 'function') {
      return;
    }
    if (!mediaSessionWrapped) {
      mediaSessionWrapped = true;
      const ms = navigator.mediaSession;
      const origSet = ms.setActionHandler.bind(ms);
      try {
        ms.setActionHandler = function wrappedSetActionHandler(action, handler) {
          if (action === 'enterpictureinpicture') {
            siteEnterPipHandler = typeof handler === 'function' ? handler : null;
            if (featureActive) {
              return origSet('enterpictureinpicture', autoPipActionCallback);
            }
          }
          return origSet(action, handler);
        };
      } catch {
        // Ignore non-configurable mediaSession in locked contexts
      }
    }
    try {
      navigator.mediaSession.setActionHandler(
        'enterpictureinpicture',
        featureActive ? autoPipActionCallback : siteEnterPipHandler
      );
    } catch {
      // Action not supported in older runtimes
    }
  }

  async function autoPipActionCallback(details) {
    if (featureActive) {
      const ok = await enterPictureInPicture({ auto: true, reason: 'media_session' });
      if (ok) return;
    }
    if (typeof siteEnterPipHandler === 'function') {
      return siteEnterPipHandler(details);
    }
  }

  async function enterPictureInPicture({ auto = true, reason = 'auto' } = {}) {
    if (!featureActive && auto) return false;
    if (!document.pictureInPictureEnabled) {
      emitState({ error: 'pip_unsupported', reason });
      return false;
    }
    const video = findBestVideo(auto);
    if (!video) return false;

    unlockPipOnVideo(video);
    if (document.pictureInPictureElement === video) {
      return true;
    }

    const wasPlaying = !video.paused && !video.ended;
    try {
      await video.requestPictureInPicture();
      enteredByAutoPip = Boolean(auto);
      enteredManualPip = !auto;
      enteredPipAt = Date.now();
      if (wasPlaying && video.paused) {
        video.play().catch(() => {});
      }
      emitState({ entered: true, reason });
      return true;
    } catch (err) {
      emitState({
        error: err?.name || 'NotAllowedError',
        reason,
        needsGesture: err?.name === 'NotAllowedError',
      });
      return false;
    }
  }

  async function exitPictureInPicture(reason = 'return') {
    if (!document.pictureInPictureElement) return false;
    try {
      await document.exitPictureInPicture();
      enteredByAutoPip = false;
      enteredManualPip = false;
      emitState({ exited: true, reason });
      return true;
    } catch {
      return false;
    }
  }

  function handleLeaveTrigger(reason) {
    if (!featureActive) return;
    const now = Date.now();
    if (now - lastLeaveAttemptAt < 250) return;
    lastLeaveAttemptAt = now;
    if (document.pictureInPictureElement) return;
    void enterPictureInPicture({ auto: true, reason });
  }

  function handleReturnTrigger(reason) {
    if (!featureActive || !enteredByAutoPip || enteredManualPip) return;
    if (!document.pictureInPictureElement) return;
    if (document.visibilityState === 'visible' && document.hasFocus()) {
      void exitPictureInPicture(reason);
    }
  }

  function attachVideoListeners(video) {
    if (!(video instanceof HTMLVideoElement) || observedVideos.has(video)) return;
    observedVideos.add(video);
    unlockPipOnVideo(video);

    const markPlaying = () => {
      if (isRealVideo(video)) {
        lastWatchedVideo = video;
        lastPlayTimestamp = Date.now();
      }
      emitState();
    };

    video.addEventListener('play', markPlaying, true);
    video.addEventListener('playing', markPlaying, true);
    video.addEventListener('timeupdate', () => {
      if (!video.paused && isRealVideo(video)) {
        lastWatchedVideo = video;
        lastPlayTimestamp = Date.now();
      }
    }, { passive: true });

    video.addEventListener('pause', () => {
      if (
        featureActive &&
        document.pictureInPictureElement === video &&
        (Date.now() - enteredPipAt) < 1500 &&
        document.hidden
      ) {
        video.play().catch(() => {});
      }
      emitState();
    }, true);

    video.addEventListener('enterpictureinpicture', () => {
      enteredPipAt = Date.now();
      registerAutoPipActionHandler();
      emitState();
    });

    video.addEventListener('leavepictureinpicture', () => {
      enteredByAutoPip = false;
      enteredManualPip = false;
      emitState();
    });
  }

  function scanVideos() {
    for (const v of document.querySelectorAll('video')) {
      attachVideoListeners(v);
    }
  }

  window.addEventListener(CONFIG_EVENT, (ev) => {
    featureActive = Boolean(ev?.detail?.active);
    registerAutoPipActionHandler();
    if (!featureActive && enteredByAutoPip && document.pictureInPictureElement) {
      void exitPictureInPicture('disabled');
    }
    emitState();
  });

  window.addEventListener(CMD_EVENT, (ev) => {
    const action = ev?.detail?.action;
    const reason = ev?.detail?.reason || 'cmd';
    if (action === 'leave') {
      handleLeaveTrigger(reason);
    } else if (action === 'return') {
      handleReturnTrigger(reason);
    } else if (action === 'enter_manual') {
      void enterPictureInPicture({ auto: false, reason });
    } else if (action === 'toggle_manual') {
      if (document.pictureInPictureElement) {
        void exitPictureInPicture('manual_toggle');
      } else {
        void enterPictureInPicture({ auto: false, reason: 'manual_toggle' });
      }
    } else if (action === 'exit') {
      void exitPictureInPicture(reason);
    } else if (action === 'probe') {
      scanVideos();
      emitState();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!featureActive) return;
    if (document.hidden || document.visibilityState === 'hidden') {
      handleLeaveTrigger('visibility_hidden');
    } else if (document.visibilityState === 'visible') {
      window.setTimeout(() => handleReturnTrigger('visibility_visible'), 120);
    }
  });

  window.addEventListener('blur', () => {
    if (!featureActive) return;
    window.setTimeout(() => {
      if (document.hidden || !document.hasFocus()) {
        handleLeaveTrigger('window_blur');
      }
    }, 60);
  });

  window.addEventListener('focus', () => {
    if (!featureActive) return;
    window.setTimeout(() => handleReturnTrigger('window_focus'), 120);
  });

  window.addEventListener('pagehide', () => {
    if (featureActive) {
      handleLeaveTrigger('pagehide');
    }
  });

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.tagName === 'VIDEO') {
          attachVideoListeners(node);
        } else if (node.querySelector?.('video')) {
          scanVideos();
          break;
        }
      }
    }
  });

  const startObserver = () => {
    scanVideos();
    registerAutoPipActionHandler();
    if (document.documentElement) {
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
  window.setInterval(registerAutoPipActionHandler, 4000);
})();
