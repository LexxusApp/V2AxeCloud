type Realtime = {
  getChannels(): unknown[];
  disconnect(): void | Promise<unknown>;
  connect(): void;
  socketAdapter?: unknown;
};

/** Suspend actual page departures, not ordinary tab switches. Preserve registrations. */
export function installRealtimePageLifecycle(client: Realtime, target: Window) {
  let suspended = false;
  let disposed = false;
  let disconnecting: Promise<unknown> | undefined;
  let cancelPendingClose: (() => void) | undefined;
  const socket = () => (client.socketAdapter as {socket?: {conn?: WebSocket | null}} | undefined)?.socket?.conn;
  const disconnect = () => {
    // Closing a CONNECTING native socket produces a browser warning and aborts its handshake.
    const conn = socket();
    if (conn?.readyState === 1) conn.close(1000, 'Normal Closure');
    const result = client.disconnect();
    if (result) {
      const pending = Promise.resolve(result).catch(() => {}).finally(() => {
        if (disconnecting === pending) disconnecting = undefined;
      });
      disconnecting = pending;
    }
  };
  const hide = () => {
    if (suspended || disposed) return;
    suspended = client.getChannels().length > 0;
    if (!suspended) return;
    const conn = socket();
    if (conn?.readyState === 0) {
      const finish = () => {
        cancelPendingClose?.();
        if (suspended && !disposed) disconnect();
      };
      cancelPendingClose = () => {
        for (const event of ['open', 'close', 'error']) conn.removeEventListener(event, finish);
        cancelPendingClose = undefined;
      };
      for (const event of ['open', 'close', 'error']) conn.addEventListener(event, finish, {once: true});
      return;
    }
    disconnect();
  };
  const resume = () => {
    if (!suspended || disposed || target.navigator.onLine === false || target.document.visibilityState === 'hidden') return;
    suspended = false;
    cancelPendingClose?.();
    const reconnect = () => {
      if (!suspended && !disposed && target.navigator.onLine !== false && target.document.visibilityState !== 'hidden' && client.getChannels().length > 0) client.connect();
    };
    if (disconnecting) void disconnecting.then(reconnect);
    else reconnect();
  };
  const visibility = () => {
    if (target.document.visibilityState === 'visible') resume();
  };
  target.addEventListener('pagehide', hide);
  target.addEventListener('pageshow', resume);
  target.addEventListener('online', resume);
  target.document.addEventListener('visibilitychange', visibility);
  target.document.addEventListener('freeze', hide);
  target.document.addEventListener('resume', resume);
  return () => {
    disposed = true;
    cancelPendingClose?.();
    target.removeEventListener('pagehide', hide);
    target.removeEventListener('pageshow', resume);
    target.removeEventListener('online', resume);
    target.document.removeEventListener('visibilitychange', visibility);
    target.document.removeEventListener('freeze', hide);
    target.document.removeEventListener('resume', resume);
  };
}
