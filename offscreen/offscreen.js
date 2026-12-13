import { AutoTokenizer, AutoModel, Tensor, env } from '../lib/transformers.min.js';
import {
  resolvePolicy,
  buildInterestClusters,
} from './cluster-engine.js';
import {
  buildFiveBranchQueryTexts,
  runFiveParallelBranches,
} from './multi-branch-engine.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = chrome.runtime.getURL('models/');
env.useBrowserCache = false;
env.useWasmCache = false;

if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths = {
    mjs: chrome.runtime.getURL('lib/wasm/ort-wasm-simd-threaded.asyncify.mjs'),
    wasm: chrome.runtime.getURL('lib/wasm/ort-wasm-simd-threaded.asyncify.wasm'),
  };
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
}

const MAX_CACHE_ENTRIES = 2000;
const MAX_EMBED_CACHE_ENTRIES = 2000;
const verdictCache = new Map();
const embeddingCache = new Map();

const REC_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'how', 'what', 'when',
  'where', 'why', 'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but', 'all', 'out',
  'about', 'into', 'over', 'after', 'video', 'videos', 'official', 'full', 'part', 'eps',
  'dan', 'yang', 'untuk', 'dengan', 'dari', 'ini', 'itu', 'pada', 'ke', 'di', 'cara',
  'lengkap', 'terbaru', 'pemula', 'tutorial', 'part', 'bagian', 'episode', 'hd', '4k'
]);

let tokenizer = null;
let model = null;
let prototypes = null;
let initPromise = null;
let initError = null;
let isReady = false;
let inferenceQueue = Promise.resolve();

function enqueueInference(task) {
  const run = async () => {
    try {
      await inferenceQueue;
    } catch {
      // Ignore prior failed inference
    }
    return await task();
  };
  const next = run();
  inferenceQueue = next;
  return next;
}

function setEmbedCache(key, vec) {
  if (embeddingCache.has(key)) {
    embeddingCache.delete(key);
  } else if (embeddingCache.size >= MAX_EMBED_CACHE_ENTRIES) {
    const oldestKey = embeddingCache.keys().next().value;
    if (oldestKey !== undefined) embeddingCache.delete(oldestKey);
  }
  embeddingCache.set(key, vec);
}

async function embedTextBatch(rawTexts, batchSize = 8, maxLength = 48) {
  const inputList = Array.isArray(rawTexts) ? rawTexts : [];
  const results = new Array(inputList.length).fill(null);
  const missingMap = new Map();

  for (let i = 0; i < inputList.length; i++) {
    const cleaned = String(inputList[i] || '').trim();
    if (!cleaned) continue;
    const normalizedInput = cleaned.startsWith('query: ') || cleaned.startsWith('passage: ')
      ? cleaned
      : `query: ${cleaned}`;
    if (embeddingCache.has(normalizedInput)) {
      const hit = embeddingCache.get(normalizedInput);
      embeddingCache.delete(normalizedInput);
      embeddingCache.set(normalizedInput, hit);
      results[i] = hit;
    } else {
      if (!missingMap.has(normalizedInput)) missingMap.set(normalizedInput, []);
      missingMap.get(normalizedInput).push(i);
    }
  }

  // Sort by text length so equally short strings batch together with minimal padding waste
  const uncachedKeys = Array.from(missingMap.keys()).sort((a, b) => a.length - b.length);
  const safeBatch = Math.max(1, Math.min(32, Number(batchSize) || 8));
  for (let start = 0; start < uncachedKeys.length; start += safeBatch) {
    const chunk = uncachedKeys.slice(start, start + safeBatch);
    const vectors = await enqueueInference(() => embedChunkRaw(chunk, maxLength));
    for (let j = 0; j < chunk.length; j++) {
      const key = chunk[j];
      const vec = vectors[j];
      if (!vec) continue;
      setEmbedCache(key, vec);
      for (const idx of missingMap.get(key)) {
        results[idx] = vec;
      }
    }
  }

  return results;
}

function tokenizeForRec(text) {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/\bc\+\+/g, ' cpp ')
    .replace(/\bc#/g, ' csharp ');
  const parts = normalized
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !REC_STOPWORDS.has(w));
  return Array.from(new Set(parts));
}

