import { logLine } from '@/shared/infrastructure/daemon/daemonLog';

// RIPPLE_DEBUG makes a notifier say why a wake delivered nothing; off, its lines go nowhere.
export const debugSinkFor = (
  environment: Record<string, string | undefined>,
): ((line: string) => void) => (environment.RIPPLE_DEBUG ? logLine : () => {});
