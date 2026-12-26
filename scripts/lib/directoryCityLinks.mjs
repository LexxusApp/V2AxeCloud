const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function renderDirectoryCityLinks(catalog) {
  if (catalog?.officialOnly !== true || !Array.isArray(catalog.cidades)) throw Error('Gere o catálogo oficial antes de publicar as cidades do diretório.');
  const states = new Map(), seen = new Set();
  for (const city of catalog.cidades) {
    const state = String(city.estado || '').toUpperCase(), slug = String(city.cidadeSlug || ''), count = Number(city.totalTerreiros ?? city.count ?? city.total);
    if (!/^[A-Z]{2}$/.test(state) || !/^[a-z0-9-]+$/.test(slug) || !city.cidade || !Number.isSafeInteger(count) || count <= 0) continue;
    const key = `${state}:${slug}`; if (seen.has(key)) throw Error('Cidade repetida no catálogo oficial.'); seen.add(key);
    const rows = states.get(state) || []; rows.push({...city, count}); states.set(state, rows);
  }
  const links = [...states].sort(([a],[b]) => a.localeCompare(b)).map(([state,cities]) => `<details><summary>${escape(state)} · ${cities.length} ${cities.length === 1 ? 'cidade' : 'cidades'}</summary><ul>${cities.sort((a,b) => a.cidade.localeCompare(b.cidade,'pt-BR')).map(city => `<li><a href="/terreiros/${encodeURIComponent(state.toLowerCase())}/${encodeURIComponent(city.cidadeSlug)}">${escape(city.cidade)} (${city.count})</a></li>`).join('')}</ul></details>`).join('\n');
  return `<section class="directory-city-links" aria-labelledby="city-directory-title"><h2 id="city-directory-title">Terreiros por cidade</h2><p>Explore as casas oficiais da plataforma em cada cidade do Brasil.</p>${links || '<p>Nenhuma cidade com perfil oficial publicado.</p>'}</section>`;
}
