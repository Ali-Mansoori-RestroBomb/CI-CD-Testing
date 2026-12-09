import { describe, it, expect, vi } from 'vitest';

/**
 * task-7 review, Critical 1. `ops.test.js`'s "uploadOpsPhoto POSTs multipart
 * FormData with an explicit content-type" only proves ops.js PASSES a header
 * override to a `vi.fn()` stand-in for `axios.post` — a mocked `axios.post`
 * never runs axios's own `transformRequest`, so it cannot see the actual
 * bug: axiosInstance.js's instance carries a default `Content-Type:
 * application/json` header (axiosInstance.js:13), and axios's own
 * `defaults.transformRequest` (checked against the installed 1.13.5 —
 * node_modules/axios/lib/defaults/index.js) does
 *   `isFormData ? (hasJSONContentType ? JSON.stringify(formDataToJSON(data)) : data)`
 * — under a JSON content type, a FormData body is silently turned into a
 * JSON string of its own (empty) enumerable properties, and the actual file
 * bytes never leave the browser. multer then sees no file at all and 400s
 * "No file uploaded".
 *
 * This file builds a REAL axios instance — via `vi.importActual`, so the
 * genuine unmocked `axios` package is used rather than any mock — so
 * `transformRequest` genuinely runs. Only the transport (`adapter`) is
 * swapped for a capturing stub: axios's `dispatchRequest.js` runs
 * `config.data = transformData.call(...)` BEFORE calling the adapter, so the
 * adapter sees the exact post-transform payload that would go over the
 * wire. No real network call happens, and none of axiosInstance.js's own
 * auth-store/connection-store interceptors need to be primed — this bug
 * does not live there, and a separate file (rather than a second describe
 * block bolted onto ops.test.js) sidesteps having two different mocks for
 * the same `../axiosInstance.js` path racing inside one module.
 */
let capturedConfig;

vi.mock('../axiosInstance.js', async () => {
  const { default: axios } = await vi.importActual('axios');
  const instance = axios.create({
    baseURL: 'http://test.local/api/v1',
    headers: { 'Content-Type': 'application/json' },
    adapter: (config) => {
      capturedConfig = config;
      return Promise.resolve({
        data: { url: 'https://cdn.example/opening.jpg' },
        status: 201,
        statusText: 'Created',
        headers: {},
        config,
      });
    },
  });
  return { default: instance };
});

import { uploadOpsPhoto } from '../ops.js';

describe('uploadOpsPhoto against real axios (task-7 review, Critical 1)', () => {
  it('does not let the instance default JSON content-type swallow the FormData body', async () => {
    const file = new File(['binary-image-bytes'], 'opening.jpg', { type: 'image/jpeg' });
    await uploadOpsPhoto('r1', file);

    // The bug, reproduced: without ops.js's explicit multipart header
    // override, this would be a JSON string like '{"file":{}}', not a
    // FormData carrying the actual file.
    expect(capturedConfig.data).toBeInstanceOf(FormData);
    expect(capturedConfig.data.get('file')).toBe(file);
  });
});
