'use strict';

(function initLauncher() {
  const api = window.api;
  const form = document.getElementById('launch-form');
  const urlInput = document.getElementById('exam-url');
  const quizIdInput = document.getElementById('quiz-id');
  const userIdInput = document.getElementById('user-id');
  const versionEl = document.getElementById('app-version');
  const displayEl = document.getElementById('display-status');
  const cameraStatusEl = document.getElementById('camera-status');
  const cameraBtn = document.getElementById('camera-btn');
  const stopCameraBtn = document.getElementById('stop-camera-btn');
  const previewSection = document.getElementById('preview-section');
  const previewVideo = document.getElementById('camera-preview');
  const exitBtn = document.getElementById('exit-btn');
  const loadingOverlay = document.getElementById('loading-overlay');
  const alertEl = document.getElementById('alert');

  let alertTimer = null;
  let previewStream = null;

  function showAlert(message, type = 'error') {
    alertEl.textContent = message;
    alertEl.className = `alert ${type === 'success' ? 'alert-success' : 'alert-error'}`;
    if (alertTimer) clearTimeout(alertTimer);
    alertTimer = setTimeout(() => {
      alertEl.classList.add('hidden');
    }, 4500);
  }

  function setLoading(active) {
    loadingOverlay.classList.toggle('hidden', !active);
  }

  function renderDisplayStatus(summary) {
    const count = summary?.count ?? 0;
    if (count === 1) {
      displayEl.textContent = '1 display (OK)';
      displayEl.className = 'status-value status-ok';
    } else if (count > 1) {
      displayEl.textContent = `${count} displays detected`;
      displayEl.className = 'status-value status-warn';
    } else {
      displayEl.textContent = 'Unavailable';
      displayEl.className = 'status-value status-err';
    }
  }

  function stopPreview() {
    if (previewStream) {
      for (const track of previewStream.getTracks()) track.stop();
      previewStream = null;
    }
    previewVideo.srcObject = null;
    previewSection.classList.add('hidden');
  }

  async function testCamera() {
    stopPreview();
    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        cameraStatusEl.textContent = 'Video + Audio ready';
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        cameraStatusEl.textContent = 'Video ready (no audio)';
      }
      cameraStatusEl.className = 'status-value status-ok';
      previewStream = stream;
      previewVideo.srcObject = stream;
      previewSection.classList.remove('hidden');
    } catch (err) {
      cameraStatusEl.textContent = err.name || 'Unavailable';
      cameraStatusEl.className = 'status-value status-err';
      showAlert(`Camera error: ${err.message}`, 'error');
    }
  }

  if (api) {
    versionEl.textContent = `v${api.getAppVersion()}`;
    api.getDisplays().then(renderDisplayStatus).catch(() => renderDisplayStatus(null));
    api.onEvent('display-changed', renderDisplayStatus);
  }

  cameraBtn.addEventListener('click', testCamera);
  stopCameraBtn.addEventListener('click', stopPreview);
  exitBtn.addEventListener('click', () => {
    stopPreview();
    if (api) api.closeApp();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!api) {
      showAlert('Preload API unavailable.', 'error');
      return;
    }

    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
      showAlert('Please enter an exam or invite URL.', 'error');
      return;
    }

    stopPreview();
    setLoading(true);
    try {
      const check = await api.validateInviteLink(rawUrl);
      if (!check.ok) {
        showAlert(check.error || 'Invite link validation failed.', 'error');
        return;
      }

      const launched = await api.startQuiz(check.url, {
        quizId: quizIdInput.value.trim() || undefined,
        userId: userIdInput.value.trim() || undefined,
      });

      if (!launched.ok) {
        showAlert(launched.error || 'Could not launch exam window.', 'error');
      } else {
        showAlert('Launching exam window...', 'success');
      }
    } catch (err) {
      showAlert(err.message || 'Unexpected error launching exam.', 'error');
    } finally {
      setLoading(false);
    }
  });

  window.addEventListener('beforeunload', stopPreview);
})();
