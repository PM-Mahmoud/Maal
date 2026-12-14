'use strict';
// Public site chrome for the server-rendered pages: the mobile menu sheet
// (mirrors client/src/components/maal/site/PublicNav.tsx).
(() => {
  const openBtn = document.getElementById('hs-menu-open');
  const closeBtn = document.getElementById('hs-menu-close');
  const sheet = document.getElementById('hs-menu');
  const scrim = document.getElementById('hs-scrim');
  if (!openBtn || !sheet || !scrim) return;
  let prevOverflow = '';
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function open() {
    sheet.hidden = false; scrim.hidden = false;
    openBtn.setAttribute('aria-expanded', 'true');
    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    if (closeBtn) closeBtn.focus();
  }
  function close() {
    sheet.hidden = true; scrim.hidden = true;
    openBtn.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = prevOverflow;
    document.removeEventListener('keydown', onKey);
    openBtn.focus();
  }
  openBtn.addEventListener('click', open);
  if (closeBtn) closeBtn.addEventListener('click', close);
  scrim.addEventListener('click', close);
})();
