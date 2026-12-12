import type { Empenho } from '../types';

export interface LinhaFiscal {
  descricao: string;
  unidade: string;
  quantidade: string;
  precoUnitario: string;
  /** Somente código no domínio Item compra, nunca cProd do fornecedor por inferência. */
  itemCompraNumber?: string;
  /** Vínculo escolhido na revisão autenticada. */
  itemId?: string;
}

export interface NotaParaConciliacao {
  cnpj: string;
  linhas: readonly LinhaFiscal[];
}

const escala = 10;
const zero = BigInt(0);

function decimal(valor: unknown): bigint | undefined {
  if (typeof valor !== 'string' && typeof valor !== 'number') return;
  const s = String(valor);
  if (!/^\d{1,15}(\.\d{1,10})?$/.test(s)) return;
  const [inteiro, fracao = ''] = s.split('.');
  return BigInt(inteiro + fracao.padEnd(escala, '0'));
}

function formatar(valor: bigint) {
  const s = valor.toString().padStart(escala + 1, '0');
  const fracao = s.slice(-escala).replace(/0+$/, '');
  return s.slice(0, -escala) + (fracao ? '.' + fracao : '');
}

const texto = (v: unknown) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toUpperCase() : '';
function cnpj(v: unknown) {
  const s = texto(v).replace(/[.\/-]/g, '');
  return /^\d{14}$/.test(s) ? s : '';
}

const palavras = (s: unknown) => texto(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
const unidade = (v: unknown) => {
  const s = palavras(v);
  if (['UN', 'UND', 'UNID', 'UNIDADE', 'UNIDADES'].includes(s)) return 'UN';
  if (['KG', 'QUILO', 'QUILOGRAMA', 'QUILOGRAMAS'].includes(s)) return 'KG';
  if (['L', 'LT', 'LITRO', 'LITROS'].includes(s)) return 'L';
  return s;
};
function codigoCompra(v: unknown) {
  const s = texto(v);
  return /^\d{1,6}$/.test(s) ? s.padStart(6, '0') : s;
}

function descricaoProxima(a: unknown, b: unknown) {
  // Padroniza somente grafia da mesma medida: 1,8 L e 1,80L, não 1800 mL.
  const padronizar = (v: unknown) => texto(v).replace(/\b(\d+)(?:[.,](\d+))?\s*(KG|G|ML|L)\b/g,
    (_m, inteiro: string, fracao: string | undefined, unidade: string) =>
      inteiro.replace(/^0+(?=\d)/,'') + (fracao?.replace(/0+$/,'') ? '.' + fracao.replace(/0+$/,'') : '') + ' ' + unidade);
  const nx = padronizar(a), ny = padronizar(b);
  const x = palavras(nx), y = palavras(ny);
  if (!x || !y) return false;
  const ignorar = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'COM', 'TIPO', 'CLASSE', 'PRODUTO', 'PACOTE', 'EMBALAGEM', 'KG', 'G', 'UN', 'UNIDADE', 'L', 'ML']);
  const tokens = (t:string) => new Set(t.split(' ').filter(w => !ignorar.has(w)));
  // Não converte peso/volume nem trata embalagens distintas como iguais.
  const medidas = (v: unknown) => texto(v).replace(/,/g, '.').match(/\b\d+(?:\.\d+)?\s*(?:KG|G|ML|L)\b/g)?.map(m => m.replace(/\s+/g, '')).sort().join('|') || '';
  const mx = medidas(nx), my = medidas(ny);
  if (mx && my && mx !== my) return false;
  if (x === y) return true;
  const A = tokens(x), B = tokens(y);
  const [menor, maior] = A.size <= B.size ? [A, B] : [B, A];
  // Uma abreviação descritiva pode omitir detalhes, mas não substituir carne,
  // variedade ou apresentação por outra com o mesmo preço. Não usa fuzzy por distância.
  return menor.size >= 2 && menor.size * 2 >= maior.size &&
    [...menor].every(w => maior.has(w)) && [...menor].some(w => /^[A-Z]{4,}$/.test(w));
}

