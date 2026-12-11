// Summaries of latency samples, in milliseconds: nearest-rank percentiles over the raw samples.

export type Summary = {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
};

export const percentile = (sorted: number[], fraction: number): number => {
  if (sorted.length === 0) {
    return Number.NaN;
  }
  const rank = Math.ceil(fraction * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? Number.NaN;
};

export const summarize = (samples: number[]): Summary => {
  const sorted = [...samples].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted.at(-1) ?? Number.NaN,
    mean: sorted.length === 0 ? Number.NaN : total / sorted.length,
  };
};

// Ids that were sent but never delivered, and ids delivered more than once.
export const reconcile = (sent: string[], delivered: string[]) => {
  const deliveries = new Map<string, number>();
  for (const id of delivered) {
    deliveries.set(id, (deliveries.get(id) ?? 0) + 1);
  }
  return {
    notDelivered: sent.filter((id) => !deliveries.has(id)),
    duplicated: [...deliveries].filter(([, count]) => count > 1).map(([id]) => id),
  };
};

export const addCounts = (
  into: Record<string, number>,
  from: Record<string, number>,
): Record<string, number> => {
  const sum = { ...into };
  for (const [key, count] of Object.entries(from)) {
    sum[key] = (sum[key] ?? 0) + count;
  }
  return sum;
};