function normalizeChannelName(raw) {
  return String(raw || '')
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]+/gu, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function cleanVideoTitle(raw) {
  const noEmojiRaw = String(raw || '')
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let cleaned = noEmojiRaw
    .replace(/#[\p{L}\p{N}_][^\s#]{1,47}/gu, ' ')
    .replace(/[\(\[\{]\s*(?:official\s*(?:music\s*)?(?:video|audio)|4k\s*remaster(?:ed)?|remastered|full\s*hd|hd|1080p|4k|lyrics?|mv|official)\s*[\)\]\}]/gi, ' ')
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

const TAG_NOISE_SET = new Set([
  'video', 'videos', 'hd', '1080p', '720p', '4k', 'full', 'official', 'youtube',
  'shorts', 'viral', 'fyp', 'trending', 'entertainment', 'people & blogs',
  'howto & style', 'clip', 'new', 'best', 'top',
]);

const TAG_NOISE_RE = /^(?:fyp[\p{L}\p{N}_シ゚]*|foryou(?:page)?|viraltiktok|viral[\p{L}\p{N}_]*|tiktok[\p{L}\p{N}_]*|blowthisup[\p{L}\p{N}_]*|reels?|masukberanda|xyzbca|beranda|trend(?:ing)?[\p{L}\p{N}_]*|capcut|editz?|relatable|real)$/iu;

function isNoiseTag(low) {
  return TAG_NOISE_SET.has(low) || TAG_NOISE_RE.test(low);
}

function extractInlineHashtags(text, maxCount = 8) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(/#([\p{L}\p{N}_]{2,36})/gu)) {
    const tag = m[1].trim();
    const low = tag.toLowerCase();
    if (!tag || seen.has(low) || isNoiseTag(low)) continue;
    seen.add(low);
    out.push(tag);
    if (out.length >= maxCount) break;
  }
  return out;
}

function cleanTagList(rawTags, maxCount = 12) {
  const out = [];
  const seen = new Set();
  const list = Array.isArray(rawTags) ? rawTags : [];
  for (const raw of list) {
    const cleaned = String(raw || '')
      .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]+/gu, '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    const low = cleaned.toLowerCase();
    if (!cleaned || cleaned.length < 2 || seen.has(low) || isNoiseTag(low)) continue;
    seen.add(low);
    out.push(cleaned);
    if (out.length >= maxCount) break;
  }
  return out;
}

function extractBigrams(tokens) {
  const bigrams = new Set();
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.add(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return bigrams;
}

const VAGUE_FILLER_TOKENS = new Set([
  'part', 'eps', 'episode', 'ep', 'bagian', 'vlog', 'update', 'final', 'akhirnya',
  'menang', 'kalah', 'baru', 'terbaru', 'lucu', 'keren', 'mantap', 'gila', 'wah',
  'omg', 'wow', 'day', 'hari', 'ini', 'session', 'clip', 'shorts', 'live', 'stream',
  'test', 'coba', 'review', 'unboxing', 'reaction', 'reaksi', 'best', 'top',
  'challenge', 'tantangan', 'berhasil', 'gagal', 'seru', 'asik', 'terbaik', 'lanjut', 'lagi',
]);

const EPISODE_TOKEN_RE = /^(?:ep|eps|episode|part|bagian|bab|vol|volume|season|s\d+|e\d+|\d+)$/i;

function isVagueCandidateTitle(titleTokens) {
  const meaningful = (Array.isArray(titleTokens) ? titleTokens : []).filter(
    (t) => !VAGUE_FILLER_TOKENS.has(t) && !/^\d+$/.test(t)
  );
  return meaningful.length <= 1;
}

function buildContextQueryText(ctx) {
  if (!ctx?.title) return '';
  const cleanTitle = cleanVideoTitle(ctx.title);
  const activeTags = cleanTagList([
    ...(Array.isArray(ctx.hashtags) ? ctx.hashtags : []),
    ...(Array.isArray(ctx.tags) ? ctx.tags : []),
    ...extractInlineHashtags(ctx.title),
  ], 12);
  const cleanChannel = normalizeChannelName(ctx.channel);
  const body = [cleanTitle, cleanChannel, activeTags.slice(0, 8).join(', ')]
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
  return body ? `query: ${body}` : '';
}

function prepareCandidateDescriptor(cand, allowTrustCheck) {
  if (!cand || !cand.title) return null;
  const candTitle = cleanVideoTitle(cand.title);
  const candMetaClean = String(cand.meta || '').replace(/#[\p{L}\p{N}_]{2,36}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const candTags = cleanTagList([
    ...(Array.isArray(cand.tags) ? cand.tags : []),
    ...extractInlineHashtags(cand.title),
    ...extractInlineHashtags(cand.meta || ''),
  ], 10);
  const candPureTitleLow = candTitle.toLowerCase();
  const candTitleTokens = tokenizeForRec(candTitle);
  const candIsVague = isVagueCandidateTitle(candTitleTokens);
  const novelCandTags = candTags.filter((t) => !candPureTitleLow.includes(t.toLowerCase()));

  const candTagsStr = candTags.slice(0, 6).join(', ');
  const candTagTokens = new Set(tokenizeForRec(candTags.join(' ')));
  const metaTokens = tokenizeForRec(candMetaClean);
  const isMetaRedundantWithTags =
    candTags.length > 0 &&
    candMetaClean &&
    (candMetaClean.toLowerCase() === candTags.join(' ').toLowerCase() ||
      (metaTokens.length > 0 && metaTokens.every((tok) => candTagTokens.has(tok))));
  const pBody = [candTitle, normalizeChannelName(cand.channel), candTagsStr, isMetaRedundantWithTags ? '' : candMetaClean]
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);

  const needsTrustCheck = Boolean(
    allowTrustCheck &&
    novelCandTags.length >= 3 &&
    candTitleTokens.length <= 5 &&
    !candIsVague
  );
  return {
    cand,
    fullQuery: pBody ? `query: ${pBody}` : '',
    pureTitleQuery: needsTrustCheck ? `query: ${candTitle}` : '',
    novelTagsQuery: needsTrustCheck ? `query: ${novelCandTags.join(', ')}` : '',
  };
}

