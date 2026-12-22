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

// Original engraving paths. The ornament is mirrored either side of the initials.
const engravings = {
  sprig:'M93 34Q49 61 19 15M73 43Q56 42 52 24Q68 25 73 43M62 44Q46 55 34 44Q50 38 62 44M43 37Q30 25 40 12Q48 20 43 37M29 29Q11 30 5 17Q19 16 29 29M24 21Q13 9 20 3Q30 11 24 21',
  tile:'M5 32H26L42 16H58L74 32H96M26 32L42 48H58L74 32M34 32L50 9L66 32L50 55ZM29 21H71L60 43H40ZM50 23L59 32L50 41L41 32Z',
  lantern:'M5 32H30Q44 32 48 22M48 9V16L38 25L42 43L48 48L54 43L58 25L48 16M38 25H58M42 43H54M48 48V55M47 29L45 36L48 40L51 36L48 29M60 32H94M65 37H82',
  star:'M4 32H30M70 32H96M50 7L56 19L68 14L63 26L75 32L63 38L68 50L56 45L50 57L44 45L32 50L37 38L25 32L37 26L32 14L44 19ZM50 18L64 32L50 46L36 32Z',
  tree:'M6 44H94M40 44Q54 37 44 17M54 44Q45 36 56 13M47 33Q29 30 26 18M50 35Q73 31 70 14M24 36C0 16 27 1 39 12C49 -3 65 7 67 11C89 5 91 27 74 36M31 25L35 15M63 30L60 20',
  lemon:'M94 32Q64 43 37 21Q17 5 4 19M65 34Q63 12 42 9Q47 28 65 34M57 32Q43 38 55 52Q70 59 84 42Q74 36 57 32M39 23C27 18 17 25 14 39L10 45L18 47C35 56 50 39 39 23ZM19 39Q20 32 27 29',
  flame:'M6 37H37M59 37H94M41 50H55V29H41ZM36 50H60M48 29V24M48 24C37 18 51 14 48 3C61 21 50 24 48 24ZM36 22L30 17M60 22L66 17M33 28H25M63 28H71',
  chandelier:'M6 26Q48 61 90 26M22 22Q48 49 74 22M48 6V47L44 53L48 60L52 53L48 47M21 33L17 42L21 47L25 42ZM75 33L71 42L75 47L79 42ZM10 24H31M65 24H86M48 14L40 25L48 33L56 25Z',
  meadow:'M4 40Q35 53 92 28M68 36Q53 37 48 14Q65 21 68 36M57 39Q45 56 32 52Q37 42 57 39M40 43Q28 39 23 24M25 28C-3 30 4 10 18 19C6 4 30 0 24 18C38 3 47 23 25 28Z',
  rose:'M93 35Q67 51 41 31M66 42Q55 20 76 11Q79 26 66 42M55 39Q31 37 28 54Q42 56 55 39M35 36C10 42 1 21 17 16C11 2 33 3 36 11C51 8 57 29 35 36ZM38 31Q9 28 22 15Q33 8 40 19Q44 28 27 24L31 18',
  palace:'M4 43H94M15 43V29L27 18L39 29V43M39 43V21L50 10L61 21V43M61 43V29L73 18L85 29V43M45 43V27L50 20L55 27V43M50 10V4M12 49H88',
  bow:'M4 31H92M45 31C5 -6 6 54 45 31C88 -6 87 54 45 31ZM45 31Q36 34 26 54L35 49L41 53L45 31Q55 57 75 43Q57 44 45 31Z',
  music:'M4 35Q19 21 39 32T92 32M4 41Q19 27 39 38T92 38M43 40V16L66 10V34M43 22L66 16M43 40C42 51 24 47 31 40Q35 36 43 40M66 34C62 44 47 41 54 34Q58 31 66 34',
  lotus:'M5 42H95M50 42Q29 33 50 9Q71 33 50 42M50 42Q22 43 25 18Q44 20 50 42Q56 20 75 18Q78 43 50 42M50 42Q23 51 13 30L26 32M50 42Q77 51 87 30L74 32M31 48H69',
  pearl:'M4 25Q50 64 96 25M4 19Q50 55 96 19M39 28A11 11 0 1 1 61 28A11 11 0 1 1 39 28M43 28Q43 22 50 21M29 26A3 3 0 1 0 29 27M71 26A3 3 0 1 0 71 27',
  blossom:'M4 42Q32 50 66 27L93 36M66 27Q76 8 86 17Q83 29 66 27M30 43Q14 42 8 25Q26 24 30 43M49 25C15 23 30 2 44 16C40 -2 66 0 54 18C75 6 75 32 55 26C70 46 42 49 49 25C34 45 21 22 49 25Z',
  velvet:'M3 16Q26 60 49 16Q72 60 95 16M3 23Q26 67 49 23Q72 67 95 23M49 12V37L43 50H55L49 37M42 16H56M26 36V48M72 36V48'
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

// Original line drawings. Only the matching key depends on the event text.
const eventArt = [
  [/dinner|lunch|brunch|banquet|feast|meal/i, 'M4 34h40l-4 4H8z M7 31a17 17 0 0 1 34 0z M12 27q1-6 8-9 M24 14v-3m-3-3a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M13 41h22'],
  [/cocktail|drink|toast|champagne/i, 'M10 6l13 4-4 11c-3 7-14 4-12-4z M9 13l11 3 M12 25l-4 13m-5-1 11 3 M38 6l-13 4 4 11c3 7 14 4 12-4z M39 13l-11 3 M36 25l4 13m5-1-11 3 M24 2v3'],
  [/ceremony|nikah|nikkah|vows|rings|wedding|engagement/i, 'M29 26a12 12 0 1 1-24 0a12 12 0 1 1 24 0 M43 26a12 12 0 1 1-24 0a12 12 0 1 1 24 0 M17 14l-6-7 3-3h6l3 3z M11 7h12 M8 26q0-6 6-8 M40 26q0 6-6 8'],
  [/dance|dancing|music|sangeet|party/i, 'M16 34V12l22-6v24 M16 18l22-6 M16 34c0-7-13-3-11 3s11 2 11-3 M38 30c0-7-13-3-11 3s11 2 11-3 M6 10h6m-3-3v6'],
  [/.*/, 'M24 39Q8 37 5 18q14 1 19 17Q29 19 43 18 40 37 24 39z M15 21Q16 12 24 5q8 7 9 16 M24 35V15 M10 41h28']
];
export function illustrateTime(node, event) {
  const time = node.querySelector('[data-field="time"]');
  time.textContent = event.time;
  const [,path] = eventArt.find(([pattern]) => pattern.test(event.title));
  time.insertAdjacentHTML('beforeend', `<svg aria-hidden="true" class="suite-only event-art" viewBox="0 0 48 48"><path d="${path}"/></svg>`);
}
