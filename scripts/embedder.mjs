/**
 * 在 Node 裡用和瀏覽器相同的 WASM 核心產生語意向量（build-embeddings、eval_relevance 共用）。
 *
 * 不用 transformers.js 的 pipeline：它在 Node 會改用原生 CPU 核心，量化模型的結果會隨 CPU 指令集
 * 而不同（實測和瀏覽器的 cosine 最低 0.978），門檻重測會失真。這裡直接用 onnxruntime-web，
 * 與瀏覽器（src/lib/search.ts：mean pooling、normalize）的結果一致，也不受執行機器影響。
 */
import { AutoTokenizer, env } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web/webgpu'; // 瀏覽器版 transformers.js 用的同一個進入點
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { EMBEDDING_MODEL } from '../src/lib/embeddingIntegrity.mjs';

const MODEL_FILE = 'onnx/model_quantized.onnx'; // 即 dtype: 'q8'
const cacheDir = join(dirname(fileURLToPath(import.meta.url)), '../node_modules/.cache/embedder');

async function loadModel() {
  // 可用 EMBEDDING_MODEL_DIR 指向已下載的模型根目錄（其下為 Xenova/bge-base-zh-v1.5/…）
  if (process.env.EMBEDDING_MODEL_DIR) {
    return readFileSync(join(process.env.EMBEDDING_MODEL_DIR, EMBEDDING_MODEL, MODEL_FILE));
  }
  const cached = join(cacheDir, `${EMBEDDING_MODEL}/${MODEL_FILE}`.replaceAll('/', '_'));
  try {
    return readFileSync(cached);
  } catch {
    const res = await fetch(`https://huggingface.co/${EMBEDDING_MODEL}/resolve/main/${MODEL_FILE}`);
    if (!res.ok) throw new Error(`無法下載模型：HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cached, bytes);
    return bytes;
  }
}

/** @returns {Promise<(text: string) => Promise<Float32Array>>} */
export async function createEmbedder() {
  if (process.env.EMBEDDING_MODEL_DIR) {
    env.allowRemoteModels = false;
    env.localModelPath = process.env.EMBEDDING_MODEL_DIR;
  } else {
    env.allowLocalModels = false;
  }
  ort.env.wasm.numThreads = 1; // 在 Node 開多執行緒會載入失敗；全部重建約需數分鐘
  const [tokenizer, session] = await Promise.all([
    AutoTokenizer.from_pretrained(EMBEDDING_MODEL),
    loadModel().then(m => ort.InferenceSession.create(m, { executionProviders: ['wasm'] })),
  ]);

  return async text => {
    const encoded = await tokenizer(text, { truncation: true });
    const feeds = Object.fromEntries(session.inputNames.map(name =>
      [name, new ort.Tensor('int64', encoded[name].data, encoded[name].dims)]));
    const { last_hidden_state: hidden } = await session.run(feeds);

    // 一次只跑一筆、沒有 padding，所以 mean pooling 就是所有 token 取平均
    const [, tokens, dim] = hidden.dims;
    const vec = new Float32Array(dim);
    for (let t = 0; t < tokens; t++) {
      for (let j = 0; j < dim; j++) vec[j] += hidden.data[t * dim + j] / tokens;
    }
    const norm = Math.hypot(...vec);
    return vec.map(x => x / norm);
  };
}
