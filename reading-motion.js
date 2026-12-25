// The light follows two moving curves. All coordinates are local to the preview.
export function animateReading(root) {
  const canvas = root.querySelector('canvas');
  const card = root.querySelector('.reading-paper');
  const image = card.querySelector('img');
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const start = performance.now();
  const sparks = Array.from({length: 180}, (_, i) => ({
    x: Math.random(), y: Math.random(), phase: i * 2.39996, size: i % 13 === 0 ? 5 + Math.random()*5 : .4 + Math.random()*1.25
  }));
  let frame = 0, previous = -100;
  function paint(now) {
    if (!ctx || reduced.matches || !root.open) return;
    frame = requestAnimationFrame(paint);
    if (now - previous < 30 || !root.clientWidth) return;
    previous = now;
    const w = root.clientWidth, h = root.clientHeight;
    const ratio = Math.min(devicePixelRatio, 1.5, 1920 / w);
    if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(h*ratio)) {
      canvas.width = Math.round(w*ratio);
      canvas.height = Math.round(h*ratio);
      ctx.setTransform(ratio,0,0,ratio,0,0);
    }
    ctx.clearRect(0,0,w,h);
    const t = (now-start)/1000;
    ctx.globalCompositeOperation = 'lighter';
    for (const side of [-1,1]) {
      const wave = (x, k) => h*(.41 + side*(.18*Math.sin(5*x + t*1.65) +
        .11*Math.sin(3*x - t*1.24) + .11*(x-.5) + k*.008*Math.cos(6*x-t)));
      const light = ctx.createLinearGradient(0,0,w,0);
      light.addColorStop(0,'#a88aff22');
      light.addColorStop(.28,side===1?'#ffc481':'#abbcff');
      light.addColorStop(.5,'#ffe2bd55');
      light.addColorStop(.75,side===1?'#c2baff':'#ffc791');
      light.addColorStop(1,'#ffd4a522');
      ctx.strokeStyle = light;
      for (let k=-8;k<=8;k++) {
        ctx.beginPath();
        for (let j=0;j<=80;j++) ctx.lineTo(j*w/80,wave(j/80,k));
        ctx.lineWidth = k===0 ? 1.2 : .65;
        ctx.globalAlpha = k===0 ? .8 : .23*(1-Math.abs(k)/10);
        ctx.stroke();
      }
      const pos = .5 + .42*Math.sin(t*1.5 + side*1.5);
      const x = w*pos, y = wave(pos,0);
      const halo = ctx.createRadialGradient(x,y,0,x,y,42);
      halo.addColorStop(0,'#fff6d5');
      halo.addColorStop(.18,'#ffda9770');
      halo.addColorStop(1,'#dbb4ff00');
      ctx.fillStyle=halo;
      ctx.globalAlpha=.9;
      ctx.fillRect(x-42,y-42,84,84);
    }
    ctx.fillStyle='#fff1ce';
    for (const p of sparks) {
      const x = w*p.x + 9*Math.sin(t+p.phase);
      const y = h*((p.y+1-t*.042%1)%1);
      const pulse = (.5+.5*Math.sin(t*2.4+p.phase))**3;
      ctx.globalAlpha = pulse * Math.min(1,y/22,(h-y)/22);
      const r = p.size;
      if (r<2) { ctx.fillRect(x,y,r,r); continue; }
      ctx.beginPath();
      ctx.moveTo(x,y-r);
      for(const [dx,dy] of [[.74,0],[0,1],[-.74,0],[0,-1]]) ctx.quadraticCurveTo(x,y,x+r*dx,y+r*dy);
      ctx.fill();
    }
  }
  frame = requestAnimationFrame(paint);
  return {
    show({mimeType,data}) { image.src = 'data:' + mimeType + ';base64,' + data; },
    async reveal() {
      if (reduced.matches || !root.open || !root.clientWidth || !card.animate) return;
      const pose = getComputedStyle(card).transform;
      const blur = getComputedStyle(image).filter;
      root.classList.add('resolved');
      image.animate([{filter:blur},{filter:'none'}],{duration:240});
      canvas.animate([{opacity:1},{opacity:0}],{duration:350,fill:'forwards'});
      const finish = card.animate([{transform:pose},{transform:'scale(1.05)',offset:.75},{transform:'none'}],
        {duration:420,easing:'cubic-bezier(.2,.75,.25,1)'});
      root.animate([{opacity:1,offset:0},{opacity:1,offset:.55},{opacity:0}],{duration:420,fill:'forwards'});
      await finish.finished.catch(()=>{});
    },
    dispose() {
      cancelAnimationFrame(frame);
      root.getAnimations().forEach(animation=>animation.cancel());
      canvas.getAnimations().forEach(animation=>animation.cancel());
      ctx?.clearRect(0,0,canvas.width,canvas.height);
      image.removeAttribute('src');
      root.classList.remove('resolved');
    }
  };
}

// Commit the real values atomically, then reveal them in order. Focusing a
// field cancels the effect immediately so editing never waits on animation.
export function illuminateFields(fields) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const visible = [...fields].filter(field => field.animate && field.getClientRects().length);
  const beat = Math.min(295, 2100 / Math.max(1, visible.length - 1));
  visible.forEach((field, index) => {
    const duration = 930;
    const delay = 90 + index * beat;
    const light = field.animate([
      { opacity:.13, filter:'blur(3px) drop-shadow(0 0 0 #edbd6900)', translate:'0 4px' },
      { opacity:1, filter:'blur(0) drop-shadow(0 0 8px #edbd69aa)', translate:'0 0', offset:.4 },
      { opacity:1, filter:'blur(0) drop-shadow(0 0 0 #edbd6900)', translate:'0 0' }
    ], {duration,delay,easing:'ease-out',fill:'backwards'});
    const sweep = field.animate([
      { maskImage:'linear-gradient(105deg,black 39%,transparent 51%)',maskSize:'300% 100%',maskPosition:'100% 0' },
      { maskImage:'linear-gradient(105deg,black 39%,transparent 51%)',maskSize:'300% 100%',maskPosition:'0% 0' }
    ], {duration:570,delay,easing:'ease-out',fill:'backwards'});
    const cancel = () => { light.cancel(); sweep.cancel(); };
    field.addEventListener('focus',cancel);
    field.addEventListener('pointerdown',cancel);
    light.finished.catch(()=>{}).then(() => {
      field.removeEventListener('focus',cancel);
      field.removeEventListener('pointerdown',cancel);
    });
  });
}
