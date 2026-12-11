const HOST_ID = 'restrobomb-connect-chip-host';

export function mountChip({ onClick, badge = 0 }: { onClick: () => void; badge?: number }): void {
  unmountChip();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;';
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const btn = document.createElement('button');
  btn.textContent = badge > 0 ? `RB ${badge}` : 'RB';
  btn.style.cssText =
    'width:48px;height:48px;border-radius:9999px;border:none;background:#059669;color:#fff;font-weight:600;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.2);';
  btn.addEventListener('click', onClick);
  shadow.appendChild(btn);
}

export function unmountChip(): void {
  document.getElementById(HOST_ID)?.remove();
}
