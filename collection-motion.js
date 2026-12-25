// Observe individual rows so the phone layout can reveal them independently.
// Every element is readable by default, even with no observer or no scripting.
export function setupCollectionMotion(section) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches || !window.IntersectionObserver) return;
  const targets = section.querySelectorAll([
    '.folio', '.keepsake', '.guest-list li', '.making li', '.wording-sample',
    '#formatTable', '.tickets article', '.questions h3', '.correspondence img'
  ].join(','));
  const observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting, boundingClientRect} of entries) {
      if (!isIntersecting || !boundingClientRect.width) continue;
      observer.unobserve(target);
      // Leave deep links, restored scroll positions and keyboard focus alone.
      if (reduced.matches || boundingClientRect.top < innerHeight * .18 || target.matches(':focus-within')) continue;
      target.classList.add('in-view');
      // Remove the trigger after the longest stagger, so changing editor modes
      // or resizing the gallery cannot restart an already completed animation.
      setTimeout(() => target.classList.remove('in-view'), 1500);
    }
  }, { rootMargin: '0px 0px -32px 0px', threshold: .04 });
  for (const target of targets) observer.observe(target);
  const rail = document.getElementById('designSwitcherRail');
  if (rail) observer.observe(rail);
}
