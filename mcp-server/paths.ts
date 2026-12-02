import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '../data');

/**
 * Resolve the root `data/` directory independently of `process.cwd()`.
 * Honors `INFINITY_DATA_DIR` when set; otherwise resolves relative to this module.
 */
export function resolveDataDir(): string {
    const override = process.env.INFINITY_DATA_DIR?.trim();
    return override ? path.resolve(override) : DEFAULT_DATA_DIR;
}
