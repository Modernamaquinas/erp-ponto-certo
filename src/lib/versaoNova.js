// Depois de publicar uma versão nova, os arquivos antigos (com outro nome) somem do servidor.
// Quem estava com o ERP aberto recebe "Failed to fetch dynamically imported module".
// Nesse caso recarregamos a página uma vez (no máximo a cada 30 s) para pegar a versão nova.
const CHAVE = 'erp-recarregou-versao';
const ehArquivoAntigo = (e) => /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(String(e?.message || e));

export function recarregarSeVersaoAntiga(e) {
  if (!ehArquivoAntigo(e)) return false;
  const ultima = Number(sessionStorage.getItem(CHAVE) || 0);
  if (Date.now() - ultima < 30000) return false;
  sessionStorage.setItem(CHAVE, String(Date.now()));
  window.location.reload();
  return true;
}

// import() com recarga automática quando o arquivo é de uma versão antiga
export async function importar(carregar) {
  try {
    return await carregar();
  } catch (e) {
    if (recarregarSeVersaoAntiga(e)) await new Promise(() => {}); // a página vai recarregar
    throw e;
  }
}

export function vigiarVersaoNova() {
  window.addEventListener('vite:preloadError', (ev) => { if (recarregarSeVersaoAntiga(ev.payload)) ev.preventDefault(); });
  window.addEventListener('unhandledrejection', (ev) => recarregarSeVersaoAntiga(ev.reason));
}

// Há uma versão nova publicada? Compara o arquivo principal (index-xxxx.js) desta página com o do servidor.
export async function haVersaoNova() {
  try {
    const atual = [...document.scripts].map((s) => s.src).find((s) => /\/assets\/index-[\w-]+\.js/.test(s))?.match(/index-[\w-]+\.js/)?.[0];
    if (!atual) return false; // rodando em desenvolvimento
    const html = await (await fetch(`/?v=${Date.now()}`, { cache: 'no-store' })).text();
    const servidor = html.match(/index-[\w-]+\.js/)?.[0];
    return Boolean(servidor && servidor !== atual);
  } catch {
    return false;
  }
}

// Entre uma venda e outra (carrinho vazio): se houver versão nova, recarrega para já usar a atualizada.
export async function atualizarSeHouverVersaoNova() {
  if (await haVersaoNova()) window.location.reload();
}
