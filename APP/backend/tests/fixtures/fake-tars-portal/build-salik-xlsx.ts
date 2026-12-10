import ExcelJS from "exceljs";

export async function buildSalikTripXlsx(rows: Array<{
  date: string;
  time: string;
  plate: string;
  gate: string;
  direction: string;
  amount: number;
}>): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Trips");
  sheet.addRow(["Date", "Time", "Plate Number", "Toll Gate", "Direction", "Amount"]);
  for (const row of rows) {
    sheet.addRow([row.date, row.time, row.plate, row.gate, row.direction, row.amount]);
  }
  const array = await workbook.xlsx.writeBuffer();
  return Buffer.from(array);
}