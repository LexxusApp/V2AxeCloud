export class StudyVideoRequestError extends Error {
  constructor(message: string, public status: number) {super(message);}
}

type Dependencies = {getToken: () => Promise<string | null>; refreshToken: () => Promise<string | null>; fetcher?: typeof fetch; timeoutMs?: number};

/** Bound the whole operation, including a stalled auth lock and response body. Never retry a mutation after a network timeout. */
export async function requestStudyVideo<T>(tenantId: string, path: string, body: Record<string, unknown> | undefined, signal: AbortSignal | undefined, deps: Dependencies): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason || new DOMException('Consulta cancelada.', 'AbortError'));
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, {once: true});
  const timeout = setTimeout(() => controller.abort(new StudyVideoRequestError('A conexão demorou mais que o esperado. Confira sua internet e tente novamente.', 408)), deps.timeoutMs ?? 20_000);
  let rejectAbort: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = () => reject(controller.signal.reason);
    if (controller.signal.aborted) rejectAbort(); else controller.signal.addEventListener('abort', rejectAbort, {once: true});
  });
  const operation = async () => {
    const token = await deps.getToken(); controller.signal.throwIfAborted();
    if (!token) throw new StudyVideoRequestError('Sua sessão expirou. Entre novamente para acessar os estudos.', 401);
    const url = '/api/study-video/' + path + (body ? '' : '?tenantId=' + encodeURIComponent(tenantId));
    const send = (bearer: string) => (deps.fetcher || fetch)(url, {method: body ? 'POST' : 'GET', cache: 'no-store', signal: controller.signal,
      headers: {Authorization: 'Bearer ' + bearer, ...(body ? {'Content-Type': 'application/json'} : {})},
      ...(body ? {body: JSON.stringify({...body, tenantId})} : {})});
    let response = await send(token);
    if (response.status === 401) {
      const renewed = await deps.refreshToken(); controller.signal.throwIfAborted();
      if (renewed && renewed !== token) response = await send(renewed);
    }
    let result: any;
    try {result = await response.json();} catch {
      controller.signal.throwIfAborted();
      throw new StudyVideoRequestError('O servidor não respondeu como esperado. Aguarde alguns instantes e tente novamente.', response.status || 503);
    }
    if (!response.ok) throw new StudyVideoRequestError(result.error || 'Não foi possível acessar a sessão. Tente novamente.', response.status);
    return result as T;
  };
  try {return await Promise.race([operation(), aborted]);}
  finally {clearTimeout(timeout); signal?.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', rejectAbort!);}
}
