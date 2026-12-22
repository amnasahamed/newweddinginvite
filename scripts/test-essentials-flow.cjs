const { chromium, devices } = require('playwright');
// Browser check for the essentials sheet. Run `npm run dev`, then: node scripts/test-essentials-flow.cjs [base-url]
const BASE = process.argv[2] || 'http://127.0.0.1:3000/';
const assert = require('assert');
(async () => {
  const b = await chromium.launch();
  const errors = [];
  const start = async (viewport) => {
    const ctx = await b.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, ...(viewport ? { viewport } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(BASE, { waitUntil: 'networkidle' });
    await p.click('#floatingCreateBtn');
    await p.fill('#quickYourName', 'Alex');
    await p.fill('#quickPartnerName', 'Jordan');
    await p.click('#quickStartForm button[type=submit]');
    await p.waitForTimeout(800);
    await p.click('#openStudioBtn');
    await p.waitForSelector('#invitationOverlay.revealed');
    await p.waitForTimeout(600);
    return p;
  };

  // Regression: sheet at date step → All details → enter date in form → guest preview shows the date card.
  let p = await start();
  console.log('cue on empty date:', await p.textContent('#essentialsCue'), await p.isVisible('#essentialsCue'));
  console.log('privacy line visible:', await p.isVisible('.essentials-privacy'));
  await p.click('[data-essentials-action="full_editor"]');
  await p.waitForTimeout(500);
  await p.fill('#smartDatePicker', '2027-05-01');
  await p.dispatchEvent('#smartDatePicker', 'change');
  await p.click('#previewEssentialsBtn');
  await p.waitForTimeout(500);
  await p.mouse.click(195, 400);
  await p.waitForTimeout(9000);
  const leftover = await p.evaluate(() => document.querySelectorAll('.essentials-empty, .essentials-focus').length);
  const scratchDisplay = await p.evaluate(() => getComputedStyle(document.getElementById('scratchContainer')).display);
  console.log('guest preview: leftover editing classes', leftover, '| scratch container display', scratchDisplay, '| placeholders', await p.locator('.essentials-placeholder:visible').count());
  assert.equal(leftover, 0); assert.notEqual(scratchDisplay, 'none');
  
  await p.context().close();

  // Keyboard approximation: short viewport on the venue step.
  p = await start({ width: 390, height: 480 });
  await p.fill('#essentialsInput', '2027-05-01'); await p.dispatchEvent('#essentialsInput', 'change'); await p.click('#essentialsNext');
  await p.fill('#essentialsInput', '17:00'); await p.dispatchEvent('#essentialsInput', 'change'); await p.click('#essentialsNext');
  await p.waitForTimeout(500);
  await p.type('#essentialsInput', 'Lakeside Hall');
  await p.waitForTimeout(800);
  const geo = await p.evaluate(() => {
    const sheet = document.getElementById('essentialsSheet').getBoundingClientRect();
    const next = document.getElementById('essentialsNext').getBoundingClientRect();
    const name = document.getElementById('displayVenue').getBoundingClientRect();
    return { sheetTop: Math.round(sheet.top), nextBottom: Math.round(next.bottom), venueTop: Math.round(name.top), venueBottom: Math.round(name.bottom), h: innerHeight };
  });
  console.log('short viewport geometry', JSON.stringify(geo));
  
  console.log('errors', JSON.stringify(errors));
  await b.close();
})();
