import { hostname } from "node:os";
import { randomBytes } from "node:crypto";

export function createWorkerId(): string {
  return `tw-${hostname().slice(0, 12)}-${process.pid}-${randomBytes(4).toString("hex")}`;
}