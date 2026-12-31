import React, { useState, useRef, useEffect } from 'react';
import { Send, Loader2, ChevronDown } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { search, interpMap, getArticleText, getLatestInterps, parseRecencyIntent } from './lib/search';
import { hasPrivacyTerm, pickDistinct } from './lib/relevance';
import { asksAboutLiability, LIABILITY_ARTICLES } from './lib/liability';
import { findCitedIds, findInvalidCitations, formatCitationNumber } from '../api/_lib/citations';

// 問題沒有個資用詞（見 lib/relevance.ts），且候選中最高的原始語意相似度（cosine）低於此值，
// 才視為「查無相關函釋」，不呼叫 LLM（省 token）。
// 不能用混合分數 score：它的 BM25 以當次最大值正規化，只要有任何字詞重疊最高分就固定得 1.0，
// 離題問題也有約 60%，無法與相關問題區分。
// 閾值依 24 個問題實測（2026-12，bge-base-zh 量化模型）：個資相關 0.392–0.575、
// 一般離題 0.247–0.345，取中間 0.37。樣本小，累積實際使用後應重新檢視。
// 限制：邏輯上相鄰的法域問題（加班費、房租等，實測 0.384–0.441）分不開，仍會送給 LLM，
// 由提示詞要求它說明資料不足。
const MIN_SEMANTIC_SIMILARITY = 0.37;

// 送給 LLM 的函釋則數。同一則函釋最多掛十幾個條號、各占一列，所以多取一些列再去重。
const CANDIDATES = 5;
const SEARCH_ROWS = 60;

// 對應 api/_lib/validate.ts 的 MAX_CONTEXTS／MAX_ARTICLES／MAX_ARTICLE_NO；超過後端會回 400。
const MAX_CONTEXTS = 8;
const MAX_ARTICLES = 8;
const MAX_ARTICLE_NO = 30;

interface Citation { 函釋字號: string; 條號: string; 來源URL: string }
interface SourceDoc { 函釋字號: string; 條號: string; 全文: string; 來源URL: string }

interface Turn {
  id: string;
  question: string;
  status: 'loading' | 'no-match' | 'answered' | 'error';
  answer?: string;
  citations?: Citation[];
  sources?: SourceDoc[];
  articles?: { 條號: string; 條文內容: string }[];
  errorMessage?: string;
}

interface Props {
  modelStatus: 'loading' | 'ready' | 'error';
  initError: string | null;
}

