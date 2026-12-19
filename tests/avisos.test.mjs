// Avisos de venda com entrega (Web Push): texto da notificação e montagem do envio com chaves VAPID.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import webpush from 'web-push';
import { mensagemEntrega, enviarPush, avisosConfigurados } from '../api/_lib/avisos.js';

test('mensagem da entrega: quem recebe, endereço, data/horário, telefone, total e link da venda', () => {
  const m = mensagemEntrega({ id: 1000123, total: 152.5, entrega_nome: 'MARIA', endereco_entrega: 'RUA A, 10 - CENTRO',
    entrega_data: '2026-12-21', entrega_horario: 'manhã', entrega_telefone: '(49) 99999-0000' });
  assert.equal(m.titulo, '🚚 Nova entrega — venda 1000123');
  assert.equal(m.url, '/#/vendas?numero=1000123');
  assert.equal(m.tag, 'entrega-1000123');
  const linhas = m.corpo.split('\n');
  assert.deepEqual(linhas.slice(0, 4), ['MARIA', 'RUA A, 10 - CENTRO', 'Entregar: 21/12/2026 manhã', 'Tel.: (49) 99999-0000']);
  assert.match(linhas[4], /^Total R\$\s?152,50$/);
});

test('mensagem sem data nem nome da entrega usa o cliente', () => {
  const m = mensagemEntrega({ id: 5, total: 10, cliente_nome: 'JOÃO', entrega_data: null });
  assert.deepEqual(m.corpo.split('\n').slice(0, 2), ['JOÃO', 'Sem data marcada']);
});

test('sem chaves VAPID não envia nada (e não lança erro)', async () => {
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  assert.equal(avisosConfigurados(), false);
  assert.deepEqual(await enviarPush(null, [{ id: 1, endpoint: 'https://x', p256dh: 'a', auth: 'b' }], { titulo: 't' }), { enviados: 0, falhas: 0 });
});

test('chaves VAPID geradas cifram a notificação para uma inscrição de navegador', () => {
  const vapid = webpush.generateVAPIDKeys();
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const inscricao = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } };
  const r = webpush.generateRequestDetails(inscricao, JSON.stringify(mensagemEntrega({ id: 1, total: 1 })), {
    vapidDetails: { subject: 'https://erp-ponto-certo.vercel.app', publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 86400 });
  assert.equal(r.method, 'POST');
  assert.equal(r.headers['Content-Encoding'], 'aes128gcm');
  assert.match(r.headers.Authorization, /^vapid t=.+, k=/);
});
