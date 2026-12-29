import { LocalBackend, type LocalBackendConfig } from './local.js';
export { allowedRoots } from './local.js';
import { type Backend, BackendConfigError } from './types.js';

import { SmbBackend, type SmbBackendConfig } from './smb.js';

export type BackendConfig = LocalBackendConfig | SmbBackendConfig;
// Future: | S3BackendConfig | WebDavBackendConfig | DropboxBackendConfig | GDriveBackendConfig

export async function createBackend(cfg: BackendConfig): Promise<Backend> {
  switch (cfg?.type) {
    case 'local': {
      const b = new LocalBackend(cfg);
      await b.init();
      return b;
    }
    case 'smb': {
      const b = new SmbBackend(cfg);
      try {
        await b.init();
      } catch (e) {
        await b.close();
        throw e;
      }
      return b;
    }
    default:
      throw new BackendConfigError(`Unsupported backend type: ${(cfg as any)?.type}`);
  }
}

export * from './types.js';
