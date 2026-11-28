import { useEffect, useState } from 'react'
import { cacheSiteMode, initialConfig, loadConfig } from './config'
import { api, withTimeout } from './http'
import { parseHistory, parseNodes } from './protocol'
import type { Config, Id, Me, Node } from './types'

export { api }
const POLL_MS = 5_000
const RETRY_MS = 30_000
const STALL_MS = 12_000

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

export function useMonitor() {
  const [nodes, setNodes] = useState<Node[]>([])
  const [samples, setSamples] = useState(new Map<string, Node['metrics'][]>())
  const refreshNodes = async () => {
    const list = parseNodes(await withTimeout(15000, (signal) => api('/api/nodes', { signal })))
    setNodes(list)
  }
  const [me, setMe] = useState<Me>({})
  const [loaded, setLoaded] = useState(false)
  const [initial, setInitial] = useState<{ site?: Config; config: Config }>(() => ({ config: initialConfig() }))
  const [connection, setConnection] = useState<'connecting' | 'live' | 'polling'>('connecting')
  const [error, setError] = useState('')
  const [meError, setMeError] = useState('')

  useEffect(() => {
    let generation = 0
    let socket: WebSocket | undefined
    let request: AbortController | undefined
    let bootstrap: AbortController | undefined
    let configReady = false
    let meReady = false
    let poll: ReturnType<typeof setInterval> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined

    const stop = () => {
      generation += 1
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

    const setSnapshot = (list: Node[]) => {
      setSamples(
        (previous) =>
          new Map(
            list.map((node) => [
              String(node.id),
              [...(previous.get(String(node.id)) ?? []).slice(-23), node.metrics],
            ]),
          ),
      )
      setNodes(list)
      setLoaded(true)
      setError('')
    }

    const snapshot = async () => {
      if (request || document.hidden) return
      const current = new AbortController()
      request = current
      const version = generation
      const timeout = setTimeout(() => current.abort('timeout'), 15_000)
      try {
        const list = parseNodes(await api<unknown>('/api/nodes', { signal: current.signal }))
        if (generation === version && !current.signal.aborted && !document.hidden) setSnapshot(list)
      } catch (cause) {
        if (
          generation === version &&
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
            const list = parseNodes(JSON.parse(await frameText(event.data)))
            if (socket !== current || current.readyState !== WebSocket.OPEN || document.hidden) return
            arm()
            clearInterval(poll)
            clearTimeout(retry)
            poll = retry = undefined
            request?.abort()
            request = undefined
            setSnapshot(list)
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
      setConnection('connecting')
      const current = new AbortController()
      bootstrap = current
      if (!meReady) {
        void withTimeout(15_000, (signal) => api<Me>('/api/me', { signal }), current.signal)
          .then((value) => {
            if (current.signal.aborted || document.hidden) return
            setMe(value ?? {})
            setMeError('')
            meReady = true
          })
          .catch((cause: unknown) => {
            if (!current.signal.aborted && !document.hidden) setMeError((cause as Error).message)
          })
      }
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

    document.addEventListener('visibilitychange', start)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      stop()
    }
  }, [])

  return { nodes, samples, refreshNodes, me, loaded, initial, connection, error: error || meError }
}
