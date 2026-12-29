import { LANGUAGES, getLang, setLang, useT, type Lang } from '../lib/i18n';

export function LanguagePicker({ compact }: { compact?: boolean }) {
  const t = useT();
  return (
    <select
      className={'lang-picker' + (compact ? ' compact' : '')}
      value={getLang()}
      onChange={(e) => setLang(e.target.value as Lang)}
      aria-label={t('app.language')}
      title={t('app.language')}
    >
      {LANGUAGES.map((l) => (
        <option key={l.id} value={l.id}>
          {l.label}
        </option>
      ))}
    </select>
  );
}
