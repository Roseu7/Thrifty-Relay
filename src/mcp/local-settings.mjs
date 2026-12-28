import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Keep the restrictions of an existing installation, without creating or rewriting its config.
const defaults = {
  allowedDirectories: [],
  blockedCommands: ("mkfs format mount umount fdisk dd parted diskpart sudo su passwd adduser useradd " +
    "usermod groupadd chsh visudo shutdown reboot halt poweroff init iptables firewall netsh " +
    "sfc bcdedit reg net sc runas cipher takeown").split(" "),
  defaultShell: process.platform === "win32" ? "powershell.exe" : process.env.SHELL || "/bin/sh",
  fileReadLineLimit: 1000,
};

export async function localSettings() {
  const file = path.join(os.homedir(), ".claude-server-commander", "config.json");
  let raw;
  try { raw = await fs.readFile(file, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return defaults; throw error; }
  let saved;
  try { saved = JSON.parse(raw.replace(/^\uFEFF/, "")); }
  catch { throw new Error("LOCAL_SETTINGS_INVALID"); }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("LOCAL_SETTINGS_INVALID");
  const settings = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = Object.hasOwn(saved, key) ? saved[key] : fallback;
    if (Array.isArray(fallback)
      ? !Array.isArray(value) || value.some(entry => typeof entry !== "string" || !entry.trim())
      : typeof value !== typeof fallback) throw new Error("LOCAL_SETTINGS_INVALID: " + key);
    settings[key] = value;
  }
  return settings;
}

export async function localPath(input, settings) {
  if (typeof input !== "string" || !input.trim() || input.includes("\0")) throw new Error("Invalid local path");
  const file = path.resolve(input);
  const { allowedDirectories } = settings ?? await localSettings();
  if (!allowedDirectories.length || allowedDirectories.includes("/")) return file;
  // Writes may create parents, but an unresolved link must never be treated as a missing file.
  let parent = file;
  for (;;) {
    try { await fs.lstat(parent); break; }
    catch (error) {
      if (error.code !== "ENOENT" || path.dirname(parent) === parent) throw error;
      parent = path.dirname(parent);
    }
  }
  const real = path.resolve(await fs.realpath(parent), path.relative(parent, file));
  for (const root of allowedDirectories) {
    if (!path.isAbsolute(root)) continue;
    const base = await fs.realpath(root).catch(() => null);
    if (!base) continue;
    const relative = path.relative(base, real);
    if (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) return file;
  }
  throw new Error("Path is outside allowedDirectories");
}
