import { revealSelection, scrollBehavior } from './interaction-feedback.js';

const byId = id => document.getElementById(id);
const title = design => design.title || 'Style ' + design.id;
const favoriteKey = 'vowvel:favorite-covers:v1';

export function matchesDesign(design, category, search, favorites) {
  const kind = design.category || 'door';
  if (category === 'saved' && !favorites.has(String(design.id))) return false;
  if (!['all', 'saved', kind].includes(category)) return false;
  const words = [title(design), design.description, kind].join(' ').toLowerCase();
  return search.trim().toLowerCase().split(/\s+/).every(word => words.includes(word));
}

// Comparing posters never starts a video, switches the draft or records a selection.
function setupComparison(designs, choose) {
  const dialog = byId('lookCompare');
  const pair = dialog.querySelector('.look-pair');
  const sides = ['Left', 'Right'].map(label => {
    const column = document.createElement('div');
    column.innerHTML = '<div class="cover-picker"><span aria-hidden="true"></span><select></select></div><img alt=""><button type="button"></button>';
    const select = column.querySelector('select');
    select.setAttribute('aria-label', label + ' cover');
    for (const design of designs) select.add(new Option(title(design), design.id));
    pair.append(column);
    return { select, label: column.querySelector('span'), image: column.querySelector('img'), apply: column.querySelector('button') };
  });
  let active;
  function refresh() {
    sides.forEach(({select, label, image, apply}, index) => {
      const design = designs[select.selectedIndex];
      label.textContent = title(design);
      image.src = design.posterUrl || design.thumbUrl;
      image.alt = title(design);
      apply.disabled = select.value === active;
      apply.textContent = apply.disabled ? 'Current design' : 'Use this design';
      apply.setAttribute('aria-label', apply.textContent + ' · ' + title(design));
      for (const option of select.options) option.disabled = option.value === sides[1-index].select.value;
    });
  }
  for (const { select, apply } of sides) {
    select.onchange = refresh;
    apply.onclick = () => {
      dialog.close();
      choose(select.value);
    };
  }
  return (current, first, second) => {
    active = current;
    sides[0].select.value = first;
    sides[1].select.value = second;
    refresh();
    dialog.showModal();
  };
}

function setupListening(tracks, stopAudio) {
  const dialog = byId('lookListen');
  const select = byId('listenSelect');
  const sample = byId('listenSample');
  const destination = byId('weddingTrackSelect');
  const error = byId('listenError');
  for (const track of tracks) select.add(new Option(track.title, track.id));
  function load() {
    error.hidden = true;
    sample.src = tracks[select.selectedIndex].url;
  }
  byId('listenFirst').onclick = () => {
    select.value = destination.value || tracks[0].id;
    load();
    dialog.showModal();
  };
  sample.onplay = stopAudio;
  sample.onerror = () => { if (dialog.open) error.hidden = false; };
  select.onchange = () => {
    const playing = !sample.paused;
    load();
    if (playing) sample.play().catch(() => {});
  };
  dialog.onclose = () => {
    sample.pause();
    sample.removeAttribute('src');
    sample.load();
  };
  byId('applyTrack').onclick = () => {
    sample.pause();
    dialog.close();
    destination.value = select.value;
    destination.dispatchEvent(new Event('change', { bubbles: true }));
  };
}

