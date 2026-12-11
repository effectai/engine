export type TaskRow = Record<string, string | number | boolean>;

const csvCell = (value: unknown): string => {
  const cell = String(value ?? "");
  return `"${cell.replace(/"/g, '""')}"`;
};

export const rowsToCsv = (rows: TaskRow[]): string => {
  if (rows.length === 0)
    throw new Error("'tasks' must contain at least one row.");

  const headers: string[] = [];
  const headerSet = new Set<string>();
  for (const row of rows) {
    for (const column of Object.keys(row)) {
      if (headerSet.has(column)) continue;
      headerSet.add(column);
      headers.push(column);
    }
  }

  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows)
    lines.push(headers.map((column) => csvCell(row[column] ?? "")).join(","));
  return lines.join("\n");
};
