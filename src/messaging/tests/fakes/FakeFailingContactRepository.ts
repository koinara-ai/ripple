import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

type ContactWrite = 'replace' | 'scope' | 'unscope';

// A contact store whose next write of one kind writes and then fails with a given error, so a test
// shows that a set that fails after any of its writes leaves nothing of it once its transaction
// rolls back. Every other call goes to the store as it is.
export class FakeFailingContactRepository implements ContactRepository {
  private failing: { write: ContactWrite; failure: Error } | undefined;

  constructor(private readonly store: ContactRepository) {}

  failNext(write: ContactWrite, failure: Error): void {
    this.failing = { write, failure };
  }

  async replace(agent: AgentName, contacts: AgentName[]): Promise<void> {
    await this.store.replace(agent, contacts);
    this.failIfNext('replace');
  }

  async scope(agents: AgentName[]): Promise<void> {
    await this.store.scope(agents);
    this.failIfNext('scope');
  }

  async unscope(agent: AgentName): Promise<void> {
    await this.store.unscope(agent);
    this.failIfNext('unscope');
  }

  findContacts(agent: AgentName): Promise<AgentName[]> {
    return this.store.findContacts(agent);
  }

  isScoped(agent: AgentName): Promise<boolean> {
    return this.store.isScoped(agent);
  }

  findScoped(): Promise<AgentName[]> {
    return this.store.findScoped();
  }

  private failIfNext(write: ContactWrite): void {
    const { failing } = this;
    if (failing?.write !== write) {
      return;
    }
    this.failing = undefined;
    throw failing.failure;
  }
}
