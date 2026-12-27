// Render the public invitation fields only. No guest data leaves the browser here.
const inks = {
  1: '#244638', 2: '#152e53', 3: '#103e36', 4: '#653c22', 6: '#673836',
  7: '#213f59', 8: '#581b22', 9: '#531722', 10: '#324031', 11: '#571f24',
  12: '#651c29', 13: '#5b4129', 14: '#503757', 15: '#642d1b', 16: '#4f372c',
  17: '#74343c', 18: '#481625'
};

export function shareLayout(id) {
  const key = String(id);
  if (['9', '16', '18'].includes(key)) return 'framed';
  if (['10', '11', '12', '17'].includes(key)) return 'envelope';
  return 'portrait';
}

const fonts = {
  Names: 'cormorant-garamond-latin-500-normal',
  Script: 'cormorant-garamond-latin-500-italic',
  Caps: 'dm-sans-latin-400-normal'
};
let fontLoad;
function prepareFonts() {
  return fontLoad ??= Promise.all(Object.entries(fonts).map(async ([name, file]) => {
    const face = new FontFace('Share' + name, 'url(/assets/type/' + file + '.woff2)');
    document.fonts.add(await face.load());
  })).catch(() => { fontLoad = null; });
}

async function artwork(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

function cover(ctx, image, x, y, w, h, focus = .5) {
  const scale = Math.max(w / image.width, h / image.height);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) * focus, sw, sh, x, y, w, h);
}

export function linesFor(text, measure, width) {
  const value = String(text || '').trim().replace(/\s+/g, ' ');
  if (!value || measure(value) <= width) return [value];
  const words = value.split(' ');
  let best = [value], score = Infinity;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const widest = Math.max(...lines.map(measure));
    if (widest < score) { score = widest; best = lines; }
  }
  return best;
}

// Measure at 100px and scale both names together. The divider follows the
// actual height of the first name, including wrapped lines and descenders.
export function nameLayout(rows, measure, width, framed, connectorHeight) {
  const center = framed ? 292 : 275;
  const available = framed ? 250 : 296;
  const maxGap = framed ? 19 : 26;
  const blocks = rows.map(lines => {
    const metrics = lines.map(measure);
    const offsets = [metrics[0].actualBoundingBoxAscent];
    for (let i = 1; i < metrics.length; i++) {
      offsets.push(offsets[i - 1] + Math.max(100,
        metrics[i - 1].actualBoundingBoxDescent + metrics[i].actualBoundingBoxAscent + 10));
    }
    return {
      offsets, height: offsets.at(-1) + metrics.at(-1).actualBoundingBoxDescent,
      width: Math.max(...metrics.map(m => m.width))
    };
  });
  const height = blocks[0].height + blocks[1].height;
  const space = available - connectorHeight;
  const scale = Math.min(framed ? .96 : 1.13, width / Math.max(...blocks.map(b => b.width)),
    (space - 28) / height);
  const gap = Math.min(maxGap, (space - height * scale) / 2);
  const start = center - (height * scale + connectorHeight) / 2 - gap;
  const divider = start + blocks[0].height * scale + gap + connectorHeight / 2;
  const starts = [start, divider + connectorHeight / 2 + gap];
  return {
    size: 100 * scale, divider,
    baselines: blocks.map((block, i) => block.offsets.map(offset => starts[i] + offset * scale))
  };
}

function frame(ctx, x, y, w, h) {
  // Inverted quarter circles echo the die-cut corners of the stationery.
  for (const inset of [19, 24]) {
    const l = x + inset, t = y + inset, r = x + w - inset, b = y + h - inset;
    const radius = 40 - inset;
    ctx.beginPath();
    ctx.moveTo(l + radius, t);
    ctx.lineTo(r - radius, t);
    ctx.arc(r, t, radius, Math.PI, Math.PI / 2, true);
    ctx.lineTo(r, b - radius);
    ctx.arc(r, b, radius, -Math.PI / 2, -Math.PI, true);
    ctx.lineTo(l + radius, b);
    ctx.arc(l, b, radius, 0, -Math.PI / 2, true);
    ctx.lineTo(l, t + radius);
    ctx.arc(l, t, radius, Math.PI / 2, 0, true);
    ctx.closePath();
    ctx.lineWidth = inset === 19 ? 1.8 : .8;
    ctx.strokeStyle = '#b29159';
    ctx.stroke();
  }
}

