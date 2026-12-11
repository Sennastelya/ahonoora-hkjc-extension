(() => {
  if (window.top !== window.self) return;
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.getManifest) return;

  const REPO = 'Sennastelya/ahonoora-hkjc-extension';
  const STORAGE_KEY = 'ahonoora_hkjc_update_v1';
  const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

  function compareVersions(a, b) {
    const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const na = pa[i] || 0;
      const nb = pb[i] || 0;
      if (na > nb) return 1;
      if (na < nb) return -1;
    }
    return 0;
  }

  function showUpdateBanner(currentVersion, latestTag, releaseUrl) {
    if (document.getElementById('ahonoora-hkjc-update-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'ahonoora-hkjc-update-banner';
    banner.style.cssText = [
      'position:fixed',
      'right:16px',
      'bottom:16px',
      'z-index:99999',
      'background:#1f2937',
      'color:#f9fafb',
      'padding:10px 14px',
      'border-radius:8px',
      'box-shadow:0 4px 14px rgba(0,0,0,0.28)',
      'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'display:flex',
      'align-items:center',
      'gap:10px',
      'max-width:340px'
    ].join(';');

    const textSpan = document.createElement('span');
    textSpan.textContent = `发现新版本 ${latestTag}（当前 ${currentVersion}）`;

    const link = document.createElement('a');
    link.href = releaseUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '前往下载';
    link.style.cssText = 'color:#60a5fa;font-weight:600;text-decoration:underline;white-space:nowrap;';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.title = '忽略此版本提示';
    closeBtn.style.cssText = 'background:none;border:none;color:#9ca3af;font-size:16px;line-height:1;cursor:pointer;padding:0 2px;margin-left:2px;';
    closeBtn.addEventListener('click', () => {
      try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        cached.dismissedTag = latestTag;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cached));
      } catch {}
      banner.remove();
    });

    banner.append(textSpan, link, closeBtn);
    (document.body || document.documentElement).appendChild(banner);
  }

  async function checkUpdate() {
    const currentVersion = chrome.runtime.getManifest().version;
    let cached = {};
    try {
      cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
      cached = {};
    }

    const now = Date.now();
    if (cached.lastCheck && now - cached.lastCheck < CHECK_INTERVAL_MS) {
      if (
        cached.latestTag &&
        cached.releaseUrl &&
        cached.dismissedTag !== cached.latestTag &&
        compareVersions(cached.latestTag, currentVersion) > 0
      ) {
        showUpdateBanner(currentVersion, cached.latestTag, cached.releaseUrl);
      }
      return;
    }

    try {
      const resp = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store'
      });
      if (!resp.ok) return;
      const data = await resp.json();
      const latestTag = data && data.tag_name ? String(data.tag_name).trim() : '';
      const releaseUrl = data && data.html_url
        ? String(data.html_url)
        : `https://github.com/${REPO}/releases`;

      const nextCache = {
        lastCheck: now,
        latestTag,
        releaseUrl,
        dismissedTag: cached.dismissedTag === latestTag ? cached.dismissedTag : ''
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextCache));
      } catch {}

      if (latestTag && nextCache.dismissedTag !== latestTag && compareVersions(latestTag, currentVersion) > 0) {
        showUpdateBanner(currentVersion, latestTag, releaseUrl);
      }
    } catch {
      // 忽略网络或限流错误
    }
  }

  checkUpdate();
})();
