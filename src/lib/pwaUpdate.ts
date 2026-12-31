// 部署新版後，Service Worker 會先用快取開出舊版，背景裝好新版才接手。
// 接手時若使用者還沒開始操作就直接重新整理；已經在操作就只通知畫面，避免清掉輸入和對話。
export function watchForUpdate(onUpdateReady: () => void): () => void {
  const sw = navigator.serviceWorker;
  // 沒有 controller 代表第一次造訪，畫面本來就是最新版
  if (!sw?.controller) return () => {};

  let interacted = false;
  const markInteracted = () => { interacted = true; };
  const onChange = () => { if (interacted) onUpdateReady(); else window.location.reload(); };

  window.addEventListener('pointerdown', markInteracted);
  window.addEventListener('keydown', markInteracted);
  sw.addEventListener('controllerchange', onChange, { once: true });
  return () => {
    window.removeEventListener('pointerdown', markInteracted);
    window.removeEventListener('keydown', markInteracted);
    sw.removeEventListener('controllerchange', onChange);
  };
}
