// The temp folders of the tools tests: one new folder per call, removed when the test (or suite) that asked for it ends.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * A new, empty folder under the system temp folder, named after `what`. `scope` is the test context (anything with
 * `after`). The removal never throws: it runs in a teardown, where a throw would replace the test's own failure, so a
 * folder that cannot be removed is named in a warning instead.
 */
export function ownedDir(scope, what) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dew-mods-${what}-`));
  scope.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      process.emitWarning(`the test folder ${dir} was not removed: ${error.message}`);
    }
  });
  return dir;
}
