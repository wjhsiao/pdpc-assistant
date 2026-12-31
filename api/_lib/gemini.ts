// 解析 Gemini generateContent 的回應（純函式，方便測試）。

export interface GeminiAnswer { text: string; finishReason: string }

/**
 * 取出回答全文。一次回應可能分成多個 part，必須全部接起來，只取第一個會漏掉後半段；
 * thought（思考過程）不是回答，略過。
 */
export function parseGeminiAnswer(data: any): GeminiAnswer {
  const candidate = data?.candidates?.[0];
  const parts: Array<{ thought?: boolean; text?: string }> = candidate?.content?.parts ?? [];
  return {
    text: parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join(''),
    finishReason: candidate?.finishReason ?? 'UNKNOWN',
  };
}

/** 模型沒有正常寫完（長度上限、安全過濾等）時加上提醒，不讓使用者把半篇回答當成完整意見。 */
export function withIncompleteNotice({ text, finishReason }: GeminiAnswer): string {
  if (finishReason === 'STOP') return text;
  return `${text}\n\n> ⚠ 這則回答沒有完整生成（${finishReason}），請重新提問，或縮小問題範圍。`;
}
