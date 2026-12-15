// Advisory process-local signal. Never used to authorize a worker.
const seen = new Map<number, number>();
export function observeWorker(company: number) {
  seen.set(company, Date.now());
}
export function workerRecentlySeen(company: number) {
  return (seen.get(company) ?? 0) > Date.now() - 90000;
}
