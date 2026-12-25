#!/usr/bin/env node
// The tests against a real opentide, all but the @owed ones: a failure is a defect of that opentide.
//   OPENTIDE_TEST_BIN=<opentide> npm run test:opentide
// opentide's release pipeline runs it on each build before it is published (docs/PACKAGING.md).
import { runRealTests } from "./real-opentide-lib.mjs";

process.exitCode = runRealTests({ owed: false });