async function batchBuildCandidateEmbeddings(limited, hasRefTag) {
  const allowTrustCheck = Boolean(hasRefTag && limited.length <= 45);
  let trustCheckedCount = 0;
  const descs = [];
  for (const c of limited) {
    const desc = prepareCandidateDescriptor(c, allowTrustCheck && trustCheckedCount < 16);
    if (!desc) continue;
    if (desc.pureTitleQuery && desc.novelTagsQuery) {
      trustCheckedCount += 1;
    }
    descs.push(desc);
  }

  const queries = [];
  const slots = [];

  for (const desc of descs) {
    const slot = { cand: desc.cand, fullIdx: -1, titleIdx: -1, tagIdx: -1 };
    if (desc.fullQuery) {
      slot.fullIdx = queries.length;
      queries.push(desc.fullQuery);
    }
    if (desc.pureTitleQuery && desc.novelTagsQuery) {
      slot.titleIdx = queries.length;
      queries.push(desc.pureTitleQuery);
      slot.tagIdx = queries.length;
      queries.push(desc.novelTagsQuery);
    }
    slots.push(slot);
  }

  const vecs = queries.length > 0 ? await embedTextBatch(queries, 8, 48) : [];
  const candVectors = new Map();
  const tagTrustMap = new Map();

  for (const slot of slots) {
    const fullVec = slot.fullIdx >= 0 ? vecs[slot.fullIdx] : null;
    const pureTitleVec = slot.titleIdx >= 0 ? vecs[slot.titleIdx] : null;
    const tagVec = slot.tagIdx >= 0 ? vecs[slot.tagIdx] : null;
    let tagTrust = 1.0;

    if (pureTitleVec && tagVec) {
      const coherence = dot(pureTitleVec, tagVec);
      tagTrust = Math.max(0.15, Math.min(1.0, (coherence - 0.16) / 0.24));
    }
    const chosenVec = (tagTrust < 0.45 && pureTitleVec) ? pureTitleVec : fullVec;
    if (!chosenVec) continue;
    candVectors.set(slot.cand.id, chosenVec);
    tagTrustMap.set(slot.cand.id, tagTrust);
  }

  return { candVectors, tagTrustMap };
}

async function computeLikeClustersFromEntries(likedEntries) {
  const validLikes = Array.isArray(likedEntries) ? likedEntries.slice(0, 40) : [];
  const likeQueries = [];
  const validEntries = [];
  for (const entry of validLikes) {
    const q = buildContextQueryText(entry);
    if (q) {
      likeQueries.push(q);
      validEntries.push(entry);
    }
  }
  if (likeQueries.length === 0) {
    return { clusters: [], usedLikes: [] };
  }
  const likeVecs = await embedTextBatch(likeQueries, 8, 48);
  const likedVectors = [];
  for (let i = 0; i < validEntries.length; i++) {
    if (likeVecs[i]) {
      likedVectors.push({
        entry: validEntries[i],
        vec: likeVecs[i],
        ts: Number(validEntries[i]?.ts || 0),
      });
    }
  }
  if (likedVectors.length === 0) {
    return { clusters: [], usedLikes: [] };
  }
  return {
    clusters: buildInterestClusters(likedVectors),
    usedLikes: validEntries,
  };
}

