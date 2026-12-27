// Claim a top-level entry only after the previous subtree is complete.
// Each worker has its own listing copy and the workers share just the cursor.
export function* claimStoreEntries(entries, cursor) {
  for (;;) {
    const index = Atomics.add(cursor, 0, 1);
    if (index >= entries.length) return;
    yield entries[index];
  }
}
