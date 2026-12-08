import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationCreds,
  type SignalDataSet,
  type SignalDataTypeMap,
  type SignalKeyStore,
} from "baileys";
import { db } from "./db.js";

// Guarda o login do WhatsApp de cada loja na tabela whatsapp_auth (só o servidor acessa).
// Assim o servidor pode reiniciar ou mudar de máquina sem pedir QR Code de novo.

const CREDS = "creds";
const CHUNK = 100;

const toJson = (value: unknown) => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
const fromJson = <T>(value: unknown): T => JSON.parse(JSON.stringify(value), BufferJSON.reviver) as T;

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function useDatabaseAuthState(storeId: string) {
  // Escritas em fila: a ordem importa para as chaves de criptografia.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  async function readMany(keys: string[]): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    for (const part of chunks(keys, CHUNK)) {
      const { data, error } = await db.from("whatsapp_auth").select("key, value").eq("store_id", storeId).in("key", part);
      if (error) throw error;
      for (const row of data ?? []) out.set(row.key as string, row.value);
    }
    return out;
  }

  async function writeMany(rows: { key: string; value: unknown }[]) {
    for (const part of chunks(rows, CHUNK)) {
      const { error } = await db
        .from("whatsapp_auth")
        .upsert(part.map((r) => ({ store_id: storeId, key: r.key, value: toJson(r.value) })), { onConflict: "store_id,key" });
      if (error) throw error;
    }
  }

  async function deleteMany(keys: string[]) {
    for (const part of chunks(keys, CHUNK)) {
      const { error } = await db.from("whatsapp_auth").delete().eq("store_id", storeId).in("key", part);
      if (error) throw error;
    }
  }

  const saved = (await readMany([CREDS])).get(CREDS);
  const creds: AuthenticationCreds = saved ? fromJson<AuthenticationCreds>(saved) : initAuthCreds();

  const keys: SignalKeyStore = {
    async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
      const rows = await readMany(ids.map((id) => `${type}-${id}`));
      const data: { [id: string]: SignalDataTypeMap[T] } = {};
      for (const id of ids) {
        const raw = rows.get(`${type}-${id}`);
        if (raw === undefined || raw === null) continue;
        let value = fromJson<SignalDataTypeMap[T]>(raw);
        if (type === "app-state-sync-key") {
          value = proto.Message.AppStateSyncKeyData.fromObject(value as object) as unknown as SignalDataTypeMap[T];
        }
        data[id] = value;
      }
      return data;
    },
    async set(data: SignalDataSet) {
      const writes: { key: string; value: unknown }[] = [];
      const deletes: string[] = [];
      for (const type of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
        const entries = data[type];
        if (!entries) continue;
        for (const [id, value] of Object.entries(entries)) {
          if (value) writes.push({ key: `${type}-${id}`, value });
          else deletes.push(`${type}-${id}`);
        }
      }
      await enqueue(async () => {
        await writeMany(writes);
        await deleteMany(deletes);
      });
    },
    async clear() {
      await enqueue(async () => {
        const { error } = await db.from("whatsapp_auth").delete().eq("store_id", storeId).neq("key", CREDS);
        if (error) throw error;
      });
    },
  };

  return {
    state: { creds, keys },
    saveCreds: () => enqueue(() => writeMany([{ key: CREDS, value: creds }])),
    // Apaga tudo (quando o dono desconecta ou tira o aparelho pelo celular).
    removeAll: () =>
      enqueue(async () => {
        const { error } = await db.from("whatsapp_auth").delete().eq("store_id", storeId);
        if (error) throw error;
      }),
    flush: () => queue,
  };
}
