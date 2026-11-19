import fs from "node:fs/promises";
import { caseFold } from "../platform/index.mjs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";

// Apply a batch only after every edit has been checked against the current files.
// This intentionally handles existing UTF-8 text files, not binary files or deletes.
async function stagePatch(files) {
  const staged = [];
  const paths = new Set();
  let editCount = 0;

  for (const entry of files) {
    const file = path.resolve(entry.path);
    if (!path.isAbsolute(entry.path)) throw new Error("Patch requires an absolute file path: " + entry.path);
    const key = caseFold(file);
    if (paths.has(key)) throw new Error("Duplicate file in patch: " + file);
    paths.add(key);

    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Patch requires a regular file with one link: " + file);
    if (stat.mode & 0o7000) throw new Error("Patch refuses special permission bits: " + file);
    const originalBytes = await fs.readFile(file);
    const original = originalBytes.toString("utf8");
    if (!Buffer.from(original, "utf8").equals(originalBytes)) {
      throw new Error("Patch refuses a non-UTF-8 file: " + file);
    }
    if (entry.sha256) {
      const actual = createHash("sha256").update(originalBytes).digest("hex");
      if (actual !== entry.sha256.toLowerCase()) throw new Error("Patch SHA-256 mismatch: " + file);
    }

    let updated = original;
    for (const edit of entry.edits) {
      const oldText = edit.old_string;
      if (!oldText) throw new Error("Patch old_string cannot be empty: " + file);
      const matches = updated.split(oldText).length - 1;
      const expected = edit.expected_replacements ?? 1;
      if (matches !== expected) {
        throw new Error("Patch match count " + matches + " (expected " + expected + "): " + file);
      }
      updated = updated.split(oldText).join(edit.new_string);
      editCount++;
    }
    staged.push({
      file, stat, originalBytes, updatedBytes: Buffer.from(updated, "utf8"),
      temp: file + ".thriftyrelay-" + process.pid + "-" + randomBytes(5).toString("hex") + ".tmp",
    });
  }

  return { staged, editCount };
}

export async function applyPatch(files) {
  const { staged, editCount } = await stagePatch(files).catch(error => {
    throw Object.assign(error, { execution_unknown: false });
  });
  const committed = [];
  const created = [];
  const rollbackErrors = [];
  try {
    // Prepare all new versions before touching any original.
    for (const item of staged) {
      const handle = await fs.open(item.temp, "wx", 0o600);
      created.push(item);
      try {
        await handle.writeFile(item.updatedBytes);
        const owner = await handle.stat();
        if (owner.uid !== item.stat.uid || owner.gid !== item.stat.gid) await handle.chown(item.stat.uid, item.stat.gid);
        await handle.chmod(item.stat.mode & 0o777);
        item.replacement = await handle.stat();
      } finally { await handle.close(); }
    }
    for (const item of staged) {
      // Refuse to overwrite concurrent edits.
      const current = await fs.readFile(item.file);
      const stat = await fs.lstat(item.file);
      if (stat.dev !== item.stat.dev || stat.ino !== item.stat.ino || stat.mode !== item.stat.mode ||
          stat.uid !== item.stat.uid || stat.gid !== item.stat.gid || stat.nlink !== 1 || !current.equals(item.originalBytes)) throw new Error("Patch file changed while staging: " + item.file);
      await fs.rename(item.temp, item.file);
      committed.push(item);
    }
  } catch (error) {
    for (const item of committed.reverse()) {
      try {
        const handle = await fs.open(item.file, "r+");
        try {
          const stat = await handle.stat();
          if (stat.dev !== item.replacement.dev || stat.ino !== item.replacement.ino || stat.nlink !== 1 ||
              stat.mode !== item.replacement.mode || !(await handle.readFile()).equals(item.updatedBytes)) {
            throw new Error("file changed after patch");
          }
          await handle.truncate(0);
          let offset = 0;
          while (offset < item.originalBytes.length) {
            const { bytesWritten } = await handle.write(item.originalBytes, offset, item.originalBytes.length - offset, offset);
            if (!bytesWritten) throw new Error("rollback write made no progress");
            offset += bytesWritten;
          }
        } finally { await handle.close(); }
      } catch (rollbackError) {
        rollbackErrors.push(item.file + ": " + String(rollbackError));
      }
    }
    throw Object.assign(new Error(
      "Patch failed: " + String(error) +
      (rollbackErrors.length ? "; ROLLBACK INCOMPLETE: " + rollbackErrors.join("; ") : "; committed files restored")
    ), { execution_unknown: rollbackErrors.length > 0 });
  } finally {
    for (const item of created) await fs.unlink(item.temp).catch(() => {});
  }

  return "patch: OK (" + staged.length + " files, " + editCount + " edits)";
}
