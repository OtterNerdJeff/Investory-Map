import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth-guard", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth-guard")>(
    "@/lib/auth-guard"
  );
  return { ...actual, requireSession: vi.fn() };
});

vi.mock("@/lib/prisma", () => {
  const prismaMock = {
    item: {
      createMany: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    fault: { count: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  return { prisma: prismaMock };
});

import { requireSession } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/import/route";
import { GET as GET_EXPORT } from "@/app/api/export/route";
import { GET as GET_REPORTS } from "@/app/api/reports/route";

const adminUser = { id: "user1", role: "SCHOOL_ADMIN", schoolId: "sch_1" };
const regularUser = { id: "user2", role: "USER", schoolId: "sch_1" };

describe("POST /api/import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 201 with imported count on success", async () => {
    (requireSession as ReturnType<typeof vi.fn>).mockResolvedValue(adminUser);
    (prisma.item.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.item.createMany as ReturnType<typeof vi.fn>).mockResolvedValue({
      count: 3,
    });

    const req = new NextRequest("http://localhost/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          { label: "Projector A", type: "Projector", location: "HALL" },
          { label: "Projector B", type: "Projector", location: "ROOM_1" },
          { label: "iPad 1", type: "iPad", location: "Spare" },
        ],
      }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data).toMatchObject({ imported: 3, updated: 0, skipped: 0 });
    expect(prisma.item.createMany).toHaveBeenCalledOnce();
  });

  it("returns 403 for non-admin USER role", async () => {
    (requireSession as ReturnType<typeof vi.fn>).mockResolvedValue(regularUser);

    const req = new NextRequest("http://localhost/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ label: "X" }] }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.error).toBe("Forbidden");
    expect(prisma.item.createMany).not.toHaveBeenCalled();
  });

  it("returns 400 when items is empty array", async () => {
    (requireSession as ReturnType<typeof vi.fn>).mockResolvedValue(adminUser);

    const req = new NextRequest("http://localhost/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [] }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error).toBe("No items provided");
    expect(prisma.item.createMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/import — matching existing items", () => {
  const existing = {
    id: "item1", label: "P1", assetCode: "NIL", type: "Projector", brand: "Epson",
    model: null, serial: "SN1", locationName: "HALL", cost: 1200,
    warrantyEnd: new Date("2027-06-15"), loanable: false, remark: "line 1\nline 2", comment: null,
  };
  const same = {
    label: "P1", assetCode: "NIL", type: "Projector", brand: "Epson", model: "",
    serial: "SN1", location: "HALL", cost: "1200.00", warrantyEnd: "2027-06-15",
    status: "Operational", loanable: false, remark: "line 1\r\nline 2", comment: "",
  };
  const mock = (fn: unknown) => fn as ReturnType<typeof vi.fn>;

  const run = async (inDb: unknown[], items: unknown[], extra = {}) => {
    mock(prisma.item.findMany).mockResolvedValue(inDb);
    mock(prisma.item.createMany).mockImplementation(async (a: { data: unknown[] }) => ({ count: a.data.length }));
    const res = await POST(
      new NextRequest("http://localhost/api/import", {
        method: "POST",
        body: JSON.stringify({ items, ...extra }),
      })
    );
    return res.json();
  };
  const created = () => mock(prisma.item.createMany).mock.calls[0]?.[0].data ?? [];
  const updates = () => mock(prisma.item.update).mock.calls.map((c) => c[0]);

  beforeEach(() => {
    vi.clearAllMocks();
    mock(requireSession).mockResolvedValue(adminUser);
  });

  it("skips unchanged items and creates only the new one, with type and warranty", async () => {
    const data = await run([existing], [
      same,
      { ...same, label: "New", serial: "SN2", type: "iPad", warrantyEnd: "2028-01-02" },
    ]);
    expect(data).toMatchObject({ imported: 1, updated: 0, skipped: 1 });
    expect(created()).toHaveLength(1);
    expect(created()[0]).toMatchObject({
      label: "New", type: "iPad", warrantyEnd: new Date("2028-01-02"), schoolId: "sch_1",
    });
  });

  it("updates changed details but never room or status, and blanks erase nothing", async () => {
    const data = await run([existing], [
      { ...same, brand: "Sony", remark: "", warrantyEnd: "", location: "Spare", status: "Faulty", loanable: null },
    ]);
    expect(data).toMatchObject({ imported: 0, updated: 1, skipped: 0 });
    expect(updates()).toEqual([{ where: { id: "item1" }, data: { brand: "Sony" } }]);
  });

  it("matches items without a serial by label and asset code, one row per item", async () => {
    const noSerial = { ...existing, serial: null, label: "Cable", assetCode: null };
    const row = { ...same, serial: "", label: "Cable", assetCode: "" };
    const data = await run([noSerial], [row, row]);
    expect(data).toMatchObject({ imported: 1, updated: 0, skipped: 1 });
  });

  it("treats NIL-style serials as no serial", async () => {
    const data = await run([], [
      { ...same, label: "A", serial: "NIL" },
      { ...same, label: "B", serial: "n/a" },
    ]);
    expect(data).toMatchObject({ imported: 2, skipped: 0 });
  });

  it("tells apart items that share a serial by label", async () => {
    const data = await run(
      [existing, { ...existing, id: "item2", label: "P2" }],
      [{ ...same, label: "P2", brand: "Sony" }, same]
    );
    expect(data).toMatchObject({ imported: 0, updated: 1, skipped: 1 });
    expect(updates()[0].where).toEqual({ id: "item2" });
  });

  it("fills in a serial added to an item that had none", async () => {
    const data = await run([{ ...existing, serial: null }], [{ ...same, serial: "SN9" }]);
    expect(data).toMatchObject({ imported: 0, updated: 1 });
    expect(updates()[0].data).toEqual({ serial: "SN9" });
  });

  it("ignores characters that Excel damaged", async () => {
    const data = await run(
      [{ ...existing, type: "📦 Others", assetCode: "0012345" }],
      [{ ...same, type: "?? Others", assetCode: "12345" }]
    );
    expect(data).toMatchObject({ imported: 0, updated: 0, skipped: 1 });
  });

  it("reports what would happen without writing on a dry run", async () => {
    const data = await run([existing], [{ ...same, brand: "Sony" }, { ...same, label: "N", serial: "SN2" }], { dryRun: true });
    expect(data).toMatchObject({ imported: 1, updated: 1, skipped: 0, changes: [{ label: "P1", fields: ["brand"] }] });
    expect(prisma.item.createMany).not.toHaveBeenCalled();
    expect(prisma.item.update).not.toHaveBeenCalled();
  });
});

describe("GET /api/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 with Content-Type text/csv", async () => {
    (requireSession as ReturnType<typeof vi.fn>).mockResolvedValue(adminUser);
    (prisma.item.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: "item1",
        label: "Projector A",
        assetCode: "ASS001",
        type: "Projector",
        brand: "Epson",
        model: "EB-X51",
        serial: "SN123",
        locationName: "HALL",
        cost: 1200,
        warrantyEnd: new Date("2025-12-31"),
        status: "Operational",
        loanable: false,
        loanedTo: null,
        remark: null,
        comment: null,
        faults: [],
        repairs: [],
      },
    ]);

    const req = new NextRequest("http://localhost/api/export");
    const res = await GET_EXPORT(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");

    const text = await res.text();
    expect(text).toContain("Label");
    expect(text).not.toContain('"ID"');
    expect(text).toContain("Projector A");
  });
});

describe("GET /api/reports", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 with stats, byType, byBrand, warrantyExpired", async () => {
    (requireSession as ReturnType<typeof vi.fn>).mockResolvedValue(adminUser);

    const pastDate = new Date("2020-01-01");
    (prisma.item.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: "item1",
        label: "Projector A",
        type: "Projector",
        brand: "Epson",
        model: "EB-X51",
        status: "Operational",
        isLoaned: false,
        warrantyEnd: pastDate,
        locationName: "HALL",
      },
      {
        id: "item2",
        label: "iPad 1",
        type: "iPad",
        brand: "Apple",
        model: "iPad 10",
        status: "Faulty",
        isLoaned: true,
        warrantyEnd: null,
        locationName: "Jeff",
      },
    ]);
    (prisma.fault.count as ReturnType<typeof vi.fn>).mockResolvedValue(1);

    const req = new NextRequest("http://localhost/api/reports");
    const res = await GET_REPORTS(req);
    const data = await res.json();

    expect(res.status).toBe(200);

    // stats shape
    expect(data).toHaveProperty("stats");
    expect(data).toHaveProperty("byType");
    expect(data).toHaveProperty("byBrand");
    expect(data).toHaveProperty("warrantyExpired");

    // stats values
    expect(data.stats.total).toBe(2);
    expect(data.stats.operational).toBe(1);
    expect(data.stats.faulty).toBe(1);
    expect(data.stats.loaned).toBe(1);
    expect(data.stats.openFaults).toBe(1);
    expect(data.stats.warrantyExpired).toBe(1);
    expect(data.stats.expiringSoon).toBe(0);

    // byType / byBrand
    expect(data.byType["Projector"]).toBe(1);
    expect(data.byType["iPad"]).toBe(1);
    expect(data.byBrand["Epson"]).toBe(1);
    expect(data.byBrand["Apple"]).toBe(1);

    // warrantyExpired list
    expect(data.warrantyExpired).toHaveLength(1);
    expect(data.warrantyExpired[0].label).toBe("Projector A");
  });

  it("counts expiringSoon items within 90 days", async () => {
    (requireSession as any).mockResolvedValue({
      id: "user1",
      role: "SCHOOL_ADMIN",
      schoolId: "sch_1",
    });

    const soon = new Date();
    soon.setDate(soon.getDate() + 30);

    (prisma.item.findMany as any).mockResolvedValue([
      { id: "i1", type: "Projector", brand: "Sony", status: "Operational", isLoaned: false, warrantyEnd: soon, label: "P01", model: "M1", locationName: "Room A" },
    ]);
    (prisma.fault.count as any).mockResolvedValue(0);

    const req = new NextRequest("http://localhost/api/reports");
    const res = await GET_REPORTS(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.stats.expiringSoon).toBe(1);
    expect(data.stats.warrantyExpired).toBe(0);
  });
});
