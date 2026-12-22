import { setScenery } from './garden.js';
// Film focal height, motif motion, and camera push. These are film coordinates,
// independent of the crop used for the smaller venue picture.
export const cues = {
  1:[46,'bouquet',1.065], 2:[51,'arch',1.08], 3:[39,'pendant',1.05],
  4:[51,'arch',1.075], 6:[37,'bouquet',1.05], 7:[54,'bouquet',1.035],
  8:[34,'glow',1.035], 9:[26,'pendant',1.05], 10:[43,'bouquet',1.04],
  11:[48,'bouquet',1.045], 12:[42,'pendant',1.08], 13:[38,'bouquet',1.045],
  14:[49,'bouquet',1.055], 15:[47,'pendant',1.07], 16:[39,'pendant',1.045],
  17:[33,'ribbon',1.04], 18:[31,'glow',1.06]
};

export function prepareFilm(card, id) {
  const [height, motif, push] = cues[id];
  card.dataset.motion = motif;
  setScenery(card,id);
  card.style.setProperty('--origin',height+'%');
  card.style.setProperty('--push',push);
}

// Begin lettering after the reveal in each film, while the camera is still
// travelling. Preserve the original speed, sound and final frame.
const lead = {
  1:2.65, 2:2.4, 3:2.2, 4:2.35, 6:2.5, 7:1.24, 8:2.35, 9:1.9,
  10:1.52, 11:1.36, 12:1.58, 13:2.35, 14:2.05, 15:2.18, 16:1.78, 17:1.45, 18:2.12
};
export function letteringStart(id,duration) {
  return duration - Math.min(duration*.35, lead[id] ?? .54);
}

export function followInvitation(card) {
  const scroll = card.querySelector('.content-scrollable');
  const cue = card.querySelector('.follow-letter');
  cue.addEventListener('click', () => {
    const target = [...scroll.querySelectorAll('.date-suite,.venue-block,.itinerary-section,.quote-section,.action-buttons-grid,.sign-off,.invitation-footer')]
      .filter(el => el.offsetHeight).sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top)[0];
    if (!target) return;
    const top = target.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop;
    scroll.scrollTo({top:top-12, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    if (cue.matches(':focus-visible')) {
      target.tabIndex = -1;
      target.focus({preventScroll:true});
    }
  });
}
