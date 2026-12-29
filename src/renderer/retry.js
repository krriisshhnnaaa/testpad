'use strict';

(function initRetry() {
  const params = new URLSearchParams(window.location.search);
  const reason = params.get('reason');
  const failedUrl = params.get('url');
  const reasonEl = document.getElementById('reason');

  if (reason || failedUrl) {
    reasonEl.textContent = [reason, failedUrl].filter(Boolean).join(' — ');
  }

  document.getElementById('retry-btn').addEventListener('click', () => {
    window.api?.retryPageLoad();
  });
  document.getElementById('close-btn').addEventListener('click', () => {
    window.api?.closeWindow();
  });
})();
