import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({ default: { post: vi.fn() } }));
vi.mock('../../utils/compressImage.js', () => ({ compressImage: vi.fn() }));
import axios from '../axiosInstance.js';
import { compressImage } from '../../utils/compressImage.js';
import { uploadImage, MAX_IMAGE_BYTES, MAX_SEND_BYTES, IMAGE_SHRINK_STEPS } from '../uploadImage.js';

const MB = 1024 * 1024;
const fileOf = (size, type = 'image/jpeg', name = 'dish.jpg') => new File([new Uint8Array(size)], name, { type });
const httpError = (status, data) => Object.assign(new Error('http'), { response: { status, data } });

beforeEach(() => {
  axios.post.mockReset();
  compressImage.mockReset();
  compressImage.mockImplementation(async (f) => f);
  axios.post.mockResolvedValue({ data: { url: 'https://cdn/x.jpg' } });
});

describe('uploadImage: what it refuses before sending', () => {
  it('a file over 5 MB, naming its size and the limit', async () => {
    await expect(uploadImage(fileOf(MAX_IMAGE_BYTES + MB))).rejects.toThrow('This photo is 6.0 MB. The limit is 5 MB');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('a file that is not an image, naming the file', async () => {
    await expect(uploadImage(fileOf(1000, 'application/pdf', 'menu.pdf'))).rejects.toThrow('"menu.pdf" is not an image');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('an empty file', async () => {
    await expect(uploadImage(fileOf(0))).rejects.toThrow('This file is empty');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('accepts exactly 5 MB', async () => {
    compressImage.mockResolvedValue(fileOf(300 * 1024));
    await expect(uploadImage(fileOf(MAX_IMAGE_BYTES))).resolves.toBe('https://cdn/x.jpg');
  });
});

describe('uploadImage: shrinking to fit the server limit', () => {
  it('a 5 MB photo is shrunk, and only the shrunk photo is sent', async () => {
    compressImage.mockResolvedValue(fileOf(300 * 1024));
    await uploadImage(fileOf(5 * MB));
    const [url, body] = axios.post.mock.calls[0];
    expect(url).toBe('/public/upload-photo');
    expect(body.image.startsWith('data:image/jpeg;base64,')).toBe(true);
    // 300 KB of bytes is 400 KB of base64, not the ~6.7 MB of the original.
    expect(body.image.length).toBeLessThan(450 * 1024);
  });

  it('steps down until it fits, then stops', async () => {
    compressImage
      .mockResolvedValueOnce(fileOf(MAX_SEND_BYTES + 1))
      .mockResolvedValueOnce(fileOf(MAX_SEND_BYTES));
    await uploadImage(fileOf(4 * MB));
    expect(compressImage).toHaveBeenCalledTimes(2);
    expect(compressImage.mock.calls[0][1]).toEqual(IMAGE_SHRINK_STEPS[0]);
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('what is sent always fits under the server limit once base64 grows it', () => {
    expect(Math.ceil(MAX_SEND_BYTES / 3) * 4).toBeLessThan(1024 * 1024 - 100);
  });

  it('a photo the browser cannot shrink is refused with the reason, not sent to fail', async () => {
    await expect(uploadImage(fileOf(3 * MB, 'image/heic', 'IMG_1.HEIC'))).rejects.toThrow('could not shrink this HEIC photo');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('a large GIF is refused with its own reason', async () => {
    await expect(uploadImage(fileOf(3 * MB, 'image/gif', 'a.gif'))).rejects.toThrow('GIF');
    expect(axios.post).not.toHaveBeenCalled();
  });
});

describe('uploadImage: why a send failed', () => {
  const failingWith = async (err) => {
    axios.post.mockRejectedValue(err);
    return uploadImage(fileOf(1000)).then(() => { throw new Error('expected a failure'); }, (e) => e.message);
  };

  it('413 says too large, not "try again"', async () => {
    expect(await failingWith(httpError(413, '<html>413</html>'))).toMatch(/too large for the server/);
  });
  it("the server's own reason wins on a 400", async () => {
    expect(await failingWith(httpError(400, { error: 'The image is empty or corrupt.' }))).toBe('The image is empty or corrupt.');
  });
  it('429 asks them to wait', async () => {
    expect(await failingWith(httpError(429, { error: 'Too many requests' }))).toMatch(/Too many uploads/);
  });
  it('a server failure says it was not their photo', async () => {
    expect(await failingWith(httpError(502, '<html/>'))).toMatch(/server could not save/i);
  });
  it('a timeout says the connection was slow', async () => {
    expect(await failingWith(Object.assign(new Error('t'), { code: 'ECONNABORTED' }))).toMatch(/took too long/);
  });
  it('no response says the server was not reached', async () => {
    expect(await failingWith(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))).toMatch(/could not reach the server/i);
  });
  it('offline says offline', async () => {
    expect(await failingWith(Object.assign(new Error('offline'), { code: 'ERR_OFFLINE' }))).toMatch(/offline/i);
  });
  it('a 200 with no url is a failure, not a blank image', async () => {
    axios.post.mockResolvedValue({ data: {} });
    await expect(uploadImage(fileOf(1000))).rejects.toThrow(/server could not save/i);
  });
});
