import { createApp } from './app';
import { neonDb } from './db';

// Cloudflare Worker entry. Static files (the web app) are served by Workers Assets;
// only /api/* reaches this code (see wrangler.jsonc → assets.run_worker_first).
export default createApp((env) => neonDb(env.DATABASE_URL));
