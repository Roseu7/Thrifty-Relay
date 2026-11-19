import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [file, pattern, ignoreCase, maxResults] = process.argv.slice(2);
const packageFile = import.meta.resolve("@wonderwhy-er/desktop-commander/package.json");
const commanderRequire = createRequire(packageFile);
const { version } = commanderRequire("./package.json");
if (version !== "0.2.52") throw new Error("SEARCH_OFFICE_VERSION_UNSUPPORTED");
const { SearchManager } = await import(pathToFileURL(commanderRequire.resolve("./dist/search-manager.js")).href);
const manager = new SearchManager();
// The caller has already admitted this file. The pinned parsers call these
// methods to discover inputs, so neither parser can walk the original tree.
manager.findDocxFiles = manager.findExcelFiles = async () => [file];
const matches = file.toLowerCase().endsWith(".docx")
  ? await manager.searchDocxFiles(file, pattern, ignoreCase === "true", Number(maxResults))
  : await manager.searchExcelFiles(file, pattern, ignoreCase === "true", Number(maxResults));
for (const { file, line, match } of matches) {
  process.stdout.write(JSON.stringify({ file, line, match: match.slice(0, 100) }) + "\n");
}
