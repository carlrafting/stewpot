import type { Document } from "./data.ts";
import { documentPath } from "./data.ts";

async function findPathConflict(
  kv: Deno.Kv,
  path: string,
  excludedId?: string,
): Promise<Document | null> {
  const normalizedPath = path.toLocaleLowerCase("en-US");
  for await (const entry of kv.list<Document>({ prefix: ["documents"] })) {
    const document = entry.value;
    if (document.id === excludedId) continue;
    if (documentPath(document).toLocaleLowerCase("en-US") === normalizedPath) {
      return document;
    }
  }
  return null;
}

export async function createDocument(
  kv: Deno.Kv,
  document: Document,
): Promise<boolean> {
  const key = ["documents", document.id];
  const pathKey = [
    "documentPaths",
    documentPath(document).toLocaleLowerCase("en-US"),
  ];
  if (
    await findPathConflict(kv, documentPath(document)) ||
    (await kv.get<string>(pathKey)).value
  ) return false;

  const commit = await kv.atomic()
    .check({ key, versionstamp: null }, { key: pathKey, versionstamp: null })
    .set(key, document)
    .set(pathKey, document.id)
    .commit();
  return commit.ok;
}

export type UpdateDocumentResult = "saved" | "conflict" | "changed";

export async function updateDocument(
  kv: Deno.Kv,
  entry: Deno.KvEntry<Document>,
  document: Document,
): Promise<UpdateDocumentResult> {
  const id = entry.value.id;
  const previousPath = documentPath(entry.value);
  const nextPath = documentPath(document);
  if (await findPathConflict(kv, nextPath, id)) return "conflict";

  const key = entry.key;
  const pathKey = ["documentPaths", nextPath.toLocaleLowerCase("en-US")];
  const pathEntry = await kv.get<string>(pathKey);
  if (pathEntry.value && pathEntry.value !== id) return "conflict";

  let operation = kv.atomic().check(entry);
  if (pathEntry.value) {
    operation = operation.check(pathEntry);
  } else {
    operation = operation.check({ key: pathKey, versionstamp: null })
      .set(pathKey, id);
  }

  const previousPathKey = [
    "documentPaths",
    previousPath.toLocaleLowerCase("en-US"),
  ];
  if (previousPathKey[1] !== pathKey[1]) {
    const previousPathEntry = await kv.get<string>(previousPathKey);
    if (previousPathEntry.value === id) {
      operation = operation.check(previousPathEntry).delete(previousPathKey);
    }
  }

  const commit = await operation.set(key, document).commit();
  return commit.ok ? "saved" : "changed";
}
