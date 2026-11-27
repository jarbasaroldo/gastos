/**
 * Controle de Gastos — Backend (Google Apps Script, gratuito)
 *
 * Expõe uma API JSON (Web App) que:
 *   - mantém UMA lista de compras compartilhada na aba "Lista" (vários usuários ao mesmo tempo);
 *   - inclui na Lista os itens da aba "Modelo" filtrados por periodicidade;
 *   - consulta a NFC-e na SEFAZ a partir do link do QR Code, grava os itens na aba "Compras",
 *     marca os itens comprados na Lista;
 *   - registra erros de importação na aba "Log".
 *
 * A aba "Lista" tem exatamente as colunas e a formatação da aba "Modelo".
 * A 1ª coluna do Modelo (coluna-chave) guarda o ID de cada item na Lista.
 *
 * Instalação: veja README.md (rodar setup() uma vez e implantar como App da Web).
 */

const SPREADSHEET_ID = '1FyjzkPfp0D40FAzETEM7JQ_-I2CSNiSFO-_7gHgxmp4';
const FUSO = 'America/Sao_Paulo';
const NOME = { MODELO: 'Modelo', LISTA: 'Lista', COMPRAS: 'Compras', CORRELACAO: 'Correlação', LOG: 'Log' };

/** Cabeçalho usado se a aba Modelo não existir (é o layout atual do Modelo). */
const CAB_MODELO_PADRAO = ['', 'Item', 'Periodicidade estimada', 'Setor', 'Unidade', 'Quantidade',
  'Valor Unitário (R$)', 'Valor Total (R$)', 'Local', 'Comprado'];

const ABAS = {
  // Mesma ordem de colunas da aba Modelo (a coluna A guarda a chave da nota).
  COMPRAS: {
    nome: NOME.COMPRAS,
    // NCM e EAN no fim: só vêm preenchidos quando a nota é importada pela tela completa ("Visualizar em Abas").
    // "Descrição Nota": a descrição como veio na nota (o Item pode ter recebido o nome do Modelo).
    cab: ['ChaveNFCe', 'Item', 'Periodicidade', 'Setor', 'Unidade', 'Quantidade',
          'Valor Unitário', 'Valor Total', 'Local', 'Data Compra', 'NCM', 'EAN', 'Descrição Nota'],
  },
  // Descrição do produto como vem na nota → item correto (preenchido por você). Tem prioridade sobre
  // o reconhecimento automático pelo Modelo na hora de dar nome ao Item da aba Compras.
  CORRELACAO: { nome: NOME.CORRELACAO, cab: ['Descrição Nota', 'Item'] },
  LOG: { nome: NOME.LOG, cab: ['DataHora', 'Acao', 'Chave', 'Erro', 'Detalhe', 'Url'] },
};
const CC = {}; // índice de coluna da aba Compras (1-based)
ABAS.COMPRAS.cab.forEach((h, i) => (CC[h] = i + 1));

/** Layouts antigos da aba Compras, convertidos automaticamente para o atual. */
const CABS_COMPRAS_ANTIGOS = [
  ['ChaveNFCe', 'DataEmissao', 'Estabelecimento', 'CNPJ', 'Codigo', 'Descricao', 'Quantidade', 'Unidade',
   'ValorUnitario', 'ValorTotalItem', 'TotalNota', 'UrlConsulta', 'ImportadoEm'],
  ['ChaveNFCe', 'DataEmissao', 'Estabelecimento', 'Descricao', 'Quantidade', 'Unidade', 'ValorUnitario', 'TotalNota'],
];
/** Layout da primeira versão da aba Lista, convertido automaticamente. */
const CAB_LISTA_V1 = ['ID', 'Item', 'Quantidade', 'Unidade', 'Categoria', 'Status', 'CriadoEm', 'CompradoEm'];

/**
 * Setor a partir do NCM (classificação fiscal do produto), nos nomes de setor da aba Modelo.
 * Vale o prefixo mais longo. Só é usado se o setor existir no Modelo (ou se o Modelo não tiver setores).
 * Antes desta tabela, vale o que o histórico da aba Compras ensinou para o mesmo NCM.
 */
const SETOR_POR_NCM = {
  // Carnes, aves, peixes
  '02': 'Açougue', '0302': 'Açougue', '0303': 'Açougue', '0304': 'Açougue', '0306': 'Açougue', '0307': 'Açougue',
  '1601': 'Açougue', '1602': 'Açougue',
  // Leite e derivados
  '0401': 'Lacticínio', '0402': 'Matinal', '0403': 'Geladeira', '0404': 'Geladeira', '0405': 'Geladeira',
  '0406': 'Geladeira', '0407': 'Feira',
  // Hortifrúti
  '07': 'Feira', '0710': 'Geladeira', '0713': 'Grãos', '08': 'Feira', '0811': 'Geladeira',
  // Café da manhã
  '0901': 'Matinal', '0902': 'Matinal', '1901': 'Matinal', '1904': 'Matinal', '1905': 'Matinal', '2101': 'Matinal',
  // Grãos e mercearia seca
  '10': 'Grãos', '1101': 'Grãos', '1102': 'Grãos', '1103': 'Grãos', '1104': 'Grãos', '1106': 'Grãos',
  '1507': 'Grãos', '1508': 'Grãos', '1509': 'Grãos', '1512': 'Grãos', '1517': 'Grãos', '1701': 'Grãos',
  '1902': 'Grãos', '2103': 'Grãos', '2104': 'Grãos', '2501': 'Grãos',
  // Doces e sorvetes
  '1704': 'Doces', '1806': 'Doces', '2006': 'Doces', '2007': 'Doces', '2008': 'Doces', '2105': 'Geladeira',
  // Bebidas
  '2009': 'Bebidas', '2201': 'Bebidas', '2202': 'Bebidas', '2203': 'Bebidas', '2204': 'Bebidas', '2208': 'Bebidas',
  // Higiene
  '3303': 'Higiene', '3304': 'Higiene', '3305': 'Higiene', '3306': 'Higiene', '3307': 'Higiene', '3401': 'Higiene',
  '4818': 'Higiene', '9603': 'Higiene', '9619': 'Higiene',
  // Limpeza
  '3402': 'Limpeza', '3405': 'Limpeza', '3808': 'Limpeza', '2828': 'Limpeza', '5603': 'Limpeza', '6805': 'Limpeza',
  // Utilidades
  // Farmácia (medicamentos, curativos, testes)
  '30': 'Farmácia', '3822': 'Farmácia', '9018': 'Farmácia', '9025': 'Farmácia',
  '3923': 'Utilidades', '3924': 'Utilidades', '4202': 'Utilidades', '6305': 'Utilidades', '8506': 'Utilidades',
};

const PALAVRAS_IGNORADAS = { com: 1, sem: 1, para: 1, tipo: 1, und: 1, unidade: 1, pct: 1, pacote: 1 };
const FREQUENCIAS = ['Semanal', 'Quinzenal', 'Mensal', 'Demanda'];

/**
 * Setores que sempre aparecem nas sugestões do app e podem ser usados pela tabela SETOR_POR_NCM,
 * mesmo que ainda não existam na aba Modelo. Para criar um setor novo, acrescente o nome aqui
 * (e, se quiser classificação automática pela nota, os prefixos de NCM em SETOR_POR_NCM).
 */
const SETORES_EXTRAS = ['Farmácia'];
const FORMATO_VALOR = '0.00'; // exibe NN,NN numa planilha com localidade Brasil

/* ============================== Instalação ============================== */

/** Rode UMA vez pelo editor: cria as abas fixas e gera o token de acesso. */
function setup() {
  const ss = ss_();
  if (!acharAba_(ss, NOME.MODELO)) {
    const m = ss.insertSheet(NOME.MODELO);
    m.getRange(1, 1, 1, CAB_MODELO_PADRAO.length).setValues([CAB_MODELO_PADRAO]).setFontWeight('bold');
    m.setFrozenRows(1);
  }
  protegerCompras_(aba_(ss, ABAS.COMPRAS));
  abaCorrelacao_(ss);
  aba_(ss, ABAS.LOG);
  abaLista_(ss);
  instalarGatilhos_(ss);
  consolidarCompras();
  aplicarCorrelacao();
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('API_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('API_TOKEN', token);
  }
  Logger.log('Token de acesso (cole na tela Config do app): ' + token);
}

/**
 * Protege a aba Compras: só o proprietário da planilha edita. O app continua gravando porque o
 * App da Web roda como o proprietário ("Executar como: Eu"). Os demais editores só visualizam.
 * Rode protegerCompras() pelo editor para aplicar (o setup() também aplica).
 */
function protegerCompras() {
  protegerCompras_(aba_(ss_(), ABAS.COMPRAS));
}

function protegerCompras_(sh) {
  const p = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET)[0] ||
    sh.protect().setDescription('Compras: editável só pelo proprietário e pelo app');
  const eu = Session.getEffectiveUser();
  p.addEditor(eu);
  p.removeEditors(p.getEditors().filter(u => u.getEmail() !== eu.getEmail()));
  if (p.canDomainEdit()) p.setDomainEdit(false);
  Logger.log('Aba Compras protegida. Editores: ' + p.getEditors().map(u => u.getEmail()).join(', '));
}

