import { escapeHTML } from './html.js';

export function loadingPlaceholder(label, count = 3) {
  return `<div class="loading-placeholder" role="status"><p>${escapeHTML(label)}</p><div class="skeleton-list" aria-hidden="true">${Array.from({ length: count }, () => '<div class="skeleton-card"><span></span><span></span><span></span></div>').join('')}</div></div>`;
}
