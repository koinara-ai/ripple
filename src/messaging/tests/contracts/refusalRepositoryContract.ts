import { expect, it } from 'bun:test';
import { Refusal } from '@/messaging/domain/entities/Refusal';
import type { RefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookName } from '@/messaging/domain/value-objects/HookName';

const lead = AgentName.create('coordinator');
const builder = AgentName.create('builder-1');
const other = AgentName.create('builder-2');
const now = new Date('2026-12-13T10:10:00.000Z');
const since = new Date('2026-12-13T10:00:00.000Z');

const refusalOf = (sender: AgentName, recipient: AgentName, at: Date) =>
  Refusal.record({ sender, recipient, refusedAt: at, hook: HookName.fromPrimitives('scan') });

// The behaviour every RefusalRepository keeps (ADR 0025), run against the InMemory reference
// and the SQLite adapter alike.
export const refusalRepositoryContract = (
  createRepository: () => Promise<RefusalRepository>,
): void => {
  it('counts nothing between two agents never refused', async () => {
    const repository = await createRepository();

    expect(await repository.countBetween(lead, builder, since)).toBe(0);
  });

  it('counts the records between two agents both ways', async () => {
    const repository = await createRepository();
    await repository.save(refusalOf(lead, builder, now));
    await repository.save(refusalOf(builder, lead, now));

    const count = await repository.countBetween(lead, builder, since);

    expect(count).toBe(2);
  });

  it('counts a record refused exactly at the start of the window, and not one a millisecond older', async () => {
    const repository = await createRepository();
    await repository.save(refusalOf(lead, builder, since));
    await repository.save(refusalOf(lead, builder, new Date(since.getTime() - 1)));

    const count = await repository.countBetween(builder, lead, since);

    expect(count).toBe(1);
  });

  it("does not count another pair's records, from either agent of the pair", async () => {
    const repository = await createRepository();
    await repository.save(refusalOf(lead, builder, now));
    await repository.save(refusalOf(lead, builder, now));
    await repository.save(refusalOf(builder, lead, now));
    await repository.save(refusalOf(lead, other, now));
    await repository.save(refusalOf(other, lead, now));
    await repository.save(refusalOf(builder, other, now));
    await repository.save(refusalOf(other, builder, now));

    const count = await repository.countBetween(lead, builder, since);

    expect(count).toBe(3);
  });
};
