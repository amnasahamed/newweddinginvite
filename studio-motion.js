import { scrollBehavior } from './interaction-feedback.js';

const ease = 'cubic-bezier(.22,.68,.28,1)';
let turning;

export function turnPanel(panel) {
  turning?.cancel();
  if (!panel?.animate || scrollBehavior() === 'instant' || !panel.offsetWidth) return;
  turning = panel.animate([
    { opacity: .65, translate: '0 5px' },
    { opacity: 1, translate: '0 0' }
  ], { duration: 270, easing: ease });
}

// Keep the outgoing print in place until the new image can actually paint.
let clearCover;
export function changeCover(poster, url, inEditor) {
  clearCover?.();
  if (!inEditor || !poster.animate || !poster.complete || !poster.naturalWidth ||
      poster.classList.contains('fade-out') || scrollBehavior() === 'instant' || !poster.offsetWidth) {
    poster.src = url;
    return;
  }
  const print = new Image();
  print.className = 'door-media poster-image outgoing-print';
  print.alt = '';
  print.style.pointerEvents = 'none';
  print.src = poster.currentSrc;
  poster.after(print);
  const remove = () => {
    clearTimeout(timeout);
    print.remove();
    if (clearCover === remove) clearCover = null;
  };
  const timeout = setTimeout(remove, 2500);
  clearCover = remove;
  poster.src = url;
  poster.decode().then(() => {
    if (!print.isConnected) return;
    const fade = print.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 390, easing: ease, fill: 'forwards' });
    fade.onfinish = fade.oncancel = remove;
  }, remove);
}

let pause, highlight;
export function accentEdit(id, inside) {
  clearTimeout(pause);
  if (scrollBehavior() === 'instant') return;
  const name = id === 'inputGroom' || id === 'inputBride';
  if (!inside && !name) return;
  const target = !inside ? 'doorCoupleNames' : ({
    smartDatePicker: 'displayDateNum', smartTimePicker: 'displayTime'
  })[id] || id.replace(/^input/, 'display');
  if (!target || target === id) return;
  pause = setTimeout(() => {
    const text = document.getElementById(target);
    if (!text?.animate || !text.offsetWidth || !text.closest('#invitationContainer') ||
        !document.body.classList.contains('studio-open')) return;
    highlight?.cancel();
    highlight = text.animate([
      { textShadow: '0 0 12px rgba(180,126,50,.38)', offset: .26 }
    ], { duration: 840, easing: 'ease-in-out' });
  }, 240);
}