async function rankVideosWithMultiBranch({
  host = '',
  mode = 'watch',
  policyOverride = '',
  allowEmptyCandidates = false,
  currentVideo = null,
  likedEntries = [],
  candidates = [],
}) {
  const policy = policyOverride || resolvePolicy(host, mode);
  const hasCandidates = Array.isArray(candidates) && candidates.length > 0;
  if (!hasCandidates && !(allowEmptyCandidates && policy === 'like_cluster')) {
    return { policy, clusters: [], branches: [], results: [], parallelBranches: 5, parallelTimingMs: 0, trailStats: null };
  }

  let clusters = [];
  let usedLikes = [];

  if (policy === 'like_cluster') {
    const built = await computeLikeClustersFromEntries(likedEntries);
    clusters = built.clusters;
    usedLikes = built.usedLikes;
  }

  if (!hasCandidates) {
    return {
      policy,
      clusters,
      branches: [],
      results: [],
      parallelBranches: 5,
      parallelTimingMs: 0,
      trailStats: null,
    };
  }

  const limited = candidates.slice(0, 260);

  const effectivePolicy = (policy === 'like_cluster' && clusters.length === 0 && mode === 'watch' && currentVideo?.title)
    ? 'like_cluster_fallback'
    : policy;

  if (effectivePolicy === 'like_cluster' && clusters.length === 0) {
    return { policy: 'like_cluster', clusters: [], branches: [], results: [], parallelBranches: 5, parallelTimingMs: 0, trailStats: null };
  }
  if (effectivePolicy !== 'like_cluster' && !currentVideo?.title) {
    return { policy: effectivePolicy, clusters: [], branches: [], results: [], parallelBranches: 5, parallelTimingMs: 0, trailStats: null };
  }

  const branchQueryTexts = buildFiveBranchQueryTexts({
    policy: effectivePolicy,
    currentVideo,
    clusters,
    likedEntries: usedLikes,
  });

  const branchIds = ['exact_twin', 'tag_concept', 'creator_vibe', 'adjacent_bridge', 'eccentric_gem'];
  const fallbackContextText = buildContextQueryText(
    effectivePolicy === 'like_cluster' ? (currentVideo?.title ? currentVideo : usedLikes[0]) : currentVideo
  ) || branchQueryTexts.exact_twin;

  const branchVecArr = await embedTextBatch(
    [...branchIds.map((id) => branchQueryTexts[id]), fallbackContextText],
    8,
    48
  );
  const branchQueryVectors = {};
  for (let i = 0; i < branchIds.length; i++) {
    branchQueryVectors[branchIds[i]] = branchVecArr[i];
  }
  const fallbackVec = branchVecArr[branchIds.length] || branchQueryVectors.exact_twin;

  const hasRefTag = Boolean(
    clusters[0]?.memberTags?.size > 0 ||
    (Array.isArray(currentVideo?.tags) && currentVideo.tags.length > 0) ||
    (Array.isArray(currentVideo?.hashtags) && currentVideo.hashtags.length > 0)
  );
  const { candVectors, tagTrustMap } = await batchBuildCandidateEmbeddings(limited, hasRefTag);

  return await runFiveParallelBranches({
    policy: effectivePolicy,
    anchorContext: {
      currentVideo,
      likedEntries: usedLikes,
      fallbackVec,
    },
    clusters,
    branchQueryVectors,
    candidates: limited,
    candidateVectors: candVectors,
    tagTrustMap,
  });
}

function setCache(key, value) {
  if (verdictCache.has(key)) {
    verdictCache.delete(key);
  } else if (verdictCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = verdictCache.keys().next().value;
    if (oldestKey !== undefined) verdictCache.delete(oldestKey);
  }
  verdictCache.set(key, value);
}

