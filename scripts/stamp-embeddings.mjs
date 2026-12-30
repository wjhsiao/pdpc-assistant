/**
 * 在既有的 embeddings-meta.json 補上模型與來源雜湊，不重算向量。
 * 只有在確定向量就是用目前的 pdpc_data.json 產生時才可以執行；
 * 不確定就跑 npm run build:embeddings，它會重算並自動寫入這些欄位。
 *
 * 用法：node scripts/stamp-embeddings.mjs
 */
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { EMBEDDING_MODEL, computeSourceHash, findFatalMismatch } from '../src/lib/embeddingIntegrity.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const metaPath = join(root, 'public/embeddings-meta.json');
const data = JSON.parse(readFileSync(join(root, 'src/data/pdpc_data.json'), 'utf-8'));
const { dim, meta } = JSON.parse(readFileSync(metaPath, 'utf-8'));
const floatCount = readFileSync(join(root, 'public/embeddings.bin')).byteLength / 4;

const rows = data.flatMap(a => a.函釋.map(i => `${a.條號}|${i.函釋字號}`));
const sameRows = rows.length === meta.length && meta.every((m, i) => `${m.條號}|${m.函釋字號}` === rows[i]);
const problem = findFatalMismatch({ dim, meta }, floatCount);
if (!sameRows || problem) {
  console.error(problem ?? '對照表的列與 pdpc_data.json 不同，請改跑 npm run build:embeddings。');
  process.exit(1);
}

const sourceHash = await computeSourceHash(data);
writeFileSync(metaPath, JSON.stringify({ dim, model: EMBEDDING_MODEL, sourceHash, meta }));
console.log(`已寫入：model=${EMBEDDING_MODEL}，sourceHash=${sourceHash}`);
