// UI feedback only. Leave the invitation canvas and playback untouched.
export function scrollBehavior() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

export function emphasize(element, frames = [{ opacity: .45 }, { opacity: 1 }]) {
  if (!element?.animate || scrollBehavior() === 'instant') return;
  return element.animate(frames, { duration: 190, easing: 'ease-out' });
}

// Some touch browsers apply :active only at release. Give a quick tap
// enough time to paint without delaying the click or intercepting scroll.
export function setupIconPress(root) {
  const controls = [
    '#addToCalendarBtn', '#openMapBtn', '#rsvpWhatsappBtn', '#replayBtn',
    '.design-step-btn', '#lookPrev', '#lookNext', '.look-heart', '.event-picker button', '.note-picker button',
    '#builderActions .secondary-glass-btn', '.review-actions .secondary-glass-btn', '#paperCopy',
    '#paperShare .subtle-chip-btn', '#publishCheckoutBtn', '.coupon-field > summary',
    '.quick-close', '.close-modal-btn', '.essentials-close', '.look-dialog form button',
  ].join(',');
  root.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !event.isPrimary || scrollBehavior() === 'instant') return;
    const control = event.target.closest(controls);
    if (!control || control.disabled || control.classList.contains('ink-touch')) return;
    control.classList.add('ink-touch');
    setTimeout(() => control.classList.remove('ink-touch'), 125);
  }, { passive: true });
}

export function moveTabIndicator(previous, current) {
  if (!previous || !current || previous === current || scrollBehavior() === 'instant') return;
  previous.querySelector('.tab-ink')?.remove();
  const from = previous.getBoundingClientRect();
  const to = current.getBoundingClientRect();
  if (!from.width || !to.width || !current.animate) return;
  const line = document.createElement('span');
  line.className = 'tab-ink';
  line.setAttribute('aria-hidden', 'true');
  current.append(line);
  const motion = emphasize(line, [
    { transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})` },
    { transform: 'none' }
  ]);
  const cleanup = () => line.remove();
  if (!motion) return cleanup();
  motion.onfinish = cleanup;
  motion.oncancel = cleanup;
}

export function revealSelection(rail) {
  const card = rail?.querySelector('.door-option-card.active');
  if (!card || rail.scrollWidth <= rail.clientWidth) return;
  const item = card.getBoundingClientRect();
  const strip = rail.getBoundingClientRect();
  if (item.left >= strip.left && item.right <= strip.right) return;
  rail.scrollTo({
    left: rail.scrollLeft + item.left - strip.left - (strip.width - item.width) / 2,
    behavior: scrollBehavior()
  });
}

export function setupWritingHints(root) {
  const counter = document.createElement('span');
  counter.id = 'writingLimit';
  const announcement = document.createElement('span');
  announcement.className = 'sr-only';
  announcement.setAttribute('role', 'status');
  root.append(announcement);
  function update({ target }) {
    if (!target.matches('textarea[maxlength]') || target !== document.activeElement) return;
    const remaining = Math.max(0, target.maxLength - target.value.length);
    if (target.nextElementSibling !== counter) target.after(counter);
    counter.style.visibility = 'visible';
    counter.textContent = remaining ? `${remaining} ${remaining === 1 ? 'character' : 'characters'} left` : 'Character limit reached';
    counter.classList.toggle('at-limit', !remaining);
    const warning = remaining === 0 || remaining === 10 ? counter.textContent : '';
    if (announcement.textContent !== warning) announcement.textContent = warning;
  }
  root.addEventListener('focusin', update);
  root.addEventListener('input', update);
  root.addEventListener('focusout', () => {
    // Keep the next control in place between pointerdown and click.
    counter.style.visibility = 'hidden';
    announcement.textContent = '';
  });
}

export function updateTotal(price, formatted) {
  if (price.textContent === formatted) return;
  price.textContent = formatted;
  if (price.getClientRects().length) {
    emphasize(price, [{ transform: 'translateY(-3px)', opacity: .72 }, { transform: 'none', opacity: 1 }]);
  }
}

// Keep a usable URL even when the Clipboard API is unavailable or denied.
export async function copyInvitationLink(value, field, status) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    status.textContent = 'Copy the selected link manually.';
    field.hidden = false;
    field.value = value;
    field.focus();
    field.select();
    return false;
  }
  status.textContent = 'Link copied ✓';
  emphasize(status);
  return true;
}
