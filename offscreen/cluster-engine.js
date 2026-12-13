const REC_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'how', 'what', 'when',
  'where', 'why', 'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but', 'all', 'out',
  'about', 'into', 'over', 'after', 'video', 'videos', 'official', 'full', 'part', 'eps',
  'dan', 'yang', 'untuk', 'dengan', 'dari', 'ini', 'itu', 'pada', 'ke', 'di', 'cara',
  'lengkap', 'terbaru', 'pemula', 'tutorial', 'bagian', 'episode', 'hd', '4k',
]);

const TAG_NOISE_RE = /^(?:video|videos|hd|1080p|720p|4k|full|official|youtube|shorts|viral|fyp[\p{L}\p{N}_シ゚]*|foryou(?:page)?|viraltiktok|viral[\p{L}\p{N}_]*|tiktok[\p{L}\p{N}_]*|blowthisup[\p{L}\p{N}_]*|reels?|masukberanda|xyzbca|beranda|trend(?:ing)?[\p{L}\p{N}_]*|entertainment|people & blogs|howto & style|clip|new|best|top|capcut|editz?|relatable|real)$/iu;
const EPISODE_TOKEN_RE = /^(?:ep|eps|episode|part|bagian|bab|vol|volume|season|s\d+|e\d+|\d+)$/i;

export function tokenizeForRec(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\bc\+\+/g, ' cpp ')
    .replace(/\bc#/g, ' csharp ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !REC_STOPWORDS.has(w));
}

