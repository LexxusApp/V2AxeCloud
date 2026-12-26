/** Select the VPS transport while retaining the service binding for older deployments. */
export function fetchPilotApi(env, input) {
  if (env.API_ORIGIN === 'vps') return fetch(input);
  return env.API.fetch(input);
}
