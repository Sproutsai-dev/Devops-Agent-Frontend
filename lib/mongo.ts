/**
 * App data store. The connection string comes from Key Vault (MONGODB).
 * Console collections stay in the ops_agent database on that cluster.
 * The database named in the URI is the product database and is not written here.
 * When the vault secret is missing, the same collections live in Postgres ops_docs.
 */
import { sql } from "./db";
import { getSecret } from "./secrets/vault";

export const COLLECTIONS = [
  "users",
  "projects",
  "chats",
  "messages",
  "approvals",
  "history",
  "reports",
  "questions",
  "responses",
  "emails",
  "integrations",
  "templates",
  "settings",
  "notifications",
] as const;

export type CollectionName = (typeof COLLECTIONS)[number];

type Doc = Record<string, unknown> & { id: string };

const g = globalThis as unknown as { __mongo?: { db: import("mongodb").Db } | null | "pending" };

async function mongoUri() {
  return (await getSecret("MONGODB"))?.trim() || "";
}

async function mongoDb() {
  const uri = await mongoUri();
  if (!uri) return null;
  if (g.__mongo && g.__mongo !== "pending") return g.__mongo.db;
  try {
    const { MongoClient } = await import("mongodb");
    // The vault host is remote. Keep the timeout short enough that a down cluster does not hang a page.
    const client = new MongoClient(uri, { maxPoolSize: 4, serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000 });
    await client.connect();
    const db = client.db(process.env.MONGO_DB || "ops_agent");
    g.__mongo = { db };
    return db;
  } catch {
    g.__mongo = null;
    return null;
  }
}

export async function docsUpsert(collection: CollectionName, id: string, doc: Record<string, unknown>) {
  const payload = { ...doc, id, updated_at: new Date().toISOString() };
  const db = await mongoDb();
  if (db) {
    await db.collection(collection).updateOne({ id }, { $set: payload }, { upsert: true });
    return;
  }
  await sql(
    `insert into ops_docs (collection, id, doc) values ($1,$2,$3::jsonb)
     on conflict (collection, id) do update set doc = excluded.doc, updated_at = now()`,
    [collection, id, JSON.stringify(payload)],
  ).catch(() => undefined);
}

export async function docsGet<T extends Doc>(collection: CollectionName, id: string): Promise<T | null> {
  const db = await mongoDb();
  if (db) {
    const row = await db.collection(collection).findOne({ id });
    return row ? ({ ...row, id } as unknown as T) : null;
  }
  const rows = await sql<{ doc: unknown }>("select doc from ops_docs where collection=$1 and id=$2", [collection, id]).catch(
    () => [],
  );
  if (!rows[0]) return null;
  const doc = typeof rows[0].doc === "string" ? JSON.parse(rows[0].doc) : rows[0].doc;
  return doc as T;
}

export async function docsList<T extends Doc>(collection: CollectionName): Promise<T[]> {
  const db = await mongoDb();
  if (db) {
    const rows = await db.collection(collection).find({}).sort({ updated_at: -1 }).toArray();
    return rows.map((r) => ({ ...r, id: String(r.id) }) as unknown as T);
  }
  const rows = await sql<{ doc: unknown }>("select doc from ops_docs where collection=$1 order by updated_at desc", [
    collection,
  ]).catch(() => []);
  return rows.map((r) => (typeof r.doc === "string" ? JSON.parse(r.doc) : r.doc) as T);
}

export async function docsRemove(collection: CollectionName, id: string) {
  const db = await mongoDb();
  if (db) {
    await db.collection(collection).deleteOne({ id });
    return;
  }
  await sql("delete from ops_docs where collection=$1 and id=$2", [collection, id]).catch(() => undefined);
}

export async function mongoConfigured() {
  return Boolean(await mongoUri());
}

/** Ping Mongo once per process. False when the Key Vault secret is empty or the server is down. */
export async function mongoReady() {
  const db = await mongoDb();
  if (!db) return false;
  try {
    await db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
