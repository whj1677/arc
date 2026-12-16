import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import { build as vite } from 'vite';
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import schema from '../contracts/analysis-result.schema.json' with { type: 'json' };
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

const ajv = new Ajv2020({ strict: false });
const validate = ajv.compile(schema);
async function checkDemo(root, results) {
  const sources = new Map();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const file = join(entry.parentPath, entry.name);
    if (!entry.isFile()) throw new Error(`Build guard: ${file} must be a regular demo fixture file`);
    const bytes = await readFile(file);
    if (bytes.includes(0x0d)) throw new Error(`Build guard: ${file} contains CR bytes; demo fixtures require LF`);
    sources.set(relative(root, file).split(sep).join('/'), {
      hash: createHash('sha256').update(bytes).digest('hex'),
      lines: bytes.toString('utf8').replace(/\n$/, '').split('\n'),
    });
  }
  for (const file of results) {
    const result = JSON.parse(await readFile(file, 'utf8'));
    if (!validate(result)) throw new Error(`Build guard: ${file}: ${ajv.errorsText(validate.errors)}`);
    for (const entry of result.evidence) {
      const source = sources.get(entry.path);
      const where = `Build guard: ${file} evidence ${entry.evidence_id} (${entry.path})`;
      if (!source) throw new Error(`${where}: unknown demo fixture`);
      if (source.hash !== entry.content_sha256) throw new Error(`${where}: SHA-256 mismatch`);
      if (entry.line_end > source.lines.length || !source.lines.slice(entry.line_start - 1, entry.line_end).some(line => line.trim())) {
        throw new Error(`${where}: invalid or empty line range ${entry.line_start}–${entry.line_end}`);
      }
    }
  }
}

await checkDemo('examples/source-fixture', ['examples/demo-overview.json', 'examples/analysis-result.json']);
await checkDemo('examples/showcase-demo', [
  'examples/showcase/overview.json',
  'examples/showcase/feature-order-checkout.json',
  'examples/showcase/feature-payment-webhook.json',
  'examples/showcase/feature-timeout-reconcile.json',
]);

for (const file of ['dist/context-server.cjs', 'dist/arc-mcp.cjs']) {
  if ((await readFile(file)).includes('node:sqlite')) throw new Error(`Build guard: ${file} contains node:sqlite`);
}
console.log('Build guards passed: LF demo sources, result schemas, SHA-256 and line ranges, SQLite-free MCP bundles.');