// A descrição curta pode ser o núcleo do CATMAT, mesmo quando este traz muitos detalhes.
function nucleoDescricao(a:unknown,b:unknown){
  const medidas=(v:unknown)=>texto(v).replace(/,/g,'.').match(/\b\d+(?:\.\d+)?\s*(?:KG|G|ML|L)\b/g)?.map(m=>m.replace(/\s+/g,'').replace(/(\.\d*?[1-9])0+(?=[A-Z])|\.0+(?=[A-Z])/g,'$1')).sort().join('|')||'';
  const mx=medidas(a),my=medidas(b);if(mx&&my&&mx!==my)return false;
  const ignorar=new Set(['DE','DA','DO','DAS','DOS','E','COM','TIPO','CLASSE','PRODUTO','PACOTE','EMBALAGEM','UN','UND','UNID','UNIDADE','UNIDADES','KG','G','L','ML','LT']);
  const tokens=(v:unknown)=>new Set(palavras(texto(v).replace(/\b\d+(?:[.,]\d+)?\s*(?:KG|G|ML|L)\b/g,' ')).split(' ').filter(w=>/^(?:[A-Z]{3,}|\d+)$/.test(w)&&!ignorar.has(w)));
  const A=tokens(a),B=tokens(b);
  return A.size>=2&&[...A].every(w=>B.has(w));
}
// A supplier's generic UN may be a label rather than the contractual unit.
// Require a distinctive product match; do not infer physical conversions.
function descricaoUnidadeDivergente(a:unknown,b:unknown){
  if(nucleoDescricao(a,b)||descricaoProxima(a,b))return true;
  const x=palavras(a),y=palavras(b);
  return /^[A-Z]{5,}$/.test(x)&&!['PRODUTO','ALIMENTO','MATERIAL','DIVERSOS','UNIDADE','PACOTE','ROTULO','CODIGO','ITEM','FRUTA','CONDIMENTO','TEMPEROS','VERDURA','LEGUME'].includes(x)&&y.split(' ').includes(x);
}
function avaliar(ne: Empenho, nota: NotaParaConciliacao, modo: 'legado' | 'explicita' | 'inferida' = 'legado') {
  const motivos = new Set<string>();
  const mapeamento: { linha: number; itemId: string; saldoObservado: string; precoUnitario: string }[] = [];
  const solicitado = new Map<string, bigint>();
  let insuficiente = false;
  function revisar(motivo: string) {
    insuficiente = true;
    motivos.add(motivo);
  }
  if (!cnpj(ne.supplierCnpj)) revisar('CNPJ do empenho ausente ou inválido');
  if (!['Ativo', 'Urgente', 'Sem Movimentação'].includes(ne.status)) revisar('Situação do empenho desconhecida');
  if (!Number.isSafeInteger(ne.revision) || Number(ne.revision) < 1) revisar('Revisão do empenho ausente ou inválida');
  const itens = Array.isArray(ne.items) ? ne.items : [];
  if (!itens.length) revisar('Empenho sem itens verificáveis');
  const ids = new Set<string>();
  for (const item of itens) {
    if (!item || !texto(item.id) || ids.has(item.id) || !texto(item.name) || !texto(item.unit) ||
        decimal(item.unitPrice) === undefined || decimal(item.quantity) === undefined || decimal(item.received) === undefined) {
      revisar('Cadastro de item incompleto ou duplicado');
    }
    if (item) ids.add(item.id);
  }
  for (const [indice, linha] of nota.linhas.entries()) {
    const motivo = (mensagem: string) => motivos.add('Linha ' + (indice + 1) + ': ' + mensagem);
    let opcoes: typeof itens;
    if (modo !== 'legado') {
      // Preço e unidade primeiro, dentro da NE explicitamente indicada.
      // Saldo nunca desempata: isso poderia alocar a linha a um item errado.
      const porUnidade=itens.filter(item=>item&&unidade(item.unit)===unidade(linha.unidade));
      opcoes=porUnidade.filter(item=>decimal(item.unitPrice)===decimal(linha.precoUnitario));
      if(!opcoes.length&&modo==='explicita'&&!linha.itemId&&unidade(linha.unidade)==='UN'){
        const porPreco=itens.filter(item=>item&&decimal(item.unitPrice)===decimal(linha.precoUnitario));
        const descritas=porPreco.filter(item=>(!linha.itemCompraNumber||codigoCompra(item.itemCompraNumber)===codigoCompra(linha.itemCompraNumber))&&descricaoUnidadeDivergente(linha.descricao,item.name));
        // Only a unique product in the explicit NE; never use a quantity conversion.
        if(descritas.length===1&&unidade(descritas[0].unit)!=='UN')opcoes=descritas;
      }
      if(!opcoes.length){motivo(porUnidade.length?'preço unitário divergente':'unidade divergente');continue;}
      if (linha.itemCompraNumber) {
        opcoes = opcoes.filter(item => codigoCompra(item.itemCompraNumber) === codigoCompra(linha.itemCompraNumber));
        if (!opcoes.length) { motivo('código de compra divergente'); continue; }
      }
      if(linha.itemId){
        opcoes=opcoes.filter(item=>item.id===linha.itemId);
        if(!opcoes.length){motivo('item selecionado, unidade ou preço divergente');continue;}
      } else {
      const nome = palavras(linha.descricao);
      const nomesExatos = itens.filter(item => item && nome && palavras(item.name) === nome);
      if (nomesExatos.length) {
        // Uma descrição genérica é tolerada; uma identificação exata de OUTRO item não.
        opcoes = opcoes.filter(item => nomesExatos.includes(item));
        if (!opcoes.length) { motivo('descrição aponta para outro item do empenho'); continue; }
      } else {
        // A NE indicada pelo produtor confiável é o vínculo principal. Dentro
        // dela, CNPJ, preço e unidade devem identificar um único item; texto
        // livre apenas desempata, não veta o vínculo objetivo já estabelecido.
        // Sem NE indicada, manter a inferência descritiva conservadora.
        if (modo!=='explicita'||opcoes.length!==1) {
          const generico=modo==='explicita'&&/^(ROTULO|CODIGO|REFERENCIA|DESCRICAO)\b/.test(nome)&&!/\d/.test(nome);
          const proximas=opcoes.filter(item => modo==='explicita'&&!!linha.itemCompraNumber||generico||descricaoProxima(linha.descricao,item.name)||(modo==='explicita'&&nucleoDescricao(linha.descricao,item.name)));
          if (!proximas.length) { motivo('descrição não corresponde com segurança'); continue; }
          opcoes=proximas;
          // Capacidade só restringe opções com descrição compatível, nunca uma identificação exata.
          if(modo==='explicita'&&opcoes.length>1&&!generico&&!linha.itemCompraNumber){
            const possiveis=opcoes.filter(item=>{const q=decimal(item.quantity),r=decimal(item.received);return q!==undefined&&r!==undefined&&q>=r&&q-r-(solicitado.get(item.id)??zero)>=decimal(linha.quantidade)!;});
            if(possiveis.length===1)opcoes=possiveis;
          }
        }
      }
      }
    } else {
      opcoes = itens.filter(item => item && texto(item.name) === texto(linha.descricao));
      if (!opcoes.length) { motivo('descrição divergente'); continue; }
      if (linha.itemCompraNumber) {
        if (opcoes.some(item => !texto(item.itemCompraNumber))) revisar('Código de compra indisponível para comparação');
        opcoes = opcoes.filter(item => texto(item.itemCompraNumber) === texto(linha.itemCompraNumber));
        if (!opcoes.length) { motivo('código de compra divergente'); continue; }
      }
      opcoes = opcoes.filter(item => texto(item.unit) === texto(linha.unidade));
      if (!opcoes.length) { motivo('unidade divergente'); continue; }
      opcoes = opcoes.filter(item => decimal(item.unitPrice) === decimal(linha.precoUnitario));
      if (!opcoes.length) { motivo('preço unitário divergente'); continue; }
    }
    if (opcoes.length !== 1) { revisar('Mapeamento ambíguo na linha ' + (indice + 1)); continue; }
    const item = opcoes[0];
    const total = decimal(item.quantity), recebido = decimal(item.received);
    if (total === undefined || recebido === undefined || recebido > total) { revisar('Saldo inválido'); continue; }
    const saldo = total - recebido;
    const acumulado = (solicitado.get(item.id) ?? zero) + decimal(linha.quantidade)!;
    solicitado.set(item.id, acumulado);
    mapeamento.push({ linha: indice + 1, itemId: item.id, saldoObservado: formatar(saldo), precoUnitario: linha.precoUnitario });
    if (acumulado > saldo) motivo('saldo insuficiente para a quantidade acumulada');
  }
  return { empenhoId: ne.id, revisao: ne.revision ?? 0, mapeamento, motivos: [...motivos],
    situacao: insuficiente ? 'revisao' : motivos.size ? 'incompativel' : 'compativel' };
}

