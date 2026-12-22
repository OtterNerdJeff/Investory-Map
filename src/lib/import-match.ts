// Matches imported CSV rows to items already in the system, so re-importing an
// export updates items instead of duplicating them.

export interface IncomingItem {
  label: string;
  assetCode: string | null;
  type: string | null;
  brand: string | null;
  model: string | null;
  serial: string | null;
  locationName: string | null;
  cost: number | null;
  warrantyEnd: Date | null;
  status: string | null;
  loanable: boolean | null;
  remark: string | null;
  comment: string | null;
}

export interface ExistingItem {
  id: string;
  label: string;
  assetCode: string | null;
  type: string;
  brand: string | null;
  model: string | null;
  serial: string | null;
  locationName: string;
  cost: unknown; // Prisma Decimal
  warrantyEnd: Date | null;
  loanable: boolean;
  remark: string | null;
  comment: string | null;
}

// Fields an import may change on an existing item. Room, status and loan
// details are left out on purpose: an old CSV must not undo moves, loans or
// fault statuses made since it was exported.
const TEXT_FIELDS = ["label", "assetCode", "type", "brand", "model", "serial", "remark", "comment"] as const;

export type ItemChanges = Partial<
  Pick<IncomingItem, (typeof TEXT_FIELDS)[number] | "cost" | "warrantyEnd" | "loanable">
>;

const norm = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const key = (s: string | null) => norm(s).toLowerCase();

/** Serial used for matching; "" for blanks and fillers such as "NIL". */
function serialKey(serial: string | null): string {
  const k = key(serial);
  return /^(nil|na|n\/a|none|-+)$/.test(k) ? "" : k;
}

/**
 * True when the incoming text is the stored text after a round trip through
 * Excel: emoji and accents replaced, leading zeros dropped, or a long number
 * shortened to 1.23E+15.
 */
function isExcelDamage(stored: string, incoming: string): boolean {
  const ascii = (s: string) => s.replace(/[^\x20-\x7e]|\?/g, "").trim();
  if (/[^\x20-\x7e]/.test(stored) && ascii(stored) === ascii(incoming)) return true;
  if (!/^\d+$/.test(stored)) return false;
  if (stored.startsWith("0") && stored.replace(/^0+(?=\d)/, "") === incoming) return true;
  const sci = incoming.match(/^\d(?:\.(\d+))?E\+\d+$/i);
  return !!sci && Number(Number(stored).toExponential(sci[1]?.length ?? 0)) === Number(incoming);
}

/** Details that differ. Blank incoming values never erase stored ones. */
function changesFor(item: ExistingItem, row: IncomingItem): ItemChanges {
  const changes: ItemChanges = {};
  for (const f of TEXT_FIELDS) {
    const incoming = row[f];
    const stored = norm(item[f]);
    if (!incoming || norm(incoming) === stored || isExcelDamage(stored, norm(incoming))) continue;
    (changes as Record<string, string>)[f] = incoming;
  }
  if (row.cost !== null && (item.cost === null || Number(item.cost) !== row.cost)) {
    changes.cost = row.cost;
  }
  if (
    row.warrantyEnd &&
    item.warrantyEnd?.toISOString().slice(0, 10) !== row.warrantyEnd.toISOString().slice(0, 10)
  ) {
    changes.warrantyEnd = row.warrantyEnd;
  }
  if (row.loanable !== null && row.loanable !== item.loanable) changes.loanable = row.loanable;
  return changes;
}

/**
 * Sorts rows into items to create, items to update, and rows to skip. Each
 * existing item is matched by at most one row.
 */
export function planImport(existing: ExistingItem[], rows: IncomingItem[]) {
  const bySerial = new Map<string, ExistingItem[]>();
  const noSerial: ExistingItem[] = [];
  for (const item of existing) {
    const k = serialKey(item.serial);
    if (!k) noSerial.push(item);
    else if (bySerial.has(k)) bySerial.get(k)!.push(item);
    else bySerial.set(k, [item]);
  }

  const used = new Set<string>();
  const matches = new Map<IncomingItem, ExistingItem>();
  const take = (row: IncomingItem, candidates: ExistingItem[]) => {
    const free = candidates.filter((c) => !used.has(c.id));
    const pick = free.find((c) => c.locationName === row.locationName) ?? free[0];
    if (!pick) return;
    used.add(pick.id);
    matches.set(row, pick);
  };
  const sameLabel = (row: IncomingItem) => (c: ExistingItem) => key(c.label) === key(row.label);
  const sameLabelAndCode = (row: IncomingItem) => (c: ExistingItem) =>
    sameLabel(row)(c) && key(c.assetCode) === key(row.assetCode);

  // Surest matches first, so a weaker match can't claim another row's item.
  // 1. Same serial and label.
  for (const row of rows) {
    take(row, (bySerial.get(serialKey(row.serial)) ?? []).filter(sameLabel(row)));
  }
  // 2. Same serial, renamed. Only when that serial belongs to a single item.
  for (const row of rows) {
    const group = bySerial.get(serialKey(row.serial)) ?? [];
    if (!matches.has(row) && group.length === 1) take(row, group);
  }
  // 3. Neither has a serial: same label and asset code.
  for (const row of rows) {
    if (!serialKey(row.serial)) take(row, noSerial.filter(sameLabelAndCode(row)));
  }
  // 4. The serial was filled in for an item that had none.
  for (const row of rows) {
    const k = serialKey(row.serial);
    if (k && !bySerial.has(k)) take(row, noSerial.filter(sameLabelAndCode(row)));
  }

  const create: IncomingItem[] = [];
  const update: Array<{ id: string; label: string; changes: ItemChanges }> = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const row of rows) {
    const item = matches.get(row);
    const k = serialKey(row.serial);
    if (item) {
      const changes = changesFor(item, row);
      if (Object.keys(changes).length > 0) update.push({ id: item.id, label: item.label, changes });
      else skipped++;
    } else {
      // A serial repeated within the file, or one whose only item is already
      // matched, is a duplicate row. A serial shared by several items is not.
      const group = bySerial.get(k) ?? [];
      const repeated = seen.has(k) || group.length === 1 || group.some(sameLabel(row));
      if (k && repeated) skipped++;
      else create.push(row);
    }
    if (k && !item) seen.add(k);
  }
  return { create, update, skipped };
}
