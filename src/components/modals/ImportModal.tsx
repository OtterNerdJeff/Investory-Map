"use client";

import React, { useState } from "react";
import { api, type ImportResult } from "@/lib/api-client";
import { readItemsCsv, type ImportRow } from "@/lib/import-csv";

const FIELD_NAMES: Record<string, string> = {
  label: "name", assetCode: "asset code", warrantyEnd: "warranty",
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

interface ImportModalProps {
  onSuccess: () => void;
  onClose: () => void;
}

export default function ImportModal({ onSuccess, onClose }: ImportModalProps) {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [badDates, setBadDates] = useState<string[]>([]);
  // What the import will do, worked out by the server before anything is saved.
  const [plan, setPlan] = useState<ImportResult | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const handle = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setPlan(null);
    setResult(null);
    setBadDates([]);
    setErr("");
    let parsed: ReturnType<typeof readItemsCsv>;
    try {
      parsed = readItemsCsv(await f.text());
    } catch {
      setErr("This file could not be read. Check that it is a CSV file with a Label column.");
      return;
    }
    if (parsed.items.length === 0) {
      setErr("No items found in this file.");
      return;
    }
    setBusy(true);
    try {
      setPlan(await api.import.csv(parsed.items, true));
      setRows(parsed.items);
      setBadDates(parsed.badDates);
    } catch {
      setErr("Could not check the file. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    setErr("");
    try {
      setResult(await api.import.csv(rows));
    } catch {
      setErr("Import failed. Nothing was saved. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const nothingToDo = plan !== null && plan.imported + plan.updated === 0;

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div style={{ fontFamily: "'Space Grotesk',sans-serif", fontWeight: 600, color: "#4f46e5", marginBottom: 8 }}>
          Bulk Import CSV
        </div>
        <div style={{ fontSize: 10, color: "#64748b", marginBottom: 10 }}>
          Headers: Label, AssetCode, Type, Brand, Model, Serial, Location, Cost, WarrantyEnd, Status, Loanable, Remark, Comment
          <br />
          <a
            href="/api/export/template"
            style={{ color: "#4f46e5", textDecoration: "underline", cursor: "pointer" }}
          >
            Download blank template with sample row
          </a>
        </div>
        <input type="file" accept=".csv" onChange={handle} style={{ marginBottom: 10 }} />
        {err && <div style={{ color: "#dc2626", fontSize: 11, marginBottom: 8 }}>{err}</div>}
        {busy && !plan && <div style={{ fontSize: 11, color: "#64748b", marginBottom: 8 }}>Checking file...</div>}
        {result && (
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, color: "#16a34a", marginBottom: 6 }}>
              Done. {plural(result.imported, "item")} added, {result.updated} updated, {result.skipped} already up to date.
            </div>
            <button className="btn btn-primary" style={{ width: "100%" }} onClick={onSuccess}>
              Done
            </button>
          </div>
        )}
        {!result && plan && (
          <div>
            <div style={{ fontSize: 11, color: "#475569", marginBottom: 6, lineHeight: 1.6 }}>
              <div style={{ color: "#16a34a" }}>{plural(plan.imported, "new item")} will be added</div>
              <div style={{ color: "#4338ca" }}>{plural(plan.updated, "existing item")} will be updated</div>
              <div>{plural(plan.skipped, "row")} already in the system, no change</div>
            </div>
            {badDates.length > 0 && (
              <div style={{ fontSize: 10, color: "#d97706", marginBottom: 6 }}>
                Warranty date not understood for: {badDates.slice(0, 5).join(", ")}
                {badDates.length > 5 ? ` and ${badDates.length - 5} more` : ""}. Use a date like 2027-06-15.
              </div>
            )}
            {plan.changes.length > 0 && (
              <div style={{ maxHeight: 150, overflow: "auto", marginBottom: 6 }}>
                {plan.changes.map((c, idx) => (
                  <div key={idx} style={{ fontSize: 10, color: "#475569", padding: "2px 0" }}>
                    {c.label}: {c.fields.map((f) => FIELD_NAMES[f] ?? f).join(", ")}
                  </div>
                ))}
              </div>
            )}
            <div style={{ fontSize: 10, color: "#94a3b8", marginBottom: 10 }}>
              Room, status and loan details of existing items are never changed by an import.
            </div>
            {!nothingToDo && (
              <button
                className="btn btn-primary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={handleImport}
                disabled={busy}
              >
                {busy ? "Importing..." : "Import"}
              </button>
            )}
          </div>
        )}
        {!result && (
          <button className="btn" onClick={onClose} style={{ width: "100%" }}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