export function normalizeChannelName(raw) {
  return String(raw || '')
    .replace(/[\p{So}\uFE0E\uFE0F\u200D]+/gu, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function extractInlineHashtags(text, max = 8) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(/#([\p{L}\p{N}_]{2,36})/gu)) {
    const tag = m[1].trim();
    const low = tag.toLowerCase();
    if (!tag || seen.has(low) || TAG_NOISE_RE.test(low)) continue;
    seen.add(low);
    out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanVideoTitle(raw) {
  const noEmojiRaw = String(raw || '')
    .replace(/[\p{So}\uFE0E\uFE0F\u200D]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let cleaned = noEmojiRaw
    .replace(/#[\p{L}\p{N}_][^\s#]{1,47}/gu, ' ')
    .replace(/[(\[{]\s*(?:official\s*(?:music\s*)?(?:video|audio)|4k\s*remaster(?:ed)?|remastered|full\s*hd|hd|1080p|4k|lyrics?|mv|official)\s*[)\]}]/gi, ' ')
    .replace(/\[(full)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 3) {
    cleaned = noEmojiRaw.replace(/#[\p{L}\p{N}_][^\s#]{1,47}/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  if (cleaned.length < 3) {
    const tagFallback = extractInlineHashtags(noEmojiRaw, 8).join(' ');
    if (tagFallback.length >= 2) cleaned = tagFallback;
  }
  return (cleaned || noEmojiRaw.replace(/#/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 180);
}

export function cleanTagList(list, max = 12) {
  const out = [];
  const seen = new Set();
  for (const raw of (Array.isArray(list) ? list : [])) {
    const cleaned = String(raw || '')
      .replace(/[\p{So}\uFE0E\uFE0F\u200D]+/gu, '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    const low = cleaned.toLowerCase();
    if (cleaned.length < 2 || seen.has(low) || TAG_NOISE_RE.test(low)) continue;
    seen.add(low);
    out.push(cleaned);
    if (out.length >= max) break;
  }
  return out;
}

export function dot(vecA, vecB) {
  let sum = 0;
  const len = Math.min(vecA?.length || 0, vecB?.length || 0);
  for (let i = 0; i < len; i++) {
    sum += vecA[i] * vecB[i];
  }
  return sum;
}

function normalizedMean(vectors, dim) {
  const out = new Float32Array(dim);
  if (!vectors || vectors.length === 0) return out;
  for (const v of vectors) {
    for (let d = 0; d < Math.min(dim, v.length); d++) {
      out[d] += v[d];
    }
  }
  let normSq = 0;
  for (let d = 0; d < dim; d++) {
    normSq += out[d] * out[d];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let d = 0; d < dim; d++) out[d] /= norm;
  }
  return out;
}

function computeIntegerPercentages(fractions) {
  if (!fractions || fractions.length === 0) return [];
  const raw = fractions.map((f) => Math.max(1, f * 100));
  const ints = raw.map((r) => Math.floor(r));
  let diff = 100 - ints.reduce((a, b) => a + b, 0);
  const order = raw.map((_, i) => i).sort((a, b) => (raw[b] - ints[b]) - (raw[a] - ints[a]));
  let idx = 0;
  while (diff > 0) {
    ints[order[idx % order.length]] += 1;
    diff -= 1;
    idx += 1;
  }
  while (diff < 0) {
    let maxIdx = 0;
    for (let i = 1; i < ints.length; i++) {
      if (ints[i] > ints[maxIdx]) maxIdx = i;
    }
    if (ints[maxIdx] <= 1) break;
    ints[maxIdx] -= 1;
    diff += 1;
  }
  return ints;
}

function deriveClusterLabel(members) {
  const tagFreq = new Map();
  for (const m of members) {
    const entry = m.entry || {};
    const tags = cleanTagList([
      ...(Array.isArray(entry.hashtags) ? entry.hashtags : []),
      ...(Array.isArray(entry.tags) ? entry.tags : []),
      ...extractInlineHashtags(entry.title),
    ], 8);
    for (const t of tags) {
      const low = t.toLowerCase();
      const prev = tagFreq.get(low);
      tagFreq.set(low, { label: prev?.label || t, count: (prev?.count || 0) + 1 });
    }
  }
  if (tagFreq.size > 0) {
    let best = null;
    for (const item of tagFreq.values()) {
      if (!best || item.count > best.count) best = item;
    }
    if (best?.label) {
      const formatted = best.label.startsWith('#') ? best.label : `#${best.label}`;
      return formatted.slice(0, 24);
    }
  }

  const tokFreq = new Map();
  for (const m of members) {
    const clean = cleanVideoTitle(m.entry?.title || '');
    for (const tok of tokenizeForRec(clean)) {
      if (tok.length < 3 || EPISODE_TOKEN_RE.test(tok)) continue;
      tokFreq.set(tok, (tokFreq.get(tok) || 0) + 1);
    }
  }
  if (tokFreq.size > 0) {
    const topToks = Array.from(tokFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([tok]) => tok.charAt(0).toUpperCase() + tok.slice(1))
      .join(' ');
    if (topToks) return topToks.slice(0, 24);
  }

  return cleanVideoTitle(members[0]?.entry?.title || '').slice(0, 24) || 'Topik';
}

/**
 * Resolves platform clustering policy from hostname & mode:
 * - TikTok: `like_cluster` across feed & scroll streams (Likes + Reposts)
 * - YouTube: `like_cluster` on Homepage feed (`mode === 'feed'`), `current_watch_only` when actively watching (`mode === 'watch'`)
 * - XVideos: `current_watch_only` when watching (`mode === 'watch'`), `like_cluster` on Homepage feed (`mode === 'feed'` when user liked videos)
 */
export function resolvePolicy(rawHost, mode = '') {
  const h = String(rawHost || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:www|m|mobile)\./, '')
    .replace(/\.$/, '');
  if (h === 'tiktok.com' || h.endsWith('.tiktok.com')) {
    return 'like_cluster';
  }
  if (h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be' || h.endsWith('.youtu.be')) {
    return mode === 'watch' ? 'current_watch_only' : 'like_cluster';
  }
  if (h === 'xvideos.com' || h.endsWith('.xvideos.com')) {
    return mode === 'feed' ? 'like_cluster' : 'current_watch_only';
  }
  return 'current_watch_only';
}

function extractEntryTagSet(entry) {
  const tags = cleanTagList([
    ...(Array.isArray(entry?.hashtags) ? entry.hashtags : []),
    ...(Array.isArray(entry?.tags) ? entry.tags : []),
    ...extractInlineHashtags(entry?.title || ''),
  ], 12);
  return new Set(tags.map((t) => t.toLowerCase()));
}

function computeHybridClusterSim(itemVec, itemTags, itemChan, centroid, clusterTags, clusterChannels) {
  const cosSim = dot(itemVec, centroid);
  let sharedTags = 0;
  if (itemTags.size > 0 && clusterTags.size > 0) {
    for (const t of itemTags) {
      if (clusterTags.has(t)) sharedTags += 1;
    }
  }
  const tagBonus = sharedTags > 0 ? Math.min(0.24, 0.14 + (sharedTags - 1) * 0.06) : 0;
  const chanBonus = itemChan && clusterChannels.has(itemChan) ? 0.06 : 0;
  return cosSim + tagBonus + chanBonus;
}

export function buildInterestClusters(items, options = {}) {
  const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
  const mergeThreshold = typeof options.mergeThreshold === 'number' ? options.mergeThreshold : 0.56;
  const maxClusters = typeof options.maxClusters === 'number' ? options.maxClusters : 8;

  const valid = (Array.isArray(items) ? items : [])
    .filter((it) => it && it.vec && it.vec.length > 0 && it.entry?.title)
    .map((it) => ({
      ...it,
      _tags: extractEntryTagSet(it.entry),
      _chan: normalizeChannelName(it.entry?.channel || '').toLowerCase(),
    }));
  if (valid.length === 0) return [];

  const dim = valid[0].vec.length;
  let buckets = [];

  // 1. Online hybrid spherical + tag/channel clustering
  for (const item of valid) {
    let bestIdx = -1;
    let bestSim = -Infinity;
    for (let i = 0; i < buckets.length; i++) {
      const sim = computeHybridClusterSim(
        item.vec,
        item._tags,
        item._chan,
        buckets[i].centroid,
        buckets[i].tags,
        buckets[i].channels
      );
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && (bestSim >= mergeThreshold || buckets.length >= maxClusters)) {
      const b = buckets[bestIdx];
      b.members.push(item);
      for (const t of item._tags) b.tags.add(t);
      if (item._chan) b.channels.add(item._chan);
      b.centroid = normalizedMean(b.members.map((m) => m.vec), dim);
    } else {
      buckets.push({
        centroid: Float32Array.from(item.vec),
        members: [item],
        tags: new Set(item._tags),
        channels: new Set(item._chan ? [item._chan] : []),
      });
    }
  }

  // 2. Two hybrid spherical K-Means refinement iterations
  for (let pass = 0; pass < 2; pass++) {
    if (buckets.length <= 1) break;
    const snapshots = buckets.map((b) => ({
      centroid: Float32Array.from(b.centroid),
      tags: new Set(b.tags),
      channels: new Set(b.channels),
    }));
    for (const b of buckets) {
      b.members = [];
      b.tags = new Set();
      b.channels = new Set();
    }
    for (const item of valid) {
      let bestIdx = 0;
      let bestSim = -Infinity;
      for (let i = 0; i < snapshots.length; i++) {
        const sim = computeHybridClusterSim(
          item.vec,
          item._tags,
          item._chan,
          snapshots[i].centroid,
          snapshots[i].tags,
          snapshots[i].channels
        );
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = i;
        }
      }
      const target = buckets[bestIdx];
      target.members.push(item);
      for (const t of item._tags) target.tags.add(t);
      if (item._chan) target.channels.add(item._chan);
    }
    buckets = buckets.filter((b) => b.members.length > 0);
    for (const b of buckets) {
      b.centroid = normalizedMean(b.members.map((m) => m.vec), dim);
    }
  }

  buckets = buckets.filter((b) => b.members.length > 0);
  if (buckets.length === 0) return [];

  // 3. Frequency x Recency weights
  const rawClusters = buckets.map((bucket) => {
    const likeCount = bucket.members.length;
    const latestTs = bucket.members.reduce((mx, m) => Math.max(mx, Number(m.ts || 0)), 0);
    const ageDays = latestTs > 0 ? Math.max(0, (nowMs - latestTs) / 86_400_000) : 0;
    const weight = Math.pow(likeCount, 0.65) * (0.55 + 0.45 * Math.exp(-ageDays / 14));
    return { bucket, likeCount, latestTs, weight };
  }).sort((a, b) => b.weight - a.weight);

  const totalWeight = Math.max(1e-9, rawClusters.reduce((s, c) => s + c.weight, 0));
  const shares = computeIntegerPercentages(rawClusters.map((c) => c.weight / totalWeight));

  return rawClusters.map((c, idx) => {
    const memberTags = new Set();
    const memberChannels = new Set();
    const memberTitles = [];
    const memberVectors = [];

    for (const m of c.bucket.members) {
      const entry = m.entry || {};
      memberVectors.push(m.vec);
      memberTitles.push(entry.title || '');
      const normCh = normalizeChannelName(entry.channel).toLowerCase();
      if (normCh) memberChannels.add(normCh);
      const tags = cleanTagList([
        ...(Array.isArray(entry.hashtags) ? entry.hashtags : []),
        ...(Array.isArray(entry.tags) ? entry.tags : []),
        ...extractInlineHashtags(entry.title),
      ], 12);
      for (const t of tags) memberTags.add(t.toLowerCase());
    }

    return {
      id: idx,
      label: deriveClusterLabel(c.bucket.members),
      centroid: c.bucket.centroid,
      memberVectors,
      memberTitles,
      memberTags,
      memberChannels,
      likeCount: c.likeCount,
      latestTs: c.latestTs,
      weight: c.weight,
      sharePercent: shares[idx],
    };
  });
}

export function rankAndInterleaveForLikeClusters(
  clusters,
  candidates,
  candidateVectors,
  tagTrustMap = new Map()
) {
  const summaries = (clusters || []).map((c) => ({
    id: c.id,
    label: c.label,
    likeCount: c.likeCount,
    sharePercent: c.sharePercent,
  }));
  if (!clusters || clusters.length === 0 || !candidates || candidates.length === 0) {
    return { policy: 'like_cluster', clusters: summaries, results: [] };
  }

  const totalWeight = Math.max(1e-9, clusters.reduce((s, c) => s + c.weight, 0));
  const relevantByCluster = new Map();
  const lowMatch = [];

  for (const cand of candidates) {
    const cVec = candidateVectors instanceof Map ? candidateVectors.get(cand.id) : candidateVectors?.[cand.id];
    if (!cVec) continue;

    const candTitle = cleanVideoTitle(cand.title);
    const candTags = cleanTagList([
      ...(Array.isArray(cand.tags) ? cand.tags : []),
      ...extractInlineHashtags(cand.title),
      ...extractInlineHashtags(cand.meta || ''),
    ], 10);
    const tagTrust = (tagTrustMap instanceof Map ? tagTrustMap.get(cand.id) : tagTrustMap?.[cand.id]) ?? 1.0;
    const candChannelLow = normalizeChannelName(cand.channel).toLowerCase();
    const candTokens = new Set([
      ...tokenizeForRec(candTitle),
      ...tokenizeForRec(tagTrust < 0.45 ? '' : candTags.join(' ')),
    ]);
    const candTagLowSet = tagTrust < 0.45
      ? new Set()
      : new Set(candTags.map((t) => t.toLowerCase()));

    let bestCluster = clusters[0];
    let bestScore = -Infinity;
    let bestDirect = 0;

    for (const cluster of clusters) {
      const share = cluster.weight / totalWeight;
      const centroidSim = dot(cVec, cluster.centroid);
      let maxMemberSim = -Infinity;
      for (const mv of cluster.memberVectors) {
        const ms = dot(cVec, mv);
        if (ms > maxMemberSim) maxMemberSim = ms;
      }
      const semantic = 0.62 * centroidSim + 0.38 * maxMemberSim;

      let bonus = 0.08 * share;
      if (candChannelLow && cluster.memberChannels.has(candChannelLow)) {
        bonus += 0.04;
      }

      if (cluster.memberTags.size > 0) {
        let matchedTags = 0;
        for (const ct of cluster.memberTags) {
          if (candTagLowSet.has(ct) || candTokens.has(ct)) {
            matchedTags += 1;
          }
        }
        if (matchedTags > 0) {
          bonus += Math.min(0.14, 0.06 + (matchedTags - 1) * 0.04) * tagTrust;
        }
      } else if (candTokens.size > 0) {
        const memberTitleTokens = new Set(
          cluster.memberTitles.flatMap((t) => tokenizeForRec(cleanVideoTitle(t)))
        );
        let overlap = 0;
        for (const tok of memberTitleTokens) {
          if (candTokens.has(tok)) overlap += 1;
        }
        if (overlap > 0) {
          bonus += Math.min(0.06, overlap * 0.02) * tagTrust;
        }
      }

      const totalScore = semantic + bonus;
      if (totalScore > bestScore) {
        bestScore = totalScore;
        bestDirect = semantic;
        bestCluster = cluster;
      }
    }

    const matchPercent = Math.max(1, Math.min(99, Math.round(((bestScore - 0.18) / 0.74) * 99)));
    const result = {
      id: cand.id,
      score: Number(bestScore.toFixed(4)),
      directSim: Number(bestDirect.toFixed(4)),
      matchPercent,
      clusterId: bestCluster.id,
      clusterLabel: bestCluster.label,
      clusterSharePercent: bestCluster.sharePercent,
      isStrongMatch: matchPercent >= 55,
      isLowMatch: matchPercent < 32 || matchPercent <= 15,
    };

    if (matchPercent >= 32) {
      if (!relevantByCluster.has(bestCluster.id)) {
        relevantByCluster.set(bestCluster.id, []);
      }
      relevantByCluster.get(bestCluster.id).push(result);
    } else {
      lowMatch.push(result);
    }
  }

  for (const list of relevantByCluster.values()) {
    list.sort((a, b) => b.score - a.score);
  }
  lowMatch.sort((a, b) => b.score - a.score);

  const clusterById = new Map(clusters.map((c) => [c.id, c]));
  const pickedCount = new Map();
  const interleaved = [];

  while (true) {
    let chosenClusterId = null;
    let bestPriority = -Infinity;
    for (const [cid, bucket] of relevantByCluster.entries()) {
      if (bucket.length === 0) continue;
      const clusterWeight = clusterById.get(cid)?.weight || 1.0;
      const picked = pickedCount.get(cid) || 0;
      const headScore = bucket[0].score;
      const priority = (clusterWeight / (picked + 0.5)) * (0.65 + 0.35 * Math.max(0, headScore));
      if (priority > bestPriority) {
        bestPriority = priority;
        chosenClusterId = cid;
      }
    }
    if (chosenClusterId === null) break;
    interleaved.push(relevantByCluster.get(chosenClusterId).shift());
    pickedCount.set(chosenClusterId, (pickedCount.get(chosenClusterId) || 0) + 1);
  }

  return {
    policy: 'like_cluster',
    clusters: summaries,
    results: [...interleaved, ...lowMatch],
  };
}

export function clusterCurrentWatchResults(anchorTitle, ranked, policyName = 'current_watch_only') {
  if (!Array.isArray(ranked) || ranked.length === 0) {
    return { policy: policyName, clusters: [], results: [] };
  }

  const counts = [0, 0, 0];
  const mapped = ranked.map((r) => {
    let clusterId = 2;
    let clusterLabel = 'Lainnya';
    if (r.matchPercent >= 65) {
      clusterId = 0;
      clusterLabel = 'Sangat Mirip';
    } else if (r.matchPercent >= 45) {
      clusterId = 1;
      clusterLabel = 'Topik Serupa';
    }
    counts[clusterId] += 1;
    return { ...r, clusterId, clusterLabel };
  });

  const total = Math.max(1, ranked.length);
  const tierLabels = ['Sangat Mirip', 'Topik Serupa', 'Lainnya'];
  const nonEmptyIds = [0, 1, 2].filter((id) => counts[id] > 0);
  const shareByTier = new Map();
  if (nonEmptyIds.length > 0) {
    const shares = computeIntegerPercentages(nonEmptyIds.map((id) => counts[id] / total));
    nonEmptyIds.forEach((id, idx) => shareByTier.set(id, shares[idx]));
  }

  const summaries = nonEmptyIds.map((id) => ({
    id,
    label: tierLabels[id],
    likeCount: counts[id],
    sharePercent: shareByTier.get(id) || 0,
  }));

  const results = mapped.map((r) => ({
    ...r,
    clusterSharePercent: shareByTier.get(r.clusterId) || 0,
  }));

  return { policy: policyName, clusters: summaries, results };
}
