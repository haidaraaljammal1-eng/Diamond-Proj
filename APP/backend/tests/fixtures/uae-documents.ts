import PDFDocument from "pdfkit";
import { testFiles } from "src/modules/integrations/tars-portal/job-document";
import type { FastifyInstance } from "fastify";
export async function fixtureDocuments(app: FastifyInstance, company: number, contract: string) {
  const pdf = new PDFDocument({ info: { Title: "Synthetic rental" } });
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    pdf.on("data", (chunk) => chunks.push(chunk));
    pdf.on("end", resolve);
    pdf.on("error", reject);
  });
  pdf.text("SYNTHETIC TEST ONLY").end();
  await done;
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const map = testFiles.get(app.prisma) ?? new Map();
  testFiles.set(app.prisma, map);
  for (const slot of ["contract", "passport", "license", "driverIdentity", "driverLicense"]) {
    map.set(
      [company, contract, slot].join(":"),
      slot === "contract"
        ? { bytes: Buffer.concat(chunks), mime: "application/pdf" }
        : { bytes: image, mime: "image/png" },
    );
  }
}
