const statusMessages: Record<number, string> = {
  400: '请求参数有误',
  401: '需要登录后查看',
  403: '当前请求没有访问权限',
  404: '请求的内容不存在',
  409: '数据已更新，请重试',
  429: '请求过多，请稍后再试',
  500: '监控服务暂时出错',
  502: '暂时无法连接监控服务',
  503: '监控服务暂不可用',
  504: '监控服务响应超时',
}

export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  if (!init?.signal) return withTimeout(15_000, (signal) => api<T>(url, { ...init, signal }))
  let response: Response
  try {
    response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init })
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new Error('无法连接监控服务，请检查网络')
  }
  if (!response.ok) {
    const plain = response.headers.get('Content-Type')?.toLowerCase().startsWith('text/plain')
    throw new HttpError(
      plain
        ? await response.text()
        : (statusMessages[response.status] ?? `监控服务请求失败（${response.status}）`),
      response.status,
    )
  }
  if (response.status === 204) return undefined as T
  try {
    return (await response.json()) as T
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new Error('监控服务返回了无法读取的数据')
  }
}

export const requestJson = (method: 'PUT' | 'POST', values: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(values),
})

export async function withTimeout<T>(
  timeout: number,
  operation: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
) {
  const controller = new AbortController()
  const cancel = () => controller.abort(parent?.reason)
  if (parent?.aborted) cancel()
  else parent?.addEventListener('abort', cancel, { once: true })
  const timeoutId = setTimeout(() => controller.abort('timeout'), timeout)
  try {
    return await operation(controller.signal)
  } catch (error) {
    if (controller.signal.reason === 'timeout') throw new Error('监控服务响应超时')
    throw error
  } finally {
    clearTimeout(timeoutId)
    parent?.removeEventListener('abort', cancel)
  }
}
