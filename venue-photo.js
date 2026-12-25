// A small, self-contained JPEG travels with the draft, guest page and preview.
// Never use the original file, a remote URL, or the AI source as the venue image.
export const PHOTO_CHARS = 32768;
const prefix = 'data:image/jpeg;base64,';
export function validVenuePhoto(value) {
  if (typeof value !== 'string' || value.length > PHOTO_CHARS ||
      !value.startsWith(prefix) || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value.slice(prefix.length))) return '';
  try {
    const bytes = atob(value.slice(prefix.length));
    if (!bytes.endsWith('\xff\xd9')) return '';
    // Canvas encoders differ in metadata and colour profiles. Drop auxiliary
    // segments, bound the frame and only accept JPEGs with a scan.
    let result = bytes.slice(0, 2);
    let frame = false;
    for (let i = 2; i + 4 < bytes.length && bytes.charCodeAt(i) === 255;) {
      const marker = bytes.charCodeAt(i + 1);
      const word = offset => bytes.charCodeAt(offset) * 256 + bytes.charCodeAt(offset + 1);
      const size = word(i + 2);
      if (size < 2 || i + 2 + size > bytes.length) return '';
      if (marker === 192 || marker === 194) {
        const h = word(i + 5), w = word(i + 7);
        if (frame || size < 11 || !w || !h || Math.max(w, h) > 960) return '';
        frame = true;
      } else if (marker === 218) {
        return frame && size >= 6 ? prefix + btoa(result + bytes.slice(i)) : '';
      } else if (marker >= 225 && marker <= 239 || marker === 254) {
        i += size + 2;
        continue;
      } else if (![224, 219, 196, 221].includes(marker)) return '';
      result += bytes.slice(i, i + 2 + size);
      i += size + 2;
    }
  } catch {}
  return '';
}

async function makePhoto(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024)
    throw new Error('Choose a JPG, PNG or WebP up to 12 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    for (const edge of [960, 720, 560, 400, 300, 220]) {
      const ratio = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL('image/jpeg', .82);
      const clean = validVenuePhoto(photo);
      if (clean) return clean;
    }
    throw new Error('Please try a simpler photo or a smaller crop.');
  } finally { bitmap.close(); }
}

export function setupVenuePhoto(onChange) {
  const file = document.getElementById('venuePhotoFile');
  const thumb = document.getElementById('venuePhotoThumb');
  const remove = document.getElementById('venuePhotoRemove');
  const status = document.getElementById('venuePhotoStatus');
  const scene = document.querySelector('.venue-block .venue-scene');
  let photo = '', revision = 0;
  function restore(value) {
    revision++;
    photo = validVenuePhoto(value);
    file.value = '';
    file.disabled = false;
    thumb.hidden = remove.hidden = !photo;
    if (photo) thumb.src = photo;
    else thumb.removeAttribute('src');
    scene.classList.toggle('custom-venue', Boolean(photo));
    if (photo) scene.style.setProperty('background-image', 'url("' + photo + '")', 'important');
    else scene.style.removeProperty('background-image');
    status.textContent = photo ? 'Photo added. Check the crop in your preview.' : '';
  }
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected) return;
    const current = ++revision;
    file.disabled = true;
    status.textContent = 'Preparing your photo…';
    try {
      const result = await makePhoto(selected);
      if (revision !== current) return;
      restore(result);
    } catch (error) {
      if (revision !== current) return;
      file.disabled = false;
      file.value = '';
      status.textContent = error.name === 'Error' ? error.message : 'Could not read this photo. Try a different image.';
      return;
    }
    onChange();
  });
  remove.addEventListener('click', () => { restore(''); onChange(); file.focus(); });
  return { restore, get value() { return photo; } };
}
