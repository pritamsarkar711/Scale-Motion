import { Zip, ZipPassThrough } from 'fflate';

export interface ZipEntry {
  name: string;
  blob: Blob;
}

/**
 * Streaming ZIP builder. Images are already compressed, so entries are stored
 * without recompression; the browser never needs to hold a second full copy of
 * every file. Yielding between entries keeps the UI responsive on large sets.
 */
export async function zipBlobs(entries: ZipEntry[]): Promise<Blob> {
  if (!entries.length) throw new Error('There are no finished files to pack.');
  const chunks: Uint8Array[] = [];
  let failure: Error | null = null;
  const state: { archive: Zip | null } = { archive: null };
  const finished = new Promise<void>((resolve) => {
    state.archive = new Zip((error, chunk, final) => {
      if (error) failure = error;
      if (chunk) chunks.push(chunk);
      if (final) resolve();
    });
  });
  const used = new Set<string>();
  for (const entry of entries) {
    if (!state.archive) throw new Error('The ZIP writer could not start.');
    const dot = entry.name.lastIndexOf('.');
    const base = dot > 0 ? entry.name.slice(0, dot) : entry.name;
    const extension = dot > 0 ? entry.name.slice(dot) : '';
    let name = entry.name;
    let count = 2;
    while (used.has(name.toLowerCase())) {
      name = `${base}-${count}${extension}`;
      count++;
    }
    used.add(name.toLowerCase());
    const writer = new ZipPassThrough(name);
    state.archive.add(writer);
    writer.push(new Uint8Array(await entry.blob.arrayBuffer()), true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (!state.archive) throw new Error('The ZIP writer could not start.');
  state.archive.end();
  await finished;
  if (failure) throw failure;
  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}
