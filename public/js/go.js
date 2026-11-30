(function () {
  const cfgEl = document.getElementById('go-config');
  if (!cfgEl) return;

  const slug = cfgEl.dataset.slug;
  const csrfToken = cfgEl.dataset.csrf;
  let totalWait = Math.max(1, parseInt(cfgEl.dataset.totalWait || '45', 10));
  let remainingWait = parseInt(cfgEl.dataset.wait || '0', 10);
  let rerollsLeft = parseInt(cfgEl.dataset.rerolls || '0', 10);

  const keywordInput = document.getElementById('keywordInput');
  const copyBtn = document.getElementById('copyKeywordBtn');
  const copyBtnText = document.getElementById('copyBtnText');
  const rerollBtn = document.getElementById('rerollBtn');
  const rerollText = document.getElementById('rerollText');
  const guideBtn = document.getElementById('guideBtn');
  const guideModal = document.getElementById('guideModal');
  const closeGuideBtn = document.getElementById('closeGuideBtn');
  const closeGuideX = document.getElementById('closeGuideX');
  const guideHintText = document.getElementById('guideHintText');
  const taskImage = document.getElementById('taskImage');
  const imageZoomWrap = document.getElementById('imageZoomWrap');
  const imageModal = document.getElementById('imageModal');
  const closeImageX = document.getElementById('closeImageX');
  const zoomedImg = document.getElementById('zoomedImg');
  const channelLink = document.getElementById('channelLink');
  const countdownBox = document.getElementById('countdownBox');
  const countdownIcon = document.getElementById('countdownIcon');
  const countdownText = document.getElementById('countdownText');
  const countdownProgress = document.getElementById('countdownProgress');
  const stepPill2 = document.getElementById('stepPill2');
  const stepPill3 = document.getElementById('stepPill3');
  const codeInput = document.getElementById('codeInput');
  const verifyBtn = document.getElementById('verifyBtn');
  const verifyBtnText = document.getElementById('verifyBtnText');
  const verifyMsg = document.getElementById('verifyMsg');
  const verifyIcon = document.getElementById('verifyIcon');
  const verifyText = document.getElementById('verifyText');

  let countdownTimer = null;

  function renderCountdown() {
    const pct = Math.min(100, Math.max(0, Math.round(((totalWait - remainingWait) / totalWait) * 100)));
    if (countdownProgress) {
      countdownProgress.style.width = `${remainingWait <= 0 ? 100 : pct}%`;
    }

    if (remainingWait > 0) {
      countdownBox.className = 'alert alert-info status-banner';
      countdownIcon.textContent = 'i';
      countdownText.textContent = `Đang chờ xem video: còn ${remainingWait} giây`;
      verifyBtn.disabled = true;
      verifyBtnText.textContent = `Vui lòng xem video (${remainingWait}s)`;
      if (stepPill2) stepPill2.className = 'stepper-item active';
      if (stepPill3) stepPill3.className = 'stepper-item';
    } else {
      countdownBox.className = 'alert alert-success status-banner';
      countdownIcon.textContent = '✓';
      countdownText.textContent = 'Đã đủ thời gian xem video. Bạn có thể nhập mã xác minh!';
      verifyBtn.disabled = false;
      verifyBtnText.textContent = 'XÁC MINH HOÀN THÀNH NHIỆM VỤ';
      if (stepPill2) stepPill2.className = 'stepper-item done';
      if (stepPill3) stepPill3.className = 'stepper-item active';
    }
  }

  function startCountdown() {
    if (countdownTimer) clearInterval(countdownTimer);
    renderCountdown();
    if (remainingWait <= 0) return;

    countdownTimer = setInterval(() => {
      remainingWait -= 1;
      if (remainingWait <= 0) {
        remainingWait = 0;
        clearInterval(countdownTimer);
      }
      renderCountdown();
    }, 1000);
  }

  function updateRerollButton() {
    if (rerollsLeft <= 0) {
      rerollBtn.disabled = true;
      rerollText.textContent = 'Đã hết lượt đổi từ khoá (còn 0 lần)';
    } else {
      rerollBtn.disabled = false;
      rerollText.textContent = `Không tìm thấy video? Đổi từ khoá khác (còn ${rerollsLeft} lần)`;
    }
  }

  function showVerifyMessage(text, type) {
    verifyMsg.className =
      'alert verify-msg ' +
      (type === 'success' ? 'alert-success' : type === 'info' ? 'alert-info' : 'alert-error');
    verifyIcon.textContent = type === 'success' ? '✓' : type === 'info' ? 'i' : '!';
    verifyText.textContent = text;
    verifyMsg.classList.remove('hidden');
  }

  copyBtn.addEventListener('click', async () => {
    const val = keywordInput.value;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(val);
      } else {
        keywordInput.select();
        document.execCommand('copy');
      }
      copyBtnText.textContent = 'Đã copy ✓';
      setTimeout(() => {
        copyBtnText.textContent = 'COPY';
      }, 1800);
    } catch {
      keywordInput.select();
      document.execCommand('copy');
      copyBtnText.textContent = 'Đã copy ✓';
    }
  });

  rerollBtn.addEventListener('click', async () => {
    if (rerollsLeft <= 0) return;
    rerollBtn.disabled = true;
    rerollText.textContent = 'Đang đổi nhiệm vụ mới...';

    try {
      const res = await fetch(`/go/${encodeURIComponent(slug)}/reroll`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({ _csrf: csrfToken }),
      });
      const data = await res.json();
      if (!data.ok) {
        alert(data.message || 'Không thể đổi từ khoá.');
        updateRerollButton();
        return;
      }

      keywordInput.value = data.keyword;
      taskImage.src = data.imageUrl;
      if (zoomedImg) zoomedImg.src = data.imageUrl;
      if (guideHintText) {
        guideHintText.textContent = data.hintTimestamp
          ? `Xem đến mốc phút ${data.hintTimestamp} (theo gợi ý).`
          : 'Xem video để tìm mã xác minh.';
      }
      if (channelLink && data.channelName) {
        channelLink.textContent = data.channelName;
        if (data.channelUrl) channelLink.href = data.channelUrl;
      }

      totalWait = Math.max(1, Number(data.waitSeconds || 45));
      remainingWait = Number(data.waitSeconds || 45);
      rerollsLeft = Number(data.rerollsLeft || 0);
      verifyMsg.classList.add('hidden');
      codeInput.value = '';
      startCountdown();
      updateRerollButton();
    } catch {
      alert('Lỗi kết nối mạng. Vui lòng thử lại.');
      updateRerollButton();
    }
  });

  guideBtn.addEventListener('click', () => {
    guideModal.classList.add('open');
    fetch(`/go/${encodeURIComponent(slug)}/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify({ type: 'guide_click', _csrf: csrfToken }),
    }).catch(() => {});
  });

  function closeModal() {
    guideModal.classList.remove('open');
  }

  closeGuideBtn.addEventListener('click', closeModal);
  if (closeGuideX) closeGuideX.addEventListener('click', closeModal);
  guideModal.addEventListener('click', (e) => {
    if (e.target === guideModal) closeModal();
  });

  if (imageZoomWrap && imageModal) {
    imageZoomWrap.addEventListener('click', () => {
      if (zoomedImg) zoomedImg.src = taskImage.src;
      imageModal.classList.add('open');
    });
    if (closeImageX) {
      closeImageX.addEventListener('click', () => imageModal.classList.remove('open'));
    }
    imageModal.addEventListener('click', (e) => {
      if (e.target === imageModal) imageModal.classList.remove('open');
    });
  }

  verifyBtn.addEventListener('click', async () => {
    const code = codeInput.value.trim();
    if (!code) {
      showVerifyMessage('Vui lòng nhập mã xác minh vào ô bên trên.', 'error');
      codeInput.focus();
      return;
    }

    verifyBtn.disabled = true;
    showVerifyMessage('Đang kiểm tra mã xác minh...', 'info');

    try {
      const res = await fetch(`/go/${encodeURIComponent(slug)}/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({ code, _csrf: csrfToken }),
      });
      const data = await res.json();

      if (!data.ok) {
        if (typeof data.remainingWaitSeconds === 'number') {
          remainingWait = data.remainingWaitSeconds;
          startCountdown();
        } else {
          verifyBtn.disabled = remainingWait > 0;
        }
        showVerifyMessage(data.message || 'Mã xác minh không hợp lệ.', 'error');
        return;
      }

      if (stepPill3) stepPill3.className = 'stepper-item done';
      showVerifyMessage(data.message || 'Mã chính xác! Đang chuyển trang...', 'success');
      setTimeout(() => {
        window.location.href = data.redirectUrl;
      }, 500);
    } catch {
      verifyBtn.disabled = remainingWait > 0;
      showVerifyMessage('Lỗi kết nối server. Vui lòng thử lại.', 'error');
    }
  });

  startCountdown();
  updateRerollButton();
})();