/** Gera um token novo (invalida o anterior). */
function trocarToken() {
  PropertiesService.getScriptProperties().deleteProperty('API_TOKEN');
  setup();
}

/* ================================ HTTP ================================== */

function doGet() {
  return json_({ ok: true, data: { msg: 'API Controle de Gastos online. Use POST.' } });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'JSON inválido' });
  }
  try {
    autenticar_(req.token);
    const acao = ACOES[req.action];
    if (!acao) throw new Error('Ação desconhecida: ' + req.action);
    return json_({ ok: true, data: acao(req) });
  } catch (err) {
    return json_({ ok: false, error: (err && err.message) || String(err) });
  }
}

const ACOES = {
  ping:             ()  => ({ versao: 4, hora: new Date().toISOString() }),
  resumoModelo:     ()  => resumoModelo_(),
  criarLista:       req => comLock_(() => criarLista_(req.frequencias)),
  listarItens:      ()  => listarItens_(),
  adicionarItem:    req => comLock_(() => adicionarItem_(req.item || {})),
  atualizarItem:    req => comLock_(() => atualizarItem_(req.id, req.campos || {})),
  removerItem:      req => comLock_(() => removerItem_(req.id)),
  removerComprados: ()  => comLock_(() => removerComprados_()),
  importarNfce:     req => comLock_(() => importarNfce_(req.url, req.html)),
  listarCompras:    req => listarCompras_(Number(req.limite) || 50, req.filtro || {}),
  detalharCompra:   req => detalharCompra_(String(req.chave || '')),
};

function autenticar_(token) {
  const esperado = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!esperado) throw new Error('Backend não configurado: execute setup() no editor do Apps Script.');
  if (!token || String(token) !== esperado) throw new Error('Token inválido.');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Serializa as gravações: dois usuários editando ao mesmo tempo não se atropelam. */
function comLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ============================ Planilha util ============================= */

function ss_() { return SpreadsheetApp.openById(SPREADSHEET_ID); }

function escreverCab_(sh, cab) {
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold');
  sh.setFrozenRows(1);
}

/** Localiza uma aba pelo nome sem diferenciar maiúsculas/espaços ("modelo" == "Modelo "). */
function acharAba_(ss, nome) {
  const alvo = nome.trim().toLowerCase();
  return ss.getSheets().filter(s => s.getName().trim().toLowerCase() === alvo)[0] || null;
}

/** Cabeçalho da aba, sem espaços nas pontas e sem colunas vazias à direita. */
function cabecalho_(sh) {
  const larg = sh.getLastColumn();
  if (!larg) return [];
  const cab = sh.getRange(1, 1, 1, larg).getValues()[0].map(h => String(h).trim());
  while (cab.length && !cab[cab.length - 1]) cab.pop();
  return cab;
}

function dados_(sh, largura) {
  const n = sh.getLastRow();
  return n > 1 ? sh.getRange(2, 1, n - 1, largura).getValues() : [];
}

