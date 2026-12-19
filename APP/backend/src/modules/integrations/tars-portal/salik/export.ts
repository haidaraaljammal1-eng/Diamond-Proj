import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { validateRows, type RecordRow } from "./read-model";

export type ExportReport = { account:string; start:string; end:string; rows:RecordRow[];
  gross:number; net:number; vat:number };

export async function decodeTrips(bytes:Buffer, account:string):Promise<ExportReport> {
  if (!bytes.length || bytes.length > 5242880) throw Error("EXPORT_SIZE");
  const text = await new Promise<string>((ok, fail) => {
    const child = spawn(process.platform === "win32" ? "python" : "python3",
      ["-I",resolve(process.cwd(),"scripts","salik-xls.py")],
      { env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT },
        stdio: ["pipe","pipe","ignore"], timeout: 15000, windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on("data", (chunk:Buffer) => {
      size += chunk.length;
      if (size > 12_000_000) child.kill();
      else chunks.push(chunk);
    });
    const reject = () => fail(Error("EXPORT_INVALID"));
    child.on("error",reject);
    child.stdin.on("error",reject);
    child.on("close", code => {
      if (code !== 0 || size > 12_000_000) reject();
      else ok(Buffer.concat(chunks).toString("utf8"));
    });
    child.stdin.end(bytes);
  });
  const result = JSON.parse(text) as ExportReport;
  if (result.account !== account) throw Error("WRONG_COMPANY");
  validateRows(result.rows);
  return result;
}
