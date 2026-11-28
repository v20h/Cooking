import { escapeHTML } from './common.js';
import { safeAssetURL, storedImage } from './recipe-data.js';
import { backend, backendEnabled, query } from './recipe-store.js';

const bucket = 'recipe-media';
const signedURLs = new Map();
const expiry = 300;
const maxUpload = 2 * 1024 * 1024;

export function imageAttributes(value) {
  const safe = safeAssetURL(value, 'image');
  if (storedImage.test(safe)) return backendEnabled ? 'data-storage-image="' + escapeHTML(safe) + '"' : '';
  return safe ? 'src="' + escapeHTML(safe) + '"' : '';
}

async function signImages(values) {
  const unique = [...new Set(values)];
  const now = Date.now();
  const missing = unique.filter(value => (signedURLs.get(value)?.expires ?? 0) <= now);
  if (missing.length) {
    const client = await backend();
    const paths = missing.map(value => value.match(storedImage)[1]);
    const signed = await query(client.storage.from(bucket).createSignedUrls(paths, expiry));
    for (const item of signed || []) {
      if (!item.error && item.signedUrl) signedURLs.set(bucket + '/' + item.path, {
        url: item.signedUrl, expires: now + (expiry - 30) * 1000,
      });
    }
  }
  return values.map(value => (signedURLs.get(value)?.expires ?? 0) > now ? signedURLs.get(value).url : '');
}

export async function resolveImage(value) {
  const safe = safeAssetURL(value, 'image');
  if (!storedImage.test(safe)) return safe;
  if (!backendEnabled) return '';
  return (await signImages([safe]))[0];
}

export async function loadVisibleImages(root) {
  const images = [...root.querySelectorAll('img[data-storage-image]')];
  if (!images.length) return;
  try {
    const sources = await signImages(images.map(image => image.dataset.storageImage));
    images.forEach((image, index) => {
      if (image.isConnected && sources[index]) image.src = sources[index];
    });
  } catch {
    // Recipes can still be read if the image service is temporarily unavailable.
  }
}

async function decode(file) {
  try { return await createImageBitmap(file); } catch {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try { await image.decode(); return image; } finally { URL.revokeObjectURL(url); }
  }
}

export async function prepareImage(file) {
  if (file.size > 24 * 1024 * 1024) throw new Error('Das Originalbild darf höchstens 24 MB groß sein.');
  if (!/^image\/(?:jpeg|png|webp|avif|heic|heif)$/i.test(file.type)
    && !(file.type === '' && /\.(?:jpe?g|png|webp|avif|heic|heif)$/i.test(file.name))) {
    throw new Error('Wähle ein Foto im JPEG-, PNG-, WebP-, AVIF- oder HEIF-Format.');
  }
  let decoded;
  try { decoded = await decode(file); } catch {
    throw new Error('Dieses Foto lässt sich in deinem Browser nicht öffnen. Wähle eine JPEG- oder PNG-Datei.');
  }
  try {
    const width = decoded.width;
    const height = decoded.height;
    if (!(width > 0 && height > 0) || width * height > 70000000) {
      throw new Error('Das Foto ist zu groß. Wähle eine kleinere Version.');
    }
    const ratio = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Das Foto konnte nicht komprimiert werden.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(decoded, 0, 0, canvas.width, canvas.height);
    const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    for (const quality of [0.82, 0.68, 0.52]) {
      let blob = await encode('image/webp', quality);
      if (blob?.type !== 'image/webp') blob = await encode('image/jpeg', quality);
      if (blob && blob.size <= maxUpload) {
        const name = crypto.randomUUID() + (blob.type === 'image/webp' ? '.webp' : '.jpg');
        return { blob, path: bucket + '/' + name, uploaded: false };
      }
    }
    throw new Error('Das komprimierte Bild ist zu groß. Wähle ein kleineres Foto.');
  } finally {
    decoded.close?.();
  }
}

export async function uploadImage(image) {
  image.attempted = true;
  const client = await backend();
  const file = image.path.match(storedImage)[1];
  const storage = client.storage.from(bucket);
  const { error } = await storage.upload(file, image.blob, { upsert: false, contentType: image.blob.type, cacheControl: '300' });
  if (error && Number(error.statusCode || error.status) !== 409 && error.error !== 'Duplicate') throw error;
  // A retry after an interrupted response may find the same unique file already uploaded.
  image.uploaded = true;
  return image.path;
}

export async function discardImage(image) {
  if (!image?.attempted) return;
  try {
    const client = await backend();
    await query(client.storage.from(bucket).remove([image.path.match(storedImage)[1]]));
  } catch {
    // The setup guide describes a maintenance check for files left after a lost connection.
  }
}
