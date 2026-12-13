import { useCallback, useEffect, useMemo, useState } from 'react'
import { cacheSiteMode, initialConfig, loadConfig } from './config'
import { api, HttpError, withTimeout } from './http'
import { parseHistory, parseNodes } from './protocol'
import { record } from './schema.mjs'
import type { Config, Id, Me, Node } from './types'

export { api }
const POLL_MS = 5_000
const RETRY_MS = 30_000
const STALL_MS = 12_000
const FOCUS_THROTTLE_MS = 3_000

export function isMeAdmin(me: Me | undefined | null): boolean {
  return me?.authed === true || me?.admin === true || me?.authenticated === true || me?.logged_in === true
}

export function parseNodesAdmin(input: unknown): boolean | undefined {
  const { admin } = record(input)
  return typeof admin === 'boolean' ? admin : undefined
}

export function fetchMe(signal?: AbortSignal) {
  return api<Me>('/api/me', {
    signal,
    cache: 'no-store',
    headers: { 'cache-control': 'no-cache', pragma: 'no-cache' },
  })
}

export async function frameText(data: string | Blob) {
  if (typeof data === 'string') return data
  return new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).text()
}

export async function fetchHistory(
  id: Id,
  hours: number,
  points: number,
  series: 'metrics' | 'ping',
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ hours: String(hours), points: String(points), series })
  return withTimeout(
    15_000,
    async (request) =>
      parseHistory(
        await api<unknown>(`/api/nodes/${encodeURIComponent(id)}/metrics?${query}`, { signal: request }),
      ),
    signal,
  )
}

