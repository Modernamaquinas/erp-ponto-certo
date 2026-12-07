import { createClient } from '@supabase/supabase-js';

// O link do e-mail "Esqueci minha senha" volta com #access_token=…&type=recovery (ou #error=… se expirou).
// Lido antes do createClient, que consome o hash ao abrir a sessão.
const hashInicial = typeof window === 'undefined' ? '' : window.location.hash;
export const veioDeRecuperacao = /type=recovery/.test(hashInicial);
export const erroDoLink = /error_code=|error=access_denied/.test(hashInicial);
if (erroDoLink) window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/');

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);

/** Chama uma função do /api com o token do usuário logado. Lança Error com a mensagem do servidor. */
export async function api(caminho, { metodo = 'POST', corpo } = {}) {
  const { data } = await supabase.auth.getSession();
  const resp = await fetch(`/api/${caminho}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token || ''}` },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.erro || `Erro ${resp.status}`);
  return json;
}

/** Lança o erro do Supabase (para usar com try/catch e mostrar a mensagem). */
export function ou(resultado) {
  if (resultado.error) throw new Error(resultado.error.message);
  return resultado;
}
