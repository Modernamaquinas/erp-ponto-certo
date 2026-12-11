// Cadastro rápido de cliente pelo PDV (038).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bancoDeTeste } from './pgteste.mjs';

const rapido = (db, p) => db.query('select cliente_rapido($1::jsonb) as id', [JSON.stringify(p)]).then((r) => r.rows[0].id);

test('cliente_rapido: grava normalizado, define tipo de pessoa e barra documento repetido', async () => {
  const db = await bancoDeTeste();
  const id = await rapido(db, { nome: ' joão da silva ', cpf_cnpj: '529.982.247-25', celular: '(54) 99999-0000', email: ' Joao@X.com ',
    endereco: 'rua a', numero: '10', bairro: '', foto: 'clientes/novo-1700000000000-ab12.jpg' });
  assert.ok(Number(id) >= 1000000);
  const c = (await db.query('select nome, tipo_pessoa, cpf_cnpj, celular, email, endereco, bairro, foto, ativo, alterado_erp, criado_em is not null as data from clientes where id = $1', [id])).rows[0];
  assert.deepEqual(c, { nome: 'JOÃO DA SILVA', tipo_pessoa: 'F', cpf_cnpj: '52998224725', celular: '54999990000', email: 'joao@x.com',
    endereco: 'RUA A', bairro: null, foto: 'clientes/novo-1700000000000-ab12.jpg', ativo: true, alterado_erp: true, data: true });

  const pj = await rapido(db, { nome: 'Loja X', cpf_cnpj: '11.222.333/0001-81' });
  assert.equal((await db.query('select tipo_pessoa from clientes where id = $1', [pj])).rows[0].tipo_pessoa, 'J');

  await assert.rejects(rapido(db, { nome: 'Outro', cpf_cnpj: '52998224725' }), /já está no cliente/);
  await assert.rejects(rapido(db, { nome: 'ab' }), /nome/);
  await assert.rejects(rapido(db, { nome: 'Fulano', cpf_cnpj: '123' }), /11 dígitos/);
  await assert.rejects(rapido(db, { nome: 'Fulano', foto: 'produtos/1.jpg' }), /foto/);
});
