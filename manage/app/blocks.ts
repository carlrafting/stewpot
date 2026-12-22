import {
  type Block,
  type BlockContent,
  type BlockType,
  defaultContent,
} from "./data.ts";

export function sortBlocks(blocks: Block[]): Block[] {
  return blocks.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function normalizeBlockOrder(blocks: Block[]): Block[] {
  return blocks.map((block, order) => ({ ...block, order }));
}

export async function listBlocks(kv: Deno.Kv, documentId: string) {
  const blocks: Block[] = [];
  for await (
    const entry of kv.list<Block>({
      prefix: ["blocks", documentId],
    })
  ) {
    blocks.push(entry.value);
  }
  return sortBlocks(blocks);
}

export async function addBlock(
  kv: Deno.Kv,
  documentId: string,
  type: BlockType,
): Promise<boolean> {
  const existing = await listBlocks(kv, documentId);
  const order = existing.reduce(
    (maximum, block) => Math.max(maximum, block.order),
    -1,
  ) + 1;
  const content = defaultContent(type);
  const base = { id: crypto.randomUUID(), order };
  let block: Block;
  switch (content.type) {
    case "heading":
      block = { ...base, type: content.type, content };
      break;
    case "markdown":
      block = { ...base, type: content.type, content };
      break;
    case "text":
      block = { ...base, type: content.type, content };
      break;
    case "media":
      block = { ...base, type: content.type, content };
      break;
    case "file":
      block = { ...base, type: content.type, content };
      break;
    case "code":
      block = { ...base, type: content.type, content };
      break;
  }
  const result = await kv.set(["blocks", documentId, block.id], block);
  return result.ok;
}

export async function updateBlock(
  kv: Deno.Kv,
  entry: Deno.KvEntry<Block>,
  content: BlockContent,
): Promise<boolean> {
  const result = await kv.atomic().check(entry).set(entry.key, {
    ...entry.value,
    content,
  }).commit();
  return result.ok;
}

export async function deleteBlock(
  kv: Deno.Kv,
  entry: Deno.KvEntry<Block>,
): Promise<boolean> {
  const result = await kv.atomic().check(entry).delete(entry.key).commit();
  return result.ok;
}

export async function saveBlockOrder(
  kv: Deno.Kv,
  entries: Deno.KvEntry<Block>[],
  blocks: Block[],
): Promise<boolean> {
  const entriesById = new Map(
    entries.map((entry) => [entry.value.id, entry]),
  );
  const operation = kv.atomic().check(...entries);
  for (const block of blocks) {
    const entry = entriesById.get(block.id);
    if (!entry) throw new Error("Block disappeared while ordering.");
    operation.set(entry.key, block);
  }
  const result = await operation.commit();
  return result.ok;
}