export function useVisible() {
  const [visible, setVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    update()
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

// A received frame or lifecycle change invalidates every older HTTP snapshot.
export function snapshotOrder() {
  let revision = 0
  return {
    invalidate: () => { revision++ },
    ticket: () => {
      const current = ++revision
      return () => current === revision
    },
  }
}

export function useMonitor() {
  const [nodes, setNodes] = useState<Node[]>([])
  const [nodesAdmin, setNodesAdmin] = useState<boolean | undefined>()
  const updateNodes = useCallback((payload: unknown) => {
    setNodes(parseNodes(payload))
    setNodesAdmin(parseNodesAdmin(payload))
  }, [])
  const order = useMemo(snapshotOrder, [])
  const refreshNodes = async () => {
    const current = order.ticket()
    const payload = await api<unknown>('/api/nodes')
    if (current()) updateNodes(payload)
  }
  const [me, setMe] = useState<Me>({})
  const [loaded, setLoaded] = useState(false)
  const [initial, setInitial] = useState<{ site?: Config; config: Config }>(() => ({ config: initialConfig() }))
  const [connection, setConnection] = useState<'connecting' | 'live' | 'polling'>('connecting')
  const [error, setError] = useState('')
  const [meError, setMeError] = useState('')

  useEffect(() => {
    let socket: WebSocket | undefined
    let request: AbortController | undefined
    let bootstrap: AbortController | undefined
    let configReady = false
    let meReady = false
    let hasSnapshot = false
    let live = false
    let lastFocus = performance.now()
    let poll: ReturnType<typeof setInterval> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined

    const stop = () => {
      order.invalidate()
      live = false
      clearInterval(poll)
      clearTimeout(retry)
      clearTimeout(watchdog)
      poll = retry = watchdog = undefined
      request?.abort()
      request = undefined
      bootstrap?.abort()
      bootstrap = undefined
      const current = socket
      socket = undefined
      current?.close()
    }

    const setSnapshot = (payload: unknown) => {
      updateNodes(payload)
      hasSnapshot = true
      setLoaded(true)
      setError('')
    }

    const snapshot = async () => {
      if (request || document.hidden) return
      const current = new AbortController()
      request = current
      const latest = order.ticket()
      const timeout = setTimeout(() => current.abort('timeout'), 15_000)
      try {
        const payload = await api<unknown>('/api/nodes', { signal: current.signal })
        if (latest() && !current.signal.aborted && !document.hidden) setSnapshot(payload)
      } catch (cause) {
        if (
          latest() &&
          !live &&
          !document.hidden &&
          (!current.signal.aborted || current.signal.reason === 'timeout')
        ) {
          setError(current.signal.aborted ? '监控服务响应超时' : (cause as Error).message)
          setLoaded(true)
        }
      } finally {
        clearTimeout(timeout)
        if (request === current) request = undefined
      }
    }

    const fallback = () => {
      if (document.hidden) return
      setConnection('polling')
      if (!poll) {
        void snapshot()
        poll = setInterval(() => void snapshot(), POLL_MS)
      }
      retry ??= setTimeout(() => {
        retry = undefined
        connect()
      }, RETRY_MS)
    }

    const connect = () => {
      if (document.hidden || socket) return
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
      const compression = typeof DecompressionStream === 'function' ? '?gzip' : ''
      let current: WebSocket
      try {
        current = new WebSocket(`${scheme}://${location.host}/api/ws${compression}`)
      } catch {
        fallback()
        return
      }
      socket = current
      const fail = () => {
        if (socket !== current) return
        live = false
        socket = undefined
        clearTimeout(watchdog)
        current.close()
        fallback()
      }
      const arm = () => {
        clearTimeout(watchdog)
        watchdog = setTimeout(fail, STALL_MS)
      }
      arm()
      let decoded = Promise.resolve()
      current.onmessage = (event) => {
        decoded = decoded
          .then(async () => {
            if (socket !== current || document.hidden) return
            const payload: unknown = JSON.parse(await frameText(event.data))
            if (socket !== current || current.readyState !== WebSocket.OPEN || document.hidden) return
            setSnapshot(payload)
            order.invalidate()
            live = true
            arm()
            if (poll) {
              clearInterval(poll)
              request?.abort()
              request = undefined
            }
            clearTimeout(retry)
            poll = retry = undefined
            setConnection('live')
          })
          .catch(() => {
            /* A bad frame cannot clear the watchdog or block subsequent frames. */
          })
      }
      current.onclose = fail
      current.onerror = fail
    }

    const start = () => {
      if (document.hidden) {
        stop()
        return
      }
      if (!hasSnapshot) setConnection('connecting')
      bootstrap?.abort()
      const current = new AbortController()
      bootstrap = current
      void withTimeout(15_000, fetchMe, current.signal)
        .then((value) => {
          if (current.signal.aborted || document.hidden) return
          setMe(value ?? {})
          setMeError('')
          meReady = true
        })
        .catch((cause: unknown) => {
          if (current.signal.aborted || document.hidden) return
          if (meReady && cause instanceof HttpError && cause.status === 401) {
            setMe((previous) => ({
              ...previous, authed: false, admin: false, authenticated: false, logged_in: false,
            }))
          } else if (!meReady) setMeError((cause as Error).message)
        })
      void snapshot()
      if (!configReady) {
        void loadConfig(current.signal).then((value) => {
          if (current.signal.aborted || document.hidden) return
          cacheSiteMode(value.site)
          setInitial(value)
          configReady = true
        })
      }
      connect()
    }

    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || document.hidden) return
      stop()
      start()
    }
    const onFocus = () => {
      const now = performance.now()
      if (document.hidden || now - lastFocus < FOCUS_THROTTLE_MS) return
      lastFocus = now
      start()
    }

    document.addEventListener('visibilitychange', start)
    window.addEventListener('focus', onFocus)
    window.addEventListener('pageshow', onPageShow)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pageshow', onPageShow)
      stop()
    }
  }, [order, updateNodes])

  const admin = nodesAdmin === true || isMeAdmin(me)
  return { nodes, refreshNodes, me, admin, loaded, initial, connection, error: error || meError }
}
