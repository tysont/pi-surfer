// ABOUTME: Publish complete owner records and recover interrupted Surfer commands.
// ABOUTME: Only a missing process proves abandonment; age and permission errors do not.
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

/** @param {unknown} error */
function code(error) {
  return /** @type {NodeJS.ErrnoException} */ (error).code;
}

/** @param {string} path */
export function inspect(path) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if (code(error) === "ENOENT") return;
    throw error;
  }
  let record;
  try {
    const value = JSON.parse(raw);
    record = typeof value === "number" ? { pid: value } : value;
  } catch {
    return { state: "invalid" };
  }
  const pid = record?.pid;
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647)
    return { state: "invalid" };
  let state = "busy";
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (code(error) === "ESRCH") state = "abandoned";
  }
  return { state, pid, name: record.name, title: record.title };
}

/** @param {string} path @param {boolean | undefined} confirm */
function recover(path, confirm) {
  // Serialize competing reapers. SQLite releases the transaction on process death.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(path + ".recovery");
  try {
    db.exec("BEGIN IMMEDIATE");
    if (inspect(path)?.state !== "abandoned") return;
    if (confirm === undefined)
      writeFileSync(join(dirname(path), "interrupted"), "");
    if (confirm === false)
      throw Error(
        "Approval interrupted. Confirm with the user that no prompt remains and obtain permission before using attach with --recover-approval.",
      );
    rmSync(path);
  } finally {
    db.close();
  }
}

/** @param {string} path @param {{name:string,title:string,confirmed:boolean}} [approval] */
export function acquire(path, approval) {
  const owner = approval
    ? { name: approval.name, title: approval.title, pid: process.pid }
    : process.pid;
  const temp = `${path}.${randomUUID()}`;
  writeFileSync(temp, JSON.stringify(owner), { flag: "wx" });
  try {
    const previous = inspect(path);
    if (previous?.state === "invalid")
      throw Error(
        "Invalid lock record. Check Surfer state; do not close browser tabs.",
      );
    if (previous?.state === "abandoned") recover(path, approval?.confirmed);
    try {
      linkSync(temp, path);
    } catch (error) {
      if (code(error) !== "EEXIST") throw error;
      throw Error(
        approval
          ? "Approval pending. Check status; do not retry automatically."
          : "Session busy. Wait for the active command; do not close browser tabs.",
      );
    }
  } finally {
    rmSync(temp, { force: true });
  }
}
