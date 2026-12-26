type Notice = { id: string; read: boolean; createdAt: string };
type Source<T> = { prefix: string; load: () => Promise<{ data: unknown[] }>; map: (row: any) => T };

async function bounded<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('A consulta dos avisos demorou demais.')), timeoutMs);
    })]);
  } finally { clearTimeout(timer!); }
}

/** Publish each source as it arrives; a failed source keeps only its own snapshot. */
export async function refreshNotificationFeed<T extends Notice>(options: {
  sources: Source<T>[];
  readState: () => Promise<{ data: { notification_key: string }[] }>;
  getItems: () => T[];
  publish: (items: T[]) => void;
  isCurrent: () => boolean;
  onWarning?: (message: string) => void;
  timeoutMs?: number;
}) {
  const timeout = options.timeoutMs ?? 10_000;
  const groups = new Map<number, T[]>();
  const reads = bounded(options.readState(), timeout).then(result => {
    if (!Array.isArray(result.data)) throw Error('Não foi possível consultar a leitura dos avisos.');
    return new Set(result.data.map(row => row.notification_key));
  });
  void reads.catch(() => {});
  const results = await Promise.allSettled(options.sources.map(async (source, index) => {
    const result = await bounded(source.load(), timeout);
    if (!Array.isArray(result.data)) throw Error('Resposta de notificações inválida.');
    const keys = await reads;
    if (!options.isCurrent()) return;
    groups.set(index, result.data.map(source.map));
    const current = options.getItems();
    const currentReads = new Set(current.filter(row => row.read).map(row => row.id));
    const items = options.sources.flatMap((entry, i) => groups.get(i) ?? current.filter(row => row.id.startsWith(entry.prefix)));
    options.publish([...new Map(items.map(row => [row.id, {
      ...row, read: row.read || keys.has(row.id) || currentReads.has(row.id),
    }])).values()].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)));
  }));
  // Always consume read-state failures, including when every source fails first.
  await reads;
  if (!options.isCurrent()) return;
  const failures = results.filter(result => result.status === 'rejected').length;
  if (failures === options.sources.length) throw Error('Não foi possível atualizar os avisos. Tente novamente.');
  options.onWarning?.(failures
    ? 'Parte dos avisos não pôde ser atualizada. Mantivemos os últimos dados disponíveis.' : '');
}

/** Read feedback is immediate; only unconfirmed IDs are rolled back on failure. */
export async function confirmNotificationReads<T extends { id: string; read: boolean }>(options: {
  next: T[]; before: T[]; getItems: () => T[]; publish: (items: T[]) => void;
  save: (id: string) => Promise<void>; isCurrent: () => boolean;
}) {
  const previous = new Map(options.before.map(row => [row.id, row]));
  const ids = options.next.filter(row => row.read && previous.has(row.id) && !previous.get(row.id)!.read).map(row => row.id);
  if (!ids.length || !options.isCurrent()) return;
  const chosen = new Set(ids), confirmed = new Set<string>();
  options.publish(options.getItems().map(row => chosen.has(row.id) ? { ...row, read: true } : row));
  try {
    for (let offset = 0; offset < ids.length; offset += 4) {
      if (!options.isCurrent()) throw Error('A conta ou a casa mudou durante a leitura.');
      const results = await Promise.allSettled(ids.slice(offset, offset + 4).map(async id => {
        await options.save(id); confirmed.add(id);
      }));
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    }
  } catch (reason) {
    if (options.isCurrent()) options.publish(options.getItems().map(row => chosen.has(row.id)
      ? { ...row, read: confirmed.has(row.id) || previous.get(row.id)!.read } : row));
    throw reason;
  }
}
