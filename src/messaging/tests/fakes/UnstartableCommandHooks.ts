import type { CommandHooks } from '@/messaging/application/ports/CommandHooks';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';

// A stub of the command hooks for the use cases whose hook set declares none: a command hook that
// still reached it could not start.
export class UnstartableCommandHooks implements CommandHooks {
  run(): Promise<HookReport> {
    return Promise.resolve(HookReport.notStarted());
  }
}
