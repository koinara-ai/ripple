// ADR 0012: every operation runs its store work in one transaction, one at a time.
// `run` commits when the work resolves and rolls back when it rejects.
export interface Transaction {
  run<Result>(work: () => Promise<Result>): Promise<Result>;
}
