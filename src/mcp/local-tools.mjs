import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { searchAdmittedFiles } from "./admitted-search.mjs";
import { fileTool } from "./local-files.mjs";
import { processTool } from "./local-process.mjs";
import { localPath, localSettings } from "./local-settings.mjs";

const files = ["read_file", "read_multiple_files", "write_file", "edit_block", "write_pdf",
  "create_directory", "list_directory", "move_file", "get_file_info"];
const processes = ["start_process", "read_process_output", "interact_with_process", "force_terminate",
  "list_sessions", "list_processes", "kill_process"];
const mutating = new Set(["write_file", "edit_block", "write_pdf", "create_directory", "move_file",
  "start_process", "interact_with_process", "force_terminate", "kill_process"]);
const searches = ["start_search", "get_more_search_results", "stop_search", "list_searches"];
export const toolNames = [...files, ...processes, ...searches, "get_config"];

export async function search(step, context, admission) {
  const timeout = AbortSignal.timeout(step.timeout_ms ?? 15000);
  const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
  const root = await localPath(admission?.root ?? step.path);
  return searchAdmittedFiles(step, { root, signal,
    admitFile: admission?.admitFile ?? (async file => (await fs.lstat(file)).isFile() ? file : null) });
}

const jobs = new Map();
function searchTool(name, args, context) {
  if (name === "list_searches") return Array.from(jobs, ([id, job]) => id + ": " + job.status).join("\n");
  if (name === "start_search") {
    for (const [id, job] of jobs) if (jobs.size >= 16 && job.status !== "RUNNING") jobs.delete(id);
    if (jobs.size >= 16) throw new Error("Too many searches");
    const id = randomUUID();
    const controller = new AbortController();
    const job = { status: "RUNNING", controller, results: [] };
    jobs.set(id, job);
    const signal = context.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal;
    search({ path: args.path, pattern: args.pattern, search_type: args.searchType ?? "files",
      file_pattern: args.filePattern, ignore_case: args.ignoreCase, include_hidden: args.includeHidden ?? false,
      max_results: Math.min(10000, args.maxResults || 10000), context_lines: args.contextLines,
      timeout_ms: args.timeout_ms, literal_search: args.literalSearch }, { signal })
      .then(({ results, notice }) => { Object.assign(job, { results, notice, status: "COMPLETED" }); })
      .catch(() => { job.status = signal.aborted ? "CANCELLED" : "FAILED"; });
    return "Started search session: " + id;
  }
  const job = jobs.get(args.sessionId);
  if (!job) throw new Error("Unknown search session");
  if (name === "stop_search" && job.status === "RUNNING") {
    job.controller.abort();
    job.status = "CANCELLED";
  }
  const offset = args.offset ?? 0;
  return ["Status: " + job.status, "Total results: " + job.results.length,
    ...(job.notice ? [job.notice] : []),
    ...job.results.slice(offset).slice(0, args.length ?? 100)].join("\n");
}

export async function callLocal(name, args, context) {
  try {
    context.signal?.throwIfAborted();
    let data;
    if (files.includes(name)) data = await fileTool(name, args, context.signal);
    else if (processes.includes(name)) data = await processTool(name, args, context.signal);
    else if (searches.includes(name)) data = searchTool(name, args, context);
    else if (name === "get_config") data = JSON.stringify(await localSettings());
    else throw new Error("Unknown local tool: " + name);
    return { content: Array.isArray(data) ? data : [{ type: "text", text: data }] };
  } catch (error) {
    return { isError: true, execution_unknown: mutating.has(name) && error.execution_unknown !== false, content: [{ type: "text", text: String(error) }] };
  }
}
