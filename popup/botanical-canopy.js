(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STORAGE_KEY = 'zozPopupWindPaused';

  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) {
        node.setAttribute(k, String(v));
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function createDefs(svg) {
    const defs = el('defs', {}, svg);

    const barkGrad = el('linearGradient', { id: 'zoz-bark-grad', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#6b4e37' }, barkGrad);
    el('stop', { offset: '45%', 'stop-color': '#442f20' }, barkGrad);
    el('stop', { offset: '100%', 'stop-color': '#1f150e' }, barkGrad);

    const barkSubGrad = el('linearGradient', { id: 'zoz-bark-sub', x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#563e2b' }, barkSubGrad);
    el('stop', { offset: '100%', 'stop-color': '#231710' }, barkSubGrad);

    const leafDark = el('linearGradient', { id: 'zoz-leaf-dark', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#3f7d3a' }, leafDark);
    el('stop', { offset: '100%', 'stop-color': '#183a24' }, leafDark);

    const leafMid = el('linearGradient', { id: 'zoz-leaf-mid', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#67ab4f' }, leafMid);
    el('stop', { offset: '55%', 'stop-color': '#357338' }, leafMid);
    el('stop', { offset: '100%', 'stop-color': '#1b4728' }, leafMid);

    const leafBright = el('linearGradient', { id: 'zoz-leaf-bright', x1: '0%', y1: '0%', x2: '90%', y2: '100%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#93d166' }, leafBright);
    el('stop', { offset: '50%', 'stop-color': '#4d9344' }, leafBright);
    el('stop', { offset: '100%', 'stop-color': '#265c30' }, leafBright);

    const flowerPink = el('radialGradient', { id: 'zoz-petal-pink', cx: '50%', cy: '35%', r: '70%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#fff5fa' }, flowerPink);
    el('stop', { offset: '55%', 'stop-color': '#f9a8d4' }, flowerPink);
    el('stop', { offset: '100%', 'stop-color': '#db2777' }, flowerPink);

    const flowerLavender = el('radialGradient', { id: 'zoz-petal-lav', cx: '50%', cy: '35%', r: '70%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#faf5ff' }, flowerLavender);
    el('stop', { offset: '55%', 'stop-color': '#ddd6fe' }, flowerLavender);
    el('stop', { offset: '100%', 'stop-color': '#8b5cf6' }, flowerLavender);

    const flowerCream = el('radialGradient', { id: 'zoz-petal-cream', cx: '50%', cy: '35%', r: '70%' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#ffffff' }, flowerCream);
    el('stop', { offset: '60%', 'stop-color': '#fef3c7' }, flowerCream);
    el('stop', { offset: '100%', 'stop-color': '#f59e0b' }, flowerCream);

    const shadow = el('filter', { id: 'zoz-flora-shadow', x: '-20%', y: '-20%', width: '140%', height: '140%' }, defs);
    el('feDropShadow', { dx: '0', dy: '1.5', stdDeviation: '1.6', 'flood-color': '#020617', 'flood-opacity': '0.55' }, shadow);
  }

  function addIvyLeaf(parent, x, y, angleDeg, scale = 1, tone = 'mid') {
    const gradUrl = tone === 'bright' ? 'url(#zoz-leaf-bright)' : tone === 'dark' ? 'url(#zoz-leaf-dark)' : 'url(#zoz-leaf-mid)';
    const g = el('g', {
      class: 'botanical-leaf',
      transform: `translate(${x} ${y}) rotate(${angleDeg}) scale(${scale})`,
    }, parent);
    // 5-lobed Hedera ivy leaf silhouette
    el('path', {
      d: 'M 0 0 C -4 -2 -9 -1 -10 -6 C -7 -7 -6 -10 -8 -13 C -3 -12 -2 -16 0 -20 C 2 -16 3 -12 8 -13 C 6 -10 7 -7 10 -6 C 9 -1 4 -2 0 0 Z',
      fill: gradUrl,
      stroke: 'rgba(13, 38, 20, 0.72)',
      'stroke-width': '0.6',
    }, g);
    // Subtle center vein
    el('path', {
      d: 'M 0 -1 L 0 -15 M 0 -6 L -6 -9 M 0 -6 L 6 -9',
      fill: 'none',
      stroke: 'rgba(187, 247, 208, 0.32)',
      'stroke-width': '0.55',
      'stroke-linecap': 'round',
    }, g);
    return g;
  }

  function addBlossom(parent, x, y, scale = 1, palette = 'pink', rot = 0) {
    const petalFill = palette === 'lav'
      ? 'url(#zoz-petal-lav)'
      : palette === 'cream'
        ? 'url(#zoz-petal-cream)'
        : 'url(#zoz-petal-pink)';

    const wrap = el('g', {
      transform: `translate(${x} ${y}) rotate(${rot}) scale(${scale})`,
    }, parent);
    const bloom = el('g', {
      class: 'botanical-bloom',
      style: `animation-delay: ${-((x * 0.03 + y * 0.017) % 6).toFixed(2)}s`,
    }, wrap);

    // 5 rounded petals around center
    for (let i = 0; i < 5; i++) {
      const a = i * 72;
      el('path', {
        d: 'M 0 -1.5 C -2.8 -3.5 -3.6 -8.5 0 -10 C 3.6 -8.5 2.8 -3.5 0 -1.5 Z',
        fill: petalFill,
        stroke: 'rgba(255,255,255,0.35)',
        'stroke-width': '0.35',
        transform: `rotate(${a})`,
      }, bloom);
    }
    el('circle', { cx: '0', cy: '0', r: '2.2', fill: '#fde047' }, bloom);
    el('circle', { cx: '0', cy: '0', r: '1.1', fill: '#ca8a04' }, bloom);
    return wrap;
  }

  function addBud(parent, x, y, angleDeg, palette = 'pink', scale = 0.9) {
    const color = palette === 'lav' ? '#ddd6fe' : palette === 'cream' ? '#fde68a' : '#fbcfe8';
    const g = el('g', {
      transform: `translate(${x} ${y}) rotate(${angleDeg}) scale(${scale})`,
    }, parent);
    el('path', {
      d: 'M -2.2 0 C -2.5 -4.2 -1 -7.2 0 -8.5 C 1 -7.2 2.5 -4.2 2.2 0 Z',
      fill: color,
    }, g);
    el('path', {
      d: 'M -2.4 0.5 C -1 -2.2 1 -2.2 2.4 0.5 L 0 2.2 Z',
      fill: '#3f7d3a',
    }, g);
  }

  function buildTopBranch(parent) {
    const g = el('g', { id: 'botanical-branch', filter: 'url(#zoz-flora-shadow)' }, parent);

    // Main gnarled limb arching from top-right across upper canopy toward top-left
    el('path', {
      d: 'M 438 6 C 374 10 312 18 250 15 C 192 12 138 6 76 18 C 46 24 22 36 4 56 L 0 42 C 20 22 48 11 82 5 C 144 -4 202 4 260 6 C 324 7 384 -2 438 -4 Z',
      fill: 'url(#zoz-bark-grad)',
    }, g);

    // Lower forked sub-limb matching photo's hanging crook
    el('path', {
      d: 'M 338 14 C 292 26 246 36 190 37 C 164 37 142 34 128 30 L 130 24 C 152 28 182 29 220 25 C 262 20 304 12 338 8 Z',
      fill: 'url(#zoz-bark-sub)',
    }, g);

    // Fine leftward & downward twigs
    el('path', {
      d: 'M 202 34 C 174 43 150 48 122 47 M 290 22 C 262 36 232 45 206 45 M 112 14 C 90 22 72 29 52 33',
      fill: 'none',
      stroke: '#3b281a',
      'stroke-width': '2.4',
      'stroke-linecap': 'round',
    }, g);

    // Subtle mossy bark texture highlights
    el('path', {
      d: 'M 396 4 C 352 8 308 11 266 9 M 168 10 C 124 8 86 12 52 21 M 320 14 C 274 24 230 31 186 32',
      fill: 'none',
      stroke: 'rgba(132, 204, 22, 0.34)',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
    }, g);
  }

  function buildSpanishMossStrand(parent, x, y, length, swayClass, delaySec, withBlossom = false, palette = 'lav') {
    const outer = el('g', { transform: `translate(${x} ${y})` }, parent);
    const root = el('g', {
      class: `tendril-root ${swayClass}`,
      style: `animation-delay: ${delaySec.toFixed(2)}s`,
    }, outer);

    const seg1Len = Math.round(length * 0.48);
    const seg2Len = length - seg1Len;

    el('path', {
      d: `M 0 0 Q -2.2 ${seg1Len * 0.5} 0.8 ${seg1Len}`,
      fill: 'none',
      stroke: 'rgba(134, 186, 130, 0.78)',
      'stroke-width': '1.25',
      'stroke-linecap': 'round',
    }, root);

    for (let dy = 7; dy < seg1Len - 4; dy += 10) {
      const side = (dy / 10) % 2 === 0 ? 1 : -1;
      el('path', {
        d: `M 0 ${dy} Q ${side * 3.2} ${dy + 3} ${side * 1.8} ${dy + 6.5}`,
        fill: 'none',
        stroke: 'rgba(167, 219, 162, 0.62)',
        'stroke-width': '0.9',
        'stroke-linecap': 'round',
      }, root);
    }

    const tipOuter = el('g', { transform: `translate(0.8 ${seg1Len})` }, root);
    const tipGroup = el('g', {
      class: 'tendril-tip',
      style: `animation-delay: ${(delaySec - 0.9).toFixed(2)}s`,
    }, tipOuter);

    el('path', {
      d: `M 0 0 Q 2.4 ${seg2Len * 0.5} -0.5 ${seg2Len}`,
      fill: 'none',
      stroke: 'rgba(163, 210, 158, 0.68)',
      'stroke-width': '1',
      'stroke-linecap': 'round',
    }, tipGroup);

    for (let dy = 6; dy < seg2Len - 4; dy += 9) {
      const side = (dy / 9) % 2 === 0 ? -1 : 1;
      el('path', {
        d: `M 0 ${dy} Q ${side * 3} ${dy + 2.5} ${side * 1.3} ${dy + 5.5}`,
        fill: 'none',
        stroke: 'rgba(190, 232, 186, 0.56)',
        'stroke-width': '0.8',
        'stroke-linecap': 'round',
      }, tipGroup);
    }

    if (withBlossom) {
      addBlossom(tipGroup, -0.5, seg2Len - 2, 0.50, palette, (x % 40) - 20);
    } else {
      el('circle', { cx: '-0.5', cy: String(seg2Len), r: '1.2', fill: 'rgba(217, 249, 157, 0.78)' }, tipGroup);
    }
  }

  function buildCreepingVine(parent, opts) {
    const {
      startX, startY, points, swayClass, delaySec,
      leaves, blooms, buds, stemColor = '#2f6b34', stemWidth = 1.6,
    } = opts;

    const anchor = el('g', { transform: `translate(${startX} ${startY})` }, parent);
    const g = el('g', {
      class: `vine-branch ${swayClass}`,
      style: `animation-delay: ${delaySec.toFixed(2)}s`,
      filter: 'url(#zoz-flora-shadow)',
    }, anchor);

    // Path relative to (startX, startY)
    el('path', {
      d: points,
      fill: 'none',
      stroke: stemColor,
      'stroke-width': String(stemWidth),
      'stroke-linecap': 'round',
    }, g);

    for (const lf of leaves) {
      addIvyLeaf(g, lf.x, lf.y, lf.a, lf.s, lf.t || 'mid');
    }
    for (const bd of (buds || [])) {
      addBud(g, bd.x, bd.y, bd.a, bd.p || 'pink', bd.s || 0.85);
    }
    for (const bl of blooms) {
      addBlossom(g, bl.x, bl.y, bl.s, bl.p || 'pink', bl.r || 0);
    }
    return g;
  }

  function buildFloatingPetals(parent) {
    const g = el('g', { id: 'botanical-petals' }, parent);
    const petals = [
      { x: 18, y: 120, c: '#fbcfe8', dur: 11.5, del: -1.2 },
      { x: 398, y: 155, c: '#ddd6fe', dur: 13.0, del: -4.6 },
      { x: 16, y: 310, c: '#fef3c7', dur: 12.2, del: -7.1 },
      { x: 400, y: 360, c: '#fbcfe8', dur: 14.0, del: -2.8 },
    ];
    for (const pt of petals) {
      el('ellipse', {
        class: 'breeze-petal',
        cx: String(pt.x),
        cy: String(pt.y),
        rx: '2.4',
        ry: '1.3',
        fill: pt.c,
        opacity: '0.62',
        style: `animation-duration: ${pt.dur}s; animation-delay: ${pt.del}s`,
      }, g);
    }
  }

  function renderBotanicalCanopy() {
    const topSvg = document.getElementById('botanical-top-stage');
    const sideSvg = document.getElementById('botanical-stage');
    if (!topSvg || !sideSvg) return;

    // 1. Top Arching Woody Branch & Upper Crown (scrolls cleanly with header, never crosses mid-text)
    topSvg.innerHTML = '';
    createDefs(topSvg);

    const topBack = el('g', { id: 'botanical-top-back' }, topSvg);
    // Short subtle moss tendrils staying cleanly inside the upper 52px canopy zone
    buildSpanishMossStrand(topBack, 118, 18, 28, 'sway-fast', -0.7, false);
    buildSpanishMossStrand(topBack, 168, 34, 22, 'sway-slow', -2.5, false);
    buildSpanishMossStrand(topBack, 248, 24, 26, 'sway-med', -4.1, false);
    buildSpanishMossStrand(topBack, 304, 16, 30, 'sway-slow', -1.8, false);

    buildTopBranch(topSvg);

    const topVines = el('g', { id: 'botanical-top-vines' }, topSvg);
    buildCreepingVine(topVines, {
      startX: 112,
      startY: 10,
      points: 'M 0 0 C -36 2 -68 12 -96 34',
      swayClass: 'sway-crown',
      delaySec: -0.6,
      stemWidth: 1.9,
      leaves: [
        { x: -10, y: 2, a: -135, s: 0.72, t: 'dark' },
        { x: -24, y: 4, a: -155, s: 0.85, t: 'mid' },
        { x: -38, y: 8, a: -122, s: 0.78, t: 'bright' },
        { x: -54, y: 12, a: -162, s: 0.92, t: 'dark' },
        { x: -66, y: 18, a: -130, s: 0.88, t: 'mid' },
        { x: -80, y: 24, a: -148, s: 0.95, t: 'bright' },
        { x: -92, y: 31, a: -115, s: 0.84, t: 'mid' },
        { x: -46, y: 2, a: -72, s: 0.65, t: 'bright' },
        { x: -72, y: 6, a: -86, s: 0.74, t: 'mid' },
      ],
      buds: [
        { x: -18, y: 7, a: -140, p: 'lav', s: 0.8 },
        { x: -60, y: 22, a: -160, p: 'pink', s: 0.85 },
      ],
      blooms: [
        { x: -30, y: 11, s: 0.68, p: 'pink', r: 12 },
        { x: -50, y: 16, s: 0.58, p: 'cream', r: 28 },
        { x: -78, y: 21, s: 0.78, p: 'lav', r: -14 },
        { x: -95, y: 36, s: 0.72, p: 'pink', r: 18 },
      ],
    });

    buildCreepingVine(topVines, {
      startX: 348,
      startY: 8,
      points: 'M 0 0 C 26 2 50 10 68 28',
      swayClass: 'sway-crown',
      delaySec: -2.4,
      stemWidth: 1.9,
      leaves: [
        { x: 10, y: 2, a: 130, s: 0.75, t: 'dark' },
        { x: 24, y: 4, a: 152, s: 0.86, t: 'mid' },
        { x: 38, y: 9, a: 118, s: 0.82, t: 'bright' },
        { x: 52, y: 14, a: 162, s: 0.94, t: 'mid' },
        { x: 64, y: 22, a: 138, s: 0.88, t: 'bright' },
        { x: 44, y: 2, a: 74, s: 0.68, t: 'mid' },
      ],
      buds: [
        { x: 18, y: 8, a: 145, p: 'cream', s: 0.78 },
        { x: 56, y: 20, a: 165, p: 'lav', s: 0.85 },
      ],
      blooms: [
        { x: 28, y: 10, s: 0.64, p: 'lav', r: -10 },
        { x: 46, y: 13, s: 0.74, p: 'pink', r: 22 },
        { x: 66, y: 24, s: 0.68, p: 'cream', r: 6 },
      ],
    });

    // 2. Fixed Left & Right Border Creeping Flowering Vines + Edge Moss Strands
    sideSvg.innerHTML = '';
    createDefs(sideSvg);

    const sideBack = el('g', { id: 'botanical-side-back' }, sideSvg);
    // Long edge-hugging weeping moss strands confined to left <= 26px & right >= 384px margins
    buildSpanishMossStrand(sideBack, 11, 44, 178, 'sway-slow', -1.2, true, 'pink');
    buildSpanishMossStrand(sideBack, 22, 38, 134, 'sway-med', -3.4, true, 'lav');
    buildSpanishMossStrand(sideBack, 396, 34, 146, 'sway-med', -3.9, true, 'lav');
    buildSpanishMossStrand(sideBack, 408, 28, 184, 'sway-slow', -1.9, true, 'cream');

    const vineLayer = el('g', { id: 'botanical-vines-layer' }, sideSvg);

    // Left outer creeping vine runner cascading down left margin (x: 4..24)
    buildCreepingVine(vineLayer, {
      startX: 13,
      startY: 32,
      points: 'M 0 0 C -7 58 7 118 -4 182 C -9 244 6 308 -5 378 C -8 438 3 494 -3 546',
      swayClass: 'sway-left-outer',
      delaySec: -0.9,
      stemWidth: 1.65,
      leaves: [
        { x: -2, y: 18, a: 112, s: 0.80, t: 'mid' },
        { x: 2, y: 44, a: 78, s: 0.70, t: 'bright' },
        { x: -4, y: 74, a: 124, s: 0.78, t: 'dark' },
        { x: 3, y: 104, a: 68, s: 0.74, t: 'mid' },
        { x: -1, y: 138, a: 118, s: 0.76, t: 'bright' },
        { x: -5, y: 174, a: 134, s: 0.72, t: 'mid' },
        { x: -2, y: 214, a: 84, s: 0.68, t: 'dark' },
        { x: -5, y: 252, a: 126, s: 0.70, t: 'bright' },
        { x: 2, y: 294, a: 72, s: 0.64, t: 'mid' },
        { x: -3, y: 334, a: 122, s: 0.66, t: 'mid' },
        { x: -5, y: 376, a: 102, s: 0.62, t: 'bright' },
        { x: -2, y: 418, a: 80, s: 0.58, t: 'dark' },
        { x: -4, y: 462, a: 116, s: 0.54, t: 'mid' },
        { x: -2, y: 504, a: 96, s: 0.50, t: 'bright' },
      ],
      buds: [
        { x: 4, y: 124, a: 138, p: 'pink', s: 0.74 },
        { x: 3, y: 274, a: 145, p: 'lav', s: 0.70 },
        { x: 1, y: 444, a: 150, p: 'cream', s: 0.68 },
        { x: -3, y: 548, a: 175, p: 'pink', s: 0.74 },
      ],
      blooms: [
        { x: 3, y: 30, s: 0.72, p: 'pink', r: 15 },
        { x: -2, y: 92, s: 0.66, p: 'lav', r: -20 },
        { x: 2, y: 162, s: 0.70, p: 'cream', r: 10 },
        { x: -3, y: 234, s: 0.68, p: 'pink', r: 28 },
        { x: 2, y: 316, s: 0.62, p: 'lav', r: -12 },
        { x: -3, y: 398, s: 0.60, p: 'pink', r: 20 },
        { x: 0, y: 484, s: 0.56, p: 'lav', r: -8 },
      ],
    });

    // Left inner delicate runner hugging margin cleanly
    buildCreepingVine(vineLayer, {
      startX: 21,
      startY: 42,
      points: 'M 0 0 C 5 44 -3 96 4 154 C 7 212 -2 268 3 328 C 4 370 -2 406 2 442',
      swayClass: 'sway-left-inner',
      delaySec: -3.2,
      stemWidth: 1.2,
      stemColor: '#3f8443',
      leaves: [
        { x: 3, y: 26, a: 76, s: 0.60, t: 'bright' },
        { x: -2, y: 66, a: 118, s: 0.58, t: 'mid' },
        { x: 3, y: 114, a: 82, s: 0.56, t: 'bright' },
        { x: 4, y: 176, a: 72, s: 0.54, t: 'mid' },
        { x: 0, y: 236, a: 110, s: 0.52, t: 'bright' },
        { x: 3, y: 302, a: 78, s: 0.48, t: 'mid' },
        { x: 1, y: 372, a: 102, s: 0.46, t: 'bright' },
      ],
      buds: [
        { x: 2, y: 444, a: 175, p: 'lav', s: 0.64 },
      ],
      blooms: [
        { x: 4, y: 50, s: 0.54, p: 'lav', r: 10 },
        { x: 2, y: 146, s: 0.52, p: 'pink', r: -18 },
        { x: 4, y: 268, s: 0.50, p: 'cream', r: 14 },
        { x: 2, y: 350, s: 0.48, p: 'pink', r: 22 },
      ],
    });

    // Right outer creeping vine runner cleared away from scrollbar & switches (x: 396..414)
    buildCreepingVine(vineLayer, {
      startX: 406,
      startY: 26,
      points: 'M 0 0 C 7 56 -6 118 4 184 C 9 248 -6 312 4 382 C 7 444 -3 498 3 546',
      swayClass: 'sway-right-outer',
      delaySec: -2.1,
      stemWidth: 1.65,
      leaves: [
        { x: 2, y: 20, a: -110, s: 0.78, t: 'mid' },
        { x: -2, y: 48, a: -74, s: 0.70, t: 'bright' },
        { x: 4, y: 80, a: -124, s: 0.76, t: 'dark' },
        { x: -3, y: 114, a: -68, s: 0.70, t: 'mid' },
        { x: 2, y: 150, a: -116, s: 0.74, t: 'bright' },
        { x: 4, y: 188, a: -132, s: 0.68, t: 'mid' },
        { x: 1, y: 228, a: -80, s: 0.66, t: 'dark' },
        { x: 5, y: 268, a: -124, s: 0.66, t: 'bright' },
        { x: -2, y: 310, a: -70, s: 0.60, t: 'mid' },
        { x: 3, y: 350, a: -118, s: 0.62, t: 'mid' },
        { x: 4, y: 392, a: -98, s: 0.58, t: 'bright' },
        { x: 1, y: 432, a: -76, s: 0.56, t: 'dark' },
        { x: 3, y: 474, a: -114, s: 0.52, t: 'mid' },
        { x: 2, y: 514, a: -90, s: 0.48, t: 'bright' },
      ],
      buds: [
        { x: -4, y: 134, a: -140, p: 'lav', s: 0.74 },
        { x: -3, y: 290, a: -146, p: 'pink', s: 0.70 },
        { x: 0, y: 454, a: -152, p: 'lav', s: 0.66 },
        { x: 3, y: 548, a: 185, p: 'cream', s: 0.72 },
      ],
      blooms: [
        { x: -3, y: 34, s: 0.70, p: 'lav', r: -14 },
        { x: 2, y: 98, s: 0.68, p: 'pink', r: 18 },
        { x: -2, y: 170, s: 0.66, p: 'cream', r: -10 },
        { x: 3, y: 248, s: 0.68, p: 'lav', r: -24 },
        { x: -2, y: 332, s: 0.62, p: 'pink', r: 12 },
        { x: 3, y: 414, s: 0.58, p: 'lav', r: -18 },
        { x: 0, y: 496, s: 0.54, p: 'pink', r: 8 },
      ],
    });

    // Right inner delicate runner hugging right margin cleanly
    buildCreepingVine(vineLayer, {
      startX: 396,
      startY: 36,
      points: 'M 0 0 C -5 48 3 102 -4 164 C -6 220 2 274 -3 334 C -4 376 2 414 -2 446',
      swayClass: 'sway-right-inner',
      delaySec: -4.4,
      stemWidth: 1.2,
      stemColor: '#3f8443',
      leaves: [
        { x: -3, y: 28, a: -76, s: 0.60, t: 'bright' },
        { x: 2, y: 72, a: -116, s: 0.56, t: 'mid' },
        { x: -3, y: 122, a: -82, s: 0.56, t: 'bright' },
        { x: -4, y: 186, a: -70, s: 0.52, t: 'mid' },
        { x: 0, y: 246, a: -112, s: 0.50, t: 'bright' },
        { x: -3, y: 312, a: -78, s: 0.48, t: 'mid' },
        { x: -1, y: 382, a: -104, s: 0.44, t: 'bright' },
      ],
      buds: [
        { x: -2, y: 448, a: 185, p: 'pink', s: 0.64 },
      ],
      blooms: [
        { x: -4, y: 54, s: 0.54, p: 'pink', r: -12 },
        { x: -2, y: 152, s: 0.52, p: 'cream', r: 16 },
        { x: -4, y: 276, s: 0.50, p: 'lav', r: -14 },
        { x: -2, y: 358, s: 0.48, p: 'pink', r: -20 },
      ],
    });

    buildFloatingPetals(sideSvg);
  }

  function applyWindPausedState(paused) {
    const body = document.body;
    const btn = document.getElementById('btn-wind-toggle');
    if (body) {
      if (paused) {
        body.setAttribute('data-wind-paused', '1');
      } else {
        body.removeAttribute('data-wind-paused');
      }
    }
    if (btn) {
      btn.textContent = paused ? 'Angin: Jeda' : 'Angin: Hidup';
      btn.title = paused ? 'Gerakkan kembali tanaman dengan hembusan angin' : 'Hentikan sementara goyangan angin tanaman';
    }
  }

  function bindWindControls() {
    const btn = document.getElementById('btn-wind-toggle');
    let paused = false;

    if (chrome?.storage?.local) {
      chrome.storage.local.get({ [STORAGE_KEY]: false }).then((data) => {
        paused = Boolean(data?.[STORAGE_KEY]);
        applyWindPausedState(paused);
      }).catch(() => {});
    }

    btn?.addEventListener('click', () => {
      paused = !paused;
      applyWindPausedState(paused);
      chrome?.storage?.local?.set({ [STORAGE_KEY]: paused }).catch(() => {});
    });

    // Subtle pointer breeze deflection layered onto the SVG container (compositor-safe CSS custom property)
    const frame = document.querySelector('.botanical-frame');
    let rafId = null;
    let targetShift = 0;
    document.addEventListener('pointermove', (e) => {
      if (paused || !frame) return;
      const ratio = ((e.clientX / Math.max(1, window.innerWidth)) - 0.5) * 2;
      targetShift = Math.max(-2.2, Math.min(2.2, ratio * 1.8));
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        frame.style.setProperty('--wind-gust-deg', `${targetShift.toFixed(2)}deg`);
      });
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      if (!frame) return;
      frame.style.setProperty('--wind-gust-deg', '0deg');
    }, { passive: true });
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderBotanicalCanopy();
    bindWindControls();
  });
})();
