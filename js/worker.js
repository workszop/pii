// Module worker: PIItier token classification with transformers.js, run entirely in the browser.
import { env, AutoTokenizer, AutoModelForTokenClassification } from '../vendor/transformers.min.js';
import { alignTokens, splitSentences, packChunks, decodeSpans } from './decode.js';

const MAX_TOKENS = 480;

// Served from 127.0.0.1/localhost: model files come from ./models (see scripts/setup.sh), no outside request.
// Served from anywhere else (e.g. GitHub Pages): the model is downloaded once from Hugging Face and kept
// in the browser cache. `?remote` on the worker URL forces the hosted behaviour for local testing.
const REMOTE = !['127.0.0.1', 'localhost'].includes(self.location.hostname)
  || new URL(self.location.href).searchParams.has('remote');
const MODEL_ID = REMOTE ? 'emgiezet/piitier' : 'piitier';
// Pinned commit of emgiezet/piitier; its model_int8.onnx sits in the repo root, hence subfolder ''.
const MODEL_OPTS = REMOTE
  ? { revision: '04e50590175ab88ca91fa5f648c367b3cf41d6cb', subfolder: '' }
  : {};
env.allowRemoteModels = REMOTE;
env.allowLocalModels = !REMOTE;
env.localModelPath = new URL('../models/', import.meta.url).pathname;
env.useBrowserCache = REMOTE;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).pathname;
const threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
env.backends.onnx.wasm.numThreads = threads;

let tokenizer = null;
let model = null;
let loading = null;
let latest = 0; // sequence number of the newest analyze request
let chain = Promise.resolve(); // analyses run one after another, never overlapping on the session
const fileProgress = new Map();

const tick = () => new Promise((r) => setTimeout(r, 0));

async function load() {
  if (model) return;
  if (!loading) {
    loading = (async () => {
      tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID, MODEL_OPTS);
      model = await AutoModelForTokenClassification.from_pretrained(MODEL_ID, {
        ...MODEL_OPTS,
        dtype: 'int8',
        device: 'wasm',
        progress_callback: (p) => {
          if (p && p.status === 'progress') {
            fileProgress.set(p.file, { loaded: p.loaded, total: p.total });
            let loaded = 0;
            let total = 0;
            for (const f of fileProgress.values()) {
              loaded += f.loaded;
              total += f.total;
            }
            self.postMessage({ type: 'progress', loaded, total });
          }
        },
      });
    })();
    loading.catch(() => {
      loading = null; // allow a later load to retry
    });
  }
  await loading;
}

async function classifyChunk(text, offset) {
  const enc = await tokenizer(text);
  if (enc.input_ids.dims[1] >= 512) throw new Error('chunk has ' + enc.input_ids.dims[1] + ' tokens, limit is 511');
  const { logits } = await model(enc);
  const [, n, c] = logits.dims;
  const d = logits.data;
  const ids = Array.from(enc.input_ids.data, Number);
  const id2label = model.config.id2label;
  const pieces = ids.map((id) => tokenizer.decode([id], { skip_special_tokens: true }));
  const aligned = alignTokens(text, pieces);
  const preds = [];
  for (let i = 0; i < n; i++) {
    // Top-1 and top-2 classes; decodeSpans uses the second choice to bridge half-seen words.
    let best = 0;
    let second = -1;
    for (let j = 1; j < c; j++) {
      if (d[i * c + j] > d[i * c + best]) {
        second = best;
        best = j;
      } else if (second < 0 || d[i * c + j] > d[i * c + second]) second = j;
    }
    const max = d[i * c + best];
    let sum = 0;
    for (let j = 0; j < c; j++) sum += Math.exp(d[i * c + j] - max);
    const name = (j) => String(id2label[j]).replace(/^[BI]-/, '');
    const pred = { start: aligned[i].start + offset, end: aligned[i].end + offset, label: name(best), score: 1 / sum };
    if (second >= 0) pred.alt = { label: name(second), score: Math.exp(d[i * c + second] - max) / sum };
    preds.push(pred);
  }
  return preds;
}

async function analyze(id, text, mine) {
  const t0 = performance.now();
  try {
    await load();
    if (mine !== latest) return;
    const sentences = splitSentences(text);
    const count = (a, b) => tokenizer(text.slice(a, b)).input_ids.dims[1];
    const chunks = packChunks(sentences, count, MAX_TOKENS, text);
    const preds = [];
    for (let k = 0; k < chunks.length; k++) {
      await tick(); // let a newer analyze message be delivered
      if (mine !== latest) return;
      const ch = chunks[k];
      preds.push(...(await classifyChunk(text.slice(ch.start, ch.end), ch.start)));
      if (mine !== latest) return;
      self.postMessage({ type: 'chunk', id, done: k + 1, total: chunks.length });
    }
    if (mine !== latest) return;
    const spans = decodeSpans(text, preds);
    self.postMessage({ type: 'result', id, spans, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    if (mine === latest) self.postMessage({ type: 'error', id, message: String((e && e.message) || e) });
  }
}

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === 'load') {
    try {
      await load();
      self.postMessage({ type: 'ready', threads });
    } catch (e) {
      self.postMessage({ type: 'error', message: String((e && e.message) || e) });
    }
  } else if (m.type === 'analyze') {
    if (typeof m.text !== 'string') {
      self.postMessage({ type: 'error', id: m.id, message: 'text must be a string' });
      return;
    }
    const mine = ++latest;
    chain = chain.then(() => analyze(m.id, m.text, mine));
  }
};