export async function createClientShareImage({ doorStyleId, couple, event }, poster) {
  const layout = shareLayout(doorStyleId);
  const framed = layout === 'framed', envelope = layout === 'envelope';
  const [photo, paper, seal] = await Promise.all([
    artwork(poster), artwork('/paper/cotton.webp').catch(() => null),
    envelope ? null : artwork('/paper/rings-seal.webp').catch(() => null), prepareFonts()
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d', { alpha: false });
  const ink = inks[doorStyleId] || '#421e27';
  const [x, y, w, h] = framed ? [178, 45, 844, 540] : envelope ? [442, 0, 758, 630] : [0, 0, 750, 630];
  if (framed) cover(ctx, photo, 0, 0, 1200, 630);
  else if (envelope) cover(ctx, photo, 0, 0, x, 630);
  else cover(ctx, photo, w, 0, 1200 - w, 630, .29);

  ctx.save();
  ctx.shadowColor = '#1b080677';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#fbf5e9';
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  if (paper) {
    ctx.globalAlpha = .56;
    cover(ctx, paper, x, y, w, h);
    ctx.globalAlpha = 1;
  }
  frame(ctx, x, y, w, h);
  const cx = x + w / 2;
  if (seal) {
    ctx.save();
    ctx.shadowColor = '#381c0a70';
    ctx.shadowOffsetY = 6;
    ctx.shadowBlur = 9;
    const size = framed ? 94 : 132;
    ctx.drawImage(seal, (framed ? cx : w) - size / 2, (framed ? 65 : 315) - size / 2, size, size);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const width = w - (framed ? 104 : 164);
  const measure = value => ctx.measureText(value).width;
  function label(text, baseline, size, family, color, tracking = 0, max = width) {
    ctx.fillStyle = color;
    ctx.letterSpacing = tracking + 'px';
    ctx.font = size + 'px Share' + family + ', Georgia, serif';
    ctx.fillText(text, cx, baseline, max);
    ctx.letterSpacing = '0px';
  }

  const occasion = event.occasionLabel || event.occasionType || 'Wedding';
  const heading = event.occasionType === 'other' ? occasion : occasion + ' invitation';
  label(heading.toUpperCase(), framed ? 151 : 98, 21, 'Caps', ink, 5);
  const nameRows = [couple.groom, couple.bride].map(name => {
    ctx.font = '65px ShareNames, Georgia, serif';
    return linesFor(name, measure, width);
  });
  const connector = couple.connector?.trim() || '&';
  const connectorSize = connector === '&' ? 55 : 35;
  ctx.font = connectorSize + 'px ShareScript, Georgia, serif';
  const { actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = ctx.measureText(connector);
  ctx.font = '100px ShareNames, Georgia, serif';
  const { size, divider, baselines } = nameLayout(nameRows, text => ctx.measureText(text), width, framed, ascent + descent);
  nameRows.forEach((lines, i) => lines.forEach((line, j) =>
    label(line, baselines[i][j], size, 'Names', ink)));
  const gold = '#997035';
  ctx.fillStyle = gold;
  for (const dx of [-120, 62]) ctx.fillRect(cx + dx, divider - .7, 58, 1.4);
  label(connector, divider + (ascent - descent) / 2, connectorSize, 'Script', gold, 0, 106);

  const date = [event.dateNum, event.month, event.year].filter(Boolean).join(' ');
  label(date.toUpperCase(), (framed ? 457 : 474) + (event.venueName ? 0 : 20), 31, 'Caps', ink, 3);
  ctx.font = '34px ShareScript, Georgia, serif';
  const venue = linesFor(event.venueName, measure, width);
  venue.forEach((line, i) => label(line, (framed ? 500 : 524) + i * 29, venue.length > 1 ? 28 : 34, 'Script', ink));
  if (!framed || venue.length === 1) label('Vowvel', framed ? 541 : 585, 25, 'Names', gold);
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (!blob || blob.size > 3 * 1024 * 1024) reject(new Error('The invitation preview could not be prepared.'));
    else resolve(blob);
  }, 'image/png'));
}
