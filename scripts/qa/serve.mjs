import { createServer, preview } from 'vite';
import { options, integer } from './common.mjs';

const opts = options();
const port = integer(opts.port ?? opts.positional[0], 5173, 'port');
const root = opts.root ?? process.cwd();
const host = '127.0.0.1';
const serving = { host, port, strictPort: true };
const built = opts.mode === 'preview';
const settings = { root, server: { ...serving, hmr: false, watch: null }, preview: serving };
if (built && opts.base) settings.base = opts.base;
const server = built ? await preview(settings) : await createServer(settings);
if (!built) await server.listen();
server.printUrls();
