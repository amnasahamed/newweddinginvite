import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const base = 'https://www.vowvel.com';
const pages = new Map([
  ['/', 'index.html'],
  ['/wedding-invitation-maker', 'public/wedding-invitation-maker.html'],
  ['/partners', 'partners.html']
]);

test('public search and social metadata agree with the Vowvel sitemap', () => {
  const urls = [...read('public/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(urls, [...pages.keys()].map(path => base + path));
  assert.ok(read('public/robots.txt').includes('Sitemap: ' + base + '/sitemap.xml'));
  const titles = new Set();
  for (const [path, source] of pages) {
    const html = read(source);
    const title = html.match(/<title>(.+?)<\/title>/)[1];
    titles.add(title);
    assert.ok(html.includes(`rel="canonical" href="${base + path}"`));
    assert.ok(html.includes(`property="og:url" content="${base + path}"`));
    assert.ok(html.includes(`property="og:title" content="${title}"`));
    assert.ok(html.includes(`name="twitter:image" content="${base}/vowvel-stationery.jpg"`));
    assert.match(html, /href="\/favicon.svg"/);
    if (path !== '/partners') {
      const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
      assert.ok(graph['@graph'].some(item => item['@type'] === (path === '/' ? 'WebSite' : 'WebApplication')));
    }
  }
  assert.equal(titles.size, pages.size);
});
