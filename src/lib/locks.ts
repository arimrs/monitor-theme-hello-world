const pending = new Map<string, Promise<unknown>>()

export function withHubLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks
  if (locks) return locks.request(name, work)

  const previous = pending.get(name) ?? Promise.resolve()
  const current = previous.then(work, work)
  pending.set(name, current)
  const release = () => {
    if (pending.get(name) === current) pending.delete(name)
  }
  void current.then(release, release)
  return current
}
