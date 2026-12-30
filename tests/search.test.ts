import { beforeEach, describe, expect, it, vi } from 'vitest';

// 不下載模型：假的 extractor 直接回傳指定的向量
const queryVec = vi.hoisted(() => ({ value: new Float32Array() }));
vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: async () => async () => ({ data: queryVec.value }),
}));

const { articleList, getInterpsByArticle, getLatestInterps, parseRecencyIntent } = await import('../src/lib/search');

describe('parseRecencyIntent', () => {
  it.each([
    ['最新函釋', 3],
    ['最新的三個函釋', 3],
    ['請列出最近5則函釋', 5],
    ['新的十則函釋', 10],
    ['最新20則函釋', 10],
    ['最新十二則函釋', 10],
  ])('%s → %i', (q, n) => expect(parseRecencyIntent(q)).toBe(n));

  it.each(['第6條最新函釋', '最新關於同意要件的函釋', '最新消息', '函釋是什麼'])(
    '%s 有其他主題或缺關鍵詞 → null', q => expect(parseRecencyIntent(q)).toBeNull());
});

describe('函釋清單', () => {
  it('最新函釋去重並由新到舊', () => {
    const list = getLatestInterps(1000);
    expect(new Set(list.map(x => x.函釋字號)).size).toBe(list.length);
    const dates = list.map(x => x.發文日期);
    expect(dates).toEqual([...dates].sort().reverse());
  });
  it('依條號瀏覽的筆數與清單一致；未知條號回空陣列', () => {
    for (const a of articleList) expect(getInterpsByArticle(a.條號)).toHaveLength(a.count);
    expect(getInterpsByArticle('第999條')).toEqual([]);
  });
});

describe('search 載入向量', () => {
  beforeEach(() => vi.resetModules());

  const load = async (meta: object, bin: Float32Array) => {
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('.json')
      ? { ok: true, json: async () => meta }
      : { ok: true, arrayBuffer: async () => bin.buffer });
    return import('../src/lib/search');
  };

  it('混合排序：語意最接近且帶原始 cosine', async () => {
    const ids = getInterpsByArticle(articleList[0].條號).slice(0, 2).map(i => i.函釋字號);
    const meta = { dim: 2, meta: ids.map(id => ({ 函釋字號: id, 條號: articleList[0].條號 })) };
    queryVec.value = new Float32Array([0, 1]);
    const { search } = await load(meta, new Float32Array([1, 0, 0, 1]));
    const [top, second] = await search('zz', 2); // 查無的字詞，BM25 為 0，只看語意
    expect(top).toMatchObject({ 函釋字號: ids[1], semantic: 1 });
    expect(second.semantic).toBe(0);
  });

  it('對照表與向量檔不同版時報錯，不回傳錯誤結果', async () => {
    const meta = { dim: 2, meta: [{ 函釋字號: 'A', 條號: '第1條' }] };
    const { search } = await load(meta, new Float32Array(4));
    await expect(search('個資')).rejects.toThrow('不一致');
  });
});
