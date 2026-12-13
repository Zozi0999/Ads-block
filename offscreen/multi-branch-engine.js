import {
  dot,
  tokenizeForRec,
  cleanVideoTitle,
  cleanTagList,
  extractInlineHashtags,
  normalizeChannelName,
} from './cluster-engine.js';

export const BRANCH_SPECS = [
  { id: 'exact_twin', label: 'Mirip Inti', weight: 0.28 },
  { id: 'tag_concept', label: 'Graf Tagar', weight: 0.22 },
  { id: 'creator_vibe', label: 'Gaya & Kreator', weight: 0.18 },
  { id: 'adjacent_bridge', label: 'Eksplorasi', weight: 0.17 },
  { id: 'eccentric_gem', label: 'Eksentrisitas', weight: 0.15 },
];

const STYLE_CUE_RE = /\b(?:live|remix|cover|acoustic|akustik|tutorial|guide|course|mix|compilation|kompilasi|3d|animation|animasi|cgi|hentai|cinematic|documentary|dokumenter|podcast|reaction|review|unboxing|slowed|reverb|lofi|chill|instrumental|karaoke|playlist|episode|eps|part|highlight|gameplay|walkthrough|asmr|ai|vr|pov|amateur|homemade)\b/gi;

const headMaskCache = new Map();

function clamp01(val) {
  return Math.max(0, Math.min(1, Number(val) || 0));
}

function l2Normalize(vec) {
  const out = new Float32Array(vec.length);
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let i = 0; i < vec.length; i++) {
      out[i] = vec[i] / norm;
    }
  }
  return out;
}

function normalizedWeightedSum(parts) {
  const valid = parts.filter((p) => p && p.vec && p.vec.length > 0 && Number.isFinite(p.w));
  if (valid.length === 0) return null;
  const dim = valid[0].vec.length;
  const acc = new Float32Array(dim);
  for (const { vec, w } of valid) {
    const limit = Math.min(dim, vec.length);
    for (let d = 0; d < limit; d++) {
      acc[d] += vec[d] * w;
    }
  }
  return l2Normalize(acc);
}

function normalizedMeanList(vectors, dim) {
  if (!Array.isArray(vectors) || vectors.length === 0) return null;
  const acc = new Float32Array(dim);
  let count = 0;
  for (const v of vectors) {
    if (!v || !v.length) continue;
    for (let d = 0; d < Math.min(dim, v.length); d++) {
      acc[d] += v[d];
    }
    count += 1;
  }
  if (count === 0) return null;
  return l2Normalize(acc);
}

function getHeadMask(dim, branchIndex) {
  const safeIdx = ((branchIndex % 5) + 5) % 5;
  const key = `${dim}:${safeIdx}`;
  if (headMaskCache.has(key)) return headMaskCache.get(key);

  const mask = new Float32Array(dim);
  const blockCount = 5;
  const phase = safeIdx * ((2 * Math.PI) / blockCount);
  for (let d = 0; d < dim; d++) {
    const harmonic = 0.85 + 0.35 * Math.cos(((2 * Math.PI * d) / 48) + phase);
    const blockBonus = (Math.floor((d * blockCount) / dim) === safeIdx) ? 1.24 : 0.94;
    mask[d] = harmonic * blockBonus;
  }
  headMaskCache.set(key, mask);
  return mask;
}

/**
 * Applies a deterministic 384-D subspace head modulation per branch and re-normalizes
 * onto the unit hypersphere so each branch emphasizes complementary semantic facets.
 */
export function applyBranchSubspaceHead(vec, branchIndex) {
  if (!vec || !vec.length) return null;
  const mask = getHeadMask(vec.length, branchIndex);
  const out = new Float32Array(vec.length);
  for (let d = 0; d < vec.length; d++) {
    out[d] = vec[d] * mask[d];
  }
  return l2Normalize(out);
}

function extractStyleCues(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(STYLE_CUE_RE)) {
    const low = m[0].toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(low);
    }
  }
  return out;
}

function tokenOverlapRatio(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const tok of setA) {
    if (setB.has(tok)) shared += 1;
  }
  return shared / Math.min(setA.size, setB.size);
}

