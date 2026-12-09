// Grava as credenciais da Shopee Open Platform na Vercel do ERP (produção), lendo do .env e sem imprimir nenhum segredo.
// No .env do ERP:
//   SHOPEE_PARTNER_ID=...        (App Management do app "Seller In-House System")
//   SHOPEE_PARTNER_KEY=...
//   SHOPEE_AMBIENTE=teste        (sandbox, com o Partner ID/Key de teste) ou producao (depois do Go Live)
//   SHOPEE_PROXY_URL=http://erp:...@IP:8888   (servidor de IP fixo: public/vps/shopee.sh; opcional no sandbox)
//   VERCEL_TOKEN=...             (vercel.com/account/tokens; opcional VERCEL_SCOPE = time)
// Uso: node scripts/configurar-shopee.mjs   (depois, um novo deploy: git push)
import 'dotenv/config';

const { SHOPEE_PARTNER_ID, SHOPEE_PARTNER_KEY, VERCEL_TOKEN } = process.env;
const SHOPEE_AMBIENTE = process.env.SHOPEE_AMBIENTE === 'teste' ? 'teste' : 'producao';
if (!/^\d+$/.test(SHOPEE_PARTNER_ID || '') || !SHOPEE_PARTNER_KEY) { console.error('Faltam SHOPEE_PARTNER_ID (só números) / SHOPEE_PARTNER_KEY no .env'); process.exit(1); }
if (!VERCEL_TOKEN) { console.error('Falta VERCEL_TOKEN no .env (vercel.com/account/tokens).'); process.exit(1); }

const { SHOPEE_PROXY_URL } = process.env;
if (SHOPEE_PROXY_URL && !/^http:\/\/[^:@/]+:[^@/]+@[^/]+:\d+\/?$/.test(SHOPEE_PROXY_URL)) { console.error('SHOPEE_PROXY_URL inválida (esperado http://erp:senha@IP:8888)'); process.exit(1); }
const escopo = process.env.VERCEL_SCOPE ? `&slug=${encodeURIComponent(process.env.VERCEL_SCOPE)}` : '';
for (const [nome, valor] of Object.entries({ SHOPEE_PARTNER_ID, SHOPEE_PARTNER_KEY, SHOPEE_AMBIENTE, ...(SHOPEE_PROXY_URL ? { SHOPEE_PROXY_URL } : {}) })) {
  const r = await fetch(`https://api.vercel.com/v10/projects/erp-ponto-certo/env?upsert=true${escopo}`, {
    method: 'POST', headers: { Authorization: `Bearer ${VERCEL_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: nome, value: valor, type: 'encrypted', target: ['production'] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(`Vercel ${nome}: ${j.error?.message || r.status}`); process.exit(1); }
  console.log(`Vercel: ${nome} gravada`);
}
console.log(`Pronto (ambiente ${SHOPEE_AMBIENTE}). Faça um novo deploy (git push) e depois clique em "Conectar loja Shopee" em Marketplaces.`);
