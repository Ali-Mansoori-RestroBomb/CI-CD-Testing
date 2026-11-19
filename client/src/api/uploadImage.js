import axios from './axiosInstance.js';
import { compressImage } from '../utils/compressImage.js';

/**
 * The one way the dashboard uploads a picture (dish, offer, kiosk background):
 * check it, shrink it to fit, send it, and turn any failure into a sentence that
 * says why. Every failure rejects with an Error whose message is safe to show.
 */

/** Largest photo a person may pick. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Prod nginx refuses bodies over ~1 MB (see utils/compressImage.js) and base64 adds
// a third, so a file must be under ~786 KB by the time it is sent.
export const MAX_SEND_BYTES = 750 * 1024;

/** Sharpest first; steps down only as far as needed to fit MAX_SEND_BYTES. */
export const IMAGE_SHRINK_STEPS = [
  { maxSide: 1600, quality: 0.8 },
  { maxSide: 1600, quality: 0.7 },
  { maxSide: 1280, quality: 0.7 },
  { maxSide: 1024, quality: 0.65 },
  { maxSide: 800, quality: 0.6 },
];

const UPLOAD_TIMEOUT_MS = 60000;
const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);

function checkPicked(file) {
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error(`"${file.name}" is not an image. Please choose a JPG, PNG or WEBP photo.`);
  }
  if (!file.size) throw new Error('This file is empty. Please choose a different photo.');
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`This photo is ${mb(file.size)} MB. The limit is 5 MB. Please choose a smaller photo.`);
  }
}

async function shrinkToFit(file) {
  let out = file;
  for (const step of IMAGE_SHRINK_STEPS) {
    out = await compressImage(file, step);
    if (out.size <= MAX_SEND_BYTES) return out;
  }
  // compressImage hands back the original when the browser cannot decode the format.
  if (/gif/i.test(file.type)) {
    throw new Error(`This GIF is ${mb(file.size)} MB and GIFs cannot be shrunk. Please use a JPG or PNG photo, or a GIF under 750 KB.`);
  }
  if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || '')) {
    throw new Error('This browser could not shrink this HEIC photo. Please save it as a JPG and upload that.');
  }
  throw new Error(`This browser could not shrink this ${mb(file.size)} MB photo enough to upload. Please save it as a JPG and try again.`);
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read that file. It may be damaged. Please try a different photo.'));
    reader.readAsDataURL(file);
  });
}

function sendFailureMessage(err) {
  const status = err?.response?.status;
  if (status === 413) return 'This photo is too large for the server, even after shrinking. Please choose a smaller photo.';
  if (status === 429) return 'Too many uploads right now. Please wait a minute and try again.';
  if (status >= 500) return 'The server could not save the photo. This is not a problem with your photo. Please try again in a minute.';
  if (status) return err.response.data?.error || 'The server refused this photo. Please try a different one.';
  if (err?.code === 'ERR_OFFLINE') return 'You are offline. Photos can only be uploaded when you are online.';
  if (err?.code === 'ECONNABORTED') return 'The upload took too long. Please check your internet and try again.';
  return 'Could not reach the server. Please check your internet and try again.';
}

/** Upload a picked file. Resolves to the hosted URL. */
export async function uploadImage(file) {
  checkPicked(file);
  const dataUrl = await readAsDataUrl(await shrinkToFit(file));
  let data;
  try {
    ({ data } = await axios.post('/public/upload-photo', { image: dataUrl }, { timeout: UPLOAD_TIMEOUT_MS }));
  } catch (err) {
    throw new Error(sendFailureMessage(err));
  }
  if (!data?.url) throw new Error('The server could not save the photo. Please try again in a minute.');
  return data.url;
}
