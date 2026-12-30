// 向量檔與來源資料的一致性檢查。瀏覽器（search.ts）與 Node（scripts/、測試）共用，
// 所以寫成純 .mjs、只用兩邊都有的 Web Crypto，不 import 任何套件。

export const EMBEDDING_MODEL = 'Xenova/bge-base-zh-v1.5';

/**
 * 依「條 → 函釋」的順序，把條號、字號、全文算成 SHA-256。
 * 順序也算在內：向量是用列號對應函釋的，順序變了就會對錯列。
 * @param {Array<{條號: string, 函釋: Array<{函釋字號: string, 全文: string}>}>} data
 * @returns {Promise<string>}
 */
export async function computeSourceHash(data) {
  const rows = data.flatMap(a => a.函釋.map(i => [a.條號, i.函釋字號, i.全文]));
  const bytes = new TextEncoder().encode(JSON.stringify(rows));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 會讓搜尋結果整批錯誤的問題（列數對不上、模型不同）。沒有問題回 null。
 * 舊版 meta 沒有 model 欄位，略過該項檢查。
 * @param {{dim: number, meta: unknown[], model?: string}} meta
 * @param {number} floatCount embeddings.bin 的 float32 個數
 * @returns {string | null}
 */
export function findFatalMismatch(meta, floatCount) {
  const expected = meta.dim * meta.meta.length;
  if (floatCount !== expected) {
    return `向量檔與對照表不一致（${floatCount} vs ${expected}）`;
  }
  if (meta.model !== undefined && meta.model !== EMBEDDING_MODEL) {
    return `向量是用不同的模型產生的（${meta.model} vs ${EMBEDDING_MODEL}）`;
  }
  return null;
}
