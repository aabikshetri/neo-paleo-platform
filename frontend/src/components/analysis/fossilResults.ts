export const fossilThresholds = [
  { key: "excellent", label: "Excellent", cutoff: "0.30" },
  { key: "very_good", label: "Very good or better", cutoff: "0.38" },
  { key: "good", label: "Good or better", cutoff: "0.45" },
  { key: "possible", label: "Possible or better", cutoff: "0.54" },
] as const;

export const fossilMatchLabels = {
  excellent: "Excellent", very_good: "Very good", good: "Good", possible: "Possible",
} as const;

export function encodeCsv(rows: unknown[][]) {
  return "\ufeff" + rows.map(row => row.map(value => {
    let cell = value == null ? "" : String(value);
    // Keep spreadsheet applications from interpreting uploaded text as formulas.
    if (typeof value === "string" && /^[=+@\-\t\r]/.test(cell) && !/^-?\d+(\.\d+)?$/.test(cell)) cell = `'${cell}`;
    return `"${cell.replace(/"/g, '""')}"`;
  }).join(",")).join("\r\n");
}

export function downloadCsv(name: string, rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob([encodeCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

