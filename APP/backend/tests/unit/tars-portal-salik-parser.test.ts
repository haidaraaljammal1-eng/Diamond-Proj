import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { buildSalikTripXlsx } from "tests/fixtures/fake-tars-portal/build-salik-xlsx";
import { parseSalikExcelBuffer } from "src/modules/integrations/tars-portal/fines/salik-excel.parser";

describe("salik excel parser", () => {
  test("parses EN headers and converts Dubai local time to UTC", async () => {
    const buffer = await buildSalikTripXlsx([
      {
        date: "15/06/2026",
        time: "14:30:00",
        plate: "DUBAI A 91743",
        gate: "Gate 1",
        direction: "N",
        amount: 4,
      },
    ]);
    const parsed = await parseSalikExcelBuffer(buffer);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]!.amountAed, 400);
    assert.equal(parsed.rows[0]!.occurredAt.toISOString(), "2026-06-15T10:30:00.000Z");
  });

  test("preserves fractional Salik amounts as exact fils", async () => {
    const buffer = await buildSalikTripXlsx([
      {
        date: "15/06/2026",
        time: "14:30:00",
        plate: "DUBAI A 91743",
        gate: "Gate 1",
        direction: "N",
        amount: 4.2,
      },
      {
        date: "15/06/2026",
        time: "15:30:00",
        plate: "DUBAI A 91743",
        gate: "Gate 2",
        direction: "S",
        amount: 6.3,
      },
    ]);
    const parsed = await parseSalikExcelBuffer(buffer);
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0]!.amountAed, 420);
    assert.equal(parsed.rows[1]!.amountAed, 630);
    assert.equal(parsed.rows[0]!.occurredAt.toISOString(), "2026-06-15T10:30:00.000Z");
  });

  test("parses Arabic header variant and rejects total row", async () => {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Trips");
    sheet.addRow(["التاريخ", "الوقت", "رقم اللوحة", "البوابة", "الاتجاه", "المبلغ"]);
    sheet.addRow(["15/06/2026", "09:15:00", "A 11111", "G", "S", 6]);
    sheet.addRow(["Total", "", "", "", "", 6]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseSalikExcelBuffer(buffer);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rejected.length, 0);
  });

  test("keeps official zero-value crossings as history", async () => {
    const buffer = await buildSalikTripXlsx([
      {
        date: "15/06/2026",
        time: "09:00:00",
        plate: "A 22222",
        gate: "G",
        direction: "N",
        amount: 0,
      },
    ]);
    const parsed = await parseSalikExcelBuffer(buffer);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]!.amountAed, 0);
  });

  test("rejects row without amount", async () => {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Trips");
    sheet.addRow(["Date", "Time", "Plate Number", "Toll Gate", "Direction", "Amount"]);
    sheet.addRow(["15/06/2026", "09:00:00", "A 22222", "G", "N", ""]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseSalikExcelBuffer(buffer);
    assert.equal(parsed.rows.length, 0);
    assert.ok(parsed.rejected.some((r) => r.reason === "MISSING_AMOUNT"));
  });
});