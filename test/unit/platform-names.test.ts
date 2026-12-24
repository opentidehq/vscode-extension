import * as assert from "node:assert/strict";

import { PLATFORM_IDS, platformFlag, platformName } from "../../src/core/platformNames";

describe("platform names", () => {
  it("has a name for each of opentide's platforms", () => {
    // The registry's ids (opentide's crates/opentide-schema/src/platforms.rs).
    assert.deepEqual([...PLATFORM_IDS].sort(), [
      "bitdefender",
      "carbon_black_cloud",
      "crowdstrike",
      "datadog",
      "elastic",
      "exabeam",
      "google_secops",
      "graylog",
      "harfanglab",
      "microsoft_defender",
      "sentinel",
      "sentinel_one",
      "splunk",
      "sysdig",
    ]);
    for (const id of PLATFORM_IDS) assert.doesNotMatch(platformName(id).long, /_|^[a-z]/);
  });

  it("shows a platform it does not know by its id", () => {
    assert.deepEqual(platformName("new_siem"), { short: "new_siem", long: "new_siem" });
    assert.equal(platformFlag("google_secops"), "--google-secops");
  });
});
