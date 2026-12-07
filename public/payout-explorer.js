(() => {
  const root = document.getElementById('recent-payouts');
  if (!root) return;

  const segments = [...root.querySelectorAll('.payout-wheel-segment')];
  const entries = [...root.querySelectorAll('.payout-entry')];
  const buttons = [...root.querySelectorAll('.payout-entry-button')];
  const status = root.querySelector('#payout-selection-status');
  let selected = 0;

  function select(index, focusSegment = false) {
    if (!entries[index]) return;
    selected = index;
    entries.forEach((entry, i) => {
      const active = i === index;
      entry.classList.toggle('is-selected', active);
      buttons[i]?.setAttribute('aria-pressed', String(active));
    });
    segments.forEach((segment, i) => {
      const active = i === index;
      segment.classList.toggle('is-selected', active);
      if (active) segment.setAttribute('aria-current', 'true');
      else segment.removeAttribute('aria-current');
    });
    if (status) status.textContent = `Payout ${index + 1} selected: ${buttons[index]?.innerText.replace(/\s+/g, ' ').trim() ?? ''}.`;
    if (focusSegment) segments[index]?.focus();
  }

  buttons.forEach((button, index) => button.addEventListener('click', () => select(index)));
  segments.forEach((segment, index) => {
    segment.addEventListener('click', () => select(index));
    segment.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select(index);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        select((index + 1) % segments.length, true);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        select((index - 1 + segments.length) % segments.length, true);
      }
    });
  });
  if (segments.length) select(selected);
})();
