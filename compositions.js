// Letter, calendar, venue, programme and reply are composed independently.
// The programme can lead for multi-event designs. All controls stay live.
export const compositions = {
  1:  'classic cloister window stems arch',
  2:  'ruled ledger diptych table inset',
  3:  'crest cloister keyhole procession pavilion',
  4:  'ruled medallion plaque table pavilion',
  6:  'diagonal garland portrait branches tilted',
  7:  'coast almanac postcard menu stamp',
  8:  'intimate vigil cinema procession inset',
  9:  'crest garland stage table arch',
  10: 'coast garland diptych branches stamp',
  11: 'classic medallion portrait menu tilted',
  12: 'ruled ledger stage procession pavilion',
  13: 'diagonal ledger plaque menu inset',
  14: 'diagonal medallion window branches arch',
  15: 'crest almanac keyhole stems stamp',
  16: 'minimal ledger portrait table inset',
  17: 'classic cloister plaque branches tilted',
  18: 'minimal vigil postcard stems pavilion'
};

export function compose(card, id) {
  const keys = ['letter','calendar','setting','programme','response'];
  compositions[id].split(' ').forEach((value,i) => card.dataset[keys[i]] = value);
}

// Observe the invitation's own scroll port, including live itinerary edits.
// Content starts visible and remains usable without JS animation support.
export function watchScroll(card) {
  if (!('IntersectionObserver' in window)) return;
  const root = card.querySelector('.content-scrollable');
  const targets = [
    '.paper-seal', '.itinerary-section .engraving', '.timeline-item', '#displayGuestNotes > li',
    '.date-suite', '.venue-block', '.itinerary-section', '.dress-code-badge', '.invitation-notes',
    '.quote-section', '.reply-art', '.reply-note', '.sign-off',
  ].join(',');
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      // Live edits rebuild these rows on each keystroke. Keep them fully
      // visible while typing, reserving the reveal for guest playback.
      if (document.body.classList.contains('studio-open') &&
          target.matches('.timeline-item, #displayGuestNotes > li')) continue;
      target.classList.add('entered');
    }
  }, {root});
  function refresh() {
    observer.disconnect();
    root.querySelectorAll(targets).forEach(el => {
      el.classList.remove('entered');
      observer.observe(el);
    });
  }
  new MutationObserver(refresh).observe(card,{attributes:true,attributeFilter:['data-paper','data-layout']});
  const listChanges = new MutationObserver(changes => {
    for (const change of changes) {
      change.removedNodes.forEach(el => {if (el.nodeType === 1) observer.unobserve(el)});
      change.addedNodes.forEach(el => {if (el.nodeType === 1) observer.observe(el)});
    }
  });
  root.querySelectorAll('#timelineWrapper, #displayGuestNotes').forEach(list => {
    listChanges.observe(list, {childList:true});
  });
  refresh();
}
