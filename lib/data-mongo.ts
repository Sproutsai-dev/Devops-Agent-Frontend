import { MongoClient } from "mongodb";
import { currentEnv, getSecret } from "./secrets/vault";

type DataMongo = { client: MongoClient; env: string };

const gate = globalThis as unknown as { __opsDataMongo?: DataMongo };

function redact(text: string) {
  return text.replace(/mongodb(\+srv)?:\/\/\S+/gi, "mongodb://(redacted)");
}

/** The product database named in the Key Vault URI. Console rows use the same URI and the ops_agent database. */
export async function backendMongoStatus() {
  const env = currentEnv();
  const uri = await getSecret("MONGODB");
  if (!uri) return { connected: false, env, detail: `No Mongo secret in the ${env} Key Vault.`, database: "", collections: [] as string[] };
  try {
    if (!gate.__opsDataMongo || gate.__opsDataMongo.env !== env) {
      const client = new MongoClient(uri, { serverSelectionTimeoutMS: 4000, connectTimeoutMS: 4000 });
      await client.connect();
      gate.__opsDataMongo = { client, env };
    }
    const db = gate.__opsDataMongo.client.db();
    const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name).slice(0, 40);
    return { connected: true, env, detail: "Connected with the Key Vault secret.", database: db.databaseName, collections };
  } catch (err) {
    return {
      connected: false,
      env,
      detail: redact(err instanceof Error ? err.message : "Mongo did not connect."),
      database: "",
      collections: [] as string[],
    };
  }
}
