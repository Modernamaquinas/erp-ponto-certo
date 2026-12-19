# CLAUDE.md

ERP web da Ponto Certo Ferragens (pt-BR), substituindo o DirectControl/Acertsoft em fases. Ver README.md.

## Arquitetura
- `src/` React (Vite), uma página por arquivo em `src/paginas/`, componentes em `src/componentes/ui.jsx`,
  rotas por hash em `src/lib/contexto.js`. Acesso a dados direto pelo supabase-js (RLS protege).
- `api/` funções Vercel: `cobrancas.js` (Asaas), `asaas-webhook.js`, `usuarios.js`; regras em `api/_lib/`.
  Asaas escondido das telas desde dez/2026 (`ASAAS_ATIVO = false` em `src/lib/contexto.js`: menu, cartão do painel, botões e filtro em
  Contas a Receber, dados do Asaas no cliente). O código, a rota `/cobrancas` e o banco continuam; `true` religa.
- `supabase/migrations/`: `001_schema.sql` (tabelas, funções de baixa, views; roda também no PGlite) e
  `002_seguranca.sql` (perfis/papéis admin|financeiro|vendedor, RLS; depende do schema `auth` do Supabase);
  `003_cartoes.sql` (TEF/taxas/recebíveis, roda no PGlite) + `004_cartoes_seguranca.sql` (RLS dele).
  `005_fiscal.sql` (notas_fiscais, numeração, campos fiscais de produtos) + `006_fiscal_seguranca.sql`.
  Aplicar em banco existente: `node scripts/aplicar-sql.mjs <arquivos>`.
- `api/fiscal.js` + `api/_lib/fiscal/`: NFC-e/NF-e pela Focus NFe (ver docs/fiscal.md). Certificado A1 e CSC só no
  `.env` local e na Focus NFe (`npm run fiscal:configurar`); `certificado/` e `*.pfx` nunca vão para o git.
  Séries do ERP (NFC-e 10, NF-e 2) diferentes das do DirectControl (NF-e 1, NFC-e 3 e 5).
- `scripts/migracao/`: leitura do Firebird 2.5 (WIN1252, `node-firebird` com conexão UTF8) e upsert no
  Postgres. Mesmo código faz a carga completa e a sincronização incremental (`--incremental`).

## Regras que não são óbvias
- Os ids do DirectControl são mantidos (cliente 2026 = `clientes.id` 2026). Registros criados no ERP usam
  identity a partir de 1.000.000. `id >= 1000000` = criado no ERP.
- Datas/horas do Firebird são convertidas para texto no SQL (`CAST(... AS VARCHAR)`), porque o driver desloca
  o fuso.
- Venda válida = `VENDA_FINALIZADA='T'`. Há vendas estornadas com valores absurdos (ex.: 999 máquinas), que não
  podem entrar nos totais.
- Conta a receber: `STATUS='P'` = paga; `'N'` com saldo 0 também está quitada.
- O DirectControl nunca baixou contas a pagar, por isso existe o campo `conferir_baixa_legado`.
- Na re-sincronização, baixas feitas no ERP/Asaas (`baixa_origem` erp|asaas) prevalecem sobre o legado
  (`set` em `tabelas.mjs`). As colunas de cobrança do cliente (`*_cobranca`, `asaas_customer_id`) são só do ERP.
- A API do Supabase devolve no máximo 1000 linhas: totais sempre com agregação no banco
  (`select('x:col.sum()')`, habilitada em 002), nunca somando linhas no navegador. Soma + filtro em tabela
  relacionada: embed com uma coluna (`clientes!inner(ativo)`) e somar as ≤2 linhas; `clientes!inner()` vazio
  com agregação dá erro "column clientes does not exist" no PostgREST do Supabase.
