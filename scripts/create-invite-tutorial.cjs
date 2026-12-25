const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const baseUrl = process.argv[2] || 'http://localhost:3001/';
const outRoot = process.argv[3] || path.join(process.cwd(), 'public/marketing/invite-tutorial');
const requestedMode = process.argv[4] || 'all';

const modes = {
  desktop: { width: 1440, height: 810 },
  mobile: { width: 432, height: 768 }
};

const scenes = [
  {
    title: 'Create a cinematic invitation in minutes',
    subtitle: 'Tap “Create yours” to open the five-step studio.',
    action: `document.getElementById('studioDashboard')?.classList.add('hidden'); document.body.classList.remove('studio-open');`
  },
  {
    title: '1 · Pick a door',
    subtitle: 'Choose the entrance that matches your celebration.',
    action: `document.getElementById('openStudioBtn')?.click(); document.querySelector('.door-option-card[data-door="3"]')?.click(); {const s=document.querySelector('.studio-tab-content-container');if(s)s.scrollTop=0;}`
  },
  {
    title: '2 · Add the essentials',
    subtitle: 'Names, occasion, date, time and venue update instantly.',
    action: `
      document.querySelector('[data-tab="tabDetails"]')?.click();
      const values={inputGroom:'Aarav',inputBride:'Meera',smartDatePicker:'2026-12-12',smartTimePicker:'18:30',inputVenue:'The Royal Orchid',inputLocation:'Bengaluru, Karnataka'};
      for (const [id,value] of Object.entries(values)) { const el=document.getElementById(id); if(el){el.value=value; el.dispatchEvent(new Event(id.startsWith('smart')?'change':'input',{bubbles:true}));} }
      {const s=document.querySelector('.studio-tab-content-container');if(s)s.scrollTop=0;}
    `
  },
  {
    title: 'Optional · Personalise the wording',
    subtitle: 'Customise greetings, event schedule, WhatsApp RSVP and button labels.',
    action: `
      const target=document.getElementById('inputOpeningLine') || document.getElementById('itineraryEditorList');
      const scroller=document.querySelector('.studio-tab-content-container');
      if(scroller&&target) scroller.scrollTop=Math.max(0,target.closest('.editor-section')?.offsetTop || target.offsetTop-120);
    `
  },
  {
    title: '3 · Add music',
    subtitle: 'Pick an included soundtrack—or upload audio you have permission to use.',
    action: `
      document.querySelector('[data-tab="tabMusic"]')?.click();
      const select=document.getElementById('weddingTrackSelect'); if(select&&select.options.length>1){select.selectedIndex=1;select.dispatchEvent(new Event('change',{bubbles:true}));}
      {const s=document.querySelector('.studio-tab-content-container');if(s)s.scrollTop=0;}
    `
  },
  {
    title: '4 · Preview and style',
    subtitle: 'Try a colour palette, then preview exactly what guests will see.',
    action: `document.querySelector('[data-tab="tabThemes"]')?.click(); document.querySelector('.theme-swatch-btn[data-theme="rosegold"]')?.click(); {const s=document.querySelector('.studio-tab-content-container');if(s)s.scrollTop=0;}`
  },
  {
    title: 'Check the guest experience',
    subtitle: 'Review every name, date, venue, link and music choice before payment.',
    action: `document.getElementById('previewFromThemesBtn')?.click();`
  },
  {
    title: '5 · Choose your link and publish',
    subtitle: 'Enter your delivery email and invitation address. Pay only when everything is perfect.',
    action: `
      document.getElementById('exitClientModeBtn')?.click(); document.querySelector('[data-tab="tabPublish"]')?.click();
      const slug=document.getElementById('publishSlug'); if(slug){slug.value='aarav-and-meera';slug.dispatchEvent(new Event('input',{bubbles:true}));}
      {const s=document.querySelector('.studio-tab-content-container');if(s)s.scrollTop=0;}
    `
  },
  {
    title: 'Your invitation is ready to share',
    subtitle: 'One beautiful link for WhatsApp, family and friends. Create yours at diy.invitestory.in',
    action: `document.querySelector('.studio-dashboard-card')?.classList.add('tutorial-finish');`
  }
];

