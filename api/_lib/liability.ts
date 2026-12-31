// 賠償類回答的檢查。LLM 每次寫法不同，光靠提示詞會時有時無地漏掉時效、寫錯適用關係，
// 所以由程式檢查必要事項：缺漏就要求重寫，仍缺就補上依條文擬好的固定文字。

export const LIABILITY_PROMPT = `
這是賠償問題，請依序說明，每一項都要寫到：
(1) 請求依據：對象是公務機關時，直接適用第28條第1項；是非公務機關時，適用第29條第1項，並依第29條第2項準用第28條第2至6項。「準用」只能用在非公務機關，不可寫公務機關準用第28條。
(2) 要件與免責：須有違反個資法、受有損害，外洩本身不等於一定能獲賠。公務機關的免責事由是天災、事變或其他不可抗力；非公務機關是由機關自己證明無故意或過失。
(3) 範圍：財產上損害，以及非財產上損害（精神慰撫金）；名譽受侵害可請求回復名譽的適當處分。
(4) 金額：不易或不能證明實際損害額時，得請求法院依侵害情節，以每人每一事件500元以上2萬元以下計算；這不是賠償的一般上限。
(5) 時效：依第30條，知有損害及賠償義務人時起2年，損害發生時起5年。
(6) 補充適用的法律：依第31條，個資法沒有規定的部分，公務機關適用國家賠償法，非公務機關適用民法。這是補充個資法，不是取代第28、29條；這兩部法律的內容沒有提供，不要展開。
不要預測勝訴機會或個案金額。`;

const CHECKS: Array<{ ok: (text: string) => boolean; problem: string; supplement: string }> = [
  {
    ok: t => /第(28|29|二十八|二十九)條(第(1|一)項|規定.{0,120}負.{0,4}賠償責任)/.test(t),
    problem: '沒有寫出請求依據（第28條第1項或第29條第1項）',
    supplement: '請求依據：對公務機關是個資法第28條第1項，對非公務機關是第29條第1項。',
  },
  {
    ok: t => !/(?<!非)公務機關(也|亦|則|應|得|係)?準用/.test(t),
    problem: '誤寫公務機關「準用」第28條；公務機關是直接適用，準用的是非公務機關',
    supplement: '更正：公務機關是直接適用個資法第28條；「準用」第28條第2至6項的是非公務機關（第29條第2項）。',
  },
  {
    ok: t => /非財產|精神|慰撫金/.test(t),
    problem: '沒有說明非財產上損害（精神慰撫金）',
    supplement: '範圍：非財產上的損害（精神慰撫金）也可以請求賠償相當的金額（第28條第2項）。',
  },
  {
    ok: t => /(2|二|兩)年/.test(t) && /(5|五)年/.test(t),
    problem: '沒有說明第30條的時效（2年與5年）',
    supplement: '時效：自知有損害及賠償義務人時起 2 年，或自損害發生時起 5 年，不行使就消滅（第30條）。',
  },
  {
    ok: t => /國家賠償法|民法/.test(t),
    problem: '沒有說明第31條補充適用的法律',
    supplement: '補充適用：個資法沒有規定的部分，公務機關適用國家賠償法，非公務機關適用民法（第31條）。',
  },
];

function failedChecks(answer: string) {
  const text = answer.replace(/[\s*_「」]/g, '');
  return CHECKS.filter(c => !c.ok(text));
}

/** 有附上第28條才算賠償問題（由前端 src/lib/liability.ts 判斷後附上）。 */
export function isLiabilityQuestion(articles: Array<{ 條號: string }>): boolean {
  return articles.some(a => a.條號 === '第28條');
}

export function liabilityProblems(answer: string): string[] {
  return failedChecks(answer).map(c => c.problem);
}

export function supplementLiability(answer: string): string {
  const missing = failedChecks(answer);
  if (missing.length === 0) return answer;
  return `${answer}\n\n---\n\n**系統依條文補充**\n\n${missing.map(c => `- ${c.supplement}`).join('\n')}`;
}

/** 條文和函釋是系統檢索的，模型仍偶爾寫成使用者提供的，直接改正用詞。 */
export function fixSourceWording(answer: string): string {
  return answer.replace(/您所?提供的?(?=(資料|法條|條文|函釋|資訊))/g, '本系統檢索到的');
}
