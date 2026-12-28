import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { localPath, localSettings } from "./local-settings.mjs";
import { applyPatch } from "./patch.mjs";
import { MAX_IMAGE_BYTES } from "./image-content.mjs";

const imageTypes = new Map([[".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"],
  [".gif", "image/gif"], [".webp", "image/webp"]]);
const documents = new Set([".docx", ".xlsx", ".xlsm", ".xls", ".pdf"]);
const maxBytes = 64 * 1024 * 1024;
const text = value => ({ type: "text", text: value });

async function readFile(args, signal) {
  let bytes, ext, mime;
  const settings = await localSettings();
  if (args.isUrl === true) {
    const url = new URL(args.path);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Expected HTTP(S) URL");
    const timeout = AbortSignal.timeout(30000);
    const response = await fetch(url, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("Download exceeds limit");
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
    ext = path.extname(url.pathname).toLowerCase();
    mime = response.headers.get("content-type")?.split(";")[0];
    if (mime === "application/pdf") ext = ".pdf";
  } else {
    const file = await localPath(args.path, settings);
    ext = path.extname(file).toLowerCase();
    const info = await fs.stat(file);
    if (!info.isFile() || info.size > maxBytes) throw new Error("Expected a regular file up to 64 MiB");
    bytes = await fs.readFile(file, { signal });
  }
  const mimeType = imageTypes.get(ext) || [...imageTypes.values()].find(type => type === mime);
  if (mimeType) {
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Image exceeds limit");
    return [{ type: "image", data: bytes.toString("base64"), mimeType }];
  }
  const offset = args.offset ?? 0, length = args.length ?? settings.fileReadLineLimit;
  if (!Number.isInteger(offset) || !Number.isInteger(length) || length < 1) throw new Error("Invalid read range");
  if (documents.has(ext)) {
    const { readDocument, readPdf } = await import("./local-documents.mjs");
    if (ext === ".pdf") return readPdf(bytes, { offset, length });
    return [text(await readDocument(ext, bytes, { ...args, offset, length }))];
  }
  if (bytes.subarray(0, 8192).includes(0)) throw new Error("Binary file");
  // Count and locate the requested range without allocating an array for every line.
  // A final LF terminates the last line. It does not start another one.
  let total = bytes.length > 0 && bytes.at(-1) !== 10 ? 1 : 0;
  for (const byte of bytes) if (byte === 10) total++;
  const start = offset < 0 ? Math.max(0, total + offset) : Math.min(total, offset);
  const end = offset < 0 ? total : Math.min(total, start + length);
  let from = 0, to = bytes.length;
  for (let i = 0; i < start && from < bytes.length; i++) {
    const nl = bytes.indexOf(10, from);
    from = nl === -1 ? bytes.length : nl + 1;
  }
  if (end < total) {
    to = from - 1;
    for (let i = start; i < end; i++) to = bytes.indexOf(10, to + 1);
  }
  if (end === total && to > from && bytes[to - 1] === 10) to--;
  if (to > from && bytes[to] === 10 && bytes[to - 1] === 13) to--;
  const selected = bytes.toString("utf8", from, to).replaceAll("\r\n", "\n");
  return [text("[Reading " + (end - start) + " lines from line " + start + " (total: " + total + ")]\n" + selected)];
}

function replacement(original, args) {
  if (!args.old_string || typeof args.old_string !== "string" || typeof args.new_string !== "string")
    throw new Error("Invalid edit");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const needle = original.includes(args.old_string) ? args.old_string : args.old_string.replace(/\r?\n/g, eol);
  const parts = original.split(needle);
  const expected = args.expected_replacements ?? 1;
  if (!Number.isSafeInteger(expected) || expected < 1 || parts.length - 1 !== expected)
    throw new Error("Expected " + expected + " occurrences but found " + (parts.length - 1));
  return parts.join(args.new_string.replace(/\r?\n/g, eol));
}

async function write(args, edit) {
  const file = await localPath(edit ? args.file_path : args.path);
  const ext = path.extname(file).toLowerCase();
  if ([".xls", ".xlsm", ".xlsb", ".pdf"].includes(ext)) throw new Error("Refusing lossy conversion; use XLSX or write_pdf");
  const append = args.mode === "append";
  if (!edit && (typeof args.content !== "string" || !["append", "rewrite"].includes(args.mode ?? "rewrite")))
    throw new Error("Invalid write arguments");
  if (!edit) await fs.mkdir(path.dirname(file), { recursive: true });
  if (documents.has(ext)) {
    const { editDocument, writeDocument } = await import("./local-documents.mjs");
    const existing = edit || append ? await fs.readFile(file).catch(error => {
      if (!edit && error.code === "ENOENT") return null;
      throw error;
    }) : null;
    const bytes = edit ? await editDocument(ext, existing, args, replacement) : await writeDocument(ext, args, existing);
    const temp = file + "." + randomUUID() + ".tmp";
    const info = await fs.lstat(file).catch(error => { if (error.code !== "ENOENT") throw error; });
    if (info && (!info.isFile() || info.nlink !== 1)) throw new Error("Expected regular file");
    const handle = await fs.open(temp, "wx", info?.mode ?? 0o600);
    try {
      try { await handle.writeFile(bytes); } finally { await handle.close(); }
      if (existing && !existing.equals(await fs.readFile(file))) throw new Error("Document changed");
      await fs.rename(temp, file);
    } finally { await fs.unlink(temp).catch(() => {}); }
  } else if (edit) {
    const bytes = await fs.readFile(file);
    const original = bytes.toString("utf8");
    const updated = replacement(original, args);
    // applyPatch rechecks both the digest and the original bytes before replacing the file.
    await applyPatch([{ path: file, sha256: createHash("sha256").update(bytes).digest("hex"),
      edits: [{ old_string: original, new_string: updated }] }]);
  } else {
    await fs.writeFile(file, args.content, { flag: append ? "a" : "w" });
  }
  return (edit ? "Edited " : "Wrote ") + file;
}

async function listDirectory(args, signal) {
  const root = await localPath(args.path);
  const depth = args.depth ?? 2;
  if (!Number.isInteger(depth) || depth < 0 || depth > 100) throw new Error("Invalid depth");
  const result = [];
  async function visit(dir, remaining) {
    if (!remaining) return;
    for await (const entry of await fs.opendir(dir)) {
      signal?.throwIfAborted();
      const file = path.join(dir, entry.name);
      if (result.length >= 10000) return;
      result.push((entry.isDirectory() ? "[DIR] " : "[FILE] ") + path.relative(root, file));
      if (entry.isDirectory() && !entry.isSymbolicLink()) await visit(file, remaining - 1);
    }
  }
  await visit(root, depth);
  if (result.length >= 10000) result.push("[listing truncated]");
  return result.join("\n");
}

export async function fileTool(name, args, signal) {
  switch (name) {
    case "read_file": return readFile(args, signal);
    case "read_multiple_files": {
      if (!Array.isArray(args.paths) || args.paths.length > 100) throw new Error("Invalid paths");
      const blocks = [];
      let remaining = maxBytes;
      for (const file of args.paths) {
        const result = await readFile({ path: file }, signal);
        for (const block of result) remaining -= Buffer.byteLength(block.text ?? block.data);
        if (remaining < 0) throw new Error("Combined output exceeds 64 MiB");
        blocks.push(text(file), ...result);
      }
      return blocks;
    }
    case "write_file": case "edit_block": return write(args, name === "edit_block");
    case "list_directory": return listDirectory(args, signal);
    case "create_directory": await fs.mkdir(await localPath(args.path), { recursive: true }); return "Directory created";
    case "move_file": await fs.rename(await localPath(args.source), await localPath(args.destination)); return "Moved";
    case "get_file_info": {
      const info = await fs.stat(await localPath(args.path));
      return JSON.stringify({ size: info.size, created: info.birthtime, modified: info.mtime,
        isDirectory: info.isDirectory(), isFile: info.isFile(), permissions: info.mode & 0o777 });
    }
    case "write_pdf": return (await import("./local-documents.mjs")).writePdf(args);
    default: throw new Error("Unknown file tool");
  }
}
