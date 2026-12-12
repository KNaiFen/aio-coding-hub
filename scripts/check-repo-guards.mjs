import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, new URL("../", import.meta.url)), "utf8");
const readWorkflow = (name) => read(`.github/workflows/${name}.yml`);
const activeLines = (yaml) => yaml.split(/\r?\n/).filter((line) => !/^\s*(?:#|$)/.test(line));

// The protected workflow sections use two-space block mappings.
function block(lines, key, indent = 0) {
  const header = new RegExp(`^${" ".repeat(indent)}${key}:[ \\t]*(?:#.*)?$`);
  const start = lines.findIndex((line) => header.test(line));
  if (start === -1) return [];
  const prefix = " ".repeat(indent + 1);
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith(prefix)) end++;
  return lines.slice(start + 1, end);
}

const failures = [];
const guardCommand = "node scripts/require-github-actions.mjs";
const { scripts } = JSON.parse(read("package.json"));
if (scripts.preinstall !== guardCommand) {
  failures.push(`package.json: preinstall must be "${guardCommand}"`);
}
for (const [name, command] of Object.entries(scripts)) {
  if (["dev", "preview", "precommit", "prepush"].includes(name)) {
    failures.push(`package.json: scripts.${name} is forbidden`);
  } else if (name !== "preinstall" && !command.startsWith(`${guardCommand} && `)) {
    failures.push(`package.json: scripts.${name} must start with the Actions guard`);
  }
}

const { build } = JSON.parse(read("src-tauri/tauri.conf.json"));
if (Object.hasOwn(build, "beforeDevCommand")) {
  failures.push("src-tauri/tauri.conf.json: build.beforeDevCommand is forbidden");
}

const sync = activeLines(readWorkflow("sync-upstream"));
const permissions = block(sync, "permissions");
if (
  !permissions.some((line) => /^  contents: +read *(?:#.*)?$/.test(line)) ||
  permissions.some((line) => /\bwrite\b/.test(line.split(/ +#/, 1)[0]))
) {
  failures.push("sync-upstream.yml: top-level permissions must allow contents: read and no writes");
}
if (!sync.some((line) => /^ +permission-contents: +read *(?:#.*)?$/.test(line))) {
  failures.push("sync-upstream.yml: permission-contents must be read");
}
if (sync.some((line) => /\b(?:git\s+push|gh\s+pr\s+merge)\b/.test(line))) {
  failures.push("sync-upstream.yml: git push and gh pr merge are forbidden");
}

const devBuild = readWorkflow("dev-build");
const triggers = block(activeLines(devBuild), "on").filter((line) => /^  \S/.test(line));
if (triggers.length !== 1 || !/^  workflow_dispatch: *(?:#.*)?$/.test(triggers[0])) {
  failures.push("dev-build.yml: workflow_dispatch must be the only trigger");
}
if (/TAURI_SIGNING_PRIVATE_KEY|release-signing/.test(devBuild)) {
  failures.push("dev-build.yml: release signing is forbidden");
}

const ci = activeLines(readWorkflow("ci"));
const pathsIgnoreKey = /(?:^\s*|[,{]\s*)["']?paths-ignore["']?\s*:/;
if (
  ci.some((line) => /^(?:on|paths-ignore)\s*:/.test(line) && pathsIgnoreKey.test(line)) ||
  block(ci, "on").some((line) => pathsIgnoreKey.test(line))
) {
  failures.push("ci.yml: workflow-level paths-ignore is forbidden");
}
const gate = block(block(ci, "jobs"), "ci-gate", 2);
if (!gate.some((line) => /^    if: +always\(\) *(?:#.*)?$/.test(line))) {
  failures.push("ci.yml: the ci-gate job must use if: always()");
}

if (failures.length > 0) {
  console.error(`[repo-guards] failed:\n- ${failures.join("\n- ")}`);
  process.exitCode = 1;
} else {
  console.log("[repo-guards] workflow and package contracts passed");
}
