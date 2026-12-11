// Baileys 7.x uses NAMED ESM exports.
import { initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';
import WhatsappAuthKey from '../../models/WhatsappAuthKey.js';

// Round-trip through BufferJSON so Baileys' Buffers/Uint8Arrays survive Mongo.
const enc = (v) => JSON.parse(JSON.stringify(v, BufferJSON.replacer));
const dec = (v) => JSON.parse(JSON.stringify(v ?? {}), BufferJSON.reviver);

/**
 * Which instances keep each key in its own row (WHATSAPP_AUTH_KEY_ROWS: `all`, or a
 * comma list of instance keys). Off, keys live on WhatsappAuthState.keys and every
 * change rewrites that whole record, up to 7.7 MB: see models/WhatsappAuthKey.js.
 */
function usesKeyRows(instanceKey) {
  const list = (process.env.WHATSAPP_AUTH_KEY_ROWS || '').split(',').map((k) => k.trim()).filter(Boolean);
  return list.includes('all') || list.includes(instanceKey);
}

/** Row writes go straight to the driver so Mongoose cannot reshape a stored key. */
async function writeKeyRows(ops) {
  if (ops.length) await WhatsappAuthKey.collection.bulkWrite(ops, { ordered: false });
}

async function readKeyRows(instanceKey) {
  const rows = await WhatsappAuthKey.find({ instanceKey }).select('type id value').lean();
  const root = {};
  for (const r of rows) (root[r.type] ||= {})[r.id] = r.value;
  return root;
}

/**
 * Copy the record's keys into rows, then mark it moved. Nothing is marked until every
 * row is written, so a move that dies halfway is redone from the start on the next
 * link. The record's own `keys` stays as a backup and is no longer written.
 */
async function moveKeysToRows(instanceKey, doc) {
  await WhatsappAuthKey.deleteMany({ instanceKey });
  const ops = [];
  for (const [type, bucket] of Object.entries(doc?.keys || {})) {
    for (const [id, value] of Object.entries(bucket || {})) {
      ops.push({ insertOne: { document: { instanceKey, type, id, value } } });
    }
  }
  await writeKeyRows(ops);
  await WhatsappAuthState.updateOne({ instanceKey }, { $set: { keysMovedAt: new Date() } }, { upsert: true });
}

/** The way back when an instance leaves the list: its newest keys return to the record. */
async function moveKeysBack(instanceKey) {
  const keys = await readKeyRows(instanceKey);
  await WhatsappAuthState.updateOne({ instanceKey }, { $set: { keys }, $unset: { keysMovedAt: 1 } });
  await WhatsappAuthKey.deleteMany({ instanceKey });
  return keys;
}

export async function useMongoAuthState(instanceKey) {
  const doc = await WhatsappAuthState.findOne({ instanceKey });
  const rowMode = usesKeyRows(instanceKey);
  let storedKeys = doc?.keys;
  if (rowMode) {
    if (!doc?.keysMovedAt) await moveKeysToRows(instanceKey, doc);
    storedKeys = await readKeyRows(instanceKey);
  } else if (doc?.keysMovedAt) {
    storedKeys = await moveKeysBack(instanceKey);
  }
  const creds = doc?.creds ? dec(doc.creds) : initAuthCreds();
  const keysRoot = storedKeys ? dec(storedKeys) : {};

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
        const ops = [];
        for (const type of Object.keys(data)) {
          keysRoot[type] = keysRoot[type] || {};
          for (const id of Object.keys(data[type])) {
            const val = data[type][id];
            const filter = { instanceKey, type, id: String(id) };
            if (val === null || val === undefined) {
              delete keysRoot[type][id];
              ops.push({ deleteOne: { filter } });
            } else {
              keysRoot[type][id] = val;
              ops.push({ updateOne: { filter, update: { $set: { value: enc(val) } }, upsert: true } });
            }
          }
        }
        if (rowMode) {
          await writeKeyRows(ops);
          return;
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
      { $set: rowMode ? { creds: enc(state.creds) } : { creds: enc(state.creds), keys: enc(keysRoot) } },
      { upsert: true }
    );
  };

  return { state, saveCreds };
}

export async function clearMongoAuthState(instanceKey) {
  await WhatsappAuthState.deleteOne({ instanceKey });
  await WhatsappAuthKey.deleteMany({ instanceKey });
}
