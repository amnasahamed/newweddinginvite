import { emphasize, scrollBehavior } from './interaction-feedback.js';

export function setupExitGuard(target) {
  function warn(event) {
    event.preventDefault();
    event.returnValue = true;
  }
  return {
    arm: () => target.addEventListener('beforeunload', warn),
    clear: () => target.removeEventListener('beforeunload', warn)
  };
}

export function setupRecentDesigns(key, lookup, thumbnail, choose) {
  const strip = document.getElementById('recentDesigns');
  let ids = [];
  try {
    const stored = JSON.parse(sessionStorage.getItem(key));
    if (Array.isArray(stored)) ids = [...new Set(stored.filter(id => typeof id === 'string' && lookup(id)))].slice(0, 5);
  } catch {}
  return (active, record = false, previous) => {
    if (record) {
      ids = [...new Set([active, previous, ...ids].filter(Boolean))].slice(0, 5);
      try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch {}
    }
    strip.hidden = !ids.some(id => id !== active);
    if (strip.hidden) return;
    const focused = strip.contains(document.activeElement);
    strip.querySelectorAll('button').forEach(button => button.remove());
    for (const id of ids) {
      const design = lookup(id);
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', design.title || 'Design ' + id);
      button.setAttribute('aria-pressed', String(id === active));
      const image = new Image();
      image.alt = '';
      image.src = thumbnail(design);
      button.append(image);
      button.onclick = () => choose(id);
      strip.append(button);
      if (focused && id === active) button.focus({ preventScroll: true });
    }
  };
}

export function setupScrubber(audio) {
  const seek = document.getElementById('musicSeek');
  const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  function update() {
    const duration = audio.duration;
    seek.disabled = !!audio.error || !Number.isFinite(duration) || duration <= 0;
    seek.parentElement.hidden = seek.disabled;
    if (seek.disabled) return;
    seek.max = duration;
    seek.value = audio.currentTime;
    const elapsed = clock(audio.currentTime);
    const total = clock(duration);
    seek.previousElementSibling.textContent = elapsed;
    seek.nextElementSibling.textContent = total;
    seek.setAttribute('aria-valuetext', elapsed + ' of ' + total);
  }
  for (const event of ['timeupdate', 'durationchange', 'loadedmetadata', 'emptied', 'error']) {
    audio.addEventListener(event, update);
  }
  seek.addEventListener('input', () => {
    if (!seek.disabled) audio.currentTime = seek.valueAsNumber;
    update();
  });
}

export function setupScrollHint(scroller) {
  const hint = document.createElement('div');
  hint.className = 'studio-scroll-thumb';
  hint.setAttribute('aria-hidden', 'true');
  scroller.after(hint);
  function refresh() {
    const height = scroller.clientHeight;
    const range = scroller.scrollHeight - height;
    hint.hidden = !height || range < 3;
    if (hint.hidden) return;
    const size = Math.max(24, (height - 12) * height / scroller.scrollHeight);
    const ratio = Math.min(1, Math.max(0, scroller.scrollTop / range));
    hint.style.height = size + 'px';
    hint.style.transform = 'translateY(' + (scroller.offsetTop + 6 + ratio * (height - 12 - size)) + 'px)';
  }
  const observer = new ResizeObserver(refresh);
  observer.observe(scroller);
  for (const pane of scroller.children) observer.observe(pane);
  scroller.addEventListener('scroll', refresh, { passive: true });
}

export function setupEventOrder(list, onChange) {
  const rowSelector = '.itinerary-editor-item';
  const rows = () => [...list.querySelectorAll(rowSelector)];
  const scroller = list.closest('.studio-tab-content-container');
  const status = document.getElementById('eventOrderStatus');
  function move(item, index, focus) {
    const items = rows();
    const from = items.indexOf(item);
    const target = items[index];
    if (!focus || from < 0 || !target || target === item) return;
    if (index < from) target.before(item);
    else target.after(item);
    onChange();
    const title = item.querySelector('[data-field="title"]').value || 'Event';
    status.textContent = title + ' moved to position ' + (index + 1) + ' of ' + items.length;
    const heading = item.querySelector('.itinerary-editor-heading');
    (focus.disabled ? heading.querySelector('button[data-move]:enabled') : focus)?.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    emphasize(heading);
  }
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-move]');
    if (!button) return;
    const item = button.closest(rowSelector);
    move(item, rows().indexOf(item) + Number(button.dataset.move), button);
  });

  let drag;
  function position() {
    const items = rows();
    const from = items.indexOf(drag.item);
    if (from < 0 || !drag.item.offsetHeight || !scroller.clientHeight) return finish(false);
    let index = from;
    items.forEach((item, i) => {
      const bounds = item.getBoundingClientRect();
      if (i < from && drag.y < bounds.bottom - 20) index = Math.min(index, i);
      if (i > from && drag.y > bounds.top + 20) index = i;
    });
    drag.index = index;
    drag.tag.textContent = 'Event ' + (from + 1) + ' → ' + (index + 1);
    drag.tag.style.top = Math.max(0, Math.min(innerHeight - 40, drag.y - 48)) + 'px';
    drag.tag.style.left = Math.max(6, Math.min(innerWidth - 140, drag.x - 55)) + 'px';
  }
  function scroll() {
    const rect = scroller.getBoundingClientRect();
    const delta = Math.min(0, drag.y - rect.top - 52) + Math.max(0, drag.y - rect.bottom + 52);
    if (delta) {
      scroller.scrollTop += Math.sign(delta) * Math.min(15, Math.ceil(Math.abs(delta) / 4));
      position();
    }
    if (drag) drag.frame = requestAnimationFrame(scroll);
  }
  function finish(commit) {
    if (!drag) return;
    const { tag, frame, item, handle, index, pointer } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    tag.remove();
    item.classList.remove('ordering');
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    document.removeEventListener('keydown', escape);
    if (commit && item.isConnected) move(item, index, item.querySelector('[data-move]:enabled'));
  }
  function escape(event) {
    if (event.key === 'Escape') finish(false);
  }
  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.event-grip');
    if (!handle || drag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const tag = document.createElement('div');
    tag.className = 'order-tag';
    document.body.append(tag);
    drag = { handle, tag, item: handle.closest(rowSelector), pointer: event.pointerId, x: event.clientX, y: event.clientY };
    drag.item.classList.add('ordering');
    document.addEventListener('keydown', escape);
    position();
    if (drag) drag.frame = requestAnimationFrame(scroll);
  });
  list.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointer) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    position();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    list.addEventListener(type, event => {
      if (event.pointerId === drag?.pointer) finish(type === 'pointerup');
    });
  }
}
