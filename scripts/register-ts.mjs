/**
 * Lets Node 24 run the project's TypeScript sources directly (scripts, simulations, tests):
 *   node --import ./scripts/register-ts.mjs some-script.ts
 *   node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"
 *
 * - resolve: the codebase uses extension-less relative imports (Vite style), so `./foo` is retried
 *   as `./foo.ts` and `./foo/index.ts`.
 * - load: `.ts` files are compiled with Node's built-in `stripTypeScriptTypes` in transform mode,
 *   which also accepts the few non-erasable constructs (enums, parameter properties) that plain
 *   type stripping rejects.
 * No dependencies; uses the synchronous, in-thread `module.registerHooks` API.
 */
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

// Silence the one-line "experimental" notice for stripTypeScriptTypes; keep every other warning.
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const message = typeof warning === 'string' ? warning : warning && warning.message;
  if (typeof message === 'string' && message.includes('stripTypeScriptTypes')) return;
  return emitWarning.call(process, warning, ...rest);
};

const HAS_EXT = /\.(?:[cm]?[jt]sx?|json|wasm|node)$/i;

if (!globalThis.__pocketCosmosTsHooks) {
  globalThis.__pocketCosmosTsHooks = true;
  registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      const relative = specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/') || specifier.startsWith('file:');
      if (!relative || HAS_EXT.test(specifier)) throw err;
      for (const suffix of ['.ts', '/index.ts']) {
        try {
          return nextResolve(specifier + suffix, context);
        } catch {
          // try the next candidate
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && /\.m?ts$/i.test(url.split('?')[0])) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const code = stripTypeScriptTypes(source, { mode: 'transform', sourceMap: true, sourceUrl: url });
      return { format: 'module', source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
}
