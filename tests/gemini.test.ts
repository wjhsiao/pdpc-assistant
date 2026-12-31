import { describe, expect, it } from 'vitest';
import { parseGeminiAnswer, withIncompleteNotice } from '../api/_lib/gemini';

const reply = (parts: object[], finishReason = 'STOP') => ({ candidates: [{ content: { parts }, finishReason }] });

describe('Gemini 回應解析', () => {
  it('多個 part 依序接成全文，並略過思考內容', () => {
    const data = reply([{ text: '想', thought: true }, { text: '前半' }, { text: '後半' }]);
    expect(parseGeminiAnswer(data)).toEqual({ text: '前半後半', finishReason: 'STOP' });
  });
  it('沒有內容時回空字串', () => expect(parseGeminiAnswer({}).text).toBe(''));
  it('正常結束不加提醒，被截斷才加', () => {
    expect(withIncompleteNotice({ text: '答', finishReason: 'STOP' })).toBe('答');
    expect(withIncompleteNotice({ text: '答', finishReason: 'MAX_TOKENS' })).toContain('沒有完整生成（MAX_TOKENS）');
  });
});
