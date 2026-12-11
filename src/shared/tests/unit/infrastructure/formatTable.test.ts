import { describe, expect, it } from 'bun:test';
import { formatTable } from '../../../infrastructure/cli/formatTable';

describe('A table for the terminal', () => {
  it('pads every column but the last to its widest cell, two spaces apart', () => {
    const header = ['NAME', 'STATUS'];
    const rows = [
      ['builder-1', 'active'],
      ['coordinator', 'removed'],
    ];

    const table = formatTable(header, rows);

    expect(table).toBe(
      ['NAME         STATUS', 'builder-1    active', 'coordinator  removed', ''].join('\n'),
    );
  });

  it('leaves no trailing spaces when the last cells are empty', () => {
    const header = ['ID', 'QUESTION'];
    const rows = [['msg_1', '']];

    const table = formatTable(header, rows);

    expect(table).toBe('ID     QUESTION\nmsg_1\n');
  });
});
