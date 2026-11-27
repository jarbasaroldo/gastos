# Controle de Gastos — Lista de compras + NFC-e → Google Sheets

Uma SPA gratuita e open source para:

1. **Montar a lista de compras**, que fica salva na aba `Lista` da planilha.
2. **Ler o QR Code da NFC-e** (ou colar o link). O app consulta a nota na SEFAZ, extrai
   estabelecimento, data, itens e valores e grava tudo na aba `Compras`.
3. Ao importar a nota, **marcar como comprados** os itens da lista que aparecem nela.
4. Ver o **histórico de notas e o gasto do mês**.

Planilha: <https://docs.google.com/spreadsheets/d/1FyjzkPfp0D40FAzETEM7JQ_-I2CSNiSFO-_7gHgxmp4>

## Arquitetura (custo zero)

```mermaid
flowchart LR
  U[Celular / navegador] -->|HTTPS| P[SPA estática<br/>GitHub Pages]
  P -->|fetch POST JSON + token| A[Google Apps Script<br/>Web App]
  A -->|SpreadsheetApp| S[(Google Sheets<br/>abas Lista e Compras)]
  A -->|UrlFetchApp| Z[Portal NFC-e da SEFAZ]
```

| Peça | Tecnologia | Por que |
|---|---|---|
| Frontend (SPA) | HTML + CSS + JavaScript puro, sem build | Hospedagem estática grátis; nada para compilar |
| Leitor de QR | [html5-qrcode](https://github.com/mebjas/html5-qrcode) (Apache-2.0), via CDN unpkg | Usa a câmera do celular pelo navegador |
| Hospedagem | GitHub Pages (pasta `docs/`) | Grátis, HTTPS (obrigatório para usar a câmera) |
| Backend / API | Google Apps Script publicado como App da Web | Grátis, acessa a planilha direto e faz a consulta à SEFAZ do lado do servidor (o navegador seria barrado por CORS) |
| Banco de dados | A própria planilha Google Sheets | Pedido do projeto; fácil de analisar com tabelas dinâmicas e gráficos |

**Alternativas grátis de hospedagem** da SPA: Cloudflare Pages, Netlify ou Vercel. Basta publicar a pasta `docs/`.

### Estrutura do repositório

```
apps-script/
  Code.gs            # API: lista, importação da NFC-e, histórico
  appsscript.json    # manifesto (fuso America/Sao_Paulo, V8, web app)
docs/                # SPA publicada no GitHub Pages
  index.html
  app.js
  style.css
  manifest.webmanifest
```

### Abas da planilha

**`Modelo`** (você mantém), no mesmo formato da aba `Compras`:
`ChaveNFCe | Item | Periodicidade | Setor | Unidade | Quantidade | Valor Unitário | Valor Total | Local | Data Compra | NCM | EAN`
- A 1ª coluna (`ChaveNFCe`, `ID` ou sem título) é a coluna-chave: na `Lista` guarda o ID de cada item.
- Sem coluna `Comprado`, um item é considerado comprado quando a `Data Compra` está preenchida
  (layouts antigos com a coluna `Comprado` continuam funcionando).
- `NCM` e `EAN` do Modelo são aproveitados: o NCM ensina o setor e o EAN (código de barras) liga o produto
  da nota ao item da Lista com segurança, antes da comparação pelo nome.
- É a referência de layout: a aba `Lista` é criada com **exatamente** este cabeçalho, formatação,
  largura de colunas e linha congelada. Se você mudar o Modelo, uma `Lista` nova segue a mudança.
- As colunas são localizadas pelo nome do cabeçalho, sem diferenciar acentos ou maiúsculas.
- A periodicidade aceita `Semanal`, `Quinzenal`, `Mensal` ou `Demanda` (também "semanais", "sob demanda"…).
  Qualquer outro valor (ex.: `Bimestral`, `Anual`) também vira uma opção em *Nova lista*, assim como
  "Sem periodicidade" para itens com a coluna vazia.
- **Setores novos**: basta usá-los na coluna `Setor` do Modelo (ou digitá-los no app). Para um setor
  aparecer nas sugestões antes de existir no Modelo, acrescente o nome em `SETORES_EXTRAS` no `Code.gs`
  (já vem com `Farmácia`); para a classificação automática pela nota, acrescente os prefixos de NCM em
  `SETOR_POR_NCM`. Depois, publique uma nova versão da implantação.

**`Lista`** — a lista de compras **única e compartilhada**, no formato do Modelo:
- A coluna-chave (1ª coluna) guarda o ID de cada item. Não apague nem edite essa coluna. Itens digitados
  direto na planilha, sem ID, ganham um automaticamente.
- Marcar como comprado preenche a `Data Compra` (e a caixa `Comprado`, se o Modelo tiver essa coluna).
  `Valor Total` é a fórmula `Quantidade × Valor Unitário`.
- **Vários usuários ao mesmo tempo**: cada ação grava só o campo alterado, localizado pelo ID (não pela
  posição da linha), e as gravações passam por um bloqueio do Apps Script, uma de cada vez. O app recarrega
  a lista a cada 5 segundos. Dá para editar também direto na planilha.
- *Nova lista* acrescenta os itens do Modelo das periodicidades marcadas. Não apaga nada, não duplica
  itens já presentes e faz itens já comprados voltarem a ficar pendentes.
- *Remover itens comprados* exclui da aba as linhas com `Comprado` marcado.
- Ao importar uma nota, os itens pendentes que casam com produtos da nota ficam comprados e recebem
  quantidade, unidade, valor unitário pago, local, data da compra, NCM e EAN. O casamento tenta, nesta
  ordem: mesmo **EAN**; "todas as palavras do item na descrição"; "a primeira palavra"
  (ex.: `Carne (patinho/alcatra)` ↔ `CARNE PATINHO KG`).

**`Correlação`** — `Descrição Nota | Item`: o de-para entre a descrição do produto na nota e o item correto.
- A coluna `Descrição Nota` é preenchida pelo app: cada descrição nova que aparece numa nota importada
  ganha uma linha (na criação da aba, já entram as descrições que estão em `Compras`).
- A coluna `Item` é de texto livre: escreva o nome correto (de preferência igual a um item do `Modelo`).
  Vazia = sem correlação. Vale para as próximas importações e também para as **compras já gravadas**:
  ao editar a coluna `Item`, a coluna `Item` de `Compras` é atualizada na hora (setor e periodicidade não
  mudam). Isso é feito pelo gatilho instalável `aoEditarCorrelacao`, criado pelo `setup()`, que roda como
  o proprietário e por isso grava em `Compras` mesmo protegida. O `setup()` também aplica a correlação, e
  dá para aplicar à mão pelo menu **Gastos → Aplicar correlação às compras antigas** (ou `aplicarCorrelacao()`).
- **Um registro por descrição**: o app nunca acrescenta uma descrição que já existe (sem diferenciar
  maiúsculas, acentos e pontuação). Digitando uma repetida na coluna A, a edição é desfeita (gatilho
  `onEdit`); colando várias, as repetidas são removidas na hora, mantendo a que tem `Item` preenchido.
  A cada importação o app também confere e remove repetidas.
- Se o nome indicado for um item do `Modelo`, a compra também recebe o setor e a periodicidade dele, e
  ele é usado para marcar o item correspondente na `Lista`.

**Nome do item (coluna `Item`) na aba `Compras`**, nesta ordem:
1. o `Item` indicado na aba `Correlação` para aquela descrição da nota;
2. se o produto da nota for reconhecido na aba `Modelo`, o **nome do Modelo** (e o setor/periodicidade dele);
3. senão, a descrição da nota.

- Reconhecimento pelo Modelo: 1º pelo **EAN** (exato); 2º pelo **NCM**. Como vários itens podem ter o mesmo NCM, havendo
  mais de um o desempate é pelo nome (aceitando abreviações: "DESN" ↔ "DESNATADO"); se continuar
  ambíguo, o nome **não** é trocado.
- Um item do Modelo pode ter **vários EAN/NCM**: na mesma célula, separados por vírgula, ponto e vírgula,
  barra, espaço ou quebra de linha (ex.: `7898080640369; 7891000100103`), ou em linhas repetidas.

**`Compras`** (uma linha por item da nota, na mesma ordem de colunas do Modelo):
`ChaveNFCe | Item | Periodicidade | Setor | Unidade | Quantidade | Valor Unitário | Valor Total | Local | Data Compra | NCM | EAN | Descrição Nota`
- `Descrição Nota`: a descrição do produto exatamente como veio na nota (o `Item` pode ter recebido o
  nome do Modelo).
- `Setor`, nesta ordem:
  1. **pelo NCM, com o que já se sabe**: o NCM do Modelo e o histórico da aba `Compras` (este prevalece, o
     mais recente). Para corrigir, edite o `Setor` daquele item em `Compras`; as próximas compras com o
     mesmo NCM seguem a correção;
  2. **pela tabela de NCM** (`SETOR_POR_NCM` em `Code.gs`, ex.: `0401` leite → Lacticínio, `0402` leite em
     pó → Matinal, `02` carnes → Açougue), usando só setores que existem no Modelo ou em `SETORES_EXTRAS`;
  3. pelo item da Lista conciliado ou, se não houver, pelo item do Modelo com nome parecido.
- `Periodicidade` vem do item da Lista conciliado ou do item do Modelo com nome parecido.
- O setor pelo NCM também evita casamentos errados com a Lista: um produto cujo NCM indica "Lacticínio"
  não é ligado a um item da Lista do setor "Matinal".
- `NCM` (classificação fiscal, 8 dígitos) e `EAN` (código de barras) só existem na **tela completa** da nota
  ("Visualizar em Abas" no portal da SEFAZ-SP). Importando pela tela resumida (DANFE), ficam vazios.
  Produtos sem código de barras (granel, açougue) vêm sem EAN. Os dois são gravados como texto.
- Valores no formato `NN,NN`, sem `R$` (requer a planilha com localidade Brasil: Arquivo → Configurações).
- Notas repetidas são detectadas pela chave de 44 dígitos e não são gravadas de novo.
- **Itens repetidos na mesma nota** (o mesmo produto passado mais de uma vez no caixa: mesma `ChaveNFCe`,
  `Descrição Nota` e `EAN`) viram **uma linha só**, com `Quantidade` e `Valor Total` somados e
  `Valor Unitário` = total ÷ quantidade. Na importação isso já é feito antes de gravar (e a `Lista` recebe a
  quantidade total); para as linhas já gravadas, o `setup()` junta, ou use o menu
  **Gastos → Juntar itens repetidos da mesma nota** (`consolidarCompras()`). Produtos iguais em notas
  diferentes continuam separados, e linhas sem `ChaveNFCe` não são mexidas.
- Uma aba `Compras` em layout antigo é convertida automaticamente, mantendo os dados.
- **Protegida**: só o proprietário da planilha edita a aba; os outros editores só visualizam. O app
  continua gravando porque o App da Web roda como o proprietário (*Executar como: Eu*). A proteção é
  aplicada pelo `setup()` ou pela função `protegerCompras()`. Para retirá-la: *Dados → Proteger páginas
  e intervalos*.
- As abas antigas de data (`aaaammdd`) não são mais gravadas nem lidas pelo app; podem ser apagadas.

**`Log`**: `DataHora | Acao | Chave | Erro | Detalhe | Url` — cada falha de importação da NFC-e
(SEFAZ fora do ar, HTTP de erro, captcha, layout não reconhecido) com título e trecho da página recebida.

### API (POST com corpo JSON, `Content-Type: text/plain`)

Todas as chamadas levam `{ "action": "...", "token": "..." }`.

| action | parâmetros | retorno |
|---|---|---|
| `ping` | — | versão e hora |
| `resumoModelo` | — | total de itens do Modelo, contagem por periodicidade e lista de setores |
| `criarLista` | `frequencias` (`["Semanal","Mensal",…]`; vazio = Modelo inteiro) | `{adicionados, reativados}` |
| `listarItens` | — | itens da aba Lista |
| `adicionarItem` | `item: {item, quantidade, setor?, unidade?}` | item criado |
| `atualizarItem` | `id, campos: {comprado?, quantidade?, unidade?, item?, setor?}` | — |
| `removerItem` | `id` | — |
| `removerComprados` | — | `{removidos}` |
| `importarNfce` | `url` (link do QR) e/ou `html` (página colada) | nota, itens, `marcados`, `foraDaLista` |
| `listarCompras` | `limite?` | notas agrupadas, `totalMes`, `totalGeral` |
| `detalharCompra` | `chave` | itens da nota |

## Instalação passo a passo

### 1. Backend (Apps Script)

1. Abra a planilha → **Extensões → Apps Script**.
2. Apague o conteúdo de `Código.gs` e cole o de [apps-script/Code.gs](apps-script/Code.gs).
3. Em **Configurações do projeto** (engrenagem), marque *"Mostrar arquivo de manifesto appsscript.json"*
   e cole o conteúdo de [apps-script/appsscript.json](apps-script/appsscript.json).
4. Selecione a função **`setup`** e clique em **Executar**. Autorize o acesso (planilha e requisições externas).
   No **Registro de execução** aparece o **token de acesso**; guarde-o.
5. **Implantar → Nova implantação →** tipo **App da Web**
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa**
6. Copie a **URL do App da Web** (termina em `/exec`).

> A URL é pública, mas toda ação exige o token. Para trocar o token, rode `trocarToken()`.
> Ao alterar o `Code.gs` depois, use **Implantar → Gerenciar implantações → Editar → Nova versão**
> para manter a mesma URL.

Opcional: use o [clasp](https://github.com/google/clasp) (`npm i -g @google/clasp`) para enviar o código pelo terminal com `clasp push`.

### 2. Frontend (GitHub Pages)

```bash
git init
git add .
git commit -m "Controle de gastos"
git branch -M main
git remote add origin https://github.com/<seu-usuario>/gastos.git
git push -u origin main
```

No GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/docs`**.
O site fica em `https://<seu-usuario>.github.io/gastos/`.

### 3. Primeiro uso

1. Abra o site, vá em **Config**, cole a URL do Web App e o token e clique em **Salvar e testar**.
2. Clique em **Copiar link de configuração** e abra esse link no celular. Ele já chega configurado.
3. No celular, use *"Adicionar à tela inicial"* para usar como um app.

## Como usar

- **Lista**: mostra a aba `Lista`, a mesma para todos os usuários, e se atualiza sozinha a cada 5 s.
  Toque em *Nova lista* e marque as periodicidades do Modelo (todas as que existem na
  aba Modelo) para incluir esses itens.
  - As colunas são **Setor**, **Item** e **Quantidade**, em ordem alfabética de setor e depois de item.
  - As colunas **Setor** e **Quantidade** são editáveis (setor com sugestões; unidade `UN`/`KG` e o número).
  - Ao adicionar um item, todos os campos do formulário voltam ao padrão.
  - Adicione itens avulsos (setor e unidade opcionais), marque o que comprou e use *Remover itens
    comprados* para excluí-los da aba `Lista`.
- **Escanear**: toque em *Ler QR Code da nota* e aponte para o QR do cupom. Ou cole o link.
  A nota é gravada na aba `Compras`, e os itens correspondentes da
  `Lista` ficam marcados como comprados.
- **Compras**: histórico das notas (toque em uma para ver os itens) e o total do mês.
- Também dá para importar abrindo `https://<site>/?nfce=<link-da-nota>`.

## Limitações e como contornar

- **Layout por estado.** O parser `parserPadraoSefaz_` lê o portal de consulta padrão
  (`#tabResult`, `txtTit`, `Rqtd`, `RvlUnit`, `totalNumb`), usado pela maioria das SEFAZ (SP, RS/SVRS, PR, BA,
  GO, PE, SC, DF, ES…). Estados com página própria, como MG ou RJ, podem precisar de um parser extra:
  escreva uma função `(html, url) => nota` e adicione-a ao array `PARSERS` em `Code.gs`.
- **Bloqueio da SEFAZ (ex.: São Paulo).** O Apps Script roda em servidores do Google, fora do Brasil, e
  algumas SEFAZ recusam esses acessos ou bloqueiam consultas automatizadas. Para elas, a consulta é feita
  pelo **navegador do usuário**, com o favorito *Enviar para o Gastos*:
  1. Instale o favorito uma vez por aparelho (tela **Config** do app, com passo a passo).
  2. Leia o QR Code; se a SEFAZ recusar, o app mostra o botão *Abrir a nota no site da SEFAZ*.
  3. Com a nota aberta, toque em *Visualizar em Abas* (para trazer NCM e EAN), depois na barra de
     endereço, digite `Gastos` e escolha o favorito.
     A página da nota volta para o app (dentro do próprio link, depois do `#`, sem passar por outro
     servidor) e é importada normalmente.
  O app lembra quais portais recusaram e, nas próximas leituras, mostra o botão direto.
  A *Importação manual* (colar o HTML) continua disponível.
- **Associação lista ↔ nota** é aproximada: o item é marcado quando todas as palavras do nome (3 letras ou
  mais), ou ao menos a primeira, aparecem na descrição do produto. Descrições muito abreviadas
  ("ARR TJ 5K") podem não casar.
- **Edição simultânea**: duas pessoas mudando o *mesmo campo do mesmo item* ao mesmo tempo — vale a última
  gravação. Os outros usuários veem a mudança em até 5 s.
- **Não reordene a aba Lista pela planilha** enquanto alguém usa o app. O app acha os itens pelo ID e
  continua funcionando, mas a fórmula de `Valor Total` pode ficar apontando para outra linha.
- **Cotas grátis do Apps Script** (conta pessoal): cerca de 20 mil chamadas `UrlFetch` por dia e 6 minutos
  por execução. Sobra para uso doméstico.

## Ideias de evolução

- Aba `Resumo` com fórmulas `QUERY`/tabela dinâmica por mês, estabelecimento e categoria.
- Categorizar os produtos automaticamente por palavra-chave ou código NCM.
- Comparar o preço do mesmo EAN (`Codigo`) entre mercados e ao longo do tempo.
- Service worker para abrir a lista mesmo sem internet.
