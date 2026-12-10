export const PACING_MIN_MS = 400;
export const PACING_MAX_MS = 1200;

export function randomPacingDelayMs(): number {
  return PACING_MIN_MS + Math.floor(Math.random() * (PACING_MAX_MS - PACING_MIN_MS + 1));
}

export async function humanPause(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, randomPacingDelayMs()));
}