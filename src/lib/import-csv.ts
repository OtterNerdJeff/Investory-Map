// Reads an inventory CSV (the app's own export, the blank template, or either
// one after editing in Excel / Google Sheets) into rows for POST /api/import.

export interface ImportRow {
  label: string;
  assetCode: string;
  type: string;
  brand: string;
  model: string;
  serial: string;
  location: string;
  cost: string;
  warrantyEnd: string; // yyyy-mm-dd, or "" when blank or unreadable
  status: string;
  loanable: boolean | null; // null = cell left blank
  remark: string;
  comment: string;
}

/**
 * Splits CSV text into rows of cells. Commas, quotes and line breaks inside a
 * quoted cell belong to that cell. Blank rows are dropped.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') {
        cell += ch;
      } else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
      }
    } else if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      endRow();
    } else {
      cell += ch;
    }
  }
  endRow();
  return rows;
}

// Header names accepted for each field, lower-cased with everything except
// letters removed ("Warranty End" and "WarrantyEnd" are the same).
const HEADERS: Record<keyof ImportRow, string[]> = {
  label: ["label", "name", "itemname"],
  assetCode: ["assetcode", "assettag", "assetno"],
  type: ["type", "itemtype"],
  brand: ["brand"],
  model: ["model"],
  serial: ["serial", "serialnumber", "serialno"],
  location: ["location", "room"],
  cost: ["cost", "price"],
  warrantyEnd: ["warrantyend", "warrantyenddate", "warrantyexpiry", "warranty", "expirydate", "expiry"],
  status: ["status"],
  loanable: ["loanable"],
  remark: ["remark", "remarks"],
  comment: ["comment", "comments"],
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMERIC_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/;

/**
 * Excel rewrites dates in the computer's own format. Singapore uses
 * day/month/year; switch only when the file proves it is month/day/year.
 */
function isMonthFirst(dates: string[]): boolean {
  const parts = dates.map((d) => d.match(NUMERIC_DATE)).filter((m) => m !== null);
  return parts.some((m) => +m[2] > 12) && !parts.some((m) => +m[1] > 12);
}

/** Returns yyyy-mm-dd, or "" when the text is not a real date. */
function toIsoDate(text: string, monthFirst: boolean): string {
  let y: number, m: number, d: number;
  let match: RegExpMatchArray | null;
  if ((match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/))) {
    [y, m, d] = [+match[1], +match[2], +match[3]];
  } else if ((match = text.match(NUMERIC_DATE))) {
    [d, m] = monthFirst ? [+match[2], +match[1]] : [+match[1], +match[2]];
    y = +match[3];
  } else if ((match = text.match(/^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -](\d{4}|\d{2})$/i))) {
    [d, m, y] = [+match[1], MONTHS.indexOf(match[2].toLowerCase()) + 1, +match[3]];
  } else {
    return "";
  }
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  // Rejects dates such as 31 Feb, which JavaScript would roll over.
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return "";
  return date.toISOString().slice(0, 10);
}

function toLoanable(text: string): boolean | null {
  if (text === "") return null;
  return ["yes", "y", "true", "1"].includes(text.toLowerCase());
}

/**
 * Converts CSV text to import rows. `badDates` lists the labels of items whose
 * warranty date could not be read.
 */
export function readItemsCsv(text: string): { items: ImportRow[]; badDates: string[] } {
  const [head = [], ...rows] = parseCsv(text);
  const names = head.map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const column = (field: keyof ImportRow) =>
    HEADERS[field].map((n) => names.indexOf(n)).find((i) => i >= 0) ?? -1;
  const at = Object.fromEntries(
    Object.keys(HEADERS).map((f) => [f, column(f as keyof ImportRow)])
  ) as Record<keyof ImportRow, number>;
  if (at.label < 0) throw new Error("No Label column");

  const get = (row: string[], field: keyof ImportRow) => (row[at[field]] ?? "").trim();
  const monthFirst = isMonthFirst(rows.map((r) => get(r, "warrantyEnd")));

  const badDates: string[] = [];
  const items = rows
    .filter((r) => get(r, "label") !== "")
    .map((r): ImportRow => {
      const rawDate = get(r, "warrantyEnd");
      const warrantyEnd = toIsoDate(rawDate, monthFirst);
      if (rawDate && !warrantyEnd) badDates.push(get(r, "label"));
      return {
        label: get(r, "label"),
        assetCode: get(r, "assetCode"),
        type: get(r, "type"),
        brand: get(r, "brand"),
        model: get(r, "model"),
        serial: get(r, "serial"),
        location: get(r, "location"),
        cost: get(r, "cost"),
        warrantyEnd,
        status: get(r, "status"),
        loanable: toLoanable(get(r, "loanable")),
        remark: get(r, "remark"),
        comment: get(r, "comment"),
      };
    });
  return { items, badDates };
}
