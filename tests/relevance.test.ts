import { describe, expect, it } from 'vitest';
import pdpcData from '../src/data/pdpc_data.json';
import { hasPrivacyTerm, pickDistinct } from '../src/lib/relevance';

describe('hasPrivacyTerm', () => {
  it.each([
    '如果政府部門把我的個資外洩，他應該要做些什麼？', // 實際回報：語意分數 0.348，曾被誤判為查無資料
    '老闆可以裝監視器拍員工嗎', // 0.348，同樣會被門檻擋下
    '公司要求按指紋打卡合法嗎', '房東可以要求看我的身分證嗎', '警察可以跟公司調員工資料嗎',
  ])('%s → 放行', q => expect(hasPrivacyTerm(q)).toBe(true));

  it.each(['推薦台北好吃的牛肉麵', '車禍對方不賠怎麼辦', '公司資遣費怎麼算', '股票現在可以買嗎'])(
    '%s → 仍由門檻判斷', q => expect(hasPrivacyTerm(q)).toBe(false));
});

describe('pickDistinct', () => {
  const row = (函釋字號: string, 條號: string) => ({ 函釋字號, 條號, score: 0, semantic: 0 });
  it('同一則只算一次，保留分數最高那列的條號，並維持順序', () => {
    expect(pickDistinct([row('A', '第8條'), row('A', '第2條'), row('B', '第6條'), row('C', '第5條')], 2))
      .toEqual([{ 函釋字號: 'A', 條號: '第8條' }, { 函釋字號: 'B', 條號: '第6條' }]);
  });
  it('60 列一定湊得到 5 則不同的函釋', () => {
    const count = new Map<string, number>();
    for (const a of pdpcData) for (const i of a.函釋) count.set(i.函釋字號, (count.get(i.函釋字號) ?? 0) + 1);
    const worst = [...count.values()].sort((a, b) => b - a).slice(0, 4).reduce((x, y) => x + y, 0);
    expect(worst).toBeLessThan(60);
  });
});
