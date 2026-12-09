import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import {
  isPortalActiveFor,
  resetPortalActiveCacheForTests,
} from "src/modules/integrations/tars-portal/portal-active.cache";

describe("portal active cache", () => {
  afterEach(() => resetPortalActiveCacheForTests());

  it("is fail-closed when global portal flag is off or cache is stale", () => {
    resetPortalActiveCacheForTests();
    assert.equal(isPortalActiveFor("UNIQUE"), false);
    assert.equal(isPortalActiveFor("ELITE"), false);
  });
});