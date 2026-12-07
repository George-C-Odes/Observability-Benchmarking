// Primary navigation: moves links that do not fit on one row into a "More"
// disclosure. This is site navigation, not an application menu, so links stay
// in the Tab order and no menu roles or arrow-key handling are added.
(() => {
  'use strict';

  const nav = document.querySelector('.nav');
  const navLinks = nav?.querySelector('.nav-links');
  const moreLi = navLinks?.querySelector('.nav-more');
  const moreBtn = moreLi?.querySelector('.more-btn');
  const moreMenu = moreLi?.querySelector('.dropdown-menu');
  if (!nav || !navLinks || !moreLi || !moreBtn || !moreMenu) return;
  // Without script the link row scrolls horizontally; once overflow is
  // collapsed into "More" the row must not clip the open dropdown.
  nav.classList.add('is-enhanced');

  const setOpen = (open) => {
    moreBtn.setAttribute('aria-expanded', String(open));
    moreLi.classList.toggle('is-open', open);
  };
  const isOpen = () => moreBtn.getAttribute('aria-expanded') === 'true';

  function redistribute() {
    const focused = document.activeElement;
    const wasOpen = isOpen();
    while (moreMenu.firstElementChild) {
      navLinks.insertBefore(moreMenu.firstElementChild, moreLi);
    }
    moreLi.hidden = true;

    const items = Array.from(navLinks.children).filter((li) => li !== moreLi);
    const gap = Number.parseFloat(getComputedStyle(navLinks).columnGap) || 0;
    const widthOf = (list) => list.reduce((sum, li) => sum + li.offsetWidth, 0)
      + gap * Math.max(list.length - 1, 0);
    const available = navLinks.clientWidth;

    if (widthOf(items) > available) {
      // Reserve room for the More button itself before choosing what moves.
      moreLi.hidden = false;
      const room = available - moreLi.offsetWidth - gap;
      let used = 0;
      let firstOverflow = items.findIndex((li, i) => {
        used += li.offsetWidth + (i > 0 ? gap : 0);
        return used > room;
      });
      if (firstOverflow < 0) firstOverflow = items.length;
      for (const li of items.slice(firstOverflow)) moreMenu.appendChild(li);
      if (!moreMenu.childElementCount) moreLi.hidden = true;
    }

    setOpen(wasOpen && !moreLi.hidden);
    restoreFocus(focused);
  }

  // Moving or hiding the focused element drops focus to <body>, which sends
  // the next Tab back to the skip link (WCAG 2.4.3). Keep it in the nav.
  function restoreFocus(focused) {
    if (!(focused instanceof HTMLElement) || !nav.contains(focused)) return;
    let target = focused;
    if (moreLi.hidden && moreLi.contains(focused)) {
      // "More" went away because every link fits: its last link takes its place.
      target = moreLi.previousElementSibling?.querySelector('a') ?? focused;
    } else if (moreMenu.contains(focused) && !isOpen()) {
      // A link inside the closed list cannot take focus; the button revealing it can.
      target = moreBtn;
    }
    if (target !== document.activeElement) target.focus({ preventScroll: true });
  }

  moreBtn.addEventListener('click', () => setOpen(!isOpen()));

  // Light dismiss: outside click, Escape, or focus leaving the disclosure.
  document.addEventListener('click', (event) => {
    if (isOpen() && !moreLi.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isOpen()) return;
    setOpen(false);
    moreBtn.focus();
  });
  moreLi.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !moreLi.contains(event.relatedTarget)) setOpen(false);
  });

  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(redistribute);
  };

  // The script is deferred, so the header is already parsed.
  redistribute();
  if ('ResizeObserver' in window) {
    new ResizeObserver(schedule).observe(nav);
  } else {
    window.addEventListener('resize', schedule);
  }
  // Icon and text fonts change link widths once they finish loading; a font
  // that fails to load still settles the layout, so remeasure either way.
  document.fonts?.ready.then(schedule, schedule);
})();
