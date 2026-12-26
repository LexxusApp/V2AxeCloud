import { readFileSync, statfsSync } from 'node:fs';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
import { getSupabaseServerServiceKey, getSupabaseServerUrl } from './supabaseServerEnv.js';
import type { ParsedMetricSeries } from './supabaseMetrics.js';

/** Collect host counters and PostgreSQL aggregates from this self-hosted deployment. */
export async function collectVpsMetrics(): Promise<ParsedMetricSeries[]> {
  const url = getSupabaseServerUrl();
  const key = getSupabaseServerServiceKey();
  if (!url || !key) throw new Error('A conexão com o Supabase da VPS não está configurada.');
  const response = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/admin_vps_database_metrics', {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Não foi possível consultar as métricas do PostgreSQL da VPS.');
  const database = await response.json() as Record<string, number>;
  const series: ParsedMetricSeries[] = [];
  const add = (name: string, value: number, labels = '') => {
    if (Number.isFinite(value)) series.push({
      name, value, labels: '{service_type="db"' + (labels ? ',' + labels : '') + '}',
    });
  };
  add('db_sql_connection_open', Number(database.connections));
  series.push({
    name: 'db_sql_connection_open', value: Number(database.auth_connections),
    labels: '{service_type="gotrue"}',
  });
  add('db_sql_connection_max_open', Number(database.max_connections));
  add('pg_database_size_bytes', Number(database.database_bytes));
  add('pg_postmaster_uptime_seconds', Number(database.uptime_seconds));
  const cores = cpus();
  for (const [index, core] of cores.entries()) {
    for (const [mode, value] of Object.entries(core.times)) {
      add('node_cpu_seconds_total', value / 1000, 'cpu="' + index + '",mode="' + (mode === 'sys' ? 'system' : mode) + '"');
    }
  }
  let memory = new Map<string, number>();
  try {
    memory = new Map([...readFileSync('/proc/meminfo', 'utf8').matchAll(/^(\w+):\s+(\d+) kB/gm)]
      .map(match => [match[1], Number(match[2]) * 1024]));
  } catch {
    // Node's host counters also support local development outside Linux.
  }
  add('node_memory_MemTotal_bytes', memory.get('MemTotal') ?? totalmem());
  add('node_memory_MemAvailable_bytes', memory.get('MemAvailable') ?? freemem());
  if (memory.has('SwapTotal')) add('node_memory_SwapTotal_bytes', memory.get('SwapTotal')!);
  if (memory.has('SwapFree')) add('node_memory_SwapFree_bytes', memory.get('SwapFree')!);
  add('node_load5', loadavg()[1]);
  try {
    const disk = statfsSync('/');
    add('node_filesystem_size_bytes', disk.blocks * disk.bsize, 'mountpoint="/"');
    add('node_filesystem_avail_bytes', disk.bavail * disk.bsize, 'mountpoint="/"');
  } catch {
    // An unavailable host counter stays absent from the dashboard.
  }
  try {
    for (const line of readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)) {
      const [device, counters] = line.split(':');
      if (!counters || device.trim() === 'lo') continue;
      const fields = counters.trim().split(/\s+/).map(Number);
      add('node_network_receive_bytes_total', fields[0], 'device="' + device.trim() + '"');
      add('node_network_transmit_bytes_total', fields[8], 'device="' + device.trim() + '"');
    }
  } catch {
    // Network rates require counters from the current operating system.
  }
  return series;
}
