import { describe, it, expect } from "vitest";
import { parseCsv, readItemsCsv } from "@/lib/import-csv";

describe("parseCsv", () => {
  it("keeps commas, quotes and line breaks inside a quoted cell", () => {
    expect(parseCsv('a,b\r\n"x, ""y""\r\nz",2\r\n')).toEqual([
      ["a", "b"],
      ['x, "y"\nz', "2"],
    ]);
  });
  it("keeps empty cells and drops blank lines and the byte order mark", () => {
    expect(parseCsv("\uFEFFa,b\n\n,\nx,\n")).toEqual([["a", "b"], ["x", ""]]);
  });
});

describe("readItemsCsv", () => {
  const header =
    '"Label","AssetCode","Type","Brand","Model","Serial","Location","Cost","WarrantyEnd","Status","Loanable","LoanedTo","Remark","Comment","OpenFaults","Repairs"';

  it("reads type and warranty from the app's own export", () => {
    const { items } = readItemsCsv(
      `${header}\n"P1","","Visualiser","","","S1","HALL","1200","2027-06-15","Operational","Yes","","","","0","0"`
    );
    expect(items[0]).toMatchObject({ label: "P1", type: "Visualiser", warrantyEnd: "2027-06-15", loanable: true });
  });

  it("does not turn a multi-line remark into extra items", () => {
    const { items } = readItemsCsv(
      `${header}\n"P1","","Projector","","","S1","HALL","","","Operational","No","","5th Warranty: 95\nTotal: Mounting+Projector, ""all in""","","0","0"\n"P2","","iPad","","","S2","HALL","","","Operational","No","","","","0","0"`
    );
    expect(items.map((i) => i.label)).toEqual(["P1", "P2"]);
    expect(items[0].remark).toBe('5th Warranty: 95\nTotal: Mounting+Projector, "all in"');
  });

  it("accepts friendly header names", () => {
    const { items } = readItemsCsv("Name,Item Type,Expiry Date,Remarks\nP1,iPad,2027-01-02,hi");
    expect(items[0]).toMatchObject({ label: "P1", type: "iPad", warrantyEnd: "2027-01-02", remark: "hi" });
  });

  it("reads Excel-style dates as day/month/year", () => {
    const { items, badDates } = readItemsCsv(
      "Label,WarrantyEnd\nA,15/6/2027\nB,3/4/27\nC,15-Jun-27\nD,15 June 2027\nE,soon\nF,31/2/2027\nG,"
    );
    expect(items.map((i) => i.warrantyEnd)).toEqual([
      "2027-06-15", "2027-04-03", "2027-06-15", "2027-06-15", "", "", "",
    ]);
    expect(badDates).toEqual(["E", "F"]);
  });

  it("switches to month/day/year when the file can only be read that way", () => {
    const { items } = readItemsCsv("Label,WarrantyEnd\nA,6/15/2027\nB,3/4/2027");
    expect(items.map((i) => i.warrantyEnd)).toEqual(["2027-06-15", "2027-03-04"]);
  });

  it("leaves blank cells blank instead of inventing values", () => {
    const { items } = readItemsCsv("Label,Type,Cost,Loanable\nA,,,");
    expect(items[0]).toMatchObject({ type: "", cost: "", loanable: null, location: "", status: "" });
  });

  it("throws when there is no Label column", () => {
    expect(() => readItemsCsv("foo,bar\n1,2")).toThrow();
  });
});