- TEF do caixa é PayGo Web (multi-adquirente: Cielo, PagSeguro, Stone, Vero, PIX Shipay), não uma integração direta
  com a Cielo. `TEF_TRANSACAO.DATA_HORA_LOCAL` não tem ano (`dataHoraTef`). O PDV da Fase 2 fala com um agente local
  no PC do caixa (`src/lib/tef.js`, contrato em `docs/tef-cielo.md`) e grava via `pdv_registrar_tef`.
- `npm test` usa PGlite (tests/pgteste.mjs). Com `FDB_TESTE` aponta para um .fdb restaurado e roda a migração real.
- Pré-venda (`/prevenda`, `PreVenda.jsx`): o vendedor monta no celular (câmera: `src/lib/camera.js`, BarcodeDetector nativo ou
  ponyfill `barcode-detector` no iPhone) e grava um orçamento `tipo='prevenda'` com o nome do cliente (014). O caixa abre pelo
  botão "Pré-vendas" do PDV (`/pdv?orcamento=id`); a venda, o estoque e a NFC-e só acontecem lá. A câmera exige https.
- Etiquetas: modelos do DirectControl em `etiqueta_modelos/campos` (012/013); `src/lib/etiquetas.js` gera PPLA idêntico ao
  `C:\EASYCONTROL\ETIQUETA.TXT` (teste de referência). A sincronização só acrescenta modelos novos (`apenasNovos`).
- Impressão de etiquetas (`/etiquetas`, também `?produto=id` e `?compra=id`): o navegador manda o PPLA ao agente local
  `public/agente/agente-impressao.ps1` (PowerShell, TcpListener em 127.0.0.1:7172, aceita só a origem do ERP), que faz
  `copy /b` para `\127.0.0.1\L42` como o PRINTLBL.BAT. Instalação no PC: `instalar.cmd` (atalho na Inicializar). O .ps1 precisa
  de BOM UTF-8 (PowerShell 5.1 lê sem BOM como ANSI).
- Impressoras da loja (pré-configuradas): etiquetas na **Elgin L42 Pro Full** (PPLA, compartilhada como `L42`), rolo de
  3 colunas de 33 x 22 mm com 2 mm entre etiquetas = modelo padrão 2 "3,3 CM X 2,2 CM (3 COL.) C/ DESCRIÇÃO" (colunas a
  138 = 35 mm uma da outra, em 0,01"). Cupom/NFC-e na **Epson TM-T20II** (80 mm, padrão do Windows). O `instalar.cmd`
  chama `public/agente/configurar-impressoras.ps1` (compartilha a L42, define a TM-T20II como padrão, cria o atalho do
  Chrome com `--kiosk-printing` em `/pdv`); precisa de administrador para compartilhar/trocar a padrão. Com BOM UTF-8.
  Folha A4 (DANFE da NF-e, PDF): **HP Laser 107w**. O configurador grava o nome dela em `impressora-a4.txt` e baixa o
  SumatraPDF portátil para a pasta do agente; `POST /imprimir-pdf` do agente imprime com `-print-to`. `imprimirNota` usa
  `imprimirPdfNoAgente` e só cai na janela do navegador se o agente não tiver impressora A4 (no atalho kiosk iria para a térmica).
- Finalização do PDV (015): desconto em R$ (= desconto_geral), frete e endereço de entrega opcionais, e escolha NFC-e ou
  NF-e (DANFE A4). O frete soma no total e vai rateado nos itens da nota. **NFC-e com frete = entrega a domicílio
  (indPres 4) e a SEFAZ exige destinatário com CPF/CNPJ (787) e endereço (788)** — por isso venda com frete exige cliente
  cadastrado (testado em homologação). Endereço digitado sem frete vai só em infCpl ("ENTREGA: ..."). NF-e pelo PDV vale
  para qualquer operador (a emissão avulsa em Notas Fiscais continua só admin/financeiro).
- Envio ao cliente pelo WhatsApp no fim da venda e do orçamento (`componentes/EnviarWhatsApp.jsx`, 030/031): orçamento (itens/total), nota
  (links abaixo; NFC-e manda o DANFE e a chave) e PIX (chave da loja em `empresa.pix_chave`, só admin grava, + "copia e cola" com o valor:
  BR Code estático em `src/lib/pix.js`). Cliente com celular no cadastro = só o botão; sem = campo. Texto em `src/lib/whatsapp.js`.
- NF-e concluída no PDV: "Salvar PDF/XML" (`salvarArquivoNota`) e "Enviar por WhatsApp" (wa.me com links públicos assinados
  `GET /api/fiscal?arquivo=danfe|xml&id&exp&sig`, HMAC em `api/_lib/fiscal/link.js`, 60 dias). Segredo: `LINK_NOTA_SEGREDO` ou, sem ele,
  derivado de `SUPABASE_SERVICE_ROLE_KEY` — trocar essa chave invalida os links já enviados.
- Relatórios (`/relatorios?aba=vendas|estoque|receber|pagar|financeiro`, só admin/financeiro) e contagem cíclica (`/contagem`): 016/017.
  Cada aba chama uma função `rel_*` (security definer, checa `rel_permitido('fin')`) que devolve um jsonb já agregado. Formas de
  pagamento agrupadas por `grupo_forma(id)`; troco (pago acima do total) sai do dinheiro. Gráficos sem biblioteca em
  `src/componentes/graficos.jsx`. Contagem: lista por critério com foto do estoque; contagem cega para vendedor; fechar com ajuste
  aplica `contado − foto` (não perde vendas no meio). **A sincronização do DirectControl sobrescreve `produtos.estoque`**: até a troca
  de sistema, o acerto também precisa ser lançado lá.
- Orçamento com tipo (018/019): `orcamento` (não mexe no estoque; botão "Gerar venda" salva e abre no PDV), `reserva` (status
  `reservado`: o estoque sai do disponível) e `consignado` (status `consignado`: o cliente cadastrado leva; fica na ficha dele).
  O PDV abre os dois com `/pdv?orcamento=id` em modo acerto: só os itens separados, até a quantidade separada; `finalizar_venda`
  não baixa o estoque de novo e devolve a diferença (`orcamento_itens.quantidade_devolvida`). `consignado_devolver` = devolveu tudo
  / liberar reserva. Sem nota de remessa em consignação (CFOP 5917): a nota sai só na venda do acerto.
- Crediário: 1ª parcela sempre no dia 10 do mês seguinte (`vencimento_crediario`, aplicado no banco; o navegador só mostra).
- Entrega na finalização (018): `vendas.entrega`, `entrega_nome/telefone/data/horario` + `endereco_entrega`. Sem cadastro, nome e
  telefone são obrigatórios; o frete continua exigindo cliente cadastrado (SEFAZ 787/788). O comprovante sai com o quadro de entrega.
- Entrada de notas (`/compras/entrada`, 020/021): XML lido no navegador por `src/lib/nfeXml.js` (parser próprio, testado com o XML
  real em `tests/fixtures/`), ou baixado pela chave via Focus MD-e (`api/_lib/fiscal/recebidas.js`; exige `habilita_manifestacao` na
  empresa da Focus; a "ciência da operação" só é registrada quando o usuário confirma). `entrada_preparar` casa os itens pelo código
  no fornecedor (`produto_fornecedores`) e pelo EAN; `lancar_compra` soma estoque × fator, grava custo/custo médio, vínculo, fiscal e
  preço só do que mudou, e as duplicatas em contas a pagar. Sugestão fiscal de venda: nota com ST → CSOSN 500/CFOP 5405, senão
  102/5102. NCM: `public/fiscal/ncm.json` gerado da tabela oficial por `scripts/gerar-ncm.mjs`; CFOP/CSOSN/CST em `src/lib/fiscalTabelas.js`.
- Lista de compras (`/compras/lista`, `lista_compras`): em falta (estoque ≤ 0, com venda ou mínimo) e no mínimo; sugestão = repor até
  max(mínimo, média diária × cobertura), pelo menos o mínimo; agrupada pelo último fornecedor (compra mais recente).
- Marketplaces (`/marketplaces`, 022/023, `api/marketplaces.js` + `api/_lib/marketplaces.js`): Mercado Livre da conta MODERNAMAQUINAS
  (68412748), só os anúncios da Ponto Certo (`ml_produtos.categoria = 'bloqueado'` no Supabase `vbfshzwgomzjmtlqeyiy` do painel financeiro da
  Ponto Certo). O ERP **não guarda nem renova o token do ML**: chama a edge function `ml-estoque` (fonte em
  `Documents\Dashboard Financeiro Ponto Certo Ferragens\supabase\functions\ml-estoque`; o Moderna Gestão é outro sistema, não mexer), que usa `ml_contas`/`tokenValido` e recusa anúncio da Moderna. Segredos: `ERP_ML_SECRET`
  (igual nos dois lados), `ML_ESTOQUE_URL`, `MARKETPLACE_CRON_SECRET` — `scripts/configurar-marketplaces.mjs` publica e grava sem imprimir.
  Anúncio ↔ produto(s) em `marketplace_composicao` (kit = quantidade; vínculo automático por GTIN único). Estoque enviado =
  min(floor((estoque − reserva) / qtd)). Trigger em `produtos.estoque` marca os anúncios `pendente`; o PDV (finalizar, consignado,
  reserva, devolução) chama `sincronizarMl` em paralelo com a NFC-e (importa pedidos novos antes de enviar), e `scripts/agendar-marketplaces.mjs`
  agenda o pg_cron de 5 min. Vendas do ML: `marketplace_registrar_pedido` (idempotente; cancelado estorna; sem caixa; forma "MERCADO LIVRE").
  Envio exige a chave geral `marketplace_config.sincronizar` e a do anúncio; ligar o envio liga também a importação de vendas.
- Painel financeiro (`/painel-financeiro`, 024/025, `api/_lib/painel.js`): abre em iframe o painel de fechamento de caixa da Ponto Certo
  (ponto-certo-ferragens-dashboard.vercel.app, tabela `pontocerto_caixa_meses` no mesmo Supabase do painel). De dez/2026 em diante o ERP
  preenche os dias encerrados (até ontem) com `painel_caixa_mes` (dinheiro − troco, cartões, PIX; ML/Shopee fora) e o resto a prazo num
  item extra `origem: 'erp'`, pela ação `caixa` da ml-estoque (rotina de 5 min + botão). Não altera mês fechado nem a coluna ML;
  grava só se mudou e com `atualizado_em` igual ao lido. O painel só conhece 2026 (meses fixos no index.html).
- Acerto do crediário no balcão (`/receber/acerto?ids=`, 026/027, `AcertoReceber.jsx`): em Contas a Receber marca os títulos (um cliente)
  → "Receber selecionados". Na tela dá para marcar/desmarcar os em aberto do cliente e pagar parte de um; várias formas, troco no dinheiro.
  `receber_acerto` (invoker, RLS fin) distribui cada pagamento do vencimento mais antigo ao mais novo via `baixar_conta_receber` e lança
  no caixa como o PDV (entrada por forma + saída do troco). Títulos em cobrança Asaas recusados. Comprovante 80 mm por `imprimirHtml`.
- Comprovantes do crediário (`src/lib/comprovanteReceber.js` + `componentes/ComprovantesCrediario.jsx`): "Comprovante de quitação" (pago,
  formas, troco, declaração de quitação; sem saldo em aberto declara o crediário todo quitado) e "Contas pagas" (compra de origem por
  `venda_id` com itens, vencimentos, recebimentos com data/forma). No fim do acerto, no detalhe do título e pela seleção de títulos pagos
  em Contas a Receber (botão 🖨 Comprovantes). Térmica 80 mm ou A4 (preferência em localStorage `pc-comprovante-a4`).
- Login: "Esqueci minha senha" (`resetPasswordForEmail`, volta em `/#access_token=…&type=recovery`; `src/lib/supabase.js` lê o hash antes
  do `createClient` e o `App` mostra `NovaSenha`). Exige no Supabase (Authentication → URL Configuration) Site URL
  `https://erp-ponto-certo.vercel.app` e essa URL nas Redirect URLs; senão o link vai para localhost:3000. E-mail pelo SMTP padrão do
  Supabase (poucos envios por hora).
- Shopee (028/029, `api/_lib/shopee.js` cliente/assinatura/tokens + `api/_lib/shopeeLoja.js` rotinas, testes em `tests/shopee.test.mjs`): mesmo
  modelo do ML em `marketplace_*`, anúncio = `<item_id>` ou `<item_id>:<model_id>` (estoque por variação). Conexão pela tela ("Conectar loja
  Shopee" → auth_partner → `GET /api/marketplaces?shopee_retorno=1` com `estado` assinado → `shopee_auth`); access_token ~4 h renovado pela
  rotina de 5 min (`sincronizarShopee` renova mesmo com tudo desligado; refresh_token ~30 dias). NF-e do pedido (55) com destinatário do
  pedido (cliente criado/achado pelo CPF), `indPres 2` + intermediador (`CNPJ_SHOPEE`, `id_intermediario` = nome da loja); XML enviado por
  `upload_invoice_doc` (file_type 4) só em produção e 5 min após a autorização. `emitir_nfe` liga a emissão automática dos pedidos a enviar.
  A doc oficial (open.shopee.com) não abre para leitura automática: hosts/campos seguem o SDK QuoVadis86/shopee-sdk e o next_erp #1522 —
  validar no sandbox. Credenciais: `scripts/configurar-shopee.mjs`.
  IP Whitelist obrigatório na Shopee e a Vercel não tem IP fixo: com `SHOPEE_PROXY_URL` as chamadas saem por um VPS (tinyproxy só
  CONNECT para os hosts da Shopee, com senha; `viaProxy` em `shopee.js`, TLS de ponta a ponta). Instalação no VPS:
  `curl -fsSL https://erp-ponto-certo.vercel.app/vps/shopee.sh | bash` (`public/vps/shopee.sh`), que imprime o IP e a linha do `.env`.
- Novo produto (036): botão "+ Novo produto" em Produtos (admin/financeiro), mesmo formulário da edição (`camposProduto`,
  `EditarCadastro` sem `id` = insert). Nasce com estoque 0 e `alterado_erp`; o banco libera o INSERT coluna a coluna (sem `estoque`).
  Código de barras repetido é barrado (`eanLivre`). Produto criado no ERP não existe no DirectControl (só vende pelo PDV do ERP).
- Novo cliente (037): botão "+ Novo cliente" em Clientes (admin/financeiro), campos `camposCliente` (exportados de ClienteDetalhe),
  foto tirada no próprio formulário (`FotoNova`, enviada por `enviarFoto` logo após o insert). CPF/CNPJ repetido é barrado e define
  o tipo de pessoa. Como o produto, cliente criado no ERP (id >= 1.000.000) não existe no DirectControl.
- Cadastro rápido de cliente no PDV (038/039): "+ Novo cliente" na busca de cliente do PDV (`BuscaCliente cadastrar`,
  `componentes/ClienteRapido.jsx`), para qualquer operador, também vendedor. Só nome, CPF/CNPJ, contato e endereço, gravados pela função
  `cliente_rapido` (security definer; barra CPF/CNPJ repetido); limite, bloqueio e observações continuam em Clientes. A foto sobe antes
  para `fotos/clientes/novo-*` (único caminho em que o vendedor pode enviar) e o caminho vai junto na função. O cliente criado já fica
  escolhido na venda.
- Fotos (032–035): bucket privado `fotos` do Supabase Storage (`src/componentes/Foto.jsx`). Cliente: uma foto (`clientes.foto`). Produto:
  várias em `produto_fotos`, a principal também em `produtos.foto` (miniaturas no PDV/pré-venda). Webcam ou arquivo, reduzidas a 1280 px JPEG.
  **Reconhecimento pela câmera** (teste, dez/2026): ao salvar, o navegador calcula o vetor da foto com DINOv2-small (`src/lib/reconhecimento.js`,
  transformers.js carregado sob demanda; modelo ~24 MB do Hugging Face, cacheado no navegador) em `produto_fotos.embedding` (pgvector 384,
  cosseno); o botão "Reconhecer pela câmera" (PDV e pré-venda, `componentes/Reconhecer.jsx`) chama `reconhecer_produto` e mostra os 5 mais
  parecidos para o operador escolher (nunca adiciona sozinho). Trocar o modelo exige reindexar todas as fotos (`produto_fotos.modelo`).
  Produtos → "Fotos e reconhecimento" (`FotosReconhecimento.jsx`): cobertura, indexar fotos sem vetor e fila dos mais vendidos sem foto.
  Modo "Vários itens" da mesma janela: com o fundo do balcão calibrado vazio (guardado por câmera no localStorage `pc-fundo-balcao:<id>`),
  `src/lib/separarItens.js` separa os objetos pela diferença com o fundo (sem DOM, testado em `tests/separar-itens.test.mjs`); sem fundo,
  ou para corrigir, o operador toca em cada item. Cada recorte quadrado → 3 sugestões, escolhas iguais somam quantidade, "Adicionar todos".
- Avisos de entrega (040, Web Push): `perfis.responsavel_entregas` marcado em Usuários (só para quem tem login). `finalizar` do PDV com
  entrega chama `avisarEntrega` (`api/_lib/avisos.js`, lib `web-push`) para os aparelhos em `push_inscricoes` (só service role, via
  `api/avisos.js`). O responsável ativa em cada aparelho (`componentes/AvisosEntrega.jsx`, `src/lib/avisos.js`; `public/sw.js` só trata push,
  sem cache). iPhone: só com o ERP na tela de início (`manifest.webmanifest`). Sair desliga os avisos do aparelho. Chaves VAPID na Vercel por
  `scripts/configurar-avisos.mjs`; trocá-las obriga a ativar de novo em cada aparelho.
- Entregas (`/entregas`, `Entregas.jsx`, 041): `entregas_do_dia(dia)` (invoker) traz as vendas finalizadas com entrega cujo dia
  (`coalesce(entrega_data, data)`) é o escolhido e, quando o dia é hoje ou futuro, as pendentes de dias anteriores. Linha amarela =
  pendente, verde = entregue (`Tabela classeLinha`). `entrega_concluir(venda, concluida)` (definer) grava `entrega_concluida_em/_por`;
  só responsável por entregas, admin ou financeiro. O push da venda com entrega abre `/entregas`.
- Preços de fornecedores / cotação (042/043, `docs/b2b.md`): `/compras/precos` (`PrecosFornecedores.jsx`) importa a tabela do B2B em .xlsx/.csv
  (`src/lib/planilha.js`, leitor próprio sem biblioteca, testado em `tests/planilha.test.mjs`) por `precos_fornecedor_importar` (lotes de 2.000,
  casa por vínculo → código da nota → EAN; fator = embalagem ou fator da nota). Lista de compras → "Menor preço": `cotacao_produtos` = uma oferta
  por fornecedor (tabela válida, senão o mais recente entre tabela e última compra), custo = preço ÷ fator × (1 + acréscimo IPI/ST/frete).
  API de fornecedor: ainda nenhuma (CNX, Diferpan, Osten, Depecil só têm B2B); conector entra em `api/_lib/b2b/` com origem 'api'.
