import { LocalBackend, type LocalBackendConfig } from './local.js';
export { allowedRoots } from './local.js';
import { type Backend, BackendConfigError } from './types.js';

export type BackendConfig = LocalBackendConfig;
// Future: | S3BackendConfig | WebDavBackendConfig | DropboxBackendConfig | GDriveBackendConfig

export async function createBackend(cfg: BackendConfig): Promise<Backend> {
  switch (cfg?.type) {
    case 'local': {
      const b = new LocalBackend(cfg);
      await b.init();
      return b;
    }
    default:
      throw new BackendConfigError(`Nieobsługiwany typ backendu: ${(cfg as any)?.type}`);
  }
}

export * from './types.js';