export default function AiPanel({ modelStatus, initError }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, isBusy]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = input.trim();
    if (!question || isBusy) return;

    const id = crypto.randomUUID();
    setInput('');
    setIsBusy(true);
    setTurns(prev => [...prev, { id, question, status: 'loading' }]);

    try {
      // 問題主體是「列出最新函釋」：以發文日期最新的 N 則作為候選，不套用語意相似度門檻。
      // 後端 contexts 上限 8 筆，N 超過時只取最新 8 則。
      const recencyCount = parseRecencyIntent(question);
      let contexts: SourceDoc[];
      let articleNos: string[];

      if (recencyCount !== null) {
        const latest = getLatestInterps(Math.min(recencyCount, MAX_CONTEXTS));
        // 一則函釋可能掛多條：條號欄位（上限 30 字）放得下的前幾條，法條原文則涵蓋全部條號
        contexts = latest.map(l => {
          let 條號 = l.條號[0];
          for (const no of l.條號.slice(1)) {
            if (`${條號}、${no}`.length > MAX_ARTICLE_NO) break;
            條號 = `${條號}、${no}`;
          }
          return { 函釋字號: l.函釋字號, 條號, 全文: l.全文, 來源URL: l.來源URL };
        });
        articleNos = [...new Set(latest.flatMap(l => l.條號))];
      } else {
        const results = await search(question, SEARCH_ROWS);
        const topSemantic = Math.max(...results.slice(0, CANDIDATES).map(r => r.semantic));

        if (!hasPrivacyTerm(question) && !(topSemantic >= MIN_SEMANTIC_SIMILARITY)) {
          setTurns(prev => prev.map(t => t.id === id ? { ...t, status: 'no-match' } : t));
          return;
        }

        // 條號用這次搜尋實際命中的那條，不要用 interpMap 的條號：同一則函釋可能掛在多條之下，
        // interpMap 用函釋字號去重時後面的條號會覆蓋前面的。
        contexts = pickDistinct(results, CANDIDATES).flatMap(r => {
          const data = interpMap.get(r.函釋字號);
          return data ? [{ ...r, 全文: data.全文, 來源URL: data.來源URL }] : [];
        });
        articleNos = [...new Set(contexts.map(c => c.條號))];
      }

      // 送給 Gemini 的法條原文：本次候選函釋涉及的條號各取一次，避免重複
      const relatedArticles = articleNos.flatMap(條號 => {
        const 條文內容 = getArticleText(條號);
        return 條文內容 ? [{ 條號, 條文內容 }] : [];
      });
      const articles = [
        ...(asksAboutLiability(question) ? LIABILITY_ARTICLES : []),
        ...relatedArticles,
      ].slice(0, MAX_ARTICLES);

      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, contexts, articles }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }

      const data = await res.json() as { answer: string };

      // 最後一道防線：伺服器端已驗證過引用範圍，這裡再查一次，
      // 一旦仍有查無對應資料的引用，整輪判定失敗，絕不照樣顯示答案。
      const stillInvalid = findInvalidCitations(data.answer, contexts.map(c => c.函釋字號));
      if (stillInvalid.length > 0) {
        const invalidLabel = stillInvalid.map(formatCitationNumber).join('、');
        setTurns(prev => prev.map(t => t.id === id
          ? { ...t, status: 'error', errorMessage: `回答引用了查無對應資料的函釋字號（${invalidLabel}），已中止顯示。` }
          : t));
        return;
      }

      // 只顯示模型回答內文中實際提到的函釋字號（以「字第N號」數字比對）；零命中就是空陣列，不退回顯示全部 contexts
      const citedIds = new Set(findCitedIds(data.answer, contexts.map(c => c.函釋字號)));
      const citations: Citation[] = contexts
        .filter(c => citedIds.has(c.函釋字號))
        .map(c => ({ 函釋字號: c.函釋字號, 條號: c.條號, 來源URL: c.來源URL }));

      const sources: SourceDoc[] = contexts;

      setTurns(prev => prev.map(t => t.id === id
        ? { ...t, status: 'answered', answer: data.answer, citations, sources, articles }
        : t));
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : '未知錯誤';
      setTurns(prev => prev.map(t => t.id === id ? { ...t, status: 'error', errorMessage: msg } : t));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="h-full grid grid-rows-[1fr_auto] gap-4 min-h-0">
      {initError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-[13px]">
          ⚠ {initError}
        </div>
      )}

      <main className="flex flex-col gap-4 overflow-y-auto bg-white rounded-2xl border border-[#e2e8f0] border-t-4 border-t-[#8b5cf6] shadow-[0_4px_6px_-1px_rgba(0,0,0,0.05)] p-5 sm:p-6">
        {turns.length === 0 && (
          <div className="text-[13px] text-[#64748b]">
            請描述具體情境，例如：「公司要求全體員工配戴全名名牌是否違反個資法？」系統會先用語意搜尋找出最相關的函釋，再交給 AI 生成自然語言解答。
          </div>
        )}

        {turns.map(turn => (
          <div key={turn.id} className="flex flex-col gap-2">
            <div className="self-end max-w-[85%] bg-[#8b5cf6] text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-[14px]">
              {turn.question}
            </div>

            {turn.status === 'loading' && (
              <div className="self-start flex items-center gap-2 bg-[#f8fafc] border border-[#e2e8f0] rounded-2xl rounded-tl-sm px-4 py-3 text-[13px] text-[#64748b]">
                <Loader2 className="w-4 h-4 animate-spin" />
                正在檢索相關函釋並生成回答...
              </div>
            )}

            {turn.status === 'no-match' && (
              <div className="self-start max-w-[90%] bg-[#f8fafc] border border-[#e2e8f0] rounded-2xl rounded-tl-sm px-4 py-3 text-[13px] text-[#64748b]">
                查無資料：找不到與此問題足夠相關的官方函釋，請嘗試換個說法，或改用「關鍵字搜尋」瀏覽相近條文。
              </div>
            )}

            {turn.status === 'error' && (
              <div className="self-start max-w-[90%] bg-red-50 border border-red-200 rounded-2xl rounded-tl-sm px-4 py-3 text-[13px] text-red-700">
                發生錯誤：{turn.errorMessage}
              </div>
            )}

            {turn.status === 'answered' && (
              <div className="self-start max-w-[90%] bg-[#f8fafc] border border-[#e2e8f0] rounded-2xl rounded-tl-sm px-4 py-3.5 text-[14px] leading-[1.6] text-[#1e293b]">
                <div className="markdown-body">
                  <ReactMarkdown>{turn.answer}</ReactMarkdown>
                </div>
                {turn.citations && turn.citations.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-[#e2e8f0] flex flex-col gap-1">
                    <div className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#94a3b8]">引用函釋</div>
                    {turn.citations.map(c => (
                      <a
                        key={c.函釋字號}
                        href={c.來源URL}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[12px] text-[#8b5cf6] hover:underline"
                      >
                        {c.條號}｜{c.函釋字號} →
                      </a>
                    ))}
                  </div>
                )}
                {turn.citations && turn.citations.length === 0 && (
                  <div className="mt-3 text-[12px] text-[#94a3b8]">這則回答沒有引用函釋，請對照文中提到的個資法條文</div>
                )}

                {turn.articles && turn.articles.length > 0 && (
                  <details className="mt-3 pt-3 border-t border-[#e2e8f0]">
                    <summary className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.05em] text-[#94a3b8] cursor-pointer select-none [&::-webkit-details-marker]:hidden">
                      <ChevronDown className="w-3.5 h-3.5" />
                      個資法條文（{turn.articles.length} 條，供核對）
                    </summary>
                    <div className="mt-2 flex flex-col gap-3">
                      {turn.articles.map(a => (
                        <div key={a.條號} className="bg-white border border-[#e2e8f0] rounded-xl p-3 text-[12px] text-[#475569] leading-[1.6]">
                          <div className="font-semibold text-[#1e293b] mb-1">{a.條號}</div>
                          <p className="whitespace-pre-wrap">{a.條文內容}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {turn.sources && turn.sources.length > 0 && (
                  <details className="mt-3 pt-3 border-t border-[#e2e8f0]">
                    <summary className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.05em] text-[#94a3b8] cursor-pointer select-none [&::-webkit-details-marker]:hidden">
                      <ChevronDown className="w-3.5 h-3.5" />
                      檢索候選原文（{turn.sources.length} 則，未必全部被引用）
                    </summary>
                    <div className="mt-2 flex flex-col gap-3">
                      {turn.sources.map(s => (
                        <div key={s.函釋字號} className="bg-white border border-[#e2e8f0] rounded-xl p-3 text-[12px] text-[#475569] leading-[1.6]">
                          <div className="font-semibold text-[#1e293b] mb-1">{s.條號}｜{s.函釋字號}</div>
                          <p className="whitespace-pre-wrap line-clamp-6">{s.全文}</p>
                          <a href={s.來源URL} target="_blank" rel="noreferrer" className="text-[#8b5cf6] hover:underline">查看原文 →</a>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </main>

      <footer className="bg-white rounded-2xl border border-[#e2e8f0] border-l-4 border-l-[#8b5cf6] shadow-[0_4px_6px_-1px_rgba(0,0,0,0.05)] p-5 flex flex-col justify-center">
        <div className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#64748b] mb-2">輸入問題情境</div>
        <form onSubmit={handleSubmit} className="flex items-end gap-3">
          <textarea
            className="flex-1 max-h-32 min-h-[44px] bg-[#f8fafc] border border-[#e2e8f0] rounded-xl resize-none outline-none p-3 text-[14px] text-[#1e293b] placeholder:text-[#94a3b8] focus:ring-2 focus:ring-[#8b5cf6] focus:border-transparent transition-all"
            placeholder="輸入您的問題情境..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            rows={1}
          />
          <button
            type="submit"
            disabled={!input.trim() || isBusy}
            className="shrink-0 bg-[#8b5cf6] hover:bg-violet-600 disabled:bg-[#e2e8f0] disabled:text-[#94a3b8] disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-lg font-semibold text-[14px] transition-colors h-[44px] flex items-center justify-center border-none"
          >
            <Send className="w-4 h-4 sm:mr-2" />
            <span className="hidden sm:inline">送出</span>
          </button>
        </form>
        <div className="mt-3 flex items-center gap-2">
          {modelStatus === 'loading' ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin text-[#f59e0b]" />
              <span className="text-[12px] font-semibold text-[#f59e0b]">語意模型載入中，首次約需 10–30 秒…</span>
            </>
          ) : modelStatus === 'error' ? (
            <>
              <div className="w-2 h-2 rounded-full bg-red-500"></div>
              <span className="text-[12px] font-semibold text-red-500">模型載入失敗，請重新整理頁面</span>
            </>
          ) : (
            <>
              <div className="w-2 h-2 rounded-full bg-[#10b981]"></div>
              <span className="text-[12px] font-semibold text-[#64748b]">檢索：本機｜生成：Gemini API</span>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