function collectInputSignals({ policy, currentVideo, clusters, likedEntries }) {
  const titles = [];
  const channels = [];
  const tags = [];
  const seenTags = new Set();
  const addTags = (arr) => {
    for (const t of cleanTagList(arr, 16)) {
      const low = t.toLowerCase();
      if (!seenTags.has(low)) {
        seenTags.add(low);
        tags.push(t);
      }
    }
  };

  if (policy === 'like_cluster' && Array.isArray(likedEntries) && likedEntries.length > 0) {
    if (Array.isArray(clusters) && clusters.length > 0) {
      for (const cl of clusters.slice(0, 3)) {
        if (cl.memberTags instanceof Set) {
          addTags(Array.from(cl.memberTags));
        }
        if (Array.isArray(cl.memberTitles)) {
          titles.push(...cl.memberTitles.slice(0, 3));
        }
        if (cl.memberChannels instanceof Set) {
          channels.push(...Array.from(cl.memberChannels).slice(0, 2));
        }
      }
    }
    for (const entry of likedEntries.slice(0, 8)) {
      if (entry?.title) titles.push(entry.title);
      if (entry?.channel) channels.push(entry.channel);
      addTags([
        ...(Array.isArray(entry?.hashtags) ? entry.hashtags : []),
        ...(Array.isArray(entry?.tags) ? entry.tags : []),
        ...extractInlineHashtags(entry?.title || ''),
      ]);
    }
  }

  if (currentVideo?.title && (policy !== 'like_cluster' || titles.length === 0)) {
    titles.unshift(currentVideo.title);
    if (currentVideo.channel) channels.unshift(currentVideo.channel);
    addTags([
      ...(Array.isArray(currentVideo.hashtags) ? currentVideo.hashtags : []),
      ...(Array.isArray(currentVideo.tags) ? currentVideo.tags : []),
      ...extractInlineHashtags(currentVideo.title),
    ]);
  }

  const primaryTitle = cleanVideoTitle(currentVideo?.title || titles[0] || '');
  const primaryTitleTokens = tokenizeForRec(primaryTitle);
  const allTitleTokens = tokenizeForRec(titles.slice(0, 4).map((t) => cleanVideoTitle(t)).join(' '));
  const uniqueTokens = Array.from(new Set([...primaryTitleTokens, ...allTitleTokens]));
  const styleCues = extractStyleCues(`${titles.join(' ')} ${tags.join(' ')}`);
  const uniqChannels = Array.from(new Set(channels.map((c) => normalizeChannelName(c)).filter(Boolean)));

  return {
    primaryTitle,
    titles,
    primaryTitleTokens,
    uniqueTokens,
    tags,
    channels: uniqChannels,
    styleCues,
  };
}

/**
 * Splits a video's title, tags, creator channel, and style signals into 5 disjoint/specialized
 * slices so each branch searches and scores from a distinct angle from the start.
 */
export function partitionInputForFiveBranches({ policy = 'current_watch_only', currentVideo = null, clusters = [], likedEntries = [] } = {}) {
  const sig = collectInputSignals({ policy, currentVideo, clusters, likedEntries });
  const words = sig.uniqueTokens;
  const splitIdx = Math.max(1, Math.ceil(words.length / 2));

  const frontWords = words.slice(0, splitIdx);
  const backWords = words.slice(splitIdx);
  const evenTags = sig.tags.filter((_, i) => i % 2 === 0);
  const oddTags = sig.tags.filter((_, i) => i % 2 === 1);
  const rareTag = sig.tags.length > 0 ? sig.tags[sig.tags.length - 1] : '';
  const tailWord = words.length >= 2 ? words[words.length - 1] : '';
  const fallbackMidWord = words[Math.min(words.length - 1, Math.floor(words.length / 2))] || words[0] || '';

  const slices = {
    exact_twin: {
      titleWords: frontWords,
      tags: [],
      channels: [],
      styleCues: [],
      wants: ['tags', 'creators'],
    },
    tag_concept: {
      titleWords: evenTags.length === 0 && fallbackMidWord ? [fallbackMidWord] : [],
      tags: evenTags,
      channels: [],
      styleCues: [],
      wants: ['tags', 'entities'],
    },
    creator_vibe: {
      titleWords: sig.channels.length === 0 && sig.styleCues.length === 0 && tailWord ? [tailWord] : [],
      tags: [],
      channels: sig.channels.slice(0, 3),
      styleCues: sig.styleCues.slice(0, 4),
      wants: ['creators', 'styleCues', 'tags'],
    },
    adjacent_bridge: {
      titleWords: backWords,
      tags: oddTags,
      channels: [],
      styleCues: [],
      wants: ['entities', 'tags', 'styleCues'],
    },
    eccentric_gem: {
      titleWords: tailWord && tailWord !== frontWords[0] ? [tailWord] : [],
      tags: rareTag ? [rareTag] : [],
      channels: [],
      styleCues: sig.styleCues.slice(0, 2),
      wants: ['rareTags', 'entities', 'creators'],
    },
  };

  const summary = {};
  for (const [bId, sl] of Object.entries(slices)) {
    summary[bId] = [
      ...sl.titleWords.slice(0, 3),
      ...sl.tags.slice(0, 3).map((t) => `#${t}`),
      ...sl.channels.slice(0, 2),
      ...sl.styleCues.slice(0, 2),
    ].slice(0, 5);
  }

  return { slices, summary, baseSignals: sig };
}

/**
 * Deterministically builds 5 distinct partitioned E5 query strings from the same input
 * so every branch inspects a non-identical facet before sharing trails cooperatively.
 */
export function buildFiveBranchQueryTexts({ policy = 'current_watch_only', currentVideo = null, clusters = [], likedEntries = [] } = {}) {
  const { slices, baseSignals } = partitionInputForFiveBranches({ policy, currentVideo, clusters, likedEntries });

  const exactStr = slices.exact_twin.titleWords.join(' ') || baseSignals.primaryTitle || 'video';
  const tagStr = slices.tag_concept.tags.join(' ') || slices.tag_concept.titleWords.join(' ') || 'topic concepts';
  const creatorParts = [
    slices.creator_vibe.channels.length > 0 ? `creator ${slices.creator_vibe.channels.join(', ')}` : '',
    slices.creator_vibe.styleCues.length > 0 ? `style format ${slices.creator_vibe.styleCues.join(' ')}` : '',
    slices.creator_vibe.titleWords.join(' '),
  ].filter(Boolean);
  const creatorStr = creatorParts.join(' | ') || 'channel style production format';

  const adjParts = [
    slices.adjacent_bridge.tags.join(' '),
    slices.adjacent_bridge.titleWords.join(' '),
    'related skills concepts variations next step',
  ].filter(Boolean);
  const adjStr = adjParts.join(' | ');

  const eccParts = [
    slices.eccentric_gem.tags.join(' '),
    slices.eccentric_gem.titleWords.join(' '),
    slices.eccentric_gem.styleCues.join(' '),
    'unusual niche creative indie mashup unique perspective',
  ].filter(Boolean);
  const eccStr = eccParts.join(' | ');

  return {
    exact_twin: `query: ${exactStr.slice(0, 250)}`,
    tag_concept: `query: ${tagStr.slice(0, 250)}`,
    creator_vibe: `query: ${creatorStr.slice(0, 250)}`,
    adjacent_bridge: `query: ${adjStr.slice(0, 250)}`,
    eccentric_gem: `query: ${eccStr.slice(0, 250)}`,
  };
}

