// Avisos de entrega (Web Push): gera as chaves VAPID (uma vez) e grava na Vercel do ERP. Não imprime a chave privada.
//   1) sem VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY no .env, gera e acrescenta no .env
//   2) grava VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (e VAPID_SUBJECT, se houver) na Vercel (produção) — VERCEL_TOKEN no .env
// Trocar as chaves depois obriga cada aparelho a ativar os avisos de novo.
// Uso: node scripts/configurar-avisos.mjs
import 'dotenv/config';
import { appendFileSync, existsSync } from 'node:fs';
import webpush from 'web-push';

let { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  const k = webpush.generateVAPIDKeys();
  VAPID_PUBLIC_KEY = k.publicKey; VAPID_PRIVATE_KEY = k.privateKey;
  appendFileSync('.env', `${existsSync('.env') ? '\n' : ''}# Avisos de entrega (Web Push) — scripts/configurar-avisos.mjs\nVAPID_PUBLIC_KEY=${VAPID_PUBLIC_KEY}\nVAPID_PRIVATE_KEY=${VAPID_PRIVATE_KEY}\n`);
  console.log('Chaves VAPID geradas e gravadas no .env');
}
if (!process.env.VERCEL_TOKEN) { console.error('Falta VERCEL_TOKEN no .env (vercel.com/account/tokens).'); process.exit(1); }

const escopo = process.env.VERCEL_SCOPE ? `&slug=${encodeURIComponent(process.env.VERCEL_SCOPE)}` : '';
const variaveis = { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, ...(process.env.VAPID_SUBJECT ? { VAPID_SUBJECT: process.env.VAPID_SUBJECT } : {}) };
for (const [nome, valor] of Object.entries(variaveis)) {
  const r = await fetch(`https://api.vercel.com/v10/projects/erp-ponto-certo/env?upsert=true${escopo}`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.VERCEL_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: nome, value: valor, type: 'encrypted', target: ['production'] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(`Vercel ${nome}: ${j.error?.message || r.status}`); process.exit(1); }
  console.log(`Vercel: ${nome} gravada`);
}
console.log('Pronto. Faça um novo deploy (git push) para a Vercel carregar as variáveis.');
