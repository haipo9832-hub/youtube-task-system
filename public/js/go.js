(function () {
  const cfgEl = document.getElementById('go-config');
  if (!cfgEl) return;

  const slug = cfgEl.dataset.slug;
  const csrfToken = cfgEl.dataset.csrf;
  let remainingWait = parseInt(cfgEl.dataset.wait || '0', 10);
  let rerollsLeft = parseInt(cfgEl.dataset.rerolls || '0', 10);

  const keywordInput = document.getElementById('keywordInput');
  const copyBtn = document.getElementById('copyKeywordBtn');
  const rerollBtn = document.getElementById('rerollBtn');
  const guideBtn = document.getElementById('guideBtn');
  const guideModal = document.getElementById('guideModal');
  const closeGuideBtn = document.getElementById('closeGuideBtn');
  const closeGuideX = document.getElementById('closeGuideX');
  const guideHintText = document.getElementById('guideHintText');
  const taskImage = document.getElementById('taskImage');
  const channelLink = document.getElementById('channelLink');
  const countdownBox = document.getElementById('countdownBox');
  const countdownIcon = document.getElementById('countdownIcon');
  const countdownText = document.getElementById('countdownText');
  const codeInput = document.getElementById('codeInput');
  const verifyBtn = document.getElementById('verifyBtn');
  const verifyMsg = document.getElementById('verifyMsg');
  const verifyIcon = document.getElementById('verifyIcon');
  const verifyText = document.getElementById('verifyText');

  let countdownTimer = null;

  function renderCountdown() {
    if (remainingWait > 0) {
      countdownBox.className = 'alert alert-info status-banner';
      countdownIcon.textContent = 'i';
      countdownText.textContent = `Đang chờ xem video: còn ${remainingWait} giây`;
      verifyBtn.disabled = true;
      verifyBtn.textContent = `Vui lòng xem video (${remainingWait}s)`;
    } else {
      countdownBox.className = 'alert alert-success status-banner';
      countdownIcon.textContent = '✓';
      countdownText.textContent = 'Đã đủ thời gian xem video. Bạn có thể xác minh!';
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'XÁC MINH HOÀN THÀNH NHIỆM VỤ';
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
      rerollBtn.textContent = 'Đã hết lượt đổi từ khoá (còn 0 lần)';
    } else {
      rerollBtn.disabled = false;
      rerollBtn.textContent = `Không tìm thấy video? Bấm đổi sang từ khoá khác (còn ${rerollsLeft} lần)`;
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
      const old = copyBtn.textContent;
      copyBtn.textContent = 'Đã copy';
      setTimeout(() => {
        copyBtn.textContent = old;
      }, 1800);
    } catch {
      keywordInput.select();
      document.execCommand('copy');
      copyBtn.textContent = 'Đã copy';
    }
  });

  rerollBtn.addEventListener('click', async () => {
    if (rerollsLeft <= 0) return;
    rerollBtn.disabled = true;
    rerollBtn.textContent = 'Đang đổi nhiệm vụ mới...';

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
      if (guideHintText) {
        guideHintText.textContent = data.hintTimestamp
          ? `Xem đến mốc phút ${data.hintTimestamp} (theo gợi ý).`
          : 'Xem video để tìm mã xác minh.';
      }
      if (channelLink && data.channelName) {
        channelLink.textContent = data.channelName;
        if (data.channelUrl) channelLink.href = data.channelUrl;
      }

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

      showVerifyMessage(data.message || 'Mã chính xác! Đang chuyển trang...', 'success');
      setTimeout(() => {
        window.location.href = data.redirectUrl;
      }, 600);
    } catch {
      verifyBtn.disabled = remainingWait > 0;
      showVerifyMessage('Lỗi kết nối server. Vui lòng thử lại.', 'error');
    }
  });

  startCountdown();
  updateRerollButton();
})();
