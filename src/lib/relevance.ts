import type { SearchResult } from './search';

// 問題裡出現這些詞，就一定是個資相關，不套用語意相似度門檻。
// 語意分數對口語問題不可靠：「政府部門把我的個資外洩…」只有 0.348，「車禍對方不賠怎麼辦」卻有 0.474。
// 只收個資情境的專用詞；「公司」「資料」這類到處都會出現的詞不要加。
const PRIVACY_TERMS = new RegExp([
  '個資', '個人資料', '個人資訊', '隱私', '外洩', '洩漏', '洩露', '外流', '去識別', '匿名化', '資安',
  '監視器', '監視錄影', '錄影', '錄音', '側錄', '行車紀錄', '肉搜', '人肉搜索',
  '指紋', '人臉', '臉部辨識', '生物特徵', '身分證', '身份證', '病歷', '健檢', '健康檢查', '前科',
  '通訊錄', '名冊', '客戶名單', '會員資料', '客戶資料', '員工資料', '戶籍', '手機號碼',
  '電話推銷', '推銷電話', '行銷電話', '行銷簡訊', '垃圾簡訊',
].join('|'));

export function hasPrivacyTerm(question: string): boolean {
  return PRIVACY_TERMS.test(question.replace(/\s+/g, ''));
}

export interface AnswerCandidate { 函釋字號: string; 條號: string }

/**
 * 從依分數排序的檢索結果取前 n 則「不同的」函釋。
 * 同一則函釋掛在幾個條號就有幾列，直接取前 5 列常常只剩一兩則；條號取分數最高的那一列。
 */
export function pickDistinct(results: SearchResult[], n: number): AnswerCandidate[] {
  const picked = new Map<string, AnswerCandidate>();
  for (const r of results) {
    if (picked.size === n) break;
    if (!picked.has(r.函釋字號)) picked.set(r.函釋字號, { 函釋字號: r.函釋字號, 條號: r.條號 });
  }
  return [...picked.values()];
}
