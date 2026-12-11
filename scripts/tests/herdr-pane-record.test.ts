import { describe, expect, it } from 'bun:test';
import { emptyPaneRecord, recordRead } from '../herdr-verdict';

const pointerFor = (agent: string) =>
  `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`;

describe('The record of a pane', () => {
  it('keeps the most pointers one read showed, once the pane has scrolled', () => {
    const fuller = recordRead(emptyPaneRecord, 'builder', [
      [pointerFor('builder'), pointerFor('builder')].join('\n'),
    ]);

    const scrolled = recordRead(fuller, 'builder', [pointerFor('builder')]);

    expect(scrolled.pointers).toHaveLength(2);
  });
  it('remembers a pointer for another agent after it scrolled away', () => {
    const misrouted = recordRead(emptyPaneRecord, 'builder', [pointerFor('coordinator')]);

    const scrolled = recordRead(misrouted, 'builder', [
      [pointerFor('builder'), pointerFor('builder')].join('\n'),
    ]);

    expect(scrolled.foreign).toBe(true);
  });
  it('sees no foreign pointer in a pane that showed only its own', () => {
    const own = recordRead(emptyPaneRecord, 'builder', [pointerFor('builder')]);

    const again = recordRead(own, 'builder', [pointerFor('builder')]);

    expect(again.foreign).toBe(false);
  });
  it('flags a pointer for another agent that only one view of a read shows', () => {
    const views = [
      [pointerFor('builder'), pointerFor('builder')].join('\n'),
      pointerFor('coordinator'),
    ];

    const record = recordRead(emptyPaneRecord, 'builder', views);

    expect(record.foreign).toBe(true);
  });
});
