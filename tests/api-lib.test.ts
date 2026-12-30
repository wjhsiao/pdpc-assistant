import { describe, expect, it } from 'vitest';
import { extractCitationNumbers, findCitedIds, findInvalidCitations } from '../api/_lib/citations';
import { checkSameOrigin, validateAskBody } from '../api/_lib/validate';

const ID1 = '個資籌法字第1140002172號', ID2 = '個資籌法字第1150000083號';

describe('引用驗證', () => {
  it('粗體、重複引用都能抓到並去重', () => {
    expect(extractCitationNumbers(`依**${ID1}**及${ID1}、${ID2}`)).toEqual(['1140002172', '1150000083']);
  });
  it('抓出不在候選名單內的字號', () => {
    expect(findInvalidCitations(`${ID1}、法律字第999號`, [ID1])).toEqual(['999']);
  });
  it('只回報真正被引用的函釋，沒有引用就是空陣列', () => {
    expect(findCitedIds(`參照${ID2}`, [ID1, ID2])).toEqual([ID2]);
    expect(findCitedIds('沒有引用', [ID1, ID2])).toEqual([]);
  });
});

describe('同源檢查', () => {
  const host = 'example.com';
  it('同源的 Origin 或 Referer 放行', () => {
    expect(checkSameOrigin({ host, origin: 'https://example.com' }).ok).toBe(true);
    expect(checkSameOrigin({ host, referer: 'https://example.com/ai' }).ok).toBe(true);
  });
  it.each([
    ['沒有來源', {}],
    ['其他網站', { origin: 'https://evil.com' }],
    ['相似網域', { origin: 'https://example.com.evil.com' }],
    ['Origin 為 null', { origin: 'null' }],
    ['Origin 不符時不改看 Referer', { origin: 'https://evil.com', referer: 'https://example.com/' }],
  ])('%s 拒絕', (_name, headers) => {
    expect(checkSameOrigin({ host, ...headers }).ok).toBe(false);
  });
});

describe('輸入驗證', () => {
  const ctx = { 函釋字號: ID1, 條號: '第2條', 來源URL: 'https://x', 全文: '內容' };
  const body = { question: '問題', contexts: [ctx] };
  it('正常輸入與省略 articles 都通過', () => expect(validateAskBody(body)).toEqual({ ok: true }));
  it.each([
    ['非物件', []],
    ['空白問題', { ...body, question: '  ' }],
    ['問題過長', { ...body, question: '字'.repeat(1001) }],
    ['沒有候選', { ...body, contexts: [] }],
    ['候選過多', { ...body, contexts: Array(9).fill(ctx) }],
    ['全文過長', { ...body, contexts: [{ ...ctx, 全文: '字'.repeat(6001) }] }],
    ['欄位型別錯誤', { ...body, contexts: [{ ...ctx, 條號: 2 }] }],
    ['條文過長', { ...body, articles: [{ 條號: '第2條', 條文內容: '字'.repeat(501) }] }],
  ])('%s 拒絕', (_name, input) => expect(validateAskBody(input).ok).toBe(false));
});
