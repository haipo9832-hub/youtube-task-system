(function () {
  const btn = document.getElementById('downloadTargetBtn');
  if (!btn) return;
  const slug = btn.dataset.slug;
  const csrf = btn.dataset.csrf;

  btn.addEventListener('click', () => {
    fetch(`/go/${encodeURIComponent(slug)}/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': csrf,
      },
      body: JSON.stringify({ type: 'download', _csrf: csrf }),
      keepalive: true,
    }).catch(() => {});
  });
})();
