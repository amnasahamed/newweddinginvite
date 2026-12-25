import { engravings } from './invitation-ornaments.js';
import { eventIcons, resolveEventIcon } from './event-icons.js';
import { prepareFilm } from './motion.js';
import { compose } from './compositions.js';
// Each built-in film has its own stock, ink, trim, lettering and focal point.
// Focal position is measured in the actual final frame, not the closed poster.
export const editions = {
  1:  ['f9f5e9','234635','895032','c89375','script','sprig',39,'arch'],
  2:  ['f2f5f9','183c65','345d88','9ab6d1','roman','tile',28,'arch'],
  3:  ['0c352f','fff1cf','ebcb8e','bd934d','roman','lantern',15,'point'],
  4:  ['fffaee','583717','93621e','d19d49','roman','star',37,'point'],
  6:  ['f7e9dd','512e28','934f44','c98572','script','tree',19,'arch'],
  7:  ['f7f7ed','143d61','276089','d5ad44','serif','lemon',48,'wave'],
  8:  ['260e0b','ffecce','fac788','d18b48','serif','flame',13,'plain'],
  9:  ['300d19','ffead8','f4cba5','c88464','roman','chandelier',5,'arch'],
  10: ['ecf3e7','204637','467056','7ca88e','serif','meadow',2,'wave'],
  11: ['fff5ea','772638','973b53','d17d83','script','rose',39,'wave'],
  12: ['351f17','ffedc9','eac38a','b18042','roman','palace',29,'point'],
  13: ['fffaf1','52402f','886038','d1aa71','script','bow',20,'arch'],
  14: ['211934','faf0ff','d7bce9','aa87ca','script','music',55,'wave'],
  15: ['fff1d9','712f18','9b4a18','dd912d','roman','lotus',44,'point'],
  16: ['f4eee7','433931','775945','ba9c8e','serif','pearl',58,'plain'],
  17: ['fbeae6','622f40','95485b','cc8591','script','blossom',3,'arch'],
  18: ['230f14','ffebd7','e8b578','bc794a','serif','velvet',2,'plain']
};

export function matchOpening(id) {
  const card = document.getElementById('invitationContainer');
  const edition = Object.hasOwn(editions, id) && editions[id];
  card.toggleAttribute('data-matched', Boolean(edition));
  if (!edition) {
    document.querySelector('.cinematic-original')?.style.removeProperty('background');
    return;
  }
  const [paper, ink, accent, trim, type, motif, focus, edge] = edition;
  for (const [name, value] of Object.entries({paper, ink, accent, trim})) {
    card.style.setProperty('--stock-'+name, '#'+value);
  }
  card.dataset.paper = id;
  compose(card,id);
  prepareFilm(card,id);
  const reply = new URL('./assets/replies/'+id+'.webp', document.baseURI);
  card.style.setProperty('--reply', 'url("'+reply.href+'")');
  const artwork = new URL('./assets/papers/'+id+'.webp',document.baseURI).href;
  card.style.setProperty('--illustration', 'url("'+artwork+'")');
  card.dataset.lettering = type;
  card.dataset.edge = edge;
  card.style.setProperty('--focus', focus+'%');
  const scene = new URL('./assets/doors/'+id+'-inside.jpg',document.baseURI).href;
  card.style.setProperty('--scene', 'url("'+scene+'")');
  card.querySelectorAll('.engraving path').forEach(path => path.setAttribute('d',engravings[motif]));
  const sample = document.querySelector('.cinematic-original');
  if (sample) sample.style.background = 'url("'+artwork+'") center bottom / cover';
}

export function dateFoil(card) {
  const css = getComputedStyle(card);
  const tone = css.getPropertyValue('--stock-trim').trim();
  const channels = tone.slice(1).match(/../g).map(x => parseInt(x,16));
  return [.20,.76,.32,.62,.15].map(white =>
    'rgb('+channels.map(c => Math.round(c+(255-c)*white)).join(',')+')');
}

