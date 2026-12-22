// The last frame stays full bleed. Only the small venue inset uses an earlier
// viewpoint from the same film. The number is the still, followed by its focus.
export const scenes = {
  1:[2,43], 2:[2,55], 3:[2,30], 4:[2,53], 6:[2,48],
  7:[1,14], 8:[1,62], 9:[1,34], 10:[2,30], 11:[null,50],
  12:[2,62], 13:[1,20], 14:[1,53], 15:[2,64], 16:[2,68],
  17:[2,24], 18:[1,38]
};
export const seals = [10,11,12,16];

export function setScenery(card,id) {
  const frame = n => 'url("'+new URL('./assets/film/'+id+'-'+n+'.webp',document.baseURI).href+'")';
  const [view,focus] = scenes[id];
  card.style.setProperty('--venue-view',view === null ? 'none' : frame(view));
  card.style.setProperty('--venue-focus',focus+'%');
  card.style.setProperty('--seal-image',seals.includes(Number(id)) ? frame(0) : 'var(--reply)');
}
