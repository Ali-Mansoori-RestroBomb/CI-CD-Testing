// Every I/O edge of menu extraction goes through this object so tests can
// replace it (ESM exports cannot be stubbed; object properties can).
import { brain } from '../brainClient.js';
import { putPublicObject, deletePublicObject } from '../storage.service.js';

export const deps = {
  extract: (body) => brain.extractMenu(body),
  putObject: (args) => putPublicObject(args),
  deleteObject: (key) => deletePublicObject(key),
  fetchBytes: async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
};