// Foil is printed at double resolution. The transform stays in CSS pixels so
// a touch and its erased circle remain aligned on a high-density screen.
export function printFoil(ctx, card, width, height) {
  ctx.setTransform(2,0,0,2,0,0);
  const gradient = ctx.createLinearGradient(0,0,width,height);
  dateFoil(card).forEach((color, i) => gradient.addColorStop(i/4,color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,width,height);
  // A guilloché border and the same engraved motif as the monogram.
  ctx.save();
  ctx.strokeStyle = '#593b2699';
  ctx.lineWidth = .65;
  for (const inset of [6,9]) {
    ctx.beginPath();
    ctx.roundRect(inset,inset,width-inset*2,height-inset*2,10);
    ctx.stroke();
  }
  ctx.beginPath();
  for (const y of [7.5,height-7.5]) {
    for (let x=20;x<width-20;x+=5) {
      ctx.moveTo(x-2,y);
      ctx.lineTo(x,y-1.5);
      ctx.lineTo(x+2,y);
      ctx.lineTo(x,y+1.5);
      ctx.closePath();
    }
  }
  ctx.lineWidth=.36;
  ctx.stroke();
  ctx.translate(width/2-23,height*.12);
  ctx.scale(.46,.46);
  ctx.lineWidth=1.9;
  ctx.strokeStyle='#48311d';
  ctx.stroke(new Path2D(engravings[editions[card.dataset.paper][5]]));
  ctx.restore();
  ctx.fillStyle = '#302417';
  ctx.textAlign = 'center';
  const size = Math.min(37,width*.135);
  ctx.font = card.dataset.lettering === 'roman' ? '400 '+size*.76+'px Roman, serif'
    : card.dataset.lettering === 'script' ? '400 '+size*1.15+'px Script, serif'
    : 'italic 500 '+size+'px Letter, Georgia, serif';
  ctx.fillText('Save the date',width/2,height*.59,width-40);
  ctx.font = '600 10px Detail, sans-serif';
  ctx.letterSpacing = '1.5px';
  ctx.fillText('SCRATCH TO REVEAL',width/2,height*.79,width-36);
}

// Move the existing controls so the editor, exports and guest preview share
// their labels, visibility and click handlers. Restore their exact positions
// when the customer switches to another layout.
const home = new Map();
export function arrangeSuite(card) {
  const active = card.matches('[data-layout="cinematic"][data-matched]');
  if (!active) {
    for (const [node, marker] of home) marker.replaceWith(node);
    home.clear();
    return;
  }
  if (home.size) return;
  const date = card.querySelector('.date-suite');
  const venue = card.querySelector('.venue-block');
  function move(selector, target) {
    const node = card.querySelector(selector);
    const marker = document.createComment(selector);
    node.before(marker);
    home.set(node, marker);
    target.append(node);
  }
  move('.paper-seal', date);
  move('.scratch-card-wrapper', date);
  move('.countdown-section', date);
  move('#addToCalendarBtn', date);
  move('#openMapBtn', venue);
  move('#rsvpWhatsappBtn', card.querySelector('.reply-note'));
}

export function galleryInterior(door, initials) {
  const [paper,ink,,,type] = editions[door.id];
  const preview = document.createElement('div');
  preview.className = 'gallery-interior';
  preview.setAttribute('aria-hidden','true');
  preview.style.backgroundColor = '#'+paper;
  preview.style.color = '#'+ink;
  const image = new Image();
  image.loading = 'lazy';
  image.alt = '';
  image.src = './assets/papers/'+door.id+'.webp';
  const mark = document.createElement('div');
  mark.style.fontFamily = {script:'Script',serif:'Display',roman:'Roman'}[type];
  mark.textContent = initials || '✦';
  preview.append(image,mark);
  return preview;
}

export function replyUrl(phone, occasion, names, declined) {
  const message = declined
    ? `Thank you for inviting me to the ${occasion} celebration of ${names}. Sadly, I can’t attend. Sending my warmest wishes!`
    : `Hi! I will be attending the ${occasion} celebration of ${names}.`;
  return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message);
}

export function illustrateTime(node, event) {
  const time = node.querySelector('[data-field="time"]');
  const label = time.ownerDocument.createElement('span');
  label.textContent = event.time;
  time.replaceChildren(label);
  const path = eventIcons[resolveEventIcon(event)];
  time.insertAdjacentHTML('beforeend', `<svg aria-hidden="true" class="suite-only event-art" viewBox="0 0 48 48"><path d="${path}"/></svg>`);
}