function colLetra_(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function aba_(ss, def) {
  let sh = acharAba_(ss, def.nome);
  if (!sh) sh = ss.insertSheet(def.nome);
  if (sh.getLastRow() === 0) {
    escreverCab_(sh, def.cab);
    if (def === ABAS.COMPRAS) formatarCompras_(sh, 2, sh.getMaxRows() - 1);
    return sh;
  }
  if (def === ABAS.COMPRAS) migrarCompras_(sh, ss);
  return sh;
}

function iso_(v) { return v instanceof Date ? v.toISOString() : (v || ''); }

function simNao_(v) {
  return v === true || /^(true|verdadeiro|sim|s|x|ok|comprado|1)$/i.test(String(v || '').trim());
}

/* ===================== Layout no formato da aba Modelo =================== */

let LAYOUT_ = null;

/**
 * Colunas da aba Modelo (lidas do cabeçalho real). A Lista usa exatamente este layout.
 * Cada campo guarda o número da coluna (1-based) ou 0 se o Modelo não tiver aquela coluna.
 */
function layout_(ss) {
  if (LAYOUT_) return LAYOUT_;
  const m = acharAba_(ss, NOME.MODELO);
  let cab = m ? cabecalho_(m) : [];
  if (!cab.length) cab = CAB_MODELO_PADRAO.slice();
  const norm = cab.map(normalizar_);
  const col = nomes => norm.findIndex(h => h && nomes.some(n => h === n || h.indexOf(n) === 0)) + 1;
  // Coluna-chave: "ChaveNFCe"/"ID" ou, no layout antigo, a coluna sem título.
  // Guarda o ID do item na Lista.
  let chave = col(['chavenfce', 'chave nfce', 'chave', 'id']) || norm.indexOf('') + 1;
  if (!chave) { cab.push('ID'); chave = cab.length; }
  LAYOUT_ = {
    cab: cab, largura: cab.length, chave: chave,
    dataCompra: col(['data compra', 'data da compra', 'comprado em']),
    ncm: col(['ncm']),
    ean: col(['ean', 'gtin', 'codigo de barras']),
    item: col(['item', 'produto', 'descricao']),
    periodicidade: col(['periodicidade', 'frequencia', 'recorrencia']),
    setor: col(['setor', 'secao', 'departamento', 'categoria']),
    unidade: col(['unidade', 'un']),
    quantidade: col(['quantidade', 'qtd', 'qtde']),
    valorUnitario: col(['valor unitario', 'vl unit', 'preco']),
    valorTotal: col(['valor total', 'total']),
    local: col(['local', 'estabelecimento', 'loja', 'mercado']),
    comprado: col(['comprado', 'status']),
  };
  if (!LAYOUT_.item) throw new Error('A aba Modelo precisa ter uma coluna "Item".');
  return LAYOUT_;
}

/** Aplica cabeçalho, formatação, largura das colunas e congelamento da aba Modelo numa aba nova. */
function formatarComoModelo_(ss, sh) {
  const L = layout_(ss);
  sh.getRange(1, 1, 1, L.largura).setValues([L.cab]);
  const m = acharAba_(ss, NOME.MODELO);
  if (m && m.getLastColumn() > 0) {
    const w = Math.min(L.largura, m.getLastColumn());
    m.getRange(1, 1, 1, w).copyTo(sh.getRange(1, 1), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    if (m.getLastRow() >= 2) m.getRange(2, 1, 1, w).copyFormatToRange(sh, 1, w, 2, sh.getMaxRows());
    for (let c = 1; c <= w; c++) sh.setColumnWidth(c, m.getColumnWidth(c));
  } else {
    sh.getRange(1, 1, 1, L.largura).setFontWeight('bold');
  }
  sh.setFrozenRows(1);
  sh.getRange(2, L.chave, sh.getMaxRows() - 1, 1).setNumberFormat('@'); // ID/chave sempre como texto
}

function caixasDeSelecao_(sh, L, linha, qtd) {
  if (!L.comprado || qtd < 1) return;
  sh.getRange(linha, L.comprado, qtd, 1)
    .setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
}

/* ================================= Log ================================== */

/** Grava na aba Log. `info = true` para eventos informativos (não aparecem como erro no console). */
function log_(acao, chave, erro, detalhe, url, info) {
  try {
    const sh = aba_(ss_(), ABAS.LOG);
    sh.appendRow([new Date(), acao, chave ? "'" + chave : '', erro || '', detalhe || '', url || '']);
  } catch (e) {
    console.error('Falha ao gravar log: ' + e);
  }
  const msg = '[' + acao + '] ' + erro + (detalhe ? ' | ' + detalhe : '');
  if (info) console.info(msg); else console.error(msg);
}

/* ======================= Lista de compras (aba Lista) ==================== */

function abaLista_(ss) {
  const L = layout_(ss);
  let sh = acharAba_(ss, NOME.LISTA);
  if (!sh) sh = ss.insertSheet(NOME.LISTA);
  if (sh.getLastRow() === 0) { formatarComoModelo_(ss, sh); return sh; }
  const cab = cabecalho_(sh);
  if (cab.join('|') === L.cab.join('|')) return sh;
  if (cab.join('|') === CAB_LISTA_V1.join('|')) { migrarListaV1_(ss, sh); return sh; }
  throw new Error('A aba Lista tem colunas diferentes da aba Modelo. Esperado: ' +
                  L.cab.map(h => h || '(vazia)').join(' | '));
}

/** Converte a aba Lista da primeira versão para o formato do Modelo, preservando os itens. */
function migrarListaV1_(ss, sh) {
  const antigos = dados_(sh, CAB_LISTA_V1.length).filter(r => String(r[1]).trim()).map(r => ({
    id: r[0], item: r[1], quantidade: r[2], unidade: r[3], setor: r[4], comprado: r[5] === 'Comprado',
  }));
  sh.clear();
  formatarComoModelo_(ss, sh);
  escreverLinhasLista_(ss, sh, antigos);
  log_('migracao (info)', '', 'Aba Lista convertida para o formato do Modelo', antigos.length + ' item(ns)', '', true);
}

/** Monta uma linha da Lista no layout do Modelo. Valor Total vira fórmula Quantidade × Valor Unitário. */
function linhaLista_(L, o, linha) {
  const r = new Array(L.largura).fill('');
  const set = (c, v) => { if (c) r[c - 1] = v; };
  set(L.chave, o.id || Utilities.getUuid());
  set(L.item, String(o.item || '').trim());
  set(L.periodicidade, o.periodicidade || '');
  set(L.setor, o.setor || '');
  set(L.unidade, normUn_(o.unidade));
  set(L.quantidade, Number(o.quantidade) || 1);
  set(L.valorUnitario, o.valorUnitario === undefined ? '' : o.valorUnitario);
  if (L.valorTotal && L.quantidade && L.valorUnitario) {
    set(L.valorTotal, '=' + colLetra_(L.quantidade) + linha + '*' + colLetra_(L.valorUnitario) + linha);
  }
  set(L.local, o.local || '');
  set(L.ncm, o.ncm || '');
  set(L.ean, o.ean || '');
  set(L.comprado, !!o.comprado);
  set(L.dataCompra, o.comprado ? (o.dataCompra || new Date()) : '');
  return r;
}

/**
 * Marca/desmarca um item como comprado. Usa a coluna "Comprado" se existir; a coluna "Data Compra"
 * recebe a data (sem a coluna "Comprado", a data preenchida é o que indica que foi comprado).
 */
function marcarComprado_(sh, L, linha, comprado, data) {
  if (L.comprado) sh.getRange(linha, L.comprado).setValue(!!comprado);
  if (L.dataCompra) sh.getRange(linha, L.dataCompra).setValue(comprado ? (data || new Date()) : '');
}

function escreverLinhasLista_(ss, sh, objs) {
  if (!objs.length) return [];
  const L = layout_(ss);
  const inicio = sh.getLastRow() + 1;
  const linhas = objs.map((o, i) => linhaLista_(L, o, inicio + i));
  if (L.ncm) sh.getRange(inicio, L.ncm, linhas.length, 1).setNumberFormat('@');
  if (L.ean) sh.getRange(inicio, L.ean, linhas.length, 1).setNumberFormat('@');
  sh.getRange(inicio, 1, linhas.length, L.largura).setValues(linhas);
  caixasDeSelecao_(sh, L, inicio, linhas.length);
  return linhas;
}

function objLista_(L, r, linha) {
  const get = c => (c ? r[c - 1] : '');
  return {
    id: String(get(L.chave) || ''), linha: linha, item: String(get(L.item) || '').trim(),
    periodicidade: String(get(L.periodicidade) || ''), setor: String(get(L.setor) || '').trim(),
    unidade: normUn_(get(L.unidade)), quantidade: Number(get(L.quantidade)) || 0,
    valorUnitario: Number(get(L.valorUnitario)) || 0, valorTotal: Number(get(L.valorTotal)) || 0,
    local: String(get(L.local) || ''),
    comprado: L.comprado ? simNao_(get(L.comprado)) : !!(L.dataCompra && String(get(L.dataCompra)).trim()),
    ncms: codigos_(get(L.ncm), 'ncm'), eans: codigos_(get(L.ean), 'ean'),
  };
}

function lerItens_(ss, sh) {
  const L = layout_(ss);
  return dados_(sh, L.largura).map((r, i) => objLista_(L, r, i + 2)).filter(o => o.item);
}

/** Itens digitados direto na planilha não têm ID: gera um para que o app consiga editá-los. */
function atribuirIds_(ss, sh) {
  const L = layout_(ss);
  dados_(sh, L.largura).forEach((r, i) => {
    if (String(r[L.item - 1] || '').trim() && !r[L.chave - 1]) {
      sh.getRange(i + 2, L.chave).setValue(Utilities.getUuid());
    }
  });
}

function listarItens_() {
  const ss = ss_();
  const sh = abaLista_(ss);
  let itens = lerItens_(ss, sh);
  if (itens.some(i => !i.id)) {
    comLock_(() => atribuirIds_(ss, sh));
    itens = lerItens_(ss, sh);
  }
  return itens;
}

function linhaPorId_(ss, sh, id) {
  const L = layout_(ss);
  const n = sh.getLastRow();
  if (n < 2 || !id) return -1;
  const ids = sh.getRange(2, L.chave, n - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

/**
 * Inclui na Lista os itens do Modelo das periodicidades informadas (vazio = Modelo inteiro).
 * Não apaga nada: itens já pendentes ficam como estão e itens já comprados voltam a ficar pendentes.
 */
function criarLista_(frequencias) {
  const ss = ss_();
  const sh = abaLista_(ss);
  const L = layout_(ss);
  atribuirIds_(ss, sh);
  // Vazio = Modelo inteiro. '' dentro da lista = itens sem periodicidade.
  const freqs = (frequencias || []).map(f => normalizar_(chaveFreq_(f)));
  const porNome = {};
  lerItens_(ss, sh).forEach(i => (porNome[normalizar_(i.item)] = i));

  const novos = [];
  let reativados = 0;
  lerModelo_(ss)
    .filter(m => !freqs.length || freqs.indexOf(normalizar_(m.frequencia)) >= 0)
    .sort(porSetorItem_)
    .forEach(m => {
      const k = normalizar_(m.item);
      const atual = porNome[k];
      if (atual) {
        if (atual.comprado) { marcarComprado_(sh, L, atual.linha, false); reativados++; }
        atual.comprado = false;
        return;
      }
      porNome[k] = { comprado: false };
      novos.push({ item: m.item, periodicidade: m.periodicidade, setor: m.setor, unidade: m.unidade,
                   quantidade: m.quantidade, valorUnitario: m.valorUnitario, local: m.local,
                   ncm: m.ncmTexto, ean: m.eanTexto });
    });
  escreverLinhasLista_(ss, sh, novos);
  return { adicionados: novos.length, reativados: reativados };
}

/** Ordena por setor e depois item (alfabética, sem diferenciar acentos); sem setor vai para o fim. */
function porSetorItem_(a, b) {
  const sa = normalizar_(a.setor), sb = normalizar_(b.setor);
  if (sa !== sb) return !sa ? 1 : !sb ? -1 : (sa < sb ? -1 : 1);
  const ia = normalizar_(a.item), ib = normalizar_(b.item);
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

function adicionarItem_(item) {
  const nome = String(item.item || '').trim();
  if (!nome) throw new Error('Informe o nome do item.');
  const ss = ss_();
  const sh = abaLista_(ss);
  const L = layout_(ss);
  const linha = escreverLinhasLista_(ss, sh, [{
    item: nome, quantidade: item.quantidade, unidade: item.unidade, setor: String(item.setor || '').trim(),
  }])[0];
  return objLista_(L, sh.getRange(sh.getLastRow(), 1, 1, L.largura).getValues()[0] || linha, sh.getLastRow());
}

function atualizarItem_(id, campos) {
  const ss = ss_();
  const sh = abaLista_(ss);
  const L = layout_(ss);
  const linha = linhaPorId_(ss, sh, id);
  if (linha < 0) throw new Error('Item não encontrado (pode ter sido removido por outra pessoa).');
  const set = (c, v) => { if (c) sh.getRange(linha, c).setValue(v); };
  if (campos.quantidade !== undefined) {
    const q = Number(String(campos.quantidade).replace(',', '.'));
    if (isNaN(q) || q < 0) throw new Error('Quantidade inválida.');
    set(L.quantidade, q);
  }
  if (campos.unidade !== undefined) set(L.unidade, normUn_(campos.unidade));
  if (campos.comprado !== undefined) marcarComprado_(sh, L, linha, !!campos.comprado);
  if (campos.item !== undefined && String(campos.item).trim()) set(L.item, String(campos.item).trim());
  if (campos.setor !== undefined) set(L.setor, String(campos.setor).trim());
  return { id: id };
}

function removerItem_(id) {
  const ss = ss_();
  const sh = abaLista_(ss);
  const linha = linhaPorId_(ss, sh, id);
  if (linha > 0) sh.deleteRow(linha);
  return { id: id };
}

/** Exclui da aba Lista todas as linhas marcadas como compradas. */
function removerComprados_() {
  const ss = ss_();
  const sh = abaLista_(ss);
  const L = layout_(ss);
  const linhas = dados_(sh, L.largura).map((r, i) => objLista_(L, r, i + 2));
  let removidos = 0;
  for (let i = linhas.length - 1; i >= 0; i--) {
    if (linhas[i].item && linhas[i].comprado) { sh.deleteRow(linhas[i].linha); removidos++; }
  }
  return { removidos: removidos };
}

/* ================================ Modelo ================================ */

/**
 * Códigos (EAN ou NCM) de uma célula, que pode ter vários: "7898080640369, 7891000100103",
 * "0402.21.10 / 04011010", um por linha... Separadores: vírgula, ponto e vírgula, barra, | e espaços.
 * NCM vindo como número perde o zero inicial (4022110): é completado para 8 dígitos.
 */
function codigos_(v, tipo) {
  return String(v === undefined || v === null ? '' : v)
    .split(/[\s,;|/]+/)
    .map(t => t.replace(/\D/g, ''))
    .map(t => (tipo === 'ncm' && t.length === 7 ? '0' + t : t))
    .filter((t, i, a) => t.length >= 8 && a.indexOf(t) === i);
}

/** Só dois tipos de unidade na lista: KG (quilograma) e UN (unidade, padrão para todo o resto). */
function normUn_(s) {
  return /^(k|quil)/.test(normalizar_(s)) ? 'KG' : 'UN';
}

function normFreq_(s) {
  const n = normalizar_(s);
  if (n.indexOf('sem') === 0) return 'Semanal';
  if (n.indexOf('quin') === 0) return 'Quinzenal';
  if (n.indexOf('men') === 0) return 'Mensal';
  if (n.indexOf('dem') === 0 || n.indexOf('sob') === 0) return 'Demanda';
  return '';
}

/** Periodicidade agrupada: as 4 padrão reconhecidas por variações; as demais como estão na planilha. */
function chaveFreq_(s) {
  return normFreq_(s) || String(s === undefined || s === null ? '' : s).trim();
}

/** Lê a aba Modelo usando o layout detectado pelo cabeçalho. */
function lerModelo_(ss) {
  const sh = acharAba_(ss, NOME.MODELO);
  if (!sh || sh.getLastRow() < 2) return [];
  const L = layout_(ss);
  const get = (r, c) => (c ? r[c - 1] : '');
  return dados_(sh, L.largura)
    .filter(r => String(get(r, L.item) || '').trim())
    .map(r => ({
      item: String(get(r, L.item)).trim(),
      periodicidade: String(get(r, L.periodicidade) || '').trim(),
      frequencia: chaveFreq_(get(r, L.periodicidade)),
      setor: String(get(r, L.setor) || '').trim(),
      unidade: String(get(r, L.unidade) || '').trim(),
      quantidade: Number(get(r, L.quantidade)) || 1,
      valorUnitario: get(r, L.valorUnitario) === '' ? '' : Number(get(r, L.valorUnitario)) || 0,
      local: String(get(r, L.local) || '').trim(),
      ncms: codigos_(get(r, L.ncm), 'ncm'),
      eans: codigos_(get(r, L.ean), 'ean'),
      ncmTexto: String(get(r, L.ncm) || '').trim(), // como está no Modelo (para copiar para a Lista)
      eanTexto: String(get(r, L.ean) || '').trim(),
    }));
}

/**
 * Item do Modelo que corresponde a um produto da nota: 1º pelo EAN (exato); 2º pelo NCM. Como vários
 * itens podem ter o mesmo NCM, havendo mais de um o desempate é pelo nome; se continuar ambíguo, devolve
 * null (não arrisca). Um item do Modelo pode ter vários EAN/NCM na mesma célula ou em linhas repetidas.
 */
function identificarNoModelo_(it, modelo) {
  const desc = ' ' + normalizar_(it.descricao) + ' ';
  const melhorPorNome = cands => {
    if (cands.length === 1) return cands[0];
    const notas = cands.map(m => grau_(m.item, desc));
    const max = Math.max.apply(null, notas);
    return max > 0 && notas.filter(n => n === max).length === 1 ? cands[notas.indexOf(max)] : null;
  };
  const unicos = lista => lista.filter((m, i, a) => a.findIndex(x => normalizar_(x.item) === normalizar_(m.item)) === i);
  if (it.ean) {
    const porEan = unicos(modelo.filter(m => m.eans.indexOf(it.ean) >= 0));
    if (porEan.length) return melhorPorNome(porEan) || porEan[0]; // EAN igual: mesmo produto
  }
  if (it.ncm) {
    const porNcm = unicos(modelo.filter(m => m.ncms.indexOf(it.ncm) >= 0));
    if (porNcm.length) return melhorPorNome(porNcm);
  }
  return null;
}

/**
 * Total do Modelo, todas as periodicidades encontradas nele (com contagem; '' = sem periodicidade)
 * e os setores conhecidos (Modelo + SETORES_EXTRAS).
 */
function resumoModelo_() {
  const itens = lerModelo_(ss_());
  const grupos = {}; // normalizado -> { nome, total }
  FREQUENCIAS.forEach(f => (grupos[normalizar_(f)] = { nome: f, total: 0 }));
  const setores = {};
  SETORES_EXTRAS.forEach(s => (setores[normalizar_(s)] = s));
  itens.forEach(i => {
    const k = normalizar_(i.frequencia);
    (grupos[k] = grupos[k] || { nome: i.frequencia, total: 0 }).total++;
    if (i.setor && !setores[normalizar_(i.setor)]) setores[normalizar_(i.setor)] = i.setor;
  });
  // Ordem: as 4 padrão, depois as outras em ordem alfabética, e "sem periodicidade" por último.
  const padrao = FREQUENCIAS.map(f => grupos[normalizar_(f)]);
  const outras = Object.keys(grupos).filter(k => k && padrao.indexOf(grupos[k]) < 0).map(k => grupos[k])
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const periodicidades = padrao.concat(outras, grupos[''] ? [grupos['']] : []);
  const porFrequencia = {};
  periodicidades.forEach(p => (porFrequencia[p.nome] = p.total));
  return { total: itens.length, periodicidades: periodicidades, porFrequencia: porFrequencia,
           setores: Object.keys(setores).map(k => setores[k]).sort((a, b) => a.localeCompare(b, 'pt-BR')) };
}

/* ===================== Casamento produto da nota ↔ item ================= */

function palavras_(s) {
  return normalizar_(s).split(' ').filter(p => p.length >= 3 && !PALAVRAS_IGNORADAS[p] && !/^\d/.test(p));
}

/**
 * Quão bem o nome de um item ("Carne (patinho/alcatra)") casa com a descrição de um produto da nota
 * ("CARNE PATINHO KG"): 2 = todas as palavras aparecem; 1 = só a primeira palavra; 0 = não casa.
 */
function grau_(nomeItem, descNorm) {
  const ps = palavras_(nomeItem);
  if (!ps.length) return 0;
  // Uma palavra do item "aparece" no produto se uma palavra da nota começa com ela ("leite" ↔ "leiteiro")
  // ou é abreviação dela, com 3+ letras ("desn" ↔ "desnatado", "iog" ↔ "iogurte").
  const toks = descNorm.trim().split(' ').filter(t => t.length >= 3 && !/^\d/.test(t));
  const tem = p => toks.some(t => t.indexOf(p) === 0 || p.indexOf(t) === 0);
  if (ps.every(tem)) return 2;
  return tem(ps[0]) ? 1 : 0;
}

function refsModelo_(modelo) {
  return modelo.map(m => ({ item: m.item, setor: m.setor, periodicidade: m.periodicidade }));
}

/** NCM → setor aprendido da aba Compras (vale a ocorrência mais recente, inclusive correções manuais). */
function setoresAprendidos_(shCompras) {
  const out = {};
  dados_(shCompras, ABAS.COMPRAS.cab.length).forEach(r => {
    const ncm = String(r[CC.NCM - 1] || '').replace(/\D/g, '');
    const setor = String(r[CC.Setor - 1] || '').trim();
    if (ncm && setor) out[ncm] = setor;
  });
  return out;
}

/**
 * Setor pelo NCM: 1º o que o histórico ensinou para o mesmo NCM; 2º a tabela SETOR_POR_NCM (prefixo mais
 * longo), desde que o setor exista no Modelo. Devolve '' se não souber.
 */
function setorPorNcm_(ncm, aprendido, setoresModelo) {
  ncm = String(ncm || '').replace(/\D/g, '');
  if (!ncm) return '';
  if (aprendido[ncm]) return aprendido[ncm];
  for (let n = Math.min(ncm.length, 8); n >= 2; n--) {
    const s = SETOR_POR_NCM[ncm.slice(0, n)];
    if (!s) continue;
    if (!setoresModelo.length) return s;
    const igual = setoresModelo.filter(x => normalizar_(x) === normalizar_(s))[0];
    return igual || ''; // setor da tabela não existe no Modelo: não inventa setor novo
  }
  return '';
}

/** Setor e periodicidade de um produto da nota, pelo item do Modelo que melhor casa com ele. */
function classificar_(descricao, refs) {
  const d = ' ' + normalizar_(descricao) + ' ';
  let melhor = null, nota = 0;
  refs.forEach(r => {
    const g = grau_(r.item, d);
    if (g > nota) { nota = g; melhor = r; }
  });
  return melhor ? { setor: melhor.setor, periodicidade: melhor.periodicidade } : { setor: '', periodicidade: '' };
}

/* ================================ NFC-e ================================= */

/** Importa a nota; qualquer falha é registrada na aba Log antes de voltar ao app. */
function importarNfce_(url, htmlManual) {
  url = String(url || '').trim();
  try {
    return importar_(url, htmlManual);
  } catch (err) {
    log_('importarNfce' + (htmlManual ? ' (HTML manual)' : ''), extrairChave_('', url),
         (err && err.message) || String(err), err && err.detalhe, url);
    throw err;
  }
}

function importar_(url, htmlManual) {
  let html = htmlManual ? String(htmlManual) : '';
  let http = 'manual';
  if (!html) {
    if (!/^https?:\/\//i.test(url)) throw new Error('Link da NFC-e inválido (precisa começar com http).');
    const r = baixar_(url);
    html = r.html;
    http = r.codigo;
  }

  const nota = parseNfce_(html, url);
  if (!nota.itens.length) {
    const e = new Error('Não consegui ler os itens desta NFC-e. A página da SEFAZ pode estar fora do ar, ' +
      'exigir captcha ou usar um layout ainda não suportado. Tente a importação manual (HTML).');
    e.detalhe = 'HTTP ' + http + '; título: "' + texto_(pegar_(html, /<title[^>]*>([\s\S]*?)<\/title>/i)).slice(0, 120) +
      '"; tamanho: ' + html.length + ' caracteres; início: ' + texto_(html).slice(0, 300);
    throw e;
  }

  // Mesmo produto passado mais de uma vez no caixa: uma linha só, com a quantidade e o valor somados.
  nota.itens = agruparItensNota_(nota.itens);

  const ss = ss_();
  const sh = aba_(ss, ABAS.COMPRAS);
  if (nota.chave && chaveExiste_(sh, nota.chave)) {
    return { duplicada: true, nota: resumoNota_(nota), itens: nota.itens, marcados: [], foraDaLista: 0 };
  }

  // Setor pelo NCM (só existe quando a nota vem da tela completa, "Visualizar em Abas").
  const modelo = lerModelo_(ss);
  // Modelo sem setores = vale qualquer setor da tabela; senão, os do Modelo mais os SETORES_EXTRAS.
  let setoresModelo = modelo.map(m => m.setor).filter((s, i, a) => s && a.indexOf(s) === i);
  if (setoresModelo.length) setoresModelo = setoresModelo.concat(SETORES_EXTRAS);
  // NCM → setor: o Modelo ensina primeiro; o histórico da aba Compras (mais recente) prevalece.
  const aprendido = {};
  modelo.forEach(m => { if (m.setor) m.ncms.forEach(n => (aprendido[n] = m.setor)); });
  Object.assign(aprendido, setoresAprendidos_(sh));
  const setorNcm = nota.itens.map(it => setorPorNcm_(it.ncm, aprendido, setoresModelo));

  // Nome do Item: 1º a aba Correlação (o que você indicou para aquela descrição da nota);
  // 2º o produto reconhecido no Modelo (EAN, depois NCM); senão, fica a descrição da nota.
  const shCor = abaCorrelacao_(ss);
  const correlacao = lerCorrelacao_(shCor);
  const ident = nota.itens.map(it => itemCorrelacionado_(it, correlacao, modelo) || identificarNoModelo_(it, modelo));
  nota.itens.forEach((it, k) => { if (ident[k]) it.nomeModelo = ident[k].item; });

  const conc = conciliarLista_(ss, nota, refsModelo_(modelo), setorNcm, ident);

  // Aba Compras: mesma ordem de colunas da aba Modelo (ver ABAS.COMPRAS.cab).
  const linhas = nota.itens.map((it, k) => [
    nota.chave, it.nomeModelo || it.descricao, conc.classes[k].periodicidade, conc.classes[k].setor, it.unidade,
    it.quantidade, it.valorUnitario, it.valorTotal, nota.estabelecimento, nota.dataEmissao || '',
    it.ncm || '', it.ean || '', it.descricao,
  ]);
  const inicio = sh.getLastRow() + 1;
  formatarCompras_(sh, inicio, linhas.length);
  sh.getRange(inicio, 1, linhas.length, linhas[0].length).setValues(linhas);
  registrarCorrelacao_(ss, shCor, nota.itens.map(it => it.descricao), correlacao);

  return { duplicada: false, nota: resumoNota_(nota), itens: nota.itens,
           marcados: conc.marcados, foraDaLista: conc.foraDaLista };
}

/* ======================= Itens repetidos na nota ======================== */

/** Chave de um produto dentro da nota: descrição (sem diferenciar maiúsculas/acentos) + EAN. */
function chaveProduto_(descricao, ean) {
  return normalizar_(descricao) + '|' + String(ean || '').replace(/\D/g, '');
}

/** Soma quantidades: arredonda em 3 casas (produtos a granel, em KG). */
function somaQtd_(a, b) { return Math.round(((Number(a) || 0) + (Number(b) || 0)) * 1000) / 1000; }

/**
 * Junta os produtos repetidos de uma nota (mesma descrição e EAN): quantidade e valor total somados,
 * valor unitário = total ÷ quantidade. Mantém a ordem da 1ª ocorrência.
 */
function agruparItensNota_(itens) {
  const porChave = {};
  const out = [];
  itens.forEach(it => {
    const k = chaveProduto_(it.descricao, it.ean);
    const ja = porChave[k];
    if (!ja) { porChave[k] = Object.assign({}, it); out.push(porChave[k]); return; }
    ja.quantidade = somaQtd_(ja.quantidade, it.quantidade);
    ja.valorTotal = round2_((Number(ja.valorTotal) || 0) + (Number(it.valorTotal) || 0));
    if (ja.quantidade) ja.valorUnitario = round2_(ja.valorTotal / ja.quantidade);
  });
  return out;
}

/**
 * Junta na aba Compras as linhas repetidas de uma mesma nota (mesma ChaveNFCe, Descrição Nota e EAN):
 * fica a 1ª linha, com Quantidade e Valor Total somados e Valor Unitário = total ÷ quantidade; as outras
 * são apagadas. Linhas de notas diferentes (ou sem chave) não são juntadas. Rodado pelo setup() e pelo
 * menu "Gastos". Devolve quantas linhas foram removidas.
 */
function consolidarCompras() {
  const removidas = comLock_(() => consolidarCompras_(ss_()));
  const msg = removidas + ' linha(s) repetida(s) juntada(s) na aba Compras.';
  Logger.log(msg);
  try { SpreadsheetApp.getActive().toast(msg, 'Compras'); } catch (e) {}
  return removidas;
}

function consolidarCompras_(ss) {
  const sh = aba_(ss, ABAS.COMPRAS);
  const n = sh.getLastRow();
  if (n < 3) return 0;
  const larg = Math.max(sh.getLastColumn(), ABAS.COMPRAS.cab.length); // preserva colunas extras
  const dados = sh.getRange(2, 1, n - 1, larg).getValues();
  const c = h => CC[h] - 1;
  const porChave = {};
  const novas = [];
  dados.forEach(r => {
    const chave = String(r[c('ChaveNFCe')] || '').trim();
    if (!chave) { novas.push(r); return; }
    const k = chave + '#' + chaveProduto_(descricaoCompra_(r), r[c('EAN')]);
    const ja = porChave[k];
    if (!ja) { porChave[k] = r; novas.push(r); return; }
    ja[c('Quantidade')] = somaQtd_(ja[c('Quantidade')], r[c('Quantidade')]);
    ja[c('Valor Total')] = round2_((Number(ja[c('Valor Total')]) || 0) + (Number(r[c('Valor Total')]) || 0));
    const q = Number(ja[c('Quantidade')]);
    if (q) ja[c('Valor Unitário')] = round2_(ja[c('Valor Total')] / q);
  });
  const removidas = dados.length - novas.length;
  if (!removidas) return 0;
  sh.getRange(2, 1, n - 1, larg).clearContent();
  formatarCompras_(sh, 2, novas.length);
  sh.getRange(2, 1, novas.length, larg).setValues(novas);
  log_('compras (info)', '', 'Linhas repetidas juntadas na aba Compras', removidas + ' linha(s) removida(s)', '', true);
  return removidas;
}

/* ============================== Correlação ============================== */

/**
 * Aba Correlação: uma linha por descrição de produto que já apareceu numa nota (coluna A) e, na frente,
 * o item correto (coluna B, texto livre, preenchido por você). Na criação, já vem com as
 * descrições que estão na aba Compras.
 */
function abaCorrelacao_(ss) {
  const sh = aba_(ss, ABAS.CORRELACAO);
  if (sh.getLastRow() <= 1) {
    sh.setColumnWidth(1, 360);
    sh.setColumnWidth(2, 260);
    const compras = acharAba_(ss, NOME.COMPRAS);
    if (compras) registrarCorrelacao_(ss, sh, dados_(compras, ABAS.COMPRAS.cab.length).map(descricaoCompra_), {});
  }
  // Coluna Item é texto livre: sem lista suspensa (limpa a de versões anteriores).
  if (sh.getMaxRows() > 1) sh.getRange(2, 2, sh.getMaxRows() - 1, 1).clearDataValidations();
  removerDuplicadasCorrelacao_(sh);
  return sh;
}

/** Descrição da nota de uma linha da aba Compras (linhas antigas sem "Descrição Nota" usam o Item). */
function descricaoCompra_(r) {
  return String(r[CC['Descrição Nota'] - 1] || r[CC.Item - 1] || '').trim();
}

/**
 * Garante um registro por descrição da nota (sem diferenciar maiúsculas, acentos e pontuação).
 * Entre repetidas, fica a primeira que tem Item preenchido (ou a primeira, se nenhuma tiver).
 */
function removerDuplicadasCorrelacao_(sh) {
  const linhas = dados_(sh, ABAS.CORRELACAO.cab.length);
  const fica = {}; // descrição normalizada -> índice da linha mantida
  linhas.forEach((r, i) => {
    const k = normalizar_(r[0]);
    if (!k) return;
    if (fica[k] === undefined || (!String(linhas[fica[k]][1] || '').trim() && String(r[1] || '').trim())) fica[k] = i;
  });
  let removidas = 0;
  for (let i = linhas.length - 1; i >= 0; i--) {
    const k = normalizar_(linhas[i][0]);
    if (k && fica[k] !== i) { sh.deleteRow(i + 2); removidas++; }
  }
  if (removidas) log_('correlacao (info)', '', 'Descrições repetidas removidas da aba Correlação', removidas + ' linha(s)', '', true);
  return removidas;
}

/**
 * Aplica a aba Correlação às compras já gravadas: a coluna Item da aba Compras recebe o item indicado
 * para a descrição da nota. Setor e periodicidade não mudam. Rode pelo editor do Apps Script ou pelo
 * menu "Gastos" da planilha (só o proprietário consegue, porque a aba Compras é protegida).
 */
function aplicarCorrelacao() {
  const r = comLock_(() => aplicarCorrelacao_(ss_()));
  const msg = r.alteradas + ' linha(s) da aba Compras alterada(s) (' + r.preenchidas +
    ' correlação(ões) preenchida(s), ' + r.linhas + ' linha(s) em Compras).';
  Logger.log(msg);
  try { SpreadsheetApp.getActive().toast(msg, 'Correlação'); } catch (e) {}
  return r.alteradas;
}

/** Coluna Item de Compras ← item indicado na Correlação. Devolve { alteradas, preenchidas, linhas }. */
function aplicarCorrelacao_(ss) {
  const sh = aba_(ss, ABAS.COMPRAS);
  const correlacao = lerCorrelacao_(abaCorrelacao_(ss));
  const preenchidas = Object.keys(correlacao).filter(k => correlacao[k].item).length;
  const n = sh.getLastRow();
  if (n < 2 || !preenchidas) return { alteradas: 0, preenchidas: preenchidas, linhas: Math.max(0, n - 1) };
  const dados = sh.getRange(2, 1, n - 1, ABAS.COMPRAS.cab.length).getValues();
  const itens = dados.map(r => [r[CC.Item - 1]]);
  let alteradas = 0;
  dados.forEach((r, i) => {
    const c = correlacao[normalizar_(descricaoCompra_(r))];
    if (c && c.item && String(itens[i][0]).trim() !== c.item) { itens[i][0] = c.item; alteradas++; }
  });
  if (alteradas) {
    sh.getRange(2, CC.Item, n - 1, 1).setValues(itens);
    log_('correlacao (info)', '', 'Correlação aplicada à aba Compras', alteradas + ' linha(s) alterada(s)', '', true);
  }
  return { alteradas: alteradas, preenchidas: preenchidas, linhas: n - 1 };
}

/**
 * Gatilho instalável (criado pelo setup, roda como o proprietário, por isso consegue gravar na aba
 * Compras protegida): ao editar a coluna Item da aba Correlação, a aba Compras é atualizada na hora.
 */
function aoEditarCorrelacao(e) {
  const sh = e && e.range && e.range.getSheet();
  if (!sh || normalizar_(sh.getName()) !== normalizar_(NOME.CORRELACAO) || e.range.getLastRow() < 2) return;
  if (e.range.getLastColumn() < 2) return; // só a coluna A: tratada pelo onEdit
  const r = comLock_(() => aplicarCorrelacao_(sh.getParent()));
  if (r.alteradas) sh.getParent().toast(r.alteradas + ' linha(s) da aba Compras atualizada(s).', 'Correlação');
}

/** Cria (uma vez) o gatilho instalável aoEditarCorrelacao. */
function instalarGatilhos_(ss) {
  const existe = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'aoEditarCorrelacao');
  if (!existe) ScriptApp.newTrigger('aoEditarCorrelacao').forSpreadsheet(ss).onEdit().create();
}

/**
 * Edição manual na planilha: na aba Correlação, uma descrição repetida digitada na coluna A é desfeita
 * (volta o valor anterior); colando várias de uma vez, as repetidas são removidas. Gravações do app não
 * disparam este gatilho.
 */
function onEdit(e) {
  const sh = e && e.range && e.range.getSheet();
  if (!sh || normalizar_(sh.getName()) !== normalizar_(NOME.CORRELACAO)) return;
  if (e.range.getColumn() > 1 || e.range.getLastRow() < 2) return;
  if (e.range.getNumRows() === 1 && e.range.getNumColumns() === 1) {
    const k = normalizar_(e.value);
    if (!k) return;
    const repetida = dados_(sh, 1).some((r, i) => i + 2 !== e.range.getRow() && normalizar_(r[0]) === k);
    if (!repetida) return;
    e.range.setValue(e.oldValue === undefined ? '' : e.oldValue);
    SpreadsheetApp.getActive().toast('Esta descrição já está na aba Correlação.', 'Correlação');
  } else if (removerDuplicadasCorrelacao_(sh)) {
    SpreadsheetApp.getActive().toast('Descrições repetidas foram removidas.', 'Correlação');
  }
}

/** Menu "Gastos" na planilha. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Gastos')
    .addItem('Aplicar correlação às compras antigas', 'aplicarCorrelacao')
    .addItem('Juntar itens repetidos da mesma nota', 'consolidarCompras')
    .addToUi();
}

/** Lê a aba Correlação: { descricaoNormalizada: { desc, item } } (item vazio = ainda não indicado). */
function lerCorrelacao_(sh) {
  const out = {};
  dados_(sh, ABAS.CORRELACAO.cab.length).forEach(r => {
    const k = normalizar_(r[0]);
    const item = String(r[1] || '').trim();
    if (k && (!out[k] || (!out[k].item && item))) out[k] = { desc: String(r[0]).trim(), item: item };
  });
  return out;
}

/** Acrescenta à aba Correlação as descrições ainda não registradas, com a coluna Item vazia. */
function registrarCorrelacao_(ss, sh, descs, conhecidas) {
  const vistas = {};
  Object.keys(conhecidas || {}).forEach(k => (vistas[k] = true));
  const novas = [];
  descs.forEach(d => {
    const k = normalizar_(d);
    if (!k || vistas[k]) return;
    vistas[k] = true;
    novas.push([String(d).trim(), '']);
  });
  if (!novas.length) return;
  const inicio = sh.getLastRow() + 1;
  sh.getRange(inicio, 1, novas.length, 2).setNumberFormat('@').setValues(novas);
}

/**
 * Item indicado na aba Correlação para a descrição do produto da nota. Se for um item do Modelo, traz
 * também o setor e a periodicidade dele; senão, só o nome. null = sem correlação.
 */
function itemCorrelacionado_(it, correlacao, modelo) {
  const c = correlacao[normalizar_(it.descricao)];
  if (!c || !c.item) return null;
  const alvo = normalizar_(c.item);
  return modelo.filter(m => normalizar_(m.item) === alvo)[0] || { item: c.item, setor: '', periodicidade: '' };
}

/**
 * Marca na aba Lista os itens pendentes que aparecem na nota (Comprado, quantidade, unidade,
 * valor unitário pago e local) e devolve setor/periodicidade de cada produto da nota.
 */
function conciliarLista_(ss, nota, refs, setorNcm, ident) {
  setorNcm = setorNcm || [];
  ident = ident || [];
  // Item da lista e produto da nota com setores diferentes (pelo NCM) não são o mesmo produto.
  const conflita = (setorItem, k) => setorNcm[k] && setorItem && normalizar_(setorNcm[k]) !== normalizar_(setorItem);
  const sh = abaLista_(ss);
  const L = layout_(ss);
  atribuirIds_(ss, sh);
  const descs = nota.itens.map(it => ' ' + normalizar_(it.descricao) + ' ');
  const usados = nota.itens.map(() => false);
  const classes = nota.itens.map(() => null);
  const marcados = [];
  const pendentes = lerItens_(ss, sh).filter(i => !i.comprado);
  const feitos = {};

  // 1ª passada: mesmo código de barras (EAN) ou mesmo item do Modelo reconhecido pelo EAN/NCM;
  // 2ª: todas as palavras do item aparecem no produto; 3ª: só a primeira palavra.
  const casa = (item, d, k, nivel) => nivel === 3
    ? !!(nota.itens[k].ean && item.eans.indexOf(nota.itens[k].ean) >= 0) ||
      !!(ident[k] && normalizar_(ident[k].item) === normalizar_(item.item))
    : !conflita(item.setor, k) && grau_(item.item, d) >= nivel;
  [3, 2, 1].forEach(nivel => pendentes.forEach(item => {
    if (feitos[item.id]) return;
    const j = descs.findIndex((d, k) => !usados[k] && casa(item, d, k, nivel));
    if (j < 0) return;
    usados[j] = true;
    feitos[item.id] = true;
    const it = nota.itens[j];
    classes[j] = { setor: item.setor, periodicidade: item.periodicidade };
    const set = (c, v) => { if (c) sh.getRange(item.linha, c).setValue(v); };
    marcarComprado_(sh, L, item.linha, true, nota.dataEmissao || new Date());
    set(L.quantidade, it.quantidade);
    set(L.unidade, normUn_(it.unidade));
    set(L.valorUnitario, it.valorUnitario);
    set(L.local, nota.estabelecimento);
    if (it.ncm && !item.ncms.length) set(L.ncm, it.ncm);
    if (it.ean && !item.eans.length) set(L.ean, it.ean);
    marcados.push(item.item);
  }));

  // Setor/periodicidade: 1º do item do Modelo reconhecido pelo EAN/NCM; 2º setor pelo NCM;
  // 3º do item da lista conciliado; 4º do item do Modelo com nome parecido.
  nota.itens.forEach((it, k) => {
    const m = ident[k] || { setor: '', periodicidade: '' };
    const base = classes[k] || { setor: '', periodicidade: '' };
    const c = base.setor && base.periodicidade ? base : classificar_(it.descricao, refs);
    classes[k] = { setor: m.setor || setorNcm[k] || base.setor || c.setor || '',
                   periodicidade: m.periodicidade || base.periodicidade || c.periodicidade || '' };
  });
  return { marcados: marcados, foraDaLista: usados.filter(u => !u).length, classes: classes };
}

function resumoNota_(n) {
  return { chave: n.chave, estabelecimento: n.estabelecimento, cnpj: n.cnpj,
           dataEmissao: iso_(n.dataEmissao), total: n.total, qtdItens: n.itens.length };
}

function chaveExiste_(sh, chave) {
  const n = sh.getLastRow();
  if (n < 2) return false;
  return sh.getRange(2, 1, n - 1, 1).getValues().some(r => String(r[0]) === chave);
}

/**
 * Codifica caracteres que o UrlFetchApp não aceita crus (ex.: "|" do QR Code da NFC-e de SP vira %7C,
 * espaço vira %20). Caracteres válidos de URL e sequências %XX já codificadas são mantidos.
 */
function urlSegura_(url) {
  return String(url || '').trim()
    .replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
    .replace(/[^A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]/g, c => encodeURIComponent(c));
}

function baixar_(url) {
  let resp;
  try {
    resp = UrlFetchApp.fetch(urlSegura_(url), {
      followRedirects: true,
      muteHttpExceptions: true,
      validateHttpsCertificates: false, // alguns portais SEFAZ têm cadeia de certificados incompleta
      // Cabeçalhos de um navegador comum: sem "Accept" o firewall da SEFAZ-SP responde "Request Rejected".
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        'Upgrade-Insecure-Requests': '1',
      },
    });
  } catch (err) {
    const msg = String(err && err.message || err);
    const e = new Error(/n[ãa]o dispon[íi]vel|unavailable/i.test(msg)
      ? 'A SEFAZ recusou a conexão vinda dos servidores do Google (fora do Brasil). ' +
        'Use a importação manual (HTML): abra o link da nota no navegador e cole o código-fonte da página no app.'
      : 'Não foi possível acessar o portal da SEFAZ.');
    e.detalhe = msg;
    throw e;
  }
  const codigo = resp.getResponseCode();
  if (codigo >= 400) {
    const e = new Error('A SEFAZ respondeu HTTP ' + codigo + ' ao consultar a nota.');
    e.detalhe = texto_(resp.getContentText()).slice(0, 300);
    throw e;
  }
  const tipo = String(resp.getHeaders()['Content-Type'] || resp.getHeaders()['content-type'] || '');
  let html;
  if (/charset=/i.test(tipo)) html = resp.getContentText();
  else {
    const bruto = resp.getContentText('UTF-8');
    html = /charset=["']?(iso-8859-1|windows-1252)/i.test(bruto) ? resp.getContentText('ISO-8859-1') : bruto;
  }
  return { html: html, codigo: codigo };
}

/**
 * Parsers por layout. O "padrão" cobre o portal de consulta usado pela maioria das SEFAZ
 * (SP, RS/SVRS, PR, BA, GO, PE, ES, DF, SC...). Para outro estado, crie uma função que
 * receba (html, url) e devolva a nota, e adicione-a nesta lista.
 */
const PARSERS = [parserPadraoSefaz_, parserCompletaSefaz_];

function parseNfce_(html, url) {
  for (let i = 0; i < PARSERS.length; i++) {
    const nota = PARSERS[i](html, url);
    if (nota && nota.itens.length) return nota;
  }
  return { chave: extrairChave_(html, url), estabelecimento: '', cnpj: '', dataEmissao: null, total: 0, itens: [] };
}

function parserPadraoSefaz_(html, url) {
  const txt = texto_(html);
  const nota = {
    chave: extrairChave_(html, url),
    estabelecimento: texto_(pegar_(html, /<div[^>]*id=["']u20["'][^>]*>([\s\S]*?)<\/div>/i)),
    cnpj: '', dataEmissao: null, total: 0, itens: [],
  };

  const cnpj = txt.match(/CNPJ\s*:?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  if (cnpj) nota.cnpj = cnpj[1];

  const em = txt.match(/Emiss[ãa]o\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/i);
  if (em) nota.dataEmissao = new Date(+em[3], +em[2] - 1, +em[1], +(em[4] || 0), +(em[5] || 0), +(em[6] || 0));

  const blocos = html.split(/<tr[^>]*id=["']Item[^"']*["'][^>]*>/i).slice(1);
  blocos.forEach(b => {
    b = b.split(/<\/tr>/i)[0];
    const descricao = texto_(pegar_(b, /<span[^>]*class=["']txtTit2?["'][^>]*>([\s\S]*?)<\/span>/i));
    if (!descricao) return;
    const cod = texto_(pegar_(b, /class=["']RCod["'][^>]*>([\s\S]*?)<\/span>/i)).match(/C[óo]digo\s*:?\s*([^\s)]+)/i);
    nota.itens.push({
      codigo: cod ? cod[1] : '',
      descricao: descricao,
      quantidade: num_(texto_(pegar_(b, /class=["']Rqtd["'][^>]*>([\s\S]*?)<\/span>/i)).replace(/Qtde\.?\s*:?/i, '')),
      unidade: texto_(pegar_(b, /class=["']RUN["'][^>]*>([\s\S]*?)<\/span>/i)).replace(/^UN\s*:?\s*/i, ''),
      valorUnitario: num_(texto_(pegar_(b, /class=["']RvlUnit["'][^>]*>([\s\S]*?)<\/span>/i)).replace(/Vl\.?\s*Unit\.?\s*:?/i, '')),
      valorTotal: num_(texto_(pegar_(b, /class=["']valor["'][^>]*>([\s\S]*?)<\/span>/i))),
    });
  });

  const pagar = pegar_(html, /class=["']totalNumb txtMax["'][^>]*>([\s\S]*?)<\/span>/i);
  nota.total = pagar ? num_(texto_(pagar)) : 0;
  if (!nota.total) {
    const m = txt.match(/Valor a pagar\s*R?\$?\s*:?\s*([\d.,]+)/i);
    nota.total = m ? num_(m[1]) : round2_(nota.itens.reduce((s, it) => s + it.valorTotal, 0));
  }
  return nota;
}

/**
 * Pares "rótulo → valor" de um trecho do portal (<label>Rótulo</label> <span>valor</span>).
 * As chaves vêm normalizadas (sem acentos/pontuação): "Código NCM" → "codigo ncm". Vale a 1ª ocorrência.
 */
function campos_(html) {
  const out = {};
  const re = /<label[^>]*>([\s\S]*?)<\/label>\s*<span[^>]*>([\s\S]*?)<\/span>/gi;
  let m;
  while ((m = re.exec(html))) {
    const k = normalizar_(texto_(m[1]));
    if (k && out[k] === undefined) out[k] = texto_(m[2]);
  }
  return out;
}

/**
 * Tela completa da NFC-e ("Visualizar em Abas" no portal da SEFAZ-SP, layout das abas NF-e/Emitente/
 * Produtos e Serviços). Além do que o DANFE mostra, traz NCM, EAN e código do produto de cada item.
 */
function parserCompletaSefaz_(html, url) {
  if (!/fixo-prod-serv-descricao/i.test(html)) return null;
  const inicioProdutos = html.search(/<table[^>]*class=["']toggle box["']/i);
  const geral = campos_(inicioProdutos > 0 ? html.slice(0, inicioProdutos) : html);
  const todos = campos_(html);

  const ch = texto_(html).match(/Dados da NF-?e\s*:?\s*((?:\d\s*){44})/i);
  const nota = {
    chave: ch ? ch[1].replace(/\D/g, '') : extrairChave_(html, url),
    estabelecimento: geral['nome razao social'] || '',
    cnpj: geral['cnpj'] || '',
    dataEmissao: null,
    total: num_(todos['valor total da nfe'] || geral['valor total da nota fiscal'] || ''),
    itens: [],
  };
  const em = String(geral['data de emissao'] || '')
    .match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (em) nota.dataEmissao = new Date(+em[3], +em[2] - 1, +em[1], +(em[4] || 0), +(em[5] || 0), +(em[6] || 0));

  // Cada produto = tabela "toggle box" (resumo) seguida da "toggable box" (detalhes) até o próximo "toggle box".
  html.split(/<table[^>]*class=["']toggle box["'][^>]*>/i).slice(1).forEach(bloco => {
    const celula = cls => texto_(pegar_(bloco, new RegExp('class=["\']' + cls + '["\'][^>]*>([\\s\\S]*?)<\\/td>', 'i')));
    const descricao = celula('fixo-prod-serv-descricao');
    if (!descricao) return; // ex.: tabela de formas de pagamento
    const det = campos_(bloco);
    const quantidade = num_(celula('fixo-prod-serv-qtd'));
    const valorTotal = num_(celula('fixo-prod-serv-vb'));
    const vu = num_(det['valor unitario de comercializacao']);
    const ean = String(det['codigo ean comercial'] || '').replace(/\D/g, '');
    nota.itens.push({
      codigo: det['codigo do produto'] || '',
      descricao: descricao,
      quantidade: quantidade,
      unidade: celula('fixo-prod-serv-uc'),
      valorUnitario: vu ? round2_(vu) : (quantidade ? round2_(valorTotal / quantidade) : 0),
      valorTotal: valorTotal,
      ncm: String(det['codigo ncm'] || '').replace(/\D/g, ''),
      ean: ean.length >= 8 ? ean : '', // "SEM GTIN" (produtos sem código de barras) fica vazio
    });
  });
  if (!nota.total) nota.total = round2_(nota.itens.reduce((s, it) => s + it.valorTotal, 0));
  return nota;
}

function extrairChave_(html, url) {
  const m = String(url || '').match(/[?&](?:p|chNFe)=(\d{44})/i);
  if (m) return m[1];
  const span = texto_(pegar_(html || '', /class=["']chave["'][^>]*>([\s\S]*?)<\/span>/i)).replace(/\D/g, '');
  if (span.length === 44) return span;
  const solto = String(url || '').match(/\d{44}/);
  return solto ? solto[0] : '';
}

/* ============================ Texto / números =========================== */

function pegar_(s, re) { const m = String(s || '').match(re); return m ? m[1] : ''; }

function texto_(html) {
  return decodificar_(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

const MARCAS_ = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' };
const ENTIDADES_ = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ordm: 'º', ordf: 'ª', deg: '°' };

function decodificar_(s) {
  return s
    .replace(/&([A-Za-z])(acute|grave|circ|tilde|uml|cedil);/g, (_, l, m) => (l + MARCAS_[m]).normalize('NFC'))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&([a-z]+);/gi, (t, n) => (ENTIDADES_[n.toLowerCase()] !== undefined ? ENTIDADES_[n.toLowerCase()] : t));
}

function normalizar_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

/** "1.234,56" -> 1234.56 ; "0,385" -> 0.385 */
function num_(s) {
  s = String(s || '').replace(/[^\d,.-]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function round2_(n) { return Math.round(n * 100) / 100; }

/* ================================ Compras ================================ */

function formatarCompras_(sh, linha, qtd) {
  if (qtd < 1) return;
  sh.getRange(linha, CC.ChaveNFCe, qtd, 1).setNumberFormat('@');                   // chave de 44 dígitos como texto
  sh.getRange(linha, CC['Valor Unitário'], qtd, 2).setNumberFormat(FORMATO_VALOR); // Valor Unitário e Valor Total
  sh.getRange(linha, CC['Data Compra'], qtd, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  sh.getRange(linha, CC.NCM, qtd, 2).setNumberFormat('@'); // NCM e EAN como texto (NCM pode começar com 0)
}

/** Converte a aba Compras de um layout antigo para o atual, preservando os dados. */
function migrarCompras_(sh, ss) {
  const cab = cabecalho_(sh);
  const atual = ABAS.COMPRAS.cab;
  if (cab.join('|') === atual.join('|')) return;
  // Layout anterior = atual sem as últimas colunas (NCM, EAN, Descrição Nota): só acrescenta os títulos
  // que faltam, sem mexer nos dados.
  if (cab.length >= CC.NCM - 1 && cab.length < atual.length &&
      cab.join('|') === atual.slice(0, cab.length).join('|')) {
    const faltam = atual.slice(cab.length);
    sh.getRange(1, cab.length + 1, 1, faltam.length).setValues([faltam]).setFontWeight('bold');
    formatarCompras_(sh, 2, sh.getMaxRows() - 1);
    log_('migracao (info)', '', 'Colunas acrescentadas à aba Compras: ' + faltam.join(', '), '', '', true);
    return;
  }
  if (!CABS_COMPRAS_ANTIGOS.some(a => a.join('|') === cab.join('|'))) {
    throw new Error('A aba Compras tem colunas inesperadas. Esperado: ' + ABAS.COMPRAS.cab.join(', '));
  }
  const dados = dados_(sh, cab.length);
  const refs = refsModelo_(lerModelo_(ss));
  const novos = dados.filter(r => r.some(v => v !== '')).map(r => {
    const o = {};
    cab.forEach((h, i) => (o[h] = r[i]));
    const q = Number(o.Quantidade) || 0, vu = Number(o.ValorUnitario) || 0;
    const cls = classificar_(o.Descricao, refs);
    return [o.ChaveNFCe, o.Descricao, cls.periodicidade, cls.setor, o.Unidade, o.Quantidade, o.ValorUnitario,
            o.ValorTotalItem !== undefined && o.ValorTotalItem !== '' ? o.ValorTotalItem : round2_(q * vu),
            o.Estabelecimento, o.DataEmissao, '', '', o.Descricao];
  });
  sh.clear();
  escreverCab_(sh, ABAS.COMPRAS.cab);
  formatarCompras_(sh, 2, sh.getMaxRows() - 1);
  if (novos.length) sh.getRange(2, 1, novos.length, novos[0].length).setValues(novos);
  log_('migracao (info)', '', 'Aba Compras convertida para o novo layout', novos.length + ' linha(s)', '', true);
}

/** "aaaa-mm-dd" (campo de data do app) → Date local; `fimDoDia` = 23:59:59.999 do mesmo dia. */
function dataFiltro_(s, fimDoDia) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return fimDoDia ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999) : new Date(+m[1], +m[2] - 1, +m[3]);
}

/**
 * Notas da aba Compras (mais recentes primeiro). `filtro`: { de, ate } ("aaaa-mm-dd", inclusivos) e
 * { local } (nome do estabelecimento). Devolve também os locais existentes, para o campo de filtro.
 * totalMes e totalGeral ignoram o filtro; totalFiltro e qtdFiltro são do que passou no filtro.
 */
function listarCompras_(limite, filtro) {
  filtro = filtro || {};
  const sh = aba_(ss_(), ABAS.COMPRAS);
  const n = sh.getLastRow();
  if (n < 2) return { notas: [], totalMes: 0, totalGeral: 0, totalFiltro: 0, qtdFiltro: 0, locais: [] };
  const vals = sh.getRange(2, 1, n - 1, ABAS.COMPRAS.cab.length).getValues();
  const porChave = {};
  vals.forEach(r => {
    const data = r[CC['Data Compra'] - 1], local = r[CC.Local - 1];
    const chave = String(r[CC.ChaveNFCe - 1] || '') || (local + '|' + iso_(data));
    if (chave === '|') return;
    if (!porChave[chave]) {
      porChave[chave] = { chave: chave, data: data instanceof Date ? data : null,
                          estabelecimento: local, total: 0, itens: 0 };
    }
    porChave[chave].total += Number(r[CC['Valor Total'] - 1]) || 0; // total da nota = soma dos itens
    porChave[chave].itens++;
  });
  const notas = Object.keys(porChave).map(k => porChave[k])
    .sort((a, b) => (b.data ? b.data.getTime() : 0) - (a.data ? a.data.getTime() : 0));
  const hoje = new Date();
  let totalMes = 0, totalGeral = 0;
  const locais = {};
  notas.forEach(nt => {
    totalGeral += nt.total;
    if (nt.data && nt.data.getMonth() === hoje.getMonth() && nt.data.getFullYear() === hoje.getFullYear()) totalMes += nt.total;
    const l = String(nt.estabelecimento || '').trim();
    if (l) locais[l] = true;
  });

  const de = dataFiltro_(filtro.de, false), ate = dataFiltro_(filtro.ate, true);
  const local = normalizar_(filtro.local);
  const filtradas = notas.filter(nt => {
    if ((de || ate) && !nt.data) return false; // sem data não entra em filtro de período
    if (de && nt.data < de) return false;
    if (ate && nt.data > ate) return false;
    if (local && normalizar_(nt.estabelecimento) !== local) return false;
    return true;
  });
  const totalFiltro = filtradas.reduce((s, nt) => s + nt.total, 0);

  return {
    notas: filtradas.slice(0, limite).map(nt => ({ chave: nt.chave, data: iso_(nt.data), estabelecimento: nt.estabelecimento, total: round2_(nt.total), itens: nt.itens })),
    totalMes: round2_(totalMes),
    totalGeral: round2_(totalGeral),
    totalFiltro: round2_(totalFiltro),
    qtdFiltro: filtradas.length,
    locais: Object.keys(locais).sort((a, b) => a.localeCompare(b, 'pt-BR')),
  };
}

function detalharCompra_(chave) {
  const sh = aba_(ss_(), ABAS.COMPRAS);
  const n = sh.getLastRow();
  if (n < 2 || !chave) return [];
  return sh.getRange(2, 1, n - 1, ABAS.COMPRAS.cab.length).getValues()
    .filter(r => String(r[CC.ChaveNFCe - 1]) === chave)
    .map(r => ({ descricao: r[CC.Item - 1], setor: r[CC.Setor - 1], quantidade: r[CC.Quantidade - 1],
                 unidade: r[CC.Unidade - 1], valorUnitario: r[CC['Valor Unitário'] - 1],
                 valorTotal: r[CC['Valor Total'] - 1], ncm: String(r[CC.NCM - 1] || ''),
                 ean: String(r[CC.EAN - 1] || ''), descricaoNota: String(r[CC['Descrição Nota'] - 1] || '') }));
}
