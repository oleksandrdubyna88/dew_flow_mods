import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

import { EXIT } from "../../promote-release.mjs";
import { changedTo, ciRun, scene } from "../promote-release.fixture.mjs";

// Rerun when the push in promote-release.mjs, the check of the remote after it, or a ruleset for tags changes.
test("when GitHub refuses the version tag, release does not move either, and the push is not reported as done", (t) => {
  const s = scene(t);
  s.release(s.second);
  const sha = s.advance(changedTo("1.6.1"));
  s.github({ runs: [ciRun(sha)] });
  const before = s.refs();
  // an `update` hook judges each ref on its own, as a ruleset does
  fs.writeFileSync(path.join(s.remote, "hooks", "update"), '#!/bin/sh\ncase "$1" in refs/tags/*) exit 1;; esac\n', { mode: 0o755 });
  const { code, out } = s.promote(sha);
  assert.equal(code, EXIT.UNDECIDED, out);
  assert.deepEqual(s.refs(), before);
});
