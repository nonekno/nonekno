/**
 * Profiles (accounts) and the unlocked session.
 *
 * profile password --Argon2id--> root --HKDF--> encKey  (encrypts profile config)
 *                                         \---> authToken (proves password to the server)
 *
 * The profile config (encrypted, stored by the server/app) holds the storage
 * backend settings and the vault's master key, so unlocking the profile
 * opens the vault with a single password. The vault header in storage keeps
 * its own password-wrapped copy of the master key, so the vault can be
 * attached to a new profile on another computer.
 *
 * Everything unlocked lives only in memory: closing the window = logged out.
 */
import * as api from './api';
import {
  type KdfParams,
  type Sealed,
  deriveRoot,
  hkdf,
  importAesKey,
  newKdfParams,
  randomId,
  sealJson,
  unsealJson,
} from './crypto';
import { clearStreams } from './stream';
import { Vault, VaultError, createVault, rewrapVault, unlockVaultWithPassword, vaultExists } from './vault';

export interface ProfileConfig {
  version: 1;
  vault: {
    id: string;
    masterKey: string;
    backend: api.BackendConfig;
  };
}

const configAad = (profileId: string) => `nonekno/profile/${profileId}`;

async function profileKeys(password: string, kdf: KdfParams) {
  const root = await deriveRoot(password, kdf);
  const encKey = await importAesKey(await hkdf(root, 'nonekno/profile/enc'));
  const auth = await hkdf(root, 'nonekno/profile/auth');
  root.fill(0);
  const authToken = [...auth].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { encKey, authToken };
}

export class Session {
  private hb: number;
  private closed = false;

  private constructor(
    public profile: api.ProfileRecord,
    private encKey: CryptoKey,
    private authToken: string,
    public config: ProfileConfig,
    public mountId: string,
    public vault: Vault,
  ) {
    this.hb = window.setInterval(() => {
      api.heartbeat([this.mountId]).then(({ alive }) => {
        if (!alive.includes(this.mountId)) this.onExpired?.();
      }, () => {});
    }, 30_000);
    window.addEventListener('pagehide', this.onUnload);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  private onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (this.vault.pendingSaves > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  };

  onExpired?: () => void;

  private onUnload = () => {
    api.releaseMountsOnUnload([this.mountId]);
  };

  static async create(opts: { name: string; password: string; backend: api.BackendConfig; vaultPassword?: string }): Promise<Session> {
    const id = randomId();
    const { mountId } = await api.openMount(opts.backend);
    try {
      const exists = await vaultExists(mountId);
      const v = exists
        ? await unlockVaultWithPassword(mountId, opts.vaultPassword || opts.password)
        : await createVault(mountId, opts.password);
      if (exists && opts.vaultPassword && opts.vaultPassword !== opts.password) {
        // Align the vault password with the profile password, as one profile = one password.
        await rewrapVault(mountId, v.masterKey, opts.password);
      }
      const config: ProfileConfig = { version: 1, vault: { id: v.vaultId, masterKey: v.masterKey, backend: opts.backend } };
      const kdf = newKdfParams();
      const { encKey, authToken } = await profileKeys(opts.password, kdf);
      const profile = await api.createProfile({ id, name: opts.name, kdf, config: await sealJson(encKey, config, configAad(id)), authToken });
      const vault = await Vault.open(mountId, v.vaultId, v.masterKey);
      return new Session(profile, encKey, authToken, config, mountId, vault);
    } catch (e) {
      await api.releaseMounts([mountId]).catch(() => {});
      throw e;
    }
  }

  static async unlock(profileId: string, password: string): Promise<Session> {
    const profile = await api.getProfile(profileId);
    const { encKey, authToken } = await profileKeys(password, profile.kdf);
    let config: ProfileConfig;
    try {
      config = await unsealJson<ProfileConfig>(encKey, profile.config, configAad(profile.id));
    } catch {
      throw new VaultError('err.wrongPassword');
    }
    const { mountId } = await api.openMount(config.vault.backend);
    try {
      const vault = await Vault.open(mountId, config.vault.id, config.vault.masterKey);
      return new Session(profile, encKey, authToken, config, mountId, vault);
    } catch (e) {
      await api.releaseMounts([mountId]).catch(() => {});
      throw e;
    }
  }

  private async saveConfig(next: ProfileConfig, kdf?: KdfParams, newKeys?: { encKey: CryptoKey; authToken: string }) {
    const key = newKeys?.encKey ?? this.encKey;
    const sealed: Sealed = await sealJson(key, next, configAad(this.profile.id));
    this.profile = await api.updateProfile(this.profile.id, this.authToken, {
      rev: this.profile.rev,
      config: sealed,
      kdf,
      newAuthToken: newKeys?.authToken,
    });
    this.config = next;
    if (newKeys) {
      this.encKey = newKeys.encKey;
      this.authToken = newKeys.authToken;
    }
  }

  /** Change the password for both the profile and the vault header. */
  async changePassword(current: string, next: string): Promise<void> {
    const check = await profileKeys(current, this.profile.kdf);
    if (check.authToken !== this.authToken) throw new VaultError('err.currentPassword');
    await rewrapVault(this.mountId, this.config.vault.masterKey, next);
    const kdf = newKdfParams();
    await this.saveConfig(this.config, kdf, await profileKeys(next, kdf));
  }

  /** Point the profile at a new location of the same vault (e.g. the NAS path changed). */
  async changeLocation(backend: api.BackendConfig): Promise<void> {
    const { mountId } = await api.openMount(backend);
    try {
      const vault = await Vault.open(mountId, this.config.vault.id, this.config.vault.masterKey);
      await this.saveConfig({ ...this.config, vault: { ...this.config.vault, backend } });
      const old = this.mountId;
      this.mountId = mountId;
      this.vault = vault;
      clearStreams();
      await api.releaseMounts([old]).catch(() => {});
    } catch (e) {
      await api.releaseMounts([mountId]).catch(() => {});
      throw e;
    }
  }

  /** Deletes the profile only; the encrypted vault in storage stays untouched. */
  async deleteProfile(): Promise<void> {
    await api.deleteProfile(this.profile.id, this.authToken);
    await this.close();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.vault.dispose();
    await this.vault.flush();
    clearInterval(this.hb);
    window.removeEventListener('pagehide', this.onUnload);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    clearStreams();
    await api.releaseMounts([this.mountId]).catch(() => {});
  }
}
