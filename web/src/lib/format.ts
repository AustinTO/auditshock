export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return 'Unknown';
  const negative = cents < 0;
  const abs = Math.abs(cents) / 100;
  return `${negative ? '-' : ''}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatMicrosRate(micros: number | null | undefined): string {
  if (micros === null || micros === undefined || !Number.isFinite(micros)) return '—';
  return `$${(micros / 1_000_000).toFixed(2)} / $100`;
}

export function formatMicrosUsd(micros: number | null | undefined): string {
  if (micros === null || micros === undefined || !Number.isFinite(micros)) return '$0.00';
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

export function humanizeCode(code: string | null | undefined): string {
  if (!code) return 'Unknown';
  return code
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
}
