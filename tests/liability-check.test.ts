import { afterEach, describe, expect, it, vi } from 'vitest';
import handler from '../api/ask';
import { fixSourceWording, liabilityProblems, supplementLiability } from '../api/_lib/liability';
import { LIABILITY_ARTICLES } from '../src/lib/liability';

// 實際出現過的回答（節錄）
const BAD = `3. 賠償法律依據： 關於公務機關侵害個人資料之損害賠償，依據個資法第31條規定，應適用「國家賠償法」之規定。
4. 若屬於不易或不能證明實際損害額的情形，依據個資法第28條第3項規定（公務機關準用第28條），每人每一事件新臺幣 500 元以上、2 萬元以下。`;
const GOVERNMENT = `根據個資法第28條規定，若公務機關違反個資法相關規定，導致您的個人資料遭不法蒐集，公務機關須負損害賠償責任。
精神上的損害亦可請求。若 **2 年**內不行使則消滅；超過 5 年亦消滅。另依第31條適用國家賠償法。`;
const COMPANY = `適用個資法第29條規定：1. 負賠償責任：非公務機關若違反個資法規定，必須負損害賠償責任。
非財產上損害亦得請求（非公務機關準用第28條第2項）。二年間不行使而消滅，逾五年者亦同。並適用民法。`;

describe('賠償回答檢查', () => {
  it('抓得到實際出錯的回答', () => {
    const p = liabilityProblems(BAD).join();
    for (const word of ['請求依據', '準用', '非財產', '時效']) expect(p).toContain(word);
    expect(p).not.toContain('第31條');
  });
  it('正確的回答不誤判，也不加補充', () => {
    for (const a of [GOVERNMENT, COMPANY]) {
      expect(liabilityProblems(a)).toEqual([]);
      expect(supplementLiability(a)).toBe(a);
    }
  });
  it('補上的文字本身能通過其他各項檢查', () => {
    const fixed = supplementLiability('可以求償。');
    expect(liabilityProblems(fixed)).toEqual([]);
  });
  it('改正資料來源的用詞', () =>
    expect(fixSourceWording('依據您提供的資料，說明如下')).toBe('依據本系統檢索到的資料，說明如下'));
});

describe('/api/ask 賠償流程', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  const ask = async (replies: string[], articles: object[] = LIABILITY_ARTICLES) => {
    vi.stubEnv('GEMINI_API_KEY', 'test');
    const prompts: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      prompts.push(JSON.parse(init.body).contents[0].parts[0].text);
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: replies[prompts.length - 1] }] }, finishReason: 'STOP' }] }) };
    });
    const out: any = {};
    const res = { status: (c: number) => { out.status = c; return res; }, json: (b: unknown) => { out.body = b; } };
    await handler({
      method: 'POST', headers: { host: 'h.tw', origin: 'https://h.tw' },
      body: { question: '可以求償嗎', contexts: [{ 函釋字號: '字第1號', 條號: '第12條', 來源URL: '', 全文: '' }], articles },
    }, res);
    return { ...out, prompts };
  };

  it('第一次就合格：只呼叫一次', async () => {
    const r = await ask([GOVERNMENT]);
    expect(r.prompts).toHaveLength(1);
    expect(r.body.answer).toBe(GOVERNMENT);
  });
  it('有缺漏：指出問題重寫，採用較好的版本', async () => {
    const r = await ask([BAD, GOVERNMENT]);
    expect(r.prompts[1]).toContain('沒有說明第30條的時效');
    expect(r.body.answer).toBe(GOVERNMENT);
  });
  it('重寫仍有缺漏：補上固定文字', async () => {
    const r = await ask([BAD, BAD]);
    expect(r.prompts).toHaveLength(2);
    expect(r.body.answer).toContain('系統依條文補充');
    expect(r.body.answer).toContain('第30條');
  });
  it('重寫版亂引字號時不採用', async () => {
    const r = await ask([BAD, `${GOVERNMENT} 字第999號`]);
    expect(r.status).toBe(200);
    expect(r.body.answer).not.toContain('999');
  });
  it('重寫時 Gemini 沒有回應：沿用原版並補充', async () => {
    const r = await ask([BAD, '']);
    expect(r.status).toBe(200);
    expect(r.body.answer).toContain('系統依條文補充');
  });
  it('不是賠償問題：不檢查、不附加指示', async () => {
    const r = await ask(['一般回答'], [{ 條號: '第12條', 條文內容: 'x' }]);
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]).not.toContain('這是賠償問題');
    expect(r.body.answer).toBe('一般回答');
  });
});