function overlayScript(title, subtitle, mobile) {
  return `
    document.getElementById('tutorialOverlay')?.remove();
    const overlay=document.createElement('div'); overlay.id='tutorialOverlay';
    overlay.innerHTML='<div class="tutorial-kicker">INVITESTORY</div><strong>${title.replaceAll("'", "\\'")}</strong><span>${subtitle.replaceAll("'", "\\'")}</span>';
    document.body.appendChild(overlay);
    const style=document.getElementById('tutorialStyle')||document.createElement('style'); style.id='tutorialStyle';
    style.textContent=\`
      #tutorialOverlay{position:fixed;z-index:2147483647;left:${mobile ? '14px' : '34px'};right:${mobile ? '14px' : 'auto'};bottom:${mobile ? '14px' : '28px'};width:${mobile ? 'auto' : '520px'};box-sizing:border-box;padding:${mobile ? '14px 16px' : '18px 22px'};border:1px solid rgba(229,193,88,.55);border-radius:16px;background:rgba(8,8,13,.94);box-shadow:0 18px 60px rgba(0,0,0,.48);color:#fff;font-family:Inter,Arial,sans-serif;backdrop-filter:blur(16px)}
      #tutorialOverlay .tutorial-kicker{margin-bottom:5px;color:#e5c158;font-size:${mobile ? '10px' : '12px'};font-weight:800;letter-spacing:.18em}
      #tutorialOverlay strong{display:block;font-family:Georgia,serif;font-size:${mobile ? '20px' : '27px'};line-height:1.08;color:#fff4d0}
      #tutorialOverlay span{display:block;margin-top:7px;font-size:${mobile ? '12px' : '15px'};line-height:1.35;color:rgba(255,255,255,.82)}
      .tutorial-finish{box-shadow:0 0 0 2px rgba(229,193,88,.75),0 30px 90px rgba(0,0,0,.7)!important}
      html{scroll-behavior:auto!important} *{caret-color:transparent!important}
    \`;
    if(!style.isConnected) document.head.appendChild(style);
  `;
}

async function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function createMode(name, size) {
  const dir = path.join(outRoot, name, 'frames');
  await fs.mkdir(dir, { recursive: true });
  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    show: false,
    webPreferences: { backgroundThrottling: false }
  });
  await win.loadURL(baseUrl);
  await win.webContents.executeJavaScript(`localStorage.setItem('invitestory:studio-terms:v1','accepted');`);
  win.webContents.reload();
  await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  await wait(1500);

  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index];
    console.log(`[${name}] scene ${index + 1}: ${scene.title}`);
    const actionResult = await win.webContents.executeJavaScript(`(() => { try { ${scene.action}; return 'ok'; } catch (error) { return String(error && (error.stack || error.message || error)); } })()`);
    if (actionResult !== 'ok') throw new Error(actionResult);
    await wait(index === 0 ? 700 : 1100);
    const overlayResult = await win.webContents.executeJavaScript(`(() => { try { ${overlayScript(scene.title, scene.subtitle, name === 'mobile')}; return 'ok'; } catch (error) { return String(error && (error.stack || error.message || error)); } })()`);
    if (overlayResult !== 'ok') throw new Error(overlayResult);
    await wait(350);
    const image = await win.capturePage();
    await fs.writeFile(path.join(dir, `${String(index + 1).padStart(2, '0')}.png`), image.toPNG());
  }
  win.destroy();
}

app.whenReady().then(async () => {
  await fs.mkdir(outRoot, { recursive: true });
  for (const [name, size] of Object.entries(modes)) {
    if (requestedMode !== 'all' && requestedMode !== name) continue;
    await createMode(name, size);
  }
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});