function dissectWinningRecords(topRecords, authorBranchId) {
  const tags = [];
  const entities = [];
  const creators = [];
  const styleCues = [];
  const vectors = [];

  for (const rec of (Array.isArray(topRecords) ? topRecords : [])) {
    if (!rec) continue;
    for (const t of (rec.candTagLowSet || [])) tags.push(t);
    for (const tok of (rec.candTitleTokens || [])) {
      if (tok.length >= 3) entities.push(tok);
    }
    if (rec.candChannelLow) creators.push(rec.candChannelLow);
    for (const sc of (rec.styleCues || [])) styleCues.push(sc);
    if (rec.rawVec && rec.rawVec.length > 0) vectors.push(rec.rawVec);
  }

  return { authorBranchId, tags, entities, creators, styleCues, vectors };
}

function createEmbeddingTrailBlackboard(initialSignals = {}) {
  const pools = {
    tags: new Map(),
    entities: new Map(),
    creators: new Map(),
    styleCues: new Map(),
  };
  const vectorsByBranch = new Map();
  const arrivalOrder = [];
  let trailsShared = 0;
  let handoffCount = 0;

  const upsert = (map, val, author) => {
    const clean = String(val || '').trim().toLowerCase();
    if (!clean || clean.length < 2) return;
    let entry = map.get(clean);
    if (!entry) {
      entry = { count: 0, authors: new Set() };
      map.set(clean, entry);
    }
    entry.count += 1;
    if (author) entry.authors.add(author);
  };

  for (const t of (initialSignals.tags || [])) upsert(pools.tags, t, 'seed');
  for (const w of (initialSignals.uniqueTokens || [])) {
    if (w.length >= 3) upsert(pools.entities, w, 'seed');
  }
  for (const ch of (initialSignals.channels || [])) upsert(pools.creators, ch, 'seed');
  for (const sc of (initialSignals.styleCues || [])) upsert(pools.styleCues, sc, 'seed');

  const activeBranches = new Set();

  function publishTrail(authorBranchId, dissected) {
    if (!dissected) return;
    if (authorBranchId && !arrivalOrder.includes(authorBranchId)) {
      arrivalOrder.push(authorBranchId);
    }
    if (authorBranchId) activeBranches.add(authorBranchId);

    for (const t of (dissected.tags || [])) upsert(pools.tags, t, authorBranchId);
    for (const e of (dissected.entities || [])) upsert(pools.entities, e, authorBranchId);
    for (const c of (dissected.creators || [])) upsert(pools.creators, c, authorBranchId);
    for (const sc of (dissected.styleCues || [])) upsert(pools.styleCues, sc, authorBranchId);

    if (Array.isArray(dissected.vectors) && dissected.vectors.length > 0 && authorBranchId) {
      const existing = vectorsByBranch.get(authorBranchId) || [];
      vectorsByBranch.set(authorBranchId, [...existing, ...dissected.vectors].slice(0, 6));
    }
    trailsShared += 1;
  }

  function computeCompleteness() {
    const ePts = Math.min(25, (pools.entities.size / 6) * 25);
    const tPts = Math.min(25, (pools.tags.size / 10) * 25);
    const cPts = Math.min(20, (pools.creators.size / 4) * 20);
    const sPts = Math.min(15, (pools.styleCues.size / 2) * 15);
    const aPts = Math.min(15, (activeBranches.size / 4) * 15);
    const score = Math.round(ePts + tPts + cPts + sPts + aPts);
    return {
      score,
      isComplete: score >= 90,
      counts: {
        entities: pools.entities.size,
        tags: pools.tags.size,
        creators: pools.creators.size,
        styleCues: pools.styleCues.size,
        authors: activeBranches.size,
      },
    };
  }

  function getKeysFromOtherAuthors(poolMap, receiverBranchId, { rarestFirst = false, max = 10 } = {}) {
    const entries = [];
    for (const [key, meta] of poolMap.entries()) {
      const fromOther = Array.from(meta.authors).some((a) => a !== receiverBranchId && a !== 'seed');
      if (!fromOther) continue;
      entries.push({ key, count: meta.count, authorsCount: meta.authors.size });
    }
    entries.sort((a, b) => (rarestFirst ? a.count - b.count : b.count - a.count));
    return entries.slice(0, max).map((e) => e.key);
  }

  function consumeTrailsFor(receiverBranchId, dim) {
    const isEcc = receiverBranchId === 'eccentric_gem';
    const siblingVectors = [];
    for (const [author, vecs] of vectorsByBranch.entries()) {
      if (author === receiverBranchId) continue;
      siblingVectors.push(...vecs);
    }
    const siblingVec = normalizedMeanList(siblingVectors, dim);
    const teammateTags = new Set(getKeysFromOtherAuthors(pools.tags, receiverBranchId, { rarestFirst: isEcc, max: 12 }));
    const teammateEntities = new Set(getKeysFromOtherAuthors(pools.entities, receiverBranchId, { rarestFirst: isEcc, max: 12 }));
    const teammateCreators = new Set(getKeysFromOtherAuthors(pools.creators, receiverBranchId, { rarestFirst: false, max: 6 }));
    const teammateStyleCues = new Set(getKeysFromOtherAuthors(pools.styleCues, receiverBranchId, { rarestFirst: isEcc, max: 6 }));

    if (siblingVec || teammateTags.size > 0 || teammateEntities.size > 0 || teammateCreators.size > 0) {
      handoffCount += 1;
    }
    return {
      siblingVec,
      teammateTags,
      teammateEntities,
      teammateCreators,
      teammateStyleCues,
    };
  }

  function getStats(roundsRun, partitionSlices) {
    const comp = computeCompleteness();
    const harvestedTags = Array.from(pools.tags.entries())
      .filter(([, meta]) => Array.from(meta.authors).some((a) => a !== 'seed'))
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 10)
      .map(([tag]) => tag);

    return {
      roundsRun,
      completenessScore: comp.score,
      arrivalOrder: [...arrivalOrder],
      trailsShared,
      handoffCount,
      harvestedTagCount: harvestedTags.length,
      harvestedTags,
      partitionSlices,
      poolCounts: comp.counts,
    };
  }

  return { publishTrail, computeCompleteness, consumeTrailsFor, getStats };
}

