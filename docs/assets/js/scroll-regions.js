// Scrollable regions ([data-scroll-region]) clip their overflow only once this
// script runs, and join the Tab order only while their content overflows. So
// keyboard users can scroll a clipped table in browsers that do not focus scroll
// containers themselves (WCAG 2.1.1), without an empty Tab stop when everything
// fits. Without script the table overflows into the page, which stays scrollable.
(() => {
  'use strict';

  // Markdown tables cannot carry a wrapper, so wrap them here, named by the
  // nearest preceding heading.
  const headingBefore = (element) => {
    for (let node = element.previousElementSibling; node; node = node.previousElementSibling) {
      if (/^H[2-6]$/.test(node.tagName)) return node.id ? node : null;
    }
    return null;
  };

  for (const table of document.querySelectorAll('.doc-content table')) {
    if (table.parentElement.closest('[data-scroll-region]')) continue;
    const wrapper = document.createElement('div');
    wrapper.className = 'table-scroll';
    wrapper.setAttribute('data-scroll-region', '');
    const heading = headingBefore(table);
    if (heading) {
      wrapper.setAttribute('role', 'region');
      wrapper.setAttribute('aria-labelledby', heading.id);
    }
    table.before(wrapper);
    wrapper.append(table);
  }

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
    region.classList.add('is-scroll-region');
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
