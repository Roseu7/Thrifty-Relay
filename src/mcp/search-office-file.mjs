import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [file, pattern, ignoreCase, maxResults] = process.argv.slice(2);
const packageFile = import.meta.resolve("@wonderwhy-er/desktop-commander/package.json");
const commanderRequire = createRequire(packageFile);
const { version } = commanderRequire("./package.json");
if (version !== "0.3.6") throw new Error("SEARCH_OFFICE_VERSION_UNSUPPORTED");
const { SearchManager } = await import(pathToFileURL(commanderRequire.resolve("./dist/search-manager.js")).href);
const manager = new SearchManager();
// The caller has already admitted this file. The pinned parsers call these
// methods to discover inputs, so neither parser can walk the original tree.
manager.findDocxFiles = manager.findExcelFiles = async () => [file];
let remaining = Number(maxResults);
const sink = {
  isStopped: () => remaining <= 0,
  onMatch({ file, line, match }) {
    if (remaining <= 0) return;
    remaining--;
    process.stdout.write(JSON.stringify({ file, line, match: match.slice(0, 100) }) + "\n");
  },
  couldNotRead(_kind, _file, error) { throw error; },
};
if (file.toLowerCase().endsWith(".docx")) {
  await manager.searchDocxFiles(file, pattern, ignoreCase === "true", sink);
} else {
  await manager.searchExcelFiles(file, pattern, ignoreCase === "true", sink);
}
