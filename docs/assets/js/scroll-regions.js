// Scrollable regions ([data-scroll-region]) join the Tab order only while
// their content overflows, so keyboard users can scroll a clipped table in
// browsers that do not focus scroll containers themselves (WCAG 2.1.1),
// without adding an empty Tab stop when everything fits.
(() => {
  'use strict';

  const regions = document.querySelectorAll('[data-scroll-region]');
  if (!regions.length) return;

  const sync = (region) => {
    if (region.scrollWidth > region.clientWidth) {
      region.setAttribute('tabindex', '0');
    } else if (region !== document.activeElement) {
      // A focused region keeps its Tab stop until focus leaves it.
      region.removeAttribute('tabindex');
    }
  };

  const observer = 'ResizeObserver' in window
    ? new ResizeObserver((entries) => entries.forEach((entry) => {
      sync(entry.target.closest('[data-scroll-region]'));
    }))
    : null;

  for (const region of regions) {
    sync(region);
    // The region resizes with the viewport; its content resizes when fonts load.
    observer?.observe(region);
    if (region.firstElementChild) observer?.observe(region.firstElementChild);
    region.addEventListener('focusout', () => sync(region));
  }
  if (!observer) {
    window.addEventListener('resize', () => regions.forEach(sync));
  }
})();
