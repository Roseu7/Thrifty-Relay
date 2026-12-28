import { spawn } from "node:child_process";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const officeEntrypoint = fileURLToPath(new URL("./search-office-file.mjs", import.meta.url));
const MAX_ARGUMENT_CHARS = 8192;

async function* processRecords(executable, args, separator, signal, successCodes) {
  signal.throwIfAborted();
  const child = spawn(executable, args, {
    signal, env: getDefaultEnvironment(), windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
  });
  let error;
  child.on("error", failure => { error = failure; });
  const closed = new Promise(resolve => child.once("close", resolve));
  let pending = "";
  try {
    child.stdout.setEncoding("utf8");
    for await (const chunk of child.stdout) {
      signal.throwIfAborted();
      const records = (pending + chunk).split(separator);
      pending = records.pop();
      if (pending.length > 1024 * 1024) throw new Error("SEARCH_RECORD_TOO_LARGE");
      yield* records;
    }
    const code = await closed;
    signal.throwIfAborted();
    if (error || !successCodes.includes(code)) throw new Error("SEARCH_PROCESS_FAILED");
    if (pending) yield pending;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}

export async function searchAdmittedFiles(step, { root, admitFile, signal }) {
  const limit = step.max_results ?? 30;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error("Invalid search limit");
  // Only another admitted result proves that the visible page was truncated.
  const maxResults = limit + 1;
  const content = step.search_type !== "files";
  const ignoreCase = step.ignore_case !== false;
  const filters = (step.file_pattern ?? "").split("|").map(pattern => pattern.trim()).filter(Boolean);
  const glob = content || !ignoreCase ? "--glob" : "--iglob";
  const listing = ["--files", "--null", "--no-ignore"];
  // Directory-local ignore files and global ripgrep configuration may themselves
  // be outside the read policy. Discovery uses names only and honors explicit globs.
  if (step.include_hidden !== false) listing.push("--hidden");
  for (const filter of filters) listing.push(glob, filter);
  if (!content) {
    const exactName = /\.[a-zA-Z0-9]+$/.test(step.pattern);
    const isGlob = /[*?\[\]{}]/.test(step.pattern);
    listing.push(glob, exactName || isGlob ? step.pattern : "*" + step.pattern + "*");
  }

  const { rgPath } = await import("@vscode/ripgrep");
  const ripgrep = (args, separator) =>
    processRecords(rgPath, ["--no-config", "--no-follow", ...args], separator, signal, [0, 1]);
  const search = ["--json", "--line-number", "--max-depth", "0", "--max-count", String(maxResults)];
  if (ignoreCase) search.push("--ignore-case");
  if (step.literal_search) search.push("--fixed-strings");
  const contextLines = step.context_lines ?? 3;
  if (contextLines) search.push("--context", String(contextLines));
  search.push("--", step.pattern);

  const results = [];
  let batch = [];
  let argumentChars = 0;
  async function searchBatch() {
    if (!batch.length) return;
    for await (const line of ripgrep([...search, ...batch], "\n")) {
      const { type, data } = JSON.parse(line);
      if (type !== "match" && type !== "context") continue;
      const body = (type === "match" ? data.submatches[0]?.match.text : null) ??
        data.lines.text ?? Buffer.from(data.lines.bytes, "base64").toString("utf8");
      results.push(`📄 ${data.path.text}:${data.line_number} - ${body.trimEnd().slice(0, 100)}`);
      if (results.length >= maxResults) break;
    }
    batch = [];
    argumentChars = 0;
  }

  for await (const candidate of ripgrep([...listing, "--", root], "\0")) {
    const file = await admitFile(candidate);
    if (!file) continue;
    if (!content) {
      results.push("📁 " + candidate);
    } else if (/\.(xlsx?|xlsm|xlsb|docx)$/i.test(file) &&
        (candidate === root || filters.some(filter => filter.toLowerCase().includes(path.extname(file).toLowerCase())))) {
      const args = [officeEntrypoint, file, step.pattern, String(ignoreCase), String(maxResults - results.length), String(!!step.literal_search)];
      for await (const record of processRecords(process.execPath, args, "\n", signal, [0])) {
        const { file, line, match } = JSON.parse(record);
        results.push(`📄 ${file}:${line} - ${match}`);
      }
    } else {
      // Stay below the Windows command line limit even when paths require quoting.
      if (argumentChars + file.length * 2 > MAX_ARGUMENT_CHARS) await searchBatch();
      if (results.length >= maxResults) break;
      batch.push(file);
      argumentChars += file.length * 2 + 3;
    }
    if (results.length >= maxResults) break;
  }
  if (results.length < maxResults) await searchBatch();
  const truncated = results.length > limit;
  if (truncated) results.pop();
  return { results, notice: truncated ? `Stopped at maxResults (${limit}): more results available.` : "" };
}
