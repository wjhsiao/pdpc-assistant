import { describe, expect, it } from 'vitest';
import pdpcData from '../src/data/pdpc_data.json';
import { validateAskBody } from '../api/_lib/validate';
import { asksAboutLiability, LIABILITY_ARTICLES } from '../src/lib/liability';

describe('損害賠償條文', () => {
  it.each(['個資外洩可以求償嗎', '公司把我的個資外洩要賠多少', '別人把我的照片貼上網可以告嗎', '政府外洩個資能申請國賠嗎'])(
    '%s → 附上條文', q => expect(asksAboutLiability(q)).toBe(true));
  it.each(['如果政府部門把我的個資外洩，他應該要做些什麼？', '公司要求按指紋打卡合法嗎', '公司有告知我蒐集目的嗎', '最新函釋'])(
    '%s → 不附', q => expect(asksAboutLiability(q)).toBe(false));

  it('通過後端的條文長度檢查', () => {
    const contexts = [{ 函釋字號: 'A', 條號: '第2條', 來源URL: '', 全文: '' }];
    expect(validateAskBody({ question: '求償', contexts, articles: LIABILITY_ARTICLES })).toEqual({ ok: true });
  });
  it('資料庫日後若收錄這幾條，要改用資料庫的版本，避免重複', () => {
    const nos = new Set(pdpcData.map(a => a.條號));
    expect(LIABILITY_ARTICLES.filter(a => nos.has(a.條號))).toEqual([]);
  });
});
