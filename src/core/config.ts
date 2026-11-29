/** Everything the core reads from the environment: seven names, none of them a secret (budget: ≤ 8, 0).
 * Agents, keys and roles live in the database, not here (plan П8). */
import os from 'node:os';
import path from 'node:path';

const env = process.env;
const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);
const data = env.QOOPIA_DATA_DIR || path.join(os.homedir(), '.qoopia', 'data');
export const config = {
  /** Directory of memory.db, its snapshots and the CLI socket. */
  dataDir: data,
  /** Private listener: everything. Public listener: /mcp, OAuth, /health, the hook group and the owner's dashboard for devices; 0 turns it off. */
  port: num(env.QOOPIA_PORT, 3738),
  publicPort: num(env.QOOPIA_PUBLIC_PORT, 3739),
  host: env.QOOPIA_HOST || '127.0.0.1',
  /** The address clients see, for OAuth metadata (https://mcp.qoopia.ai on the owner's server). */
  publicUrl: (env.QOOPIA_PUBLIC_URL || '').replace(/\/+$/, ''),
  /** The built-in embedding model; without it search is lexical and says so. */
  models: env.QOOPIA_MODELS || path.resolve(import.meta.dir, '../../models'),
  socket: env.QOOPIA_SOCKET || path.join(data, 'qoopia.sock'),
};
export const dbFile = () => path.join(config.dataDir, 'memory.db');
/** The only variable the script executor inherits. */
export const childPath = env.PATH ?? '/usr/bin:/bin';
