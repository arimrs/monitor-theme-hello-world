export const siteBase = import.meta.env.BASE_URL === './' ? new URL(document.baseURI).pathname : '/'

export function readPageRoute(pathname: string, search: string) {
  const path = pathname.startsWith(siteBase) ? pathname.slice(siteBase.length).replace(/\/index\.html$/, '/') : ''
  const nodeSegment = /^node\/([^/]+)\/?$/.exec(path)?.[1]
  if (nodeSegment) {
    try {
      return {
        page: 'node',
        id: decodeURIComponent(nodeSegment),
        ping: new URLSearchParams(search).get('view') === 'ping',
      } as const
    } catch {
      /* A malformed path falls back to the fleet. */
    }
  }
  return { page: 'fleet', id: null } as const
}