function prepareCandidateRecord(cand, cVec, tagTrust, anchorSignals, clusters, totalClusterWeight) {
  const candTitle = cleanVideoTitle(cand.title || '');
  const candMetaClean = String(cand.meta || '').replace(/#[\p{L}\p{N}_]{2,36}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const candTags = cleanTagList([
    ...(Array.isArray(cand.tags) ? cand.tags : []),
    ...extractInlineHashtags(cand.title || ''),
    ...extractInlineHashtags(cand.meta || ''),
  ], 10);
  const candChannelRaw = normalizeChannelName(cand.channel || '');
  const candChannelLow = candChannelRaw.toLowerCase();
  const trustedTags = tagTrust < 0.45 ? [] : candTags;
  const candTitleTokens = new Set(tokenizeForRec(candTitle));
  const candAllTokens = new Set([
    ...candTitleTokens,
    ...tokenizeForRec(trustedTags.join(' ')),
    ...(tagTrust >= 0.45 ? tokenizeForRec(candMetaClean) : []),
  ]);
  const candTagLowSet = new Set(trustedTags.map((t) => t.toLowerCase()));
  const styleCues = new Set(extractStyleCues(`${candTitle} ${trustedTags.join(' ')} ${candMetaClean}`));

  const headVecs = BRANCH_SPECS.map((_, idx) => applyBranchSubspaceHead(cVec, idx));

  let clusterInfo = null;
  if (Array.isArray(clusters) && clusters.length > 0) {
    let bestCluster = clusters[0];
    let bestScore = -Infinity;
    let bestSemantic = 0;

    for (const cluster of clusters) {
      const share = cluster.weight / Math.max(1e-9, totalClusterWeight);
      const centroidSim = dot(cVec, cluster.centroid);
      let maxMemberSim = -Infinity;
      for (const mv of cluster.memberVectors || []) {
        const ms = dot(cVec, mv);
        if (ms > maxMemberSim) maxMemberSim = ms;
      }
      const semantic = maxMemberSim > -Infinity
        ? (0.62 * centroidSim + 0.38 * maxMemberSim)
        : centroidSim;

      let bonus = 0.08 * share;
      if (candChannelLow && cluster.memberChannels?.has(candChannelLow)) {
        bonus += 0.04;
      }
      if (cluster.memberTags?.size > 0) {
        let matched = 0;
        for (const ct of cluster.memberTags) {
          if (candTagLowSet.has(ct) || candAllTokens.has(ct)) matched += 1;
        }
        if (matched > 0) {
          bonus += Math.min(0.14, 0.06 + (matched - 1) * 0.04) * tagTrust;
        }
      }
      const score = semantic + bonus;
      if (score > bestScore) {
        bestScore = score;
        bestSemantic = semantic;
        bestCluster = cluster;
      }
    }

    clusterInfo = {
      clusterId: bestCluster.id,
      clusterLabel: bestCluster.label,
      clusterSharePercent: bestCluster.sharePercent,
      clusterWeightRatio: bestCluster.weight / Math.max(1e-9, totalClusterWeight),
      semantic: bestSemantic,
      composite: bestScore,
    };
  }

  return {
    cand,
    id: cand.id,
    candTitle,
    candTitleTokens,
    candAllTokens,
    candTagLowSet,
    candChannelLow,
    styleCues,
    tagTrust,
    rawVec: cVec,
    headVecs,
    titleOverlap: tokenOverlapRatio(anchorSignals.titleTokenSet, candTitleTokens),
    clusterInfo,
    discoveryBranch: cand.discoveryBranch || null,
  };
}

