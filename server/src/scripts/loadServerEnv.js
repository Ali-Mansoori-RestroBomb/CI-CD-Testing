/**
 * Side-effect module: loads server/.env into process.env.
 *
 * Import it FIRST in any long-running script that is started directly
 * (e.g. under PM2, which does not load .env). The path is derived from this
 * file's own location, not process.cwd(), so it works whatever directory the
 * operator started the process from.
 *
 * dotenv's default is not to override variables already set in the
 * environment, so a value supplied via PM2 env still wins.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });
