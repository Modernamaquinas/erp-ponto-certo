# Preços dos fornecedores (B2B) e cotação da lista de compras

Migrações `042_precos_fornecedor.sql` (roda no PGlite) e `043_precos_fornecedor_seguranca.sql` (RLS/permissões).

## Como funciona

1. **Preços de fornecedores** (`/compras/precos`, `PrecosFornecedores.jsx`): escolher o fornecedor e mandar a tabela do B2B em
   `.xlsx` ou `.csv`. O navegador lê o arquivo (`src/lib/planilha.js`, sem biblioteca), reconhece as colunas (código, preço, descrição, EAN,
   embalagem, estoque) e guarda o mapeamento em `fornecedor_b2b.mapeamento` (reaproveitado se o cabeçalho for igual).
2. `precos_fornecedor_importar` grava em `fornecedor_precos` (em lotes de 2.000; `inicio` + `substituir` na última parte) e casa cada linha
   com o produto: vínculo `produto_fornecedores` → código na nota de compra desse fornecedor → EAN (único produto ativo).
   `fator` = embalagem da planilha, senão o fator da última nota com esse código, senão 1.
3. **Lista de compras → Separar por: Menor preço**: `cotacao_produtos` devolve, por produto, uma oferta por fornecedor, da mais barata para a
   mais cara. Custo comparado = preço ÷ fator × (1 + `acrescimo_pct`). Por fornecedor vale a tabela dentro da validade (`validade_dias`) ou,
   se ela venceu, o que for mais recente entre a tabela e a última compra (`compra_itens.custo_final`, que já tem IPI/ST/frete).
   O operador pode trocar o fornecedor de cada item; os grupos avisam quando ficam abaixo do `pedido_minimo`.

## Ligar a API de um fornecedor

Quando o fornecedor liberar uma API documentada (CNX, Diferpan, Osten e Depecil têm B2B; nenhuma API pública conhecida em dez/2026):

1. Criar `api/_lib/b2b/<fornecedor>.js` exportando `buscarPrecos(config)` → `[{ codigo, preco, ean?, descricao?, embalagem?, estoque? }]`
   (mesmo formato da planilha). Credenciais só em variáveis da Vercel (nunca no banco nem no git).
2. Gravar com `precos_fornecedor_importar({ fornecedor_id, origem: 'api', substituir: true, itens })`. A função exige `rel_permitido('fin')`
   (papel do usuário logado), que é falso para o service role: numa rotina agendada, acrescentar à 042 uma variante sem `rel_exigir`
   liberada só para `service_role`; num botão da tela, chamar a API do ERP com o JWT do admin/financeiro e repassar à função.
3. Marcar `fornecedor_b2b.api = '<fornecedor>'` (aparece como "API" na tela) e agendar a atualização (pg_cron, como `agendar-marketplaces.mjs`).

Preço lido de portal com login (sem API oficial) não é feito: quebra quando o site muda e pode ir contra os termos do portal.