async function scoreSingleBranchAsync(spec, branchIdx, shared) {
  const {
    policy,
    anchorSignals,
    branchHeadQueryVec,
    poolCentroidHead,
    adjResidualVec,
    eccentricVec,
    anchorBridgeVec,
    records,
    trails = null,
  } = shared;

  // Cooperative microtask yield so parallel branches schedule concurrently
  await Promise.resolve();

  const items = [];
  for (const rec of records) {
    const cHead = rec.headVecs[branchIdx];
    const querySim = branchHeadQueryVec ? dot(cHead, branchHeadQueryVec) : 0;
    const rawBridgeSim = anchorBridgeVec ? dot(rec.rawVec, anchorBridgeVec) : querySim;
    const bridgeSim = (policy === 'like_cluster' && rec.clusterInfo)
      ? Math.max(rawBridgeSim, rec.clusterInfo.semantic)
      : rawBridgeSim;
    const titleOv = rec.titleOverlap;
    const tagTrust = rec.tagTrust;

    let tagMatched = 0;
    for (const t of anchorSignals.tagLowSet) {
      if (rec.candTagLowSet.has(t) || rec.candAllTokens.has(t)) tagMatched += 1;
    }

    // Cooperative trail boost from faster sibling branches
    let teammateBonus = 0;
    if (trails) {
      let tHits = 0;
      for (const tt of (trails.teammateTags || [])) {
        if (rec.candTagLowSet.has(tt) || rec.candAllTokens.has(tt)) tHits += 1;
      }
      let eHits = 0;
      for (const te of (trails.teammateEntities || [])) {
        if (rec.candAllTokens.has(te)) eHits += 1;
      }
      const cHit = rec.candChannelLow && trails.teammateCreators?.has(rec.candChannelLow) ? 1 : 0;
      let sHits = 0;
      for (const sc of (trails.teammateStyleCues || [])) {
        if (rec.styleCues.has(sc)) sHits += 1;
      }
      if (spec.id === 'tag_concept') {
        teammateBonus = Math.min(0.07, tHits * 0.025 + eHits * 0.01) * tagTrust;
      } else if (spec.id === 'creator_vibe') {
        teammateBonus = Math.min(0.07, cHit * 0.04 + sHits * 0.02 + tHits * 0.01);
      } else if (spec.id === 'eccentric_gem') {
        teammateBonus = bridgeSim >= 0.20 ? Math.min(0.06, tHits * 0.02 + sHits * 0.02 + cHit * 0.015) : 0;
      } else {
        teammateBonus = Math.min(0.065, tHits * 0.02 + eHits * 0.015 + cHit * 0.015) * tagTrust;
      }
    }

    const sameChannel = rec.candChannelLow && anchorSignals.channelLowSet.has(rec.candChannelLow);
    let styleMatched = 0;
    for (const sc of anchorSignals.styleSet) {
      if (rec.styleCues.has(sc)) styleMatched += 1;
    }

    let clusterBoost = 0;
    if (policy === 'like_cluster' && rec.clusterInfo) {
      clusterBoost = 0.14 * rec.clusterInfo.semantic + 0.08 * rec.clusterInfo.clusterWeightRatio;
    }

    const originBoost = (rec.discoveryBranch === spec.id && bridgeSim >= 0.22) ? 0.035 : 0;

    let branchScore = 0;
    let eccentricityScore = 0;
    let eligible = true;

    if (spec.id === 'exact_twin') {
      const twinAlign = rec.clusterInfo ? Math.max(querySim, rec.clusterInfo.semantic) : querySim;
      branchScore = 0.72 * twinAlign + 0.14 * titleOv + Math.min(0.08, tagMatched * 0.025) * tagTrust + clusterBoost + originBoost + teammateBonus;
      eccentricityScore = Math.round(clamp01(1 - twinAlign) * 25);
      eligible = branchScore >= 0.34;
    } else if (spec.id === 'tag_concept') {
      const tagRatio = anchorSignals.tagLowSet.size > 0
        ? Math.min(1, tagMatched / Math.min(4, anchorSignals.tagLowSet.size))
        : 0;
      const antiTitleClone = titleOv > 0.72 ? (titleOv - 0.72) * 0.22 : 0;
      branchScore = 0.56 * querySim + 0.26 * tagRatio * tagTrust + 0.12 * (1 - titleOv) * clamp01(bridgeSim) + 0.8 * clusterBoost + originBoost + teammateBonus - antiTitleClone;
      eccentricityScore = Math.round(clamp01(0.35 + (1 - titleOv) * 0.45) * 60);
      eligible = bridgeSim >= 0.22 && branchScore >= 0.31;
    } else if (spec.id === 'creator_vibe') {
      const styleScore = anchorSignals.styleSet.size > 0
        ? Math.min(1, styleMatched / Math.min(2, anchorSignals.styleSet.size))
        : (rec.styleCues.size > 0 ? 0.25 : 0);
      branchScore = 0.58 * querySim + (sameChannel ? 0.22 : 0) + 0.16 * styleScore + 0.75 * clusterBoost + originBoost + teammateBonus;
      eccentricityScore = Math.round(clamp01(0.25 + styleScore * 0.4) * 55);
      eligible = bridgeSim >= 0.20 && branchScore >= 0.30;
    } else if (spec.id === 'adjacent_bridge') {
      const adjSim = adjResidualVec ? dot(cHead, adjResidualVec) : querySim;
      const bridgeBand = Math.exp(-Math.pow((bridgeSim - 0.54) / 0.24, 2));
      const nonCloneNovelty = clamp01(1 - titleOv);
      const clonePenalty = titleOv > 0.58 ? (titleOv - 0.58) * 0.35 : 0;
      branchScore = 0.44 * adjSim + 0.28 * bridgeBand + 0.16 * nonCloneNovelty + 0.65 * clusterBoost + originBoost + teammateBonus - clonePenalty;
      eccentricityScore = Math.round(clamp01(0.45 * bridgeBand + 0.55 * nonCloneNovelty) * 78);
      eligible = bridgeSim >= 0.22 && bridgeSim <= 0.86 && branchScore >= 0.31;
    } else {
      const poolSim = poolCentroidHead ? dot(cHead, poolCentroidHead) : 0.5;
      const poolDistance = clamp01((1 - poolSim) / 0.65);
      const eccProj = eccentricVec ? clamp01((dot(cHead, eccentricVec) + 0.15) / 0.75) : poolDistance;
      const bridgeBell = Math.exp(-Math.pow((bridgeSim - 0.45) / 0.20, 2));
      const noisePenalty = bridgeSim < 0.20 ? 0.38 : 0;
      const novelty = clamp01(1 - titleOv);

      branchScore =
        0.34 * poolDistance +
        0.24 * eccProj +
        0.22 * bridgeBell +
        0.12 * novelty +
        0.45 * clusterBoost +
        originBoost +
        teammateBonus -
        noisePenalty;

      const rawEccPct = Math.round(clamp01(0.50 * poolDistance + 0.30 * eccProj + 0.20 * novelty) * 100);
      eccentricityScore = bridgeSim < 0.20 ? Math.min(20, rawEccPct) : Math.max(25, Math.min(99, rawEccPct));
      eligible = bridgeSim >= 0.20 && branchScore >= 0.30;
    }

    const directSim = clamp01(bridgeSim);
    const matchPercent = Math.max(1, Math.min(99, Math.round(((branchScore - 0.16) / 0.72) * 99)));
    items.push({
      id: rec.id,
      rec,
      branchId: spec.id,
      branchLabel: spec.label,
      score: Number(branchScore.toFixed(4)),
      directSim: Number(directSim.toFixed(4)),
      matchPercent,
      eccentricityScore,
      eligible,
    });
  }

  items.sort((a, b) => b.score - a.score);
  return { spec, branchIdx, items };
}

