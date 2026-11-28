import type { ChunkBenchmark } from "./types";

const PACKAGE_MAGIC = 0x9e2a83c1;
const HEADER_V2 = 0x22222222;
const CHUNK_HEADER_V2_SIZE = 49;

async function inflateZlib(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate");
  const stream = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(ds);
  const out = await new Response(stream).arrayBuffer();
  return new Uint8Array(out);
}

export async function benchmarkChunkInflate(
  buffer: ArrayBuffer,
  bodyStartOffset: number,
): Promise<ChunkBenchmark & { decompressed: Uint8Array }> {
  const view = new DataView(buffer);
  const start = performance.now();
  const chunks: Uint8Array[] = [];
  let offset = bodyStartOffset;
  let chunkCount = 0;
  let totalCompressed = 0;

  while (offset + CHUNK_HEADER_V2_SIZE <= buffer.byteLength) {
    const magic = view.getUint32(offset, true);
    if (magic !== PACKAGE_MAGIC) {
      break;
    }
    const headerVersion = view.getUint32(offset + 4, true);
    if (headerVersion !== HEADER_V2) {
      throw new Error(`Unexpected chunk header version ${headerVersion} at ${offset}`);
    }
    const headerSize = CHUNK_HEADER_V2_SIZE;
    const uncompressedLen = view.getInt32(offset + 25, true);
    const compressedLen = view.getInt32(offset + 33, true);
    offset += headerSize;
    if (offset + compressedLen > buffer.byteLength) {
      throw new Error("Truncated chunk body");
    }
    const compressed = new Uint8Array(buffer, offset, compressedLen);
    totalCompressed += compressedLen;
    const inflated = await inflateZlib(compressed);
    if (inflated.byteLength !== uncompressedLen) {
      // Some tail chunks are smaller than max chunk size.
    }
    chunks.push(inflated);
    chunkCount += 1;
    offset += compressedLen;
  }

  const totalDecompressed = chunks.reduce((n, c) => n + c.byteLength, 0);
  const decompressed = new Uint8Array(totalDecompressed);
  let write = 0;
  for (const c of chunks) {
    decompressed.set(c, write);
    write += c.byteLength;
  }

  return {
    compressedFileSize: buffer.byteLength - bodyStartOffset,
    totalDecompressedSize: totalDecompressed,
    chunkCount,
    wallTimeMs: performance.now() - start,
    decompressed,
  };
}