// Local diagnostic only: no workbook, identifiers or credentials in Git, logs or fixtures.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { decodeTrips } from "../../src/modules/integrations/tars-portal/salik/export";

async function check() {
  const account=process.env.SALIK_TEST_ACCOUNT;
  const path=process.argv[2];
  if(!account || !path) throw Error("Provide SALIK_TEST_ACCOUNT and local XLS path");
  const file=await readFile(path);
  const x=await decodeTrips(file,account);
  assert.equal(new Set(x.rows.map(r=>r.ref)).size,x.rows.length);
  assert.equal(x.gross,x.rows.reduce((s,r)=>s+r.amount,0));
  assert.equal(x.gross,x.vat+x.net);
  assert(x.rows.every(r=>r.at.endsWith("+04:00") && Number.isFinite(Date.parse(r.at))));
  await assert.rejects(decodeTrips(file,account+"0"),/WRONG_COMPANY/);
  await assert.rejects(decodeTrips(file.subarray(0,128),account));
  console.log({trips:x.rows.length,free:x.rows.filter(r=>!r.amount).length,
    grossFils:x.gross,vatFils:x.vat,netFils:x.net,
    postedLater:x.rows.filter(r=>r.at.slice(0,10)!==r.posted).length});
}
void check();
