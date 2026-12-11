// Lines of cells as aligned columns, two spaces apart, for operator commands that list things.
export const formatColumns = (lines: string[][]): string => {
  const widths = (lines[0] ?? []).map((_, column) =>
    Math.max(...lines.map((cells) => (cells[column] ?? '').length)),
  );
  return lines
    .map((cells) =>
      cells
        .map((cell, column) => cell.padEnd(widths[column] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .map((line) => `${line}\n`)
    .join('');
};

export const formatTable = (header: string[], rows: string[][]): string =>
  formatColumns([header, ...rows]);
