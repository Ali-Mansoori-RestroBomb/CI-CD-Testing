// Baileys 7.x uses NAMED ESM exports.
import { initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';

// Round-trip through BufferJSON so Baileys' Buffers/Uint8Arrays survive Mongo.
const enc = (v) => JSON.parse(JSON.stringify(v, BufferJSON.replacer));
const dec = (v) => JSON.parse(JSON.stringify(v ?? {}), BufferJSON.reviver);

export async function useMongoAuthState(instanceKey) {
  const doc = await WhatsappAuthState.findOne({ instanceKey });
  const creds = doc?.creds ? dec(doc.creds) : initAuthCreds();
  const keysRoot = doc?.keys ? dec(doc.keys) : {};

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const out = {};
        const bucket = keysRoot[type] || {};
        for (const id of ids) if (bucket[id] !== undefined) out[id] = bucket[id];
        return out;
      },
      set: async (data) => {
        for (const type of Object.keys(data)) {
          keysRoot[type] = keysRoot[type] || {};
          for (const id of Object.keys(data[type])) {
            const val = data[type][id];
            if (val === null || val === undefined) delete keysRoot[type][id];
            else keysRoot[type][id] = val;
          }
        }
        await WhatsappAuthState.updateOne(
          { instanceKey },
          { $set: { keys: enc(keysRoot) } },
          { upsert: true }
        );
      },
    },
  };

  const saveCreds = async () => {
    await WhatsappAuthState.updateOne(
      { instanceKey },
      { $set: { creds: enc(state.creds), keys: enc(keysRoot) } },
      { upsert: true }
    );
  };

  return { state, saveCreds };
}

export async function clearMongoAuthState(instanceKey) {
  await WhatsappAuthState.deleteOne({ instanceKey });
}
