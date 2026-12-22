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
  const targets = '.paper-seal,.scratch-card-wrapper,.countdown-section h3,.countdown-pill,.venue-scene,.venue-name,.venue-location,.itinerary-section .engraving,.timeline-item,.dress-code-badge,.story-quote,.reply-art,.reply-note,.sign-off';
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting) continue;
      target.classList.add('entered');
      observer.unobserve(target);
    }
  }, {root, rootMargin:'0px 0px -3% 0px'});
  function refresh() {
    observer.disconnect();
    root.querySelectorAll(targets).forEach(el => {
      el.classList.remove('entered');
      observer.observe(el);
    });
  }
  new MutationObserver(refresh).observe(card,{attributes:true,attributeFilter:['data-paper','data-layout']});
  new MutationObserver(changes => {
    for (const change of changes) {
      change.removedNodes.forEach(el => {if (el.nodeType === 1) observer.unobserve(el)});
      change.addedNodes.forEach(el => {if (el.nodeType === 1) observer.observe(el)});
    }
  }).observe(root.querySelector('#timelineWrapper'),{childList:true});
  refresh();
}
