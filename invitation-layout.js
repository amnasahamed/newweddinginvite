// The editor and the publishing worker must agree on saved layout IDs.
export const VELLUM_LAYOUTS = ['golden-vellum-seal', 'golden-vellum-large', 'golden-vellum', 'botanical-vellum'];
export const NEW_INVITE_LAYOUT = 'cinematic';
const layouts = new Set([...VELLUM_LAYOUTS, 'cinematic-heart', 'cinematic', 'royal', 'garden', 'floral', 'ivory', 'blush', 'classic']);

export function savedLayout(value, fallback = 'classic') {
  return layouts.has(value) ? value : fallback;
}

export function heartScratch(layout) {
  return !['classic', 'cinematic'].includes(savedLayout(layout));
}

const replyStyles = new Set(['stamps', 'seal', 'arches', 'handwritten']);

export function savedReplyStyle(value) {
  return replyStyles.has(value) ? value : 'handwritten';
}