function fuseParallelBranches(branchOutputs, records, clusters, policy, startedAtMs, trailStats = null) {
  const claimedIds = new Set();
  const claimedTitleTokens = [];
  const pickedPerBranch = new Map(BRANCH_SPECS.map((s) => [s.id, 0]));
  const branchTopMatch = new Map(BRANCH_SPECS.map((s) => [s.id, 0]));

  const cursors = branchOutputs.map(() => 0);
  const fused = [];

  const isNearDupTitle = (tokens) => {
    if (!tokens || tokens.size < 3) return false;
    for (const prev of claimedTitleTokens) {
      if (tokenOverlapRatio(tokens, prev) >= 0.82) return true;
    }
    return false;
  };

  const peekEligible = (bPos, allowNearDup = false) => {
    const out = branchOutputs[bPos];
    while (cursors[bPos] < out.items.length) {
      const it = out.items[cursors[bPos]];
      if (!it.eligible || claimedIds.has(it.id)) {
        cursors[bPos] += 1;
        continue;
      }
      if (!allowNearDup && isNearDupTitle(it.rec.candTitleTokens)) {
        cursors[bPos] += 1;
        continue;
      }
      return it;
    }
    return null;
  };

  // Sainte-Laguë proportional fusion across the 5 cooperative branches
  while (true) {
    let bestBranchPos = -1;
    let bestPriority = -Infinity;
    let bestItem = null;

    for (let bPos = 0; bPos < branchOutputs.length; bPos++) {
      const candidateItem = peekEligible(bPos, false);
      if (!candidateItem) continue;
      const spec = branchOutputs[bPos].spec;
      const picked = pickedPerBranch.get(spec.id) || 0;
      const priority = (spec.weight / (picked + 0.5)) * (0.58 + 0.42 * Math.max(0, candidateItem.score));
      if (priority > bestPriority) {
        bestPriority = priority;
        bestBranchPos = bPos;
        bestItem = candidateItem;
      }
    }

    if (bestBranchPos < 0 || !bestItem) break;

    cursors[bestBranchPos] += 1;
    claimedIds.add(bestItem.id);
    if (bestItem.rec.candTitleTokens.size >= 3) {
      claimedTitleTokens.push(bestItem.rec.candTitleTokens);
    }
    pickedPerBranch.set(bestItem.branchId, (pickedPerBranch.get(bestItem.branchId) || 0) + 1);
    branchTopMatch.set(bestItem.branchId, Math.max(branchTopMatch.get(bestItem.branchId) || 0, bestItem.matchPercent));
    fused.push({ ...bestItem, isLowMatch: false });
  }

  const byIdBest = new Map();
  for (const out of branchOutputs) {
    for (const it of out.items) {
      if (claimedIds.has(it.id)) continue;
      const prev = byIdBest.get(it.id);
      if (!prev || it.score > prev.score) {
        byIdBest.set(it.id, it);
      }
    }
  }
  const leftovers = Array.from(byIdBest.values()).sort((a, b) => b.score - a.score);
  for (const tail of leftovers) {
    if (claimedIds.has(tail.id)) continue;
    claimedIds.add(tail.id);
    fused.push({
      ...tail,
      isLowMatch: !tail.eligible || tail.matchPercent < 28,
    });
  }

  const results = fused.map((item, idx) => {
    const ci = item.rec.clusterInfo;
    return {
      id: item.id,
      score: item.score,
      directSim: item.directSim,
      matchPercent: item.matchPercent,
      branchId: item.branchId,
      branchLabel: item.branchLabel,
      eccentricityScore: item.eccentricityScore,
      fusionRank: idx + 1,
      clusterId: ci ? ci.clusterId : 0,
      clusterLabel: ci ? ci.clusterLabel : item.branchLabel,
      clusterSharePercent: ci ? ci.clusterSharePercent : 0,
      isStrongMatch: item.matchPercent >= 50 || (item.branchId === 'eccentric_gem' && item.eccentricityScore >= 60 && !item.isLowMatch),
      isLowMatch: Boolean(item.isLowMatch),
    };
  });

  const branchSummaries = BRANCH_SPECS.map((spec) => ({
    id: spec.id,
    label: spec.label,
    weightPercent: Math.round(spec.weight * 100),
    count: pickedPerBranch.get(spec.id) || 0,
    topMatchPercent: branchTopMatch.get(spec.id) || 0,
  }));

  const clusterSummaries = (clusters || []).map((c) => ({
    id: c.id,
    label: c.label,
    likeCount: c.likeCount,
    sharePercent: c.sharePercent,
  }));

  return {
    policy,
    clusters: clusterSummaries,
    branches: branchSummaries,
    results,
    parallelBranches: BRANCH_SPECS.length,
    parallelTimingMs: Number(Math.max(0.1, performance.now() - startedAtMs).toFixed(2)),
    trailStats,
  };
}