export function conciliar(nota: NotaParaConciliacao, empenhos: readonly Empenho[]) {
  const emitente = cnpj(nota.cnpj);
  if (!emitente || !nota.linhas?.length || nota.linhas.some(l => !l || !texto(l.descricao) || !texto(l.unidade) ||
      (decimal(l.quantidade) ?? zero) <= zero || decimal(l.precoUnitario) === undefined)) {
    return { resultado: 'revisao', motivos: ['Evidência fiscal incompleta ou precisão não suportada'], candidatos: [] };
  }
  const candidatos = empenhos.filter(ne => ne.status !== 'Encerrado' &&
    (!cnpj(ne.supplierCnpj) || cnpj(ne.supplierCnpj) === emitente)).map(ne => avaliar(ne, nota))
    .sort((a, b) => a.empenhoId < b.empenhoId ? -1 : Number(a.empenhoId > b.empenhoId));
  const compativeis = candidatos.filter(c => c.situacao === 'compativel').length;
  const resultado = compativeis > 1 ? 'multiplos' : candidatos.some(c => c.situacao === 'revisao') ? 'revisao'
    : compativeis === 1 ? 'unico' : 'nenhum';
  return { resultado, candidatos, motivos: [] as string[] };
}


// References must preserve provenance; a conflict is never resolved by selecting
// whichever NE happens to have available balance. This function has no writes.
function referenciaNe(v: unknown) {
  const m = /^\s*(20\d{2})\s*NE\s*0*(\d{1,6})\s*$/i.exec(String(v ?? ''));
  return m && Number(m[2]) > 0 ? m[1] + 'NE' + m[2].padStart(6, '0') : '';
}
export function extrairReferenciasNe(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 64_000) return [];
  const matches = value.match(/\b20\d{2}\s*NE\s*\d{1,6}\b/gi) || [];
  return [...new Set(matches.map(referenciaNe).filter(Boolean))];
}
export function conciliarEntradaFiscal(nota: NotaParaConciliacao, empenhos: readonly Empenho[], referencias: readonly string[] = []): ReturnType<typeof conciliar> {
  const review = (motivo: string) => ({ resultado: 'revisao', motivos: [motivo], candidatos: [] });
  const nome = cnpj(nota.cnpj);
  if (!nome || !nota.linhas?.length || nota.linhas.some(l => !l || !palavras(l.descricao) || !unidade(l.unidade) ||
      (decimal(l.quantidade) ?? zero) <= zero || decimal(l.precoUnitario) === undefined)) {
    return review('Evidência fiscal incompleta ou precisão não suportada.');
  }
  if (!referencias.length) {
    const doFornecedor = empenhos.filter(e => cnpj(e.supplierCnpj) === nome &&
      ['Ativo', 'Urgente', 'Sem Movimentação'].includes(e.status));
    if (!doFornecedor.length) return review('Nenhum empenho vigente localizado para o CNPJ da NF.');
    const candidatos = doFornecedor.map(e => avaliar(e, nota, 'inferida'));
    const compativeis = candidatos.filter(c => c.situacao === 'compativel');
    if (compativeis.length > 1) return {resultado: 'multiplos', candidatos, motivos:['Mais de um empenho cobre todos os itens da NF.']};
    if (compativeis.length === 1 && !candidatos.some(c => c.situacao === 'revisao')) {
      return {resultado: 'unico', candidatos, motivos: []};
    }
    return {resultado: 'revisao', candidatos, motivos:['Nenhum vínculo único e seguro cobre a NF inteira com o saldo disponível.']};
  }
  const ne = referencias.map(referenciaNe);
  if (ne.includes('') || new Set(ne).size !== 1) return review('As referências à NE estão inválidas ou divergem entre si.');
  const exatos = empenhos.filter(e => referenciaNe(e.id) === ne[0]);
  if (exatos.length !== 1) return review(exatos.length ? 'Mais de um cadastro para a NE indicada.' : 'NE indicada não encontrada nesta UG.');
  if (cnpj(exatos[0].supplierCnpj) !== nome) return review('CNPJ da NF não confere com a NE indicada.');
  if (exatos[0].status === 'Encerrado') return review('A NE indicada está encerrada.');
  const candidato = avaliar(exatos[0], nota, 'explicita');
  return {
    resultado: candidato.situacao === 'compativel' ? 'unico' : 'revisao',
    motivos: candidato.motivos,
    candidatos: [candidato],
  };
}
