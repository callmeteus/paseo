import { createReadStream, createWriteStream } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { constants as zlibConstants, createBrotliCompress, createGzip } from "node:zlib";

// The daemon's web UI server (packages/server/src/server/web-ui.ts) answers a request for one of
// these files with its `.br` or `.gz` sidecar when the browser accepts it. It never compresses on
// the fly, so a build that skips this step sends every asset raw.
const COMPRESS_EXTENSIONS = new Set([".html", ".js", ".css", ".json", ".svg", ".map"]);

async function compressFile(filePath, brotliQuality) {
  await Promise.all([
    pipeline(
      createReadStream(filePath),
      createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: brotliQuality } }),
      createWriteStream(`${filePath}.br`),
    ),
    pipeline(createReadStream(filePath), createGzip(), createWriteStream(`${filePath}.gz`)),
  ]);
}

/**
 * Writes a `.br` and a `.gz` next to every compressible file under `dir`, overwriting older ones,
 * so a rebuilt file never keeps a stale sidecar.
 *
 * @param {string} dir
 * @param {{ brotliQuality?: number }} [options] Defaults to the maximum quality.
 */
export async function precompressAssets(dir, options = {}) {
  const brotliQuality = options.brotliQuality ?? zlibConstants.BROTLI_MAX_QUALITY;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await precompressAssets(entryPath, options);
    } else if (entry.isFile() && COMPRESS_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      await compressFile(entryPath, brotliQuality);
    }
  }
}
