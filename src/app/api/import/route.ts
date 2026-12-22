import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireSession, isAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api-errors";
import { resolveSchoolId } from "@/lib/tenant";
import { STATUS_ENUM_FOR_VALIDATION } from "@/lib/constants";
import { planImport, type IncomingItem } from "@/lib/import-match";

// Blank or missing values become null, meaning "not given".
function toIncoming(row: Record<string, unknown>): IncomingItem {
  const text = (v: unknown) =>
    typeof v === "string" || typeof v === "number" ? String(v).trim() || null : null;
  const cost = parseFloat((text(row.cost) ?? "").replace(/[$,\s]/g, ""));
  const warrantyEnd = new Date(text(row.warrantyEnd) ?? "");
  const status = text(row.status);
  return {
    label: text(row.label) ?? "Unnamed",
    assetCode: text(row.assetCode),
    type: text(row.type),
    brand: text(row.brand),
    model: text(row.model),
    serial: text(row.serial),
    locationName: text(row.location) ?? text(row.locationName),
    cost: Number.isNaN(cost) ? null : cost,
    warrantyEnd: Number.isNaN(warrantyEnd.getTime()) ? null : warrantyEnd,
    status: (STATUS_ENUM_FOR_VALIDATION as readonly string[]).includes(status ?? "") ? status : null,
    loanable:
      row.loanable === true || row.loanable === "Yes"
        ? true
        : row.loanable === false || row.loanable === "No"
          ? false
          : null,
    remark: text(row.remark),
    comment: text(row.comment),
  };
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireSession();
    if (!isAdmin(user.role))
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (user.role === "SUPER_ADMIN") {
      return NextResponse.json(
        { error: "Super admin must use a school-scoped session to import items" },
        { status: 403 }
      );
    }

    const schoolId = resolveSchoolId(user);
    const body = await req.json();
    const rows: unknown[] = body.items;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "No items provided" }, { status: 400 });
    }

    const incoming = rows.map((r) => toIncoming(r as Record<string, unknown>));
    const existing = await prisma.item.findMany({ where: { schoolId } });
    const { create, update, skipped } = planImport(existing, incoming);

    const result = {
      imported: create.length,
      updated: update.length,
      skipped,
      changes: update.map((u) => ({ label: u.label, fields: Object.keys(u.changes) })),
    };
    if (body.dryRun === true) return NextResponse.json(result);

    // All or nothing, so a failed import can simply be run again.
    await prisma.$transaction([
      ...(create.length > 0
        ? [
            prisma.item.createMany({
              data: create.map((row) => ({
                ...row,
                schoolId,
                type: row.type ?? "Projector",
                locationName: row.locationName ?? "Spare",
                status: row.status ?? "Operational",
                loanable: row.loanable ?? false,
              })),
            }),
          ]
        : []),
      ...update.map((u) =>
        prisma.item.update({
          where: { id: u.id },
          data: u.changes as Prisma.ItemUpdateInput,
        })
      ),
    ]);

    return NextResponse.json(result, { status: create.length > 0 ? 201 : 200 });
  } catch (e: unknown) {
    return handleApiError(e);
  }
}
