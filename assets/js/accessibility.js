(function (window, document) {
  'use strict';
  const minimum = 14;
  const maximum = 20;
  const defaultSize = 16;
  const storageKey = 'user-font-size';
  const normalize = value => value === null || value === '' || !Number.isFinite(Number(value)) ? defaultSize : Math.min(maximum, Math.max(minimum, Math.round(Number(value))));
  let savedSize = null;
  try { savedSize = window.localStorage.getItem(storageKey); } catch {}
  let currentSize = normalize(savedSize);

  function updateControls() {
    const plus = document.getElementById('font-scale-plus');
    const minus = document.getElementById('font-scale-minus');
    if (plus) plus.disabled = currentSize >= maximum;
    if (minus) minus.disabled = currentSize <= minimum;
    const status = document.querySelector('.font-scaler-status');
    if (status) status.textContent = `Text size ${Math.round(currentSize / defaultSize * 100)} percent`;
  }

  function applySize(size, persist = true) {
    currentSize = normalize(size);
    document.documentElement.style.fontSize = `${currentSize}px`;
    if (persist) { try { window.localStorage.setItem(storageKey, String(currentSize)); } catch {} }
    updateControls();
    window.dispatchEvent(new CustomEvent('site:font-size-change', { detail: { size: currentSize, scale: currentSize / defaultSize } }));
  }

  function initFontSizeControls() {
    let widget = document.querySelector('.font-scaler-widget');
    if (!widget) {
      widget = document.createElement('aside');
      widget.className = 'font-scaler-widget';
      widget.setAttribute('aria-label', 'Font size controls');
      widget.innerHTML = '<button id="font-scale-plus" class="font-scale-button" type="button" aria-label="Increase text size" title="Increase text size">A+</button><button id="font-scale-reset" class="font-scale-button" type="button" aria-label="Reset text size" title="Reset text size">A</button><button id="font-scale-minus" class="font-scale-button" type="button" aria-label="Decrease text size" title="Decrease text size">A−</button>';
      document.body.appendChild(widget);
    }
    if (widget.dataset.fontControlsReady) return;
    widget.dataset.fontControlsReady = 'true';
    widget.querySelectorAll('button').forEach(button => button.classList.add('font-scale-button'));
    const status = document.createElement('span');
    status.className = 'font-scaler-status';
    status.setAttribute('aria-live', 'polite');
    widget.appendChild(status);
    document.getElementById('font-scale-plus').addEventListener('click', () => applySize(currentSize + 1));
    document.getElementById('font-scale-reset').addEventListener('click', () => applySize(defaultSize));
    document.getElementById('font-scale-minus').addEventListener('click', () => applySize(currentSize - 1));
    updateControls();
  }

  window.SiteAccessibility = { initFontSizeControls, getFontSize: () => currentSize };
  applySize(currentSize, false);
  window.addEventListener('storage', event => { if (event.key === storageKey) applySize(event.newValue, false); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initFontSizeControls, { once: true });
  else initFontSizeControls();
})(window, document);
