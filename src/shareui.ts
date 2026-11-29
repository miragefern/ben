/**
 * 分享面板：分享图预览、系统分享、下载图片、复制链接/文案、微信二维码、社交平台按钮。
 */

import { renderSVG } from 'uqr';
import { canvasToBlob } from './card';
import { socialLinks } from './share';

export interface SharePayload {
  url: string;
  text: string;
  title: string;
  fileName: string;
  card: () => HTMLCanvasElement;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function flash(btn: HTMLButtonElement, msg: string): void {
  const original = btn.dataset.label ?? btn.textContent ?? '';
  btn.dataset.label = original;
  btn.textContent = msg;
  setTimeout(() => (btn.textContent = original), 1600);
}

function button(label: string, cls = 'btn small'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  return b;
}

export function renderSharePanel(el: HTMLElement, payload: SharePayload): void {
  el.innerHTML = '';
  const canvas = payload.card();

  const layout = document.createElement('div');
  layout.className = 'share-layout';

  const preview = document.createElement('img');
  preview.className = 'share-preview';
  preview.alt = '分享图预览';
  preview.src = canvas.toDataURL('image/png');
  layout.appendChild(preview);

  const side = document.createElement('div');
  side.className = 'share-side';

  // 预览中不显示冗长的编码链接，复制时仍是完整文案
  const text = document.createElement('div');
  text.className = 'share-text';
  const msg = document.createElement('p');
  msg.textContent = payload.text.replace(payload.url, '').trim();
  const link = document.createElement('a');
  link.className = 'share-link';
  link.href = payload.url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = decodeURIComponent(payload.url);
  text.append(msg, link);
  side.appendChild(text);

  const actions = document.createElement('div');
  actions.className = 'btn-row';

  // 手机上的系统分享面板可以直接把图片发到微信、小红书等
  const file = () => canvasToBlob(canvas).then((b) => new File([b], payload.fileName, { type: 'image/png' }));
  if (typeof navigator.share === 'function') {
    const sys = button('📤 分享', 'btn small primary');
    sys.addEventListener('click', async () => {
      try {
        const f = await file();
        const data: ShareData = { title: payload.title, text: payload.text, files: [f] };
        if (navigator.canShare?.(data)) await navigator.share(data);
        else await navigator.share({ title: payload.title, text: payload.text, url: payload.url });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') flash(sys, '分享失败');
      }
    });
    actions.appendChild(sys);
  }

  const download = button('⬇️ 下载分享图');
  download.addEventListener('click', async () => {
    const url = URL.createObjectURL(await canvasToBlob(canvas));
    const a = document.createElement('a');
    a.href = url;
    a.download = payload.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  actions.appendChild(download);

  const copyLink = button('🔗 复制链接');
  copyLink.addEventListener('click', async () => flash(copyLink, (await copyText(payload.url)) ? '已复制 ✓' : '复制失败'));
  actions.appendChild(copyLink);

  const copyAll = button('📋 复制文案');
  copyAll.addEventListener('click', async () => flash(copyAll, (await copyText(payload.text)) ? '已复制 ✓' : '复制失败'));
  actions.appendChild(copyAll);

  const wechat = button('💬 微信');
  wechat.setAttribute('aria-expanded', 'false');
  actions.appendChild(wechat);
  side.appendChild(actions);

  const qrBox = document.createElement('div');
  qrBox.className = 'wechat-qr';
  qrBox.hidden = true;
  qrBox.innerHTML = `${renderSVG(payload.url, { ecc: 'L', border: 2, pixelSize: 4 })}
    <p class="small muted">微信“扫一扫”打开后，点右上角分享给朋友或朋友圈；<br />也可以下载分享图直接发送。</p>`;
  wechat.addEventListener('click', () => {
    qrBox.hidden = !qrBox.hidden;
    wechat.setAttribute('aria-expanded', String(!qrBox.hidden));
  });
  side.appendChild(qrBox);

  const social = document.createElement('div');
  social.className = 'social-row';
  for (const s of socialLinks(payload.text, payload.url, payload.title)) {
    const a = document.createElement('a');
    a.className = `social social-${s.id}`;
    a.href = s.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = s.label;
    social.appendChild(a);
  }
  side.appendChild(social);

  layout.appendChild(side);
  el.appendChild(layout);
}
