import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function assertReleaseMetadataRequest(options) {
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(options.headers, { Accept: 'application/vnd.github+json' });
  assert.ok(options.signal instanceof AbortSignal);
}

// Comparing raw indexOf results passes vacuously when a marker is missing (-1),
// so ordering checks assert presence first. The script quality gate enforces this.
// The sequence is a string (markers are substrings) or an array (markers are items).
export function assertInOrder(sequence, markers, message = 'markers out of order') {
  const positions = markers.map((marker) => sequence.indexOf(marker));
  const missing = markers.filter((_, index) => positions[index] < 0);
  assert.deepEqual(missing, [], `${message}: missing ${JSON.stringify(missing)}`);
  for (let index = 1; index < positions.length; index += 1) {
    assert.ok(positions[index - 1] < positions[index],
      `${message}: ${JSON.stringify(markers[index - 1])} must precede ${JSON.stringify(markers[index])}`);
  }
}

export function temporaryDirectory(t, prefix) {
  const directory = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    // Verify the cleanup target is the temporary directory created by this test.
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith(prefix));
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}
