// Collects what the packaged app runs into dist/program, laid out like the repository so the server finds its files.
// Only program files are listed here: data/, .env and anything else private can never be picked up.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const desktop = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(desktop);
const program = path.join(desktop, 'dist', 'program');

fs.rmSync(program, { recursive: true, force: true });

await build({
  entryPoints: [path.join(repo, 'server.ts')],
  outfile: path.join(program, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // PDF.js loads its worker from a file next to it.
  external: ['pdfjs-dist'],
  // The CommonJS dependencies in the bundle still call require() for Node's own modules.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  legalComments: 'linked',
});

const copy = (from, filter) => fs.cpSync(path.join(repo, from), path.join(program, from), { recursive: true, filter });
copy('aita/web');
copy('node_modules/katex/dist');
copy('node_modules/katex/LICENSE');
const pdfjs = path.join(repo, 'node_modules', 'pdfjs-dist');
const unused = new Set(['types', 'image_decoders', 'node_modules']);
copy('node_modules/pdfjs-dist', (source) => !source.endsWith('.map') && !unused.has(path.relative(pdfjs, source).split(path.sep)[0]));
console.log(`Staged ${program}`);
