import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { slot } from "../../src/modules/integrations/tars-portal/salik/read-model";

test("Salik requires separate agreement between device and scheduled company grants", async () => {
  const dummy = "test-only-configuration-value-000000";
  for (const [key, value] of [
    ["JWT_ACCESS_SECRET", dummy],
    ["JWT_REFRESH_SECRET", dummy],
    ["COOKIE_SECRET", dummy],
    ["TWO_FACTOR_ENCRYPTION_KEY", dummy],
    ["DATABASE_URL", process.env.DATABASE_URL ?? "postgresql://invalid/haidara_test"],
    ["EMAIL_ENABLED", "false"],
    ["PUSHOVER_ENABLED", "false"],
  ] as const) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  const { readGrant } = await import("../../src/modules/integrations/tars-portal/salik/service");
  const keys=["TARS_PORTAL_ENABLED","SALIK_READ_ENABLED","TARS_UAE_DEVICES","SALIK_READ_GRANTS"];
  const restore=keys.map(k=>[k,process.env[k]] as const);
  const device=randomUUID();
  const workerId=device+"."+randomUUID();
  const prefix="testOnly";
  const request={headers:{authorization:"Bearer "+prefix+".mock","x-diamond-instance":workerId},
    ip:"192.0.2.3"} as unknown as FastifyRequest;
  const binding={device,prefix,company:7,mode:"LIVE_READ_ONLY",salikCompanies:[17]};
  const grant={device,prefix,companyId:17,ip:request.ip,code:slot(Date.now()).company,
    account:"1234567",expires:new Date(Date.now()+3600000).toISOString()};
  try {
    process.env.TARS_PORTAL_ENABLED="true";
    process.env.SALIK_READ_ENABLED="true";
    process.env.TARS_UAE_DEVICES=JSON.stringify([binding]);
    process.env.SALIK_READ_GRANTS=JSON.stringify([grant]);
    assert.equal(readGrant(request)?.companyId,17);
    for(const diff of [{device:randomUUID()},{ip:"192.0.2.6"},{prefix:"otherKey"},
      {expires:new Date(0).toISOString()},{companyId:18},
      {code:grant.code==="ELITE"?"UNIQUE":"ELITE"}]) {
      process.env.SALIK_READ_GRANTS=JSON.stringify([{...grant,...diff}]);
      assert.equal(readGrant(request),null);
    }
    process.env.SALIK_READ_GRANTS=JSON.stringify([grant,grant]);
    assert.equal(readGrant(request),null);
    process.env.SALIK_READ_GRANTS=JSON.stringify([grant]);
    for(const diff of [{mode:"DISCOVERY"},{salikCompanies:[]}]) {
      process.env.TARS_UAE_DEVICES=JSON.stringify([{...binding,...diff}]);
      assert.equal(readGrant(request),null);
    }
    process.env.TARS_UAE_DEVICES=JSON.stringify([binding]);
    process.env.SALIK_READ_ENABLED="false";
    assert.equal(readGrant(request),null);
    process.env.SALIK_READ_ENABLED="true";
    process.env.TARS_PORTAL_ENABLED="false";
    assert.equal(readGrant(request),null);
  } finally {
    for(const [key,value] of restore) {
      if(value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});
