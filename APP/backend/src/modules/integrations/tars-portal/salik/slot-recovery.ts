/** Whether begin may issue a new lease for the current Dubai hour (coalesced catch-up). */
export function salikBeginAllowed(
  read:
    | {
        slot: number;
        status: string;
        expiresAt: Date;
      }
    | null
    | undefined,
  hour: number,
  nowMs: number,
): boolean {
  if (!read) return true;
  if (read.status === "READING" && read.expiresAt.getTime() <= nowMs) return true;
  if (read.slot < hour) return true;
  if (read.slot > hour) return false;
  if (read.status === "READING") return read.expiresAt.getTime() <= nowMs;
  return false;
}

export function salikCatchUp(read: { slot: number } | null | undefined, hour: number) {
  return Boolean(read && read.slot < hour);
}