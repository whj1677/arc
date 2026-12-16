import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { build as vite } from 'vite';
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import grammars from '../src/main/tree-sitter-grammars.json' with { type: 'json' };
await vite({ base: './', build: { outDir: 'dist/ui', emptyOutDir: true }, esbuild: { jsx: 'automatic' } });
// The CLI inherits stdio and does not need a Node-to-esbuild service pipe.
const cli = fileURLToPath(import.meta.resolve('esbuild/bin/esbuild'));
function bundle(entries, ...options) {
  const args = [...entries.map(name => `src/main/${name}.ts`), '--outdir=dist', '--out-extension:.js=.cjs',
    '--bundle', '--platform=node', '--format=cjs', '--external:electron', '--external:node:sqlite', ...options];
  if (process.platform === 'win32') execFileSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
  else execFileSync(cli, args, { stdio: 'inherit' });
}
bundle(['main'], '--sourcemap');
bundle(['preload', 'context-server', 'arc-mcp']);

const wasmDir = 'dist/tree-sitter';
await mkdir(wasmDir, { recursive: true });
await copyFile('node_modules/web-tree-sitter/tree-sitter.wasm', wasmDir + '/tree-sitter.wasm');
await Promise.all(Object.values(grammars).map(source =>
  copyFile(`node_modules/${source}`, `${wasmDir}/${basename(source)}`)
));

const fixtureRoot = 'examples/source-fixture';
const fixtureHashes = new Map();
for (const entry of await readdir(fixtureRoot, { recursive: true, withFileTypes: true })) {
  if (entry.isDirectory()) continue;
  const file = join(entry.parentPath, entry.name);
  if (!entry.isFile()) throw new Error(`Build guard: ${file} must be a regular demo fixture file`);
  const bytes = await readFile(file);
  if (bytes.includes(0x0d)) throw new Error(`Build guard: ${file} contains CR bytes; demo fixtures require LF`);
  fixtureHashes.set(relative(fixtureRoot, file).split(sep).join('/'), createHash('sha256').update(bytes).digest('hex'));
}

for (const file of ['examples/demo-overview.json', 'examples/analysis-result.json']) {
  const { evidence } = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(evidence)) throw new Error(`Build guard: ${file} must contain an evidence array`);
  for (const entry of evidence) {
    const hash = fixtureHashes.get(entry?.path);
    if (!hash) throw new Error(`Build guard: ${file} evidence ${entry?.evidence_id} references unknown demo fixture ${entry?.path}`);
    if (hash !== entry.content_sha256) {
      throw new Error(`Build guard: ${file} evidence ${entry.evidence_id} has a SHA-256 mismatch for ${entry.path}`);
    }
  }
}

for (const file of ['dist/context-server.cjs', 'dist/arc-mcp.cjs']) {
  if ((await readFile(file)).includes('node:sqlite')) throw new Error(`Build guard: ${file} contains node:sqlite`);
}
console.log('Build guards passed: LF demo fixtures, demo evidence SHA-256, and SQLite-free MCP bundles.');