async function ensureLoaded() {
  if (isReady && tokenizer && model && prototypes) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      initError = null;
      const protoUrl = chrome.runtime.getURL('models/zoz_e5_small/prototypes.json');
      const protoRes = await fetch(protoUrl);
      if (!protoRes.ok) {
        throw new Error(`Gagal memuat prototypes.json (${protoRes.status})`);
      }
      prototypes = await protoRes.json();

      tokenizer = await AutoTokenizer.from_pretrained('zoz_e5_small', {
        local_files_only: true,
      });

      model = await AutoModel.from_pretrained('zoz_e5_small', {
        dtype: 'q8',
        device: 'wasm',
        local_files_only: true,
      });

      isReady = true;
    } catch (err) {
      initError = String(err?.message || err);
      isReady = false;
      throw err;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

function buildSemanticText(item) {
  if (!item) return '';
  if (item.kind === 'url' && item.url) {
    try {
      const parsed = new URL(item.url);
      const pathTokens = `${parsed.pathname} ${parsed.search}`
        .replace(/[/?&=_\-+.%]+/g, ' ')
        .trim()
        .slice(0, 160);
      const label = (item.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      return `${parsed.hostname} ${pathTokens} ${label}`.trim();
    } catch {
      return `${item.url} ${item.text || ''}`.replace(/\s+/g, ' ').trim().slice(0, 260);
    }
  }
  return String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, 320);
}

async function embedChunkRaw(rawInputs, maxLength = 128) {
  const inputs = Array.isArray(rawInputs) ? rawInputs : [rawInputs];
  if (inputs.length === 0) return [];

  const encoded = tokenizer(inputs, {
    padding: true,
    truncation: true,
    max_length: Math.max(16, Math.min(128, Number(maxLength) || 128)),
  });

  if (!encoded.token_type_ids) {
    encoded.token_type_ids = new Tensor(
      'int64',
      new BigInt64Array(encoded.input_ids.data.length),
      encoded.input_ids.dims
    );
  }

  const output = await model(encoded);
  const hidden = output.last_hidden_state;
  const dims = hidden.dims;
  const batchLen = dims.length === 3 ? dims[0] : 1;
  const seqLen = dims.length === 3 ? dims[1] : dims[0];
  const dim = dims.length === 3 ? dims[2] : dims[1];
  const data = hidden.data;
  const mask = encoded.attention_mask.data;

  const vectors = new Array(batchLen);
  for (let b = 0; b < batchLen; b++) {
    const pooled = new Float32Array(dim);
    let tokenCount = 0;
    const maskBase = b * seqLen;

    for (let t = 0; t < seqLen; t++) {
      const m = Number(mask[maskBase + t]);
      if (m === 0) continue;
      tokenCount += m;
      const offset = (maskBase + t) * dim;
      for (let d = 0; d < dim; d++) {
        pooled[d] += data[offset + d] * m;
      }
    }

    const denom = tokenCount > 0 ? tokenCount : 1;
    let normSq = 0;
    for (let d = 0; d < dim; d++) {
      pooled[d] /= denom;
      normSq += pooled[d] * pooled[d];
    }

    const norm = Math.sqrt(normSq) || 1;
    for (let d = 0; d < dim; d++) {
      pooled[d] /= norm;
    }
    vectors[b] = pooled;
  }

  return vectors;
}

async function embedText(rawText) {
  const cleaned = String(rawText || '').trim();
  const input = cleaned.startsWith('query: ') || cleaned.startsWith('passage: ')
    ? cleaned
    : `query: ${cleaned}`;
  const [vec] = await embedChunkRaw([input]);
  return vec;
}

function dot(vecA, vecB) {
  let sum = 0;
  for (let i = 0; i < vecA.length; i++) {
    sum += vecA[i] * vecB[i];
  }
  return sum;
}

function topKMean(scores, k) {
  const sorted = [...scores].sort((a, b) => b - a);
  const count = Math.min(k, sorted.length);
  let sum = 0;
  for (let i = 0; i < count; i++) sum += sorted[i];
  return count > 0 ? sum / count : 0;
}

async function classifyOne(item, sensitivity) {
  const semanticText = buildSemanticText(item);
  if (!semanticText) {
    return {
      id: item.id,
      isAd: false,
      adScore: 0,
      safeScore: 1,
      margin: -1,
      category: 'empty',
      cached: false,
    };
  }

  const preset = sensitivity || 'balanced';
  const cacheKey = `${preset}|${semanticText}`;
  if (verdictCache.has(cacheKey)) {
    const hit = verdictCache.get(cacheKey);
    return { ...hit, id: item.id, cached: true };
  }

  const vec = await enqueueInference(() => embedText(semanticText));
  const k = prototypes.topK || 3;

  let bestCat = 'ad';
  let bestSingleAd = -1;
  const adScores = prototypes.adPrototypes.map((p) => {
    const s = dot(vec, p.vec);
    if (s > bestSingleAd) {
      bestSingleAd = s;
      bestCat = p.category;
    }
    return s;
  });

  const safeScores = prototypes.safePrototypes.map((p) => dot(vec, p.vec));
  const adScore = topKMean(adScores, k);
  const safeScore = topKMean(safeScores, k);
  const margin = adScore - safeScore;

  const thresholds = prototypes.thresholds || {
    relaxed: 0.038,
    balanced: 0.025,
    aggressive: 0.005,
  };
  const threshold = thresholds[preset] ?? thresholds.balanced;
  const isAd = margin >= threshold;

  const verdict = {
    isAd,
    adScore: Number(adScore.toFixed(4)),
    safeScore: Number(safeScore.toFixed(4)),
    margin: Number(margin.toFixed(4)),
    threshold,
    category: isAd ? bestCat : 'safe',
    cached: false,
  };

  setCache(cacheKey, verdict);
  return { ...verdict, id: item.id };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') {
    return undefined;
  }

  (async () => {
    try {
      if (message.type === 'AI_STATUS') {
        sendResponse({
          ok: true,
          ready: isReady,
          loading: Boolean(initPromise),
          error: initError,
          cacheSize: verdictCache.size,
          prototypeCount: prototypes
            ? prototypes.adPrototypes.length + prototypes.safePrototypes.length
            : 0,
        });
        return;
      }

      if (message.type === 'AI_WARMUP') {
        await ensureLoaded();
        sendResponse({
          ok: true,
          ready: isReady,
          prototypeCount: prototypes.adPrototypes.length + prototypes.safePrototypes.length,
        });
        return;
      }

      if (message.type === 'AI_CLASSIFY_BATCH') {
        await ensureLoaded();
        const items = Array.isArray(message.items) ? message.items : [];
        const sensitivity = message.sensitivity || 'balanced';
        const results = [];
        for (const item of items) {
          results.push(await classifyOne(item, sensitivity));
        }
        sendResponse({ ok: true, results });
        return;
      }

      if (message.type === 'AI_ANALYZE_LIKES') {
        await ensureLoaded();
        const host = message.host || '';
        const policy = message.policyOverride || resolvePolicy(host, 'feed');
        const built = await computeLikeClustersFromEntries(message.likedEntries || []);
        const branchQueryTexts = built.clusters.length > 0
          ? buildFiveBranchQueryTexts({
              policy,
              currentVideo: message.currentVideo || built.usedLikes[0] || null,
              clusters: built.clusters,
              likedEntries: built.usedLikes,
            })
          : null;
        if (branchQueryTexts) {
          await embedTextBatch(Object.values(branchQueryTexts), 8, 48);
        }
        sendResponse({
          ok: true,
          policy,
          clusters: built.clusters || [],
          analyzedCount: built.usedLikes.length,
        });
        return;
      }

      if (message.type === 'AI_RANK_VIDEOS') {
        await ensureLoaded();
        const ranked = await rankVideosWithMultiBranch({
          host: message.host || '',
          mode: message.mode === 'feed' ? 'feed' : 'watch',
          policyOverride: message.policyOverride || '',
          allowEmptyCandidates: Boolean(message.allowEmptyCandidates),
          currentVideo: message.currentVideo || null,
          likedEntries: Array.isArray(message.likedEntries) ? message.likedEntries : [],
          candidates: Array.isArray(message.candidates) ? message.candidates : [],
        });
        sendResponse({
          ok: true,
          policy: ranked.policy,
          clusters: ranked.clusters || [],
          branches: ranked.branches || [],
          results: ranked.results || [],
          parallelBranches: ranked.parallelBranches || 5,
          parallelTimingMs: ranked.parallelTimingMs || 0,
          trailStats: ranked.trailStats || null,
        });
        return;
      }

      sendResponse({ ok: false, error: `Perintah offscreen tidak dikenal: ${message.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: String(err?.message || err) });
    }
  })();

  return true;
});

(async () => {
  try {
    await ensureLoaded();
  } catch (err) {
    console.warn('[ZOZ AdShield E5] Warmup warning:', err);
  }
})();
