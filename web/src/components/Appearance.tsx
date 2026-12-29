import { useState } from 'react';
import { useT, type Key } from '../lib/i18n';
import {
  PRESETS,
  currentColors,
  setCustomColors,
  setMode,
  setTheme,
  useTheme,
  type Mode,
  type ThemeColors,
} from '../lib/theme';
import { Icon } from './icons';
import { LanguagePicker } from './LanguagePicker';

const ROLES: (keyof ThemeColors)[] = ['light', 'mid', 'accent', 'dark'];

function Swatches({ c }: { c: ThemeColors }) {
  return (
    <span className="swatches">
      {ROLES.map((r) => (
        <span key={r} style={{ background: c[r] }} />
      ))}
    </span>
  );
}

/** Light/dark quick toggle for the top bar and the login screen. */
export function ModeToggle() {
  const t = useT();
  const { mode } = useTheme();
  return (
    <button className="icon-btn" title={t('appearance.toggle')} onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}>
      <Icon name={mode === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

export function AppearanceSettings() {
  const t = useT();
  const { settings } = useTheme();
  const [custom, setCustom] = useState<ThemeColors>(() => (settings.theme === 'custom' ? settings.custom : { ...currentColors() }));

  const editColor = (role: keyof ThemeColors, value: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(value)) {
      setCustom({ ...custom, [role]: value }); // keep typing, apply when valid
      return;
    }
    const next = { ...custom, [role]: value.toLowerCase() };
    setCustom(next);
    setCustomColors(next);
  };

  return (
    <div className="stack">
      <label>
        {t('appearance.mode')}
        <div className="mode-seg">
          {(['system', 'light', 'dark'] as Mode[]).map((m) => (
            <button key={m} type="button" className={settings.mode === m ? 'on' : ''} onClick={() => setMode(m)}>
              {t(`appearance.${m}` as Key)}
            </button>
          ))}
        </div>
      </label>

      <div className="stack-sm">
        <div className="sidebar-label">{t('appearance.theme')}</div>
        <div className="themes">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className={'theme-card' + (settings.theme === p.id ? ' on' : '')} onClick={() => setTheme(p.id)}>
              <Swatches c={p.colors} />
              <span>
                {p.name}
                {p.id === PRESETS[0].id && <span className="muted"> · {t('appearance.default')}</span>}
              </span>
            </button>
          ))}
          <button type="button" className={'theme-card' + (settings.theme === 'custom' ? ' on' : '')} onClick={() => setCustomColors(validOr(custom, settings.custom))}>
            <Swatches c={validOr(custom, settings.custom)} />
            <span>{t('appearance.custom')}</span>
          </button>
        </div>
      </div>

      <div className="stack-sm">
        <div className="sidebar-label">{t('appearance.colors')}</div>
        <div className="color-row">
          {ROLES.map((r) => (
            <label key={r}>
              {t(`appearance.role.${r}` as Key)}
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(custom[r]) ? custom[r] : '#000000'} onChange={(e) => editColor(r, e.target.value)} />
              <input className="hex" value={custom[r]} onChange={(e) => editColor(r, e.target.value.trim())} spellCheck={false} />
            </label>
          ))}
        </div>
        <p className="hint">{t('appearance.hint')}</p>
      </div>

      <label>
        {t('app.language')}
        <LanguagePicker />
      </label>
      <p className="hint">{t('appearance.stored')}</p>
    </div>
  );
}

function validOr(c: ThemeColors, fallback: ThemeColors): ThemeColors {
  return Object.fromEntries(ROLES.map((r) => [r, /^#[0-9a-f]{6}$/i.test(c[r]) ? c[r] : fallback[r]])) as unknown as ThemeColors;
}