/**
 * Runs a partitioned-input 2-round cooperative 5-branch embedding swarm via `Promise.all`
 * where faster branches dissect winning candidates onto a shared Trail Blackboard to enrich siblings.
 */
export async function runFiveParallelBranches({
  policy = 'current_watch_only',
  anchorContext = {},
  clusters = [],
  branchQueryVectors = {},
  candidates = [],
  candidateVectors = new Map(),
  tagTrustMap = new Map(),
} = {}) {
  const startedAtMs = performance.now();
  const clusterSummaries = (clusters || []).map((c) => ({
    id: c.id,
    label: c.label,
    likeCount: c.likeCount,
    sharePercent: c.sharePercent,
  }));

  const emptyBranches = BRANCH_SPECS.map((s) => ({
    id: s.id,
    label: s.label,
    weightPercent: Math.round(s.weight * 100),
    count: 0,
    topMatchPercent: 0,
  }));

  if (!Array.isArray(candidates) || candidates.length === 0) {
    return {
      policy,
      clusters: clusterSummaries,
      branches: emptyBranches,
      results: [],
      parallelBranches: BRANCH_SPECS.length,
      parallelTimingMs: 0,
      trailStats: null,
    };
  }

  const partition = partitionInputForFiveBranches({
    policy,
    currentVideo: anchorContext.currentVideo,
    clusters,
    likedEntries: anchorContext.likedEntries,
  });
  const inputSig = partition.baseSignals;
  const anchorSignals = {
    titleTokenSet: new Set(tokenizeForRec(inputSig.primaryTitle)),
    tagLowSet: new Set(inputSig.tags.map((t) => t.toLowerCase())),
    channelLowSet: new Set(inputSig.channels.map((c) => c.toLowerCase())),
    styleSet: new Set(inputSig.styleCues),
  };

  const totalClusterWeight = Math.max(1e-9, (clusters || []).reduce((s, c) => s + (c.weight || 0), 0));
  const records = [];
  for (const cand of candidates) {
    if (!cand?.title) continue;
    const cVec = candidateVectors instanceof Map ? candidateVectors.get(cand.id) : candidateVectors?.[cand.id];
    if (!cVec || !cVec.length) continue;
    const tagTrust = (tagTrustMap instanceof Map ? tagTrustMap.get(cand.id) : tagTrustMap?.[cand.id]) ?? 1.0;
    records.push(prepareCandidateRecord(cand, cVec, tagTrust, anchorSignals, clusters, totalClusterWeight));
  }

  if (records.length === 0) {
    return {
      policy,
      clusters: clusterSummaries,
      branches: emptyBranches,
      results: [],
      parallelBranches: BRANCH_SPECS.length,
      parallelTimingMs: 0,
      trailStats: null,
    };
  }

  const dim = records[0].rawVec.length;
  const poolMeanRaw = new Float32Array(dim);
  for (const r of records) {
    for (let d = 0; d < dim; d++) poolMeanRaw[d] += r.rawVec[d];
  }
  const poolCentroidRaw = l2Normalize(poolMeanRaw);
  const poolCentroidHead = applyBranchSubspaceHead(poolCentroidRaw, 4);

  const exactHead = applyBranchSubspaceHead(branchQueryVectors.exact_twin || anchorContext.fallbackVec, 0);
  const tagHead = applyBranchSubspaceHead(branchQueryVectors.tag_concept || branchQueryVectors.exact_twin, 1);
  const creatorHead = applyBranchSubspaceHead(branchQueryVectors.creator_vibe || branchQueryVectors.exact_twin, 2);
  const adjRawHead = applyBranchSubspaceHead(branchQueryVectors.adjacent_bridge || branchQueryVectors.tag_concept || branchQueryVectors.exact_twin, 3);
  const eccRawHead = applyBranchSubspaceHead(branchQueryVectors.eccentric_gem || branchQueryVectors.adjacent_bridge || branchQueryVectors.exact_twin, 4);

  const contextHead3 = applyBranchSubspaceHead(anchorContext.fallbackVec || branchQueryVectors.exact_twin, 3);
  const titleHead3 = applyBranchSubspaceHead(branchQueryVectors.exact_twin || anchorContext.fallbackVec, 3);
  const adjResidualVec = normalizedWeightedSum([
    { vec: contextHead3, w: 0.72 },
    { vec: titleHead3, w: -0.42 },
    { vec: adjRawHead, w: 0.55 },
  ]) || adjRawHead;

  const eccBridgeHead = applyBranchSubspaceHead(anchorContext.fallbackVec || branchQueryVectors.exact_twin, 4);
  const poolProj = eccRawHead && poolCentroidHead ? dot(eccRawHead, poolCentroidHead) : 0;
  const eccentricVec = normalizedWeightedSum([
    { vec: eccRawHead, w: 1.0 },
    { vec: poolCentroidHead, w: -poolProj },
    { vec: eccBridgeHead, w: 0.40 },
  ]) || eccRawHead;

  const branchHeadQueryVecs = [exactHead, tagHead, creatorHead, adjResidualVec, eccentricVec];
  const anchorBridgeVec = l2Normalize(
    anchorContext.fallbackVec || branchQueryVectors.exact_twin || records[0].rawVec
  );

  const blackboard = createEmbeddingTrailBlackboard(inputSig);
  const round1PublishedIds = new Set();

  // Round 1: all 5 partitioned branches race in parallel; faster winners immediately publish trails
  const round1Outputs = await Promise.all(
    BRANCH_SPECS.map((spec, idx) =>
      scoreSingleBranchAsync(spec, idx, {
        policy,
        anchorSignals,
        branchHeadQueryVec: branchHeadQueryVecs[idx],
        poolCentroidHead,
        adjResidualVec,
        eccentricVec,
        anchorBridgeVec,
        records,
      }).then((out) => {
        const winners = out.items.filter((it) => it.eligible).slice(0, 3);
        const topRecs = (winners.length > 0 ? winners : out.items.slice(0, 2)).map((it) => {
          round1PublishedIds.add(it.id);
          return it.rec;
        });
        blackboard.publishTrail(spec.id, dissectWinningRecords(topRecs, spec.id));
        return out;
      })
    )
  );

  let finalOutputs = round1Outputs;
  let roundsRun = 1;

  // Round 2: cooperative refinement using cross-branch trails left on the Blackboard
  if (records.length >= 8 && (!blackboard.computeCompleteness().isComplete || blackboard.getStats(1, partition.summary).trailsShared > 0)) {
    roundsRun = 2;
    const round2Outputs = await Promise.all(
      BRANCH_SPECS.map((spec, idx) => {
        const trails = blackboard.consumeTrailsFor(spec.id, dim);
        const sibHead = trails.siblingVec ? applyBranchSubspaceHead(trails.siblingVec, idx) : null;
        let refinedQuery = branchHeadQueryVecs[idx];
        let refinedAdj = adjResidualVec;
        let refinedEcc = eccentricVec;

        if (sibHead && refinedQuery) {
          if (idx <= 2) {
            refinedQuery = normalizedWeightedSum([
              { vec: refinedQuery, w: 0.74 },
              { vec: sibHead, w: 0.26 },
            ]) || refinedQuery;
          } else if (idx === 3) {
            const sibOrthoRef = exactHead ? applyBranchSubspaceHead(branchQueryVectors.exact_twin || anchorContext.fallbackVec, 3) : null;
            const proj = sibOrthoRef ? dot(sibHead, sibOrthoRef) : 0;
            const orthoSib = normalizedWeightedSum([
              { vec: sibHead, w: 1.0 },
              { vec: sibOrthoRef, w: -proj },
            ]) || sibHead;
            refinedAdj = normalizedWeightedSum([
              { vec: adjResidualVec, w: 0.72 },
              { vec: orthoSib, w: 0.28 },
            ]) || adjResidualVec;
            refinedQuery = refinedAdj;
          } else {
            const projPool = poolCentroidHead ? dot(sibHead, poolCentroidHead) : 0;
            const orthoEccSib = normalizedWeightedSum([
              { vec: sibHead, w: 1.0 },
              { vec: poolCentroidHead, w: -projPool },
            ]) || sibHead;
            refinedEcc = normalizedWeightedSum([
              { vec: eccentricVec, w: 0.72 },
              { vec: orthoEccSib, w: 0.28 },
            ]) || eccentricVec;
            refinedQuery = refinedEcc;
          }
        }

        return scoreSingleBranchAsync(spec, idx, {
          policy,
          anchorSignals,
          branchHeadQueryVec: refinedQuery,
          poolCentroidHead,
          adjResidualVec: refinedAdj,
          eccentricVec: refinedEcc,
          anchorBridgeVec,
          records,
          trails,
        }).then((out) => {
          const freshTop = out.items.filter((it) => it.eligible && !round1PublishedIds.has(it.id)).slice(0, 2);
          if (freshTop.length > 0) {
            blackboard.publishTrail(spec.id, dissectWinningRecords(freshTop.map((x) => x.rec), spec.id));
          }
          return out;
        });
      })
    );
    finalOutputs = round2Outputs;
  }

  const trailStats = blackboard.getStats(roundsRun, partition.summary);
  return fuseParallelBranches(finalOutputs, records, clusters, policy, startedAtMs, trailStats);
}