export function setupLookEditor({ designs, categories, tracks, current, thumbnail, stopAudio, choose }) {
  const rail = byId('doorOptionsGrid');
  const category = byId('lookCategory');
  const search = byId('lookSearch');
  const toggle = byId('lookSearchToggle');
  const grid = byId('lookGrid');
  const prev = byId('lookPrev');
  const next = byId('lookNext');
  const compare = byId('compareDesigns');
  const empty = byId('lookEmpty');
  const favorites = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(favoriteKey));
    if (Array.isArray(saved)) {
      for (const design of designs) if (saved.includes(String(design.id))) favorites.add(String(design.id));
    }
  } catch { /* The shortlist still works for this visit. */ }

  category.add(new Option('All designs', 'all'));
  const savedOption = new Option('Favorites', 'saved');
  category.add(savedOption);
  for (const {key, title} of categories) {
    if (designs.some(d => (d.category || 'door') === key)) category.add(new Option(title, key));
  }

  const cards = designs.map(design => {
    const id = String(design.id);
    const item = document.createElement('div');
    item.className = 'look-item';
    item.innerHTML = `
      <button type="button" class="door-option-card">
        <span class="door-thumb"><img alt="" loading="lazy"></span>
        <span class="door-info"><span class="door-title"></span></span>
      </button>
      <button type="button" class="look-heart">
        <svg aria-hidden="true" viewBox="0 0 24 24"><use href="#ink-heart"/></svg>
      </button>`;
    const card = item.firstElementChild;
    const heart = item.lastElementChild;
    card.dataset.door = id;
    card.querySelector('img').src = thumbnail(design);
    card.querySelector('.door-title').textContent = title(design);
    card.onclick = () => choose(id);
    heart.setAttribute('aria-label', 'Favorite ' + title(design));
    heart.onclick = () => {
      if (favorites.has(id)) favorites.delete(id);
      else favorites.add(id);
      try { localStorage.setItem(favoriteKey, JSON.stringify([...favorites])); } catch {}
      filter(false);
      if (item.hidden) category.focus({ preventScroll:true });
    };
    rail.append(item);
    return {item, card, heart, design, id};
  });

  function arrows() {
    const max = rail.scrollWidth - rail.clientWidth;
    prev.hidden = next.hidden = max <= 2 || rail.classList.contains('look-grid');
    prev.disabled = rail.scrollLeft <= 1;
    next.disabled = rail.scrollLeft >= max - 1;
  }
  function filter(reset = true) {
    savedOption.textContent = 'Favorites (' + favorites.size + ')';
    let count = 0;
    for (const {item, heart, design, id} of cards) {
      item.hidden = !matchesDesign(design, category.value, search.value, favorites);
      if (!item.hidden) count++;
      heart.setAttribute('aria-pressed', String(favorites.has(id)));
    }
    empty.hidden = count > 0;
    empty.textContent = category.value === 'saved' && !favorites.size
      ? 'Tap the heart on a design to save it here on this device.'
      : 'No matches. Try another name or category.';
    byId('lookCount').textContent = count + (count === 1 ? ' design' : ' designs');
    if (reset) rail.scrollLeft = 0;
    arrows();
  }
  function sync(id) {
    current = String(id);
    if (document.body.classList.contains('studio-open') && cards.some(c => c.id === current && c.item.hidden)) {
      category.value = 'all';
      search.value = '';
      filter();
    }
    for (const {card} of cards) {
      const selected = card.dataset.door === current;
      card.classList.toggle('active', selected);
      card.setAttribute('aria-pressed', String(selected));
    }
    revealSelection(rail);
  }
  category.onchange = search.oninput = () => filter();
  toggle.onclick = () => {
    search.hidden = !search.hidden;
    toggle.setAttribute('aria-expanded', String(!search.hidden));
    if (search.hidden) { search.value = ''; filter(); }
    else search.focus();
  };
  grid.onclick = () => {
    const expanded = rail.classList.toggle('look-grid');
    grid.setAttribute('aria-pressed', String(expanded));
    if (expanded) rail.before(compare.parentElement);
    else {
      rail.after(compare.parentElement);
      revealSelection(rail);
    }
    arrows();
  };
  rail.addEventListener('scroll', arrows, {passive:true});
  new ResizeObserver(arrows).observe(rail);
  for (const [button, direction] of [[prev,-1],[next,1]]) {
    button.onclick = () => rail.scrollBy({ left:direction * rail.clientWidth * .85, behavior:scrollBehavior() });
  }
  const openPair = setupComparison(designs, id => {
    if (rail.classList.contains('look-grid')) grid.click();
    choose(id);
  });
  compare.hidden = cards.length < 2;
  compare.onclick = () => {
    const visible = cards.filter(c => !c.item.hidden);
    const first = visible.find(c => c.id === current) || visible[0] || cards[0];
    const other = visible.filter(c => c !== first);
    const second = other.find(c => favorites.has(c.id)) || other[0] || cards.find(c => c !== first);
    openPair(current, first.id, second.id);
  };
  byId('tabDoors').addEventListener('toggle', () => {
    if (byId('tabDoors').open) revealSelection(rail);
  });
  setupListening(tracks, stopAudio);
  filter();
  sync(current);
  return { sync };
}
