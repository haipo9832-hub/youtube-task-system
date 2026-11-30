(function () {
  document.querySelectorAll('.js-copy-link').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.dataset.url;
      try {
        await navigator.clipboard.writeText(url);
        const old = btn.textContent;
        btn.textContent = 'Đã copy!';
        setTimeout(() => {
          btn.textContent = old;
        }, 1500);
      } catch {
        prompt('Copy link:', url);
      }
    });
  });

  document.querySelectorAll('.js-confirm-delete').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (!confirm('Bạn có chắc chắn muốn xoá mục này không?')) {
        e.preventDefault();
      }
    });
  });

  // Đổ dữ liệu lên form sửa kênh
  document.querySelectorAll('.js-edit-channel').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('ch_id').value = btn.dataset.id;
      document.getElementById('ch_name').value = btn.dataset.name;
      document.getElementById('ch_url').value = btn.dataset.url;
      document.getElementById('ch_active').checked = btn.dataset.active === 'true';
      document.getElementById('ch_submit').textContent = 'Cập nhật kênh';
      document.getElementById('ch_name').focus();
    });
  });

  // Đổ dữ liệu lên form sửa link
  document.querySelectorAll('.js-edit-link').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('lk_id').value = btn.dataset.id;
      document.getElementById('lk_slug').value = btn.dataset.slug;
      document.getElementById('lk_title').value = btn.dataset.title;
      document.getElementById('lk_target').value = btn.dataset.target;
      document.getElementById('lk_bypass').value = btn.dataset.bypass;
      document.getElementById('lk_wait').value = btn.dataset.wait;
      document.getElementById('lk_bypass_min').value = btn.dataset.bypassMin;
      document.getElementById('lk_active').checked = btn.dataset.active === 'true';
      document.getElementById('lk_submit').textContent = 'Cập nhật Link';
      document.getElementById('lk_slug').focus();
    });
  });

  // Đổ dữ liệu lên form sửa nhiệm vụ
  document.querySelectorAll('.js-edit-task').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('tk_id').value = btn.dataset.id;
      document.getElementById('tk_link_id').value = btn.dataset.linkId;
      document.getElementById('tk_channel_id').value = btn.dataset.channelId;
      document.getElementById('tk_keyword').value = btn.dataset.keyword;
      document.getElementById('tk_image_url').value = btn.dataset.imageUrl;
      document.getElementById('tk_video_id').value = btn.dataset.videoId;
      document.getElementById('tk_codes').value = btn.dataset.codes;
      document.getElementById('tk_hint').value = btn.dataset.hint;
      document.getElementById('tk_weight').value = btn.dataset.weight;
      document.getElementById('tk_limit').value = btn.dataset.limit;
      document.getElementById('tk_active').checked = btn.dataset.active === 'true';
      document.getElementById('tk_submit').textContent = 'Cập nhật nhiệm vụ';
      document.getElementById('tk_keyword').focus();
    });
  });
})();
