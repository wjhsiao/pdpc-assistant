import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import pdpcData from '../src/data/pdpc_data.json';
import { computeSourceHash, findFatalMismatch, EMBEDDING_MODEL } from '../src/lib/embeddingIntegrity.mjs';
import { validateAskBody } from '../api/_lib/validate';

const meta = JSON.parse(readFileSync('public/embeddings-meta.json', 'utf-8'));
const floatCount = readFileSync('public/embeddings.bin').byteLength / 4;

describe('出貨的函釋資料與向量', () => {
  it('列數、模型一致', () => {
    expect(findFatalMismatch(meta, floatCount)).toBeNull();
    expect(meta.model).toBe(EMBEDDING_MODEL);
  });

  it('對照表的順序與資料相同，且來源雜湊相符', async () => {
    const rows = pdpcData.flatMap(a => a.函釋.map(i => ({ 函釋字號: i.函釋字號, 條號: a.條號 })));
    expect(meta.meta).toEqual(rows);
    expect(meta.sourceHash).toBe(await computeSourceHash(pdpcData));
  });

  it('每一筆函釋都能通過 /api/ask 的長度上限', () => {
    const failed = pdpcData.flatMap(a => a.函釋
      .map(i => ({
        id: i.函釋字號,
        r: validateAskBody({
          question: '測試',
          contexts: [{ 函釋字號: i.函釋字號, 條號: a.條號, 來源URL: i.來源URL, 全文: i.全文 }],
          articles: [{ 條號: a.條號, 條文內容: a.條文內容 }],
        }),
      }))
      .filter(x => !x.r.ok));
    expect(failed).toEqual([]);
  });
});

describe('findFatalMismatch', () => {
  const ok = { dim: 2, meta: [{}, {}], model: EMBEDDING_MODEL };
  it('列數對不上時回報', () => expect(findFatalMismatch(ok, 6)).toContain('不一致'));
  it('模型不同時回報', () => expect(findFatalMismatch({ ...ok, model: 'x' }, 4)).toContain('模型'));
  it('舊版 meta 沒有 model 時放行', () => expect(findFatalMismatch({ dim: 2, meta: [{}, {}] }, 4)).toBeNull());
});

describe('computeSourceHash', () => {
  const a = { 函釋字號: 'A', 全文: '甲' }, b = { 函釋字號: 'B', 全文: '乙' };
  it('內容或順序改變，雜湊就改變', async () => {
    const base = await computeSourceHash([{ 條號: '第1條', 函釋: [a, b] }]);
    expect(await computeSourceHash([{ 條號: '第1條', 函釋: [b, a] }])).not.toBe(base);
    expect(await computeSourceHash([{ 條號: '第1條', 函釋: [a, { ...b, 全文: '丙' }] }])).not.toBe(base);
  });
});
