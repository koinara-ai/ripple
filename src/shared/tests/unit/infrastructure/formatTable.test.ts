import { describe, expect, it } from 'bun:test';
import { formatColumns, formatTable } from '@/shared/infrastructure/cli/formatTable';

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

  it('aligns lines that have no header, as label and value pairs', () => {
    const lines = [
      ['id', 'msg_1'],
      ['acknowledged at', '2026-12-11T09:32:00.000Z'],
    ];

    const columns = formatColumns(lines);

    expect(columns).toBe('id               msg_1\nacknowledged at  2026-12-11T09:32:00.000Z\n');
  });
});
