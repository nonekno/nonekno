export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('pl-PL', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u[i]}`;
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
}

/** Polish plural: plural(2, 'plik', 'pliki', 'plików') -> "2 pliki". */
export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const w = n === 1 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  return `${n} ${w}`;
}
