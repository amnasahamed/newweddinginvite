// Resolve only catalogue IDs. Campaign links never override customer content.
export function buildDesignAdLink(ids, { demo = '', campaign = '' } = {}) {
  const selected = [...new Set(ids.map(String).filter(Boolean))].slice(0, 20);
  if (!selected.length) return '';
  const url = new URL('https://diy.invitestory.in/');
  url.searchParams.set(selected.length === 1 ? 'design' : 'designs', selected.join(','));
  if (['classic', 'romantic', 'formal', 'modern'].includes(demo)) url.searchParams.set('demo', demo);
  url.searchParams.set('utm_source', 'meta');
  url.searchParams.set('utm_medium', 'paid_social');
  if (campaign.trim()) url.searchParams.set('utm_campaign', campaign.trim());
  return url.toString();
}

export function resolveDesignEntry({ ids, search = '', publishedId = '', draftId = '', rememberedId = '', randomIndex = 0 }) {
  const valid = id => ids.includes(String(id)) ? String(id) : '';
  const params = new URLSearchParams(search);
  const advertisedId = valid(params.get('design'));
  const collection = [...new Set((params.get('designs') || '').split(',').map(valid).filter(Boolean))].slice(0, 20);
  const campaignKey = advertisedId || collection.join(',') || 'general';
  const selectedId = valid(publishedId) || valid(draftId) || valid(rememberedId) || advertisedId || collection[0] || ids[randomIndex % ids.length] || '1';
  const source = valid(publishedId) ? 'published' : valid(draftId) ? 'draft' : valid(rememberedId) ? 'remembered' : advertisedId ? 'ad' : collection.length ? 'collection' : 'general';
  return { selectedId, advertisedId, collection, campaignKey, source };
}
