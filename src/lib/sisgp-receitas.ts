// Receitas do SISGP (caixa das lojas): arquivo de uma aba com as baixas em dinheiro e depósito. Regras puras: a leitura e a
// prévia não gravam nada (a gravação é sisgp-receitas-gravacao.ts).
//
// Cada linha cai em exatamente um balde da prévia; a soma dos baldes fecha com as linhas lidas.
//   ixc             grupo IBL NET, ML NET ou NET PARA (já vêm pelo caixa do IXC)
//   cancelado       status X (cancelado) ou E (estorno)
//   naoCredito      tipoMovimento diferente de C
//   invalida        sem id, sem data ou sem valor
//   naoReconhecida  grupo que não é empresa do grupo (OLIVEIRA/OUTROS só valem com filial Castanhal → RA)
//   formaNaoTratada forma de pagamento que não é DINHEIRO SISTEMA nem DEPOSITO SISTEMA
//   jaExiste        já há receita no mesmo banco, empresa, valor (±0,01) e data (cada lançamento casa com um só)
//   criarDinheiro / criarDeposito   o que é criado
import { chaveDeFilial } from './cadastro-empresa-filial';
import { converterValor } from './importacao-planilha';
import { chaveNome, dataSisgp } from './sisgp';

/** Empresas válidas do arquivo (coluna Grupo). */
export const EMPRESAS_RECEITAS_CAIXA = ['ATALAIA', 'H3', 'LA', 'M2', 'RA', 'VE'] as const;
/** Grupos que já vêm pelo caixa do IXC: ignorados aqui (contados na prévia). */
export const GRUPOS_DO_IXC = ['IBL NET', 'ML NET', 'NET PARA'] as const;
/** Grupos que viram RA quando a filial é Castanhal (a filial migrou para a RA). */
export const GRUPOS_CASTANHAL_PARA_RA = ['OLIVEIRA', 'OUTROS'] as const;
export const FILIAL_CASTANHAL = 'CASTANHAL';
export const BANCO_DINHEIRO_RECEITA = 'Dinheiro';
export const BANCO_DEPOSITO_RECEITA = 'Depósitos Sistema';
export const PLANO_DINHEIRO_RECEITA = 'Dinheiro';
export const PLANO_DEPOSITO_RECEITA = 'Depósitos';
export const FORMA_DINHEIRO_RECEITA = 'Dinheiro Sistema';
export const FORMA_DEPOSITO_RECEITA = 'Deposito Sistema';
/** Prefixo do id no app: "sisgp-rec-<id da planilha>". Reimportar o mesmo arquivo não duplica. */
export const PREFIXO_ID_RECEITA = 'sisgp-rec-';
/** Vínculo da conciliação gravado nestas receitas (o caixa não tem extrato). */
export const PREFIXO_CONCILIADO_RECEITA = 'SISGP-CAIXA-REC-';

/** Cabeçalhos que identificam o arquivo de receitas do caixa (comparados sem acento, maiúsculas e pontuação). */
export const CABECALHOS_RECEITAS_CAIXA = ['data', 'Grupo', 'filialMovimento', 'historico', 'valor', 'status', 'tipoMovimento', 'Forma de Pagamento', 'id'] as const;

export function ehLayoutReceitasCaixa(cabecalhos: string[]): boolean {
  const ch = new Set(cabecalhos.map(c => chaveNome(c)));
  return CABECALHOS_RECEITAS_CAIXA.every(c => ch.has(chaveNome(c)));
}

export type LinhaReceitaCaixa = {
  linha: number; id: string; data: string; grupo: string; filialMovimento: string; sangria: string; historico: string;
  natureza: string; valor: number | null; status: string; conta: string; tipoMovimento: string; usuario: string;
  observacoes: string; formaPagamento: string;
};

const pick = (l: Record<string, unknown>, nome: string): unknown => {
  const k = Object.keys(l).find(c => chaveNome(c) === chaveNome(nome));
  return k ? l[k] : undefined;
};
const texto = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Lê as linhas da aba de receitas (o cabeçalho já foi checado por ehLayoutReceitasCaixa). */
export function lerReceitasCaixa(linhas: Record<string, unknown>[]): LinhaReceitaCaixa[] {
  return linhas.map((l, i) => ({
    linha: Number(l.__LINHA ?? i + 2),
    id: texto(pick(l, 'id')),
    data: dataSisgp(pick(l, 'data')),
    grupo: texto(pick(l, 'Grupo')),
    filialMovimento: texto(pick(l, 'filialMovimento')),
    sangria: texto(pick(l, 'sangria')),
    historico: texto(pick(l, 'historico')),
    natureza: texto(pick(l, 'natureza')),
    valor: converterValor(pick(l, 'valor')),
    status: texto(pick(l, 'status')),
    conta: texto(pick(l, 'conta')),
    tipoMovimento: texto(pick(l, 'tipoMovimento')),
    usuario: texto(pick(l, 'usuario')),
    observacoes: texto(pick(l, 'observacoes')),
    formaPagamento: texto(pick(l, 'Forma de Pagamento')),
  }));
}

/** Empresa do cadastro para o grupo da linha (undefined = não reconhecida). */
export function empresaDaReceita(grupo: string, filialMovimento: string): string | undefined {
  const g = chaveNome(grupo);
  if ((EMPRESAS_RECEITAS_CAIXA as readonly string[]).includes(g)) return g;
  if ((GRUPOS_CASTANHAL_PARA_RA as readonly string[]).includes(g) && chaveNome(filialMovimento).includes(FILIAL_CASTANHAL)) return 'RA';
  return undefined;
}

/** Empresa para COMPARAR com o caixa já lançado: OLIVEIRA e OUTROS são RA (mesma equivalência da gravação), qualquer
 *  que seja a filial. Criar continua exigindo empresaDaReceita (Castanhal → RA). */
export function empresaParaComparar(grupo: string, filialMovimento: string): string | undefined {
  if ((GRUPOS_CASTANHAL_PARA_RA as readonly string[]).includes(chaveNome(grupo))) return 'RA';
  return empresaDaReceita(grupo, filialMovimento);
}

export type Balde = 'ixc' | 'cancelado' | 'naoCredito' | 'invalida' | 'naoReconhecida' | 'formaNaoTratada' | 'jaExiste' | 'criarDinheiro' | 'criarDeposito';
export const BALDES_RECEITAS: readonly Balde[] = ['criarDinheiro', 'criarDeposito', 'jaExiste', 'ixc', 'cancelado', 'naoCredito', 'invalida', 'naoReconhecida', 'formaNaoTratada'];
/** Rótulos da prévia (na ordem das colunas). */
export const ROTULOS_BALDES_RECEITAS: Record<Balde, string> = {
  criarDinheiro: 'criar (dinheiro)', criarDeposito: 'criar (depósito)', jaExiste: 'já existe', ixc: 'empresa do IXC',
  cancelado: 'cancelado/estorno', naoCredito: 'não é crédito', invalida: 'linha inválida', naoReconhecida: 'empresa não reconhecida', formaNaoTratada: 'forma não tratada',
};

/** Receita já no app (banco de caixa, no período do arquivo). */
export type ExistenteReceita = { id: string; banco: string; empresaNome: string; dataPagamento: string; valor: number };

export type ItemReceitaCaixa = {
  id: string; idPlanilha: string; empresa: string; data: string; competencia: string; valor: number; banco: string; plano: string;
  formaPagamento: string; filial: string; historico: string; observacoes: string; linha: number;
  sisgp: { obs: string; grupo: string; filialMovimento: string; sangria: string; natureza: string; status: string; tipoMovimento: string; usuario: string; numeroPlanilha: string; linha: number };
};

export type ResumoReceitasEmpresa = Record<Balde, number> & { lidas: number; valorCriar: number; valorIgnorado: number };
const novoResumo = (): ResumoReceitasEmpresa => ({
  lidas: 0, valorCriar: 0, valorIgnorado: 0, criarDinheiro: 0, criarDeposito: 0, jaExiste: 0, ixc: 0, cancelado: 0, naoCredito: 0, invalida: 0, naoReconhecida: 0, formaNaoTratada: 0,
});
export const somaBaldesReceitas = (r: ResumoReceitasEmpresa) => BALDES_RECEITAS.reduce((s, b) => s + r[b], 0);

export type PlanoReceitasCaixa = {
  lidas: number;
  criar: ItemReceitaCaixa[];
  jaExiste: { id: string; existenteId: string; empresa: string; valor: number; data: string }[];
  porEmpresa: Record<string, ResumoReceitasEmpresa>;
  totais: ResumoReceitasEmpresa;
  /** Filiais de linhas criadas sem casamento no cadastro (grava o texto do arquivo; só conta). */
  filiaisSemCadastro: number;
};

export type ContextoReceitasCaixa = {
  /** Filiais aceitas por empresa (cadastro). */
  filiais: readonly { empresa: string; filial: string }[];
  /** Receitas já no app, nos bancos de caixa, no período do arquivo. */
  existentes: readonly ExistenteReceita[];
};

/** Filial do cadastro (casa sem acento, espaços ou maiúsculas); sem casamento, grava "Filial - <texto>". */
export function filialDaReceita(empresa: string, filialMovimento: string, filiais: ContextoReceitasCaixa['filiais']): { filial: string; casou: boolean } {
  const k = chaveDeFilial(`Filial - ${filialMovimento}`);
  const achado = filiais.find(f => f.empresa === empresa && chaveDeFilial(f.filial) === k);
  return achado ? { filial: achado.filial, casou: true } : { filial: `Filial - ${filialMovimento}`, casou: false };
}

/** Prévia: classifica cada linha num balde e monta o que será criado. Não grava nada. */
export function planejarReceitasCaixa(linhas: LinhaReceitaCaixa[], ctx: ContextoReceitasCaixa): PlanoReceitasCaixa {
  const porEmpresa: Record<string, ResumoReceitasEmpresa> = {};
  const resumo = (chave: string) => (porEmpresa[chave] ??= novoResumo());
  const criar: ItemReceitaCaixa[] = [];
  const jaExiste: PlanoReceitasCaixa['jaExiste'] = [];
  let filiaisSemCadastro = 0;

  // Existentes: casam por id (reimportação) e, sem id, por banco + empresa + valor + data (um para um).
  const pool = new Map<string, ExistenteReceita[]>();
  const usados = new Set<string>();
  const porId = new Map(ctx.existentes.map(e => [e.id, e] as const));
  // Índice por banco, empresa e data; o valor casa com tolerância de R$ 0,01 dentro do balde.
  const chaveDoExistente = (banco: string, empresa: string, data: string) => `${chaveNome(banco)}|${chaveNome(empresa)}|${data}`;
  // Só lançamentos sem id SISGP entram na comparação por valor/data (os da própria sincronização casam pelo id).
  for (const e of ctx.existentes) {
    if (e.id.startsWith(PREFIXO_ID_RECEITA)) continue;
    const k = chaveDoExistente(e.banco, e.empresaNome, e.dataPagamento);
    pool.set(k, [...(pool.get(k) ?? []), e]);
  }
  const casarExistente = (banco: string, empresa: string, valor: number, data: string, idPlanilha: string): ExistenteReceita | undefined => {
    const doId = porId.get(`${PREFIXO_ID_RECEITA}${idPlanilha}`);
    if (doId && !usados.has(doId.id)) { usados.add(doId.id); return doId; }
    const candidatos = pool.get(chaveDoExistente(banco, empresa, data)) ?? [];
    const achado = candidatos.find(e => !usados.has(e.id) && Math.abs(e.valor - valor) <= 0.01);
    if (achado) usados.add(achado.id);
    return achado;
  };

  const vistos = new Set<string>();
  for (const l of linhas) {
    const chaveResumo = l.grupo ? (empresaParaComparar(l.grupo, l.filialMovimento) ?? l.grupo) : '(sem grupo)';
    const r = resumo(chaveResumo);
    r.lidas++;
    const contar = (b: Exclude<Balde, 'criarDinheiro' | 'criarDeposito' | 'jaExiste'>, valor: number) => { r[b]++; r.valorIgnorado += valor; };
    const valor = l.valor ?? 0;
    const ixc = (GRUPOS_DO_IXC as readonly string[]).includes(chaveNome(l.grupo));
    if (ixc) { contar('ixc', valor); continue; }
    const st = chaveNome(l.status);
    if (st === 'X' || st === 'E') { contar('cancelado', valor); continue; }
    if (chaveNome(l.tipoMovimento) !== 'C') { contar('naoCredito', valor); continue; }
    if (!l.id || !l.data || l.valor === null || l.valor <= 0) { contar('invalida', valor); continue; }
    // Mesma regra das despesas: OLIVEIRA e OUTROS são RA em qualquer filial (comparação e criação).
    const empresa = empresaParaComparar(l.grupo, l.filialMovimento);
    if (!empresa) { contar('naoReconhecida', valor); continue; }
    const forma = chaveNome(l.formaPagamento);
    const dinheiro = forma === 'DINHEIRO SISTEMA';
    const deposito = forma === 'DEPOSITO SISTEMA';
    if (!dinheiro && !deposito) { contar('formaNaoTratada', valor); continue; }
    const banco = dinheiro ? BANCO_DINHEIRO_RECEITA : BANCO_DEPOSITO_RECEITA;
    // Id repetido dentro do próprio arquivo: linha inválida (criaria o mesmo lançamento duas vezes).
    if (vistos.has(l.id)) { contar('invalida', valor); continue; }
    vistos.add(l.id);
    const existente = casarExistente(banco, empresa, l.valor, l.data, l.id);
    if (existente) {
      r.jaExiste++;
      jaExiste.push({ id: `${PREFIXO_ID_RECEITA}${l.id}`, existenteId: existente.id, empresa, valor: l.valor, data: l.data });
      continue;
    }
    const f = filialDaReceita(empresa, l.filialMovimento, ctx.filiais);
    if (!f.casou) filiaisSemCadastro++;
    const item: ItemReceitaCaixa = {
      id: `${PREFIXO_ID_RECEITA}${l.id}`, idPlanilha: l.id, empresa, data: l.data, competencia: l.data.slice(0, 7), valor: l.valor, banco,
      plano: dinheiro ? PLANO_DINHEIRO_RECEITA : PLANO_DEPOSITO_RECEITA,
      formaPagamento: dinheiro ? FORMA_DINHEIRO_RECEITA : FORMA_DEPOSITO_RECEITA,
      filial: f.filial, historico: l.historico, observacoes: l.observacoes, linha: l.linha,
      sisgp: { obs: l.observacoes, grupo: l.grupo, filialMovimento: l.filialMovimento, sangria: l.sangria, natureza: l.natureza, status: l.status, tipoMovimento: l.tipoMovimento, usuario: l.usuario, numeroPlanilha: l.id, linha: l.linha },
    };
    criar.push(item);
    r[dinheiro ? 'criarDinheiro' : 'criarDeposito']++;
    r.valorCriar += l.valor;
  }

  const totais = novoResumo();
  for (const r of Object.values(porEmpresa)) {
    if (somaBaldesReceitas(r) !== r.lidas) throw new Error('Prévia de receitas do SISGP não fecha: a soma dos baldes difere das linhas lidas.');
    for (const b of [...BALDES_RECEITAS, 'lidas', 'valorCriar', 'valorIgnorado'] as const) totais[b] += r[b];
  }
  return { lidas: linhas.length, criar, jaExiste, porEmpresa, totais, filiaisSemCadastro };
}

/** Campos gravados na receita do caixa (conciliada com o próprio caixa: o caixa não tem extrato). */
export function dadosDaReceitaCaixa(item: ItemReceitaCaixa, agora: string, lote?: string): Record<string, unknown> {
  return {
    id: item.id, classificacao: 'RECEITAS', planoContas: item.plano, item: item.historico, centroCusto: '',
    competencia: item.competencia, dataVencimento: item.data, dataLancamento: item.data, dataPagamento: item.data,
    valor: item.valor, banco: item.banco, formaPagamento: item.formaPagamento, filial: item.filial, empresaNome: item.empresa,
    status: 'conciliado', origem: 'sisgp', conciliacaoManual: true,
    conciliadoCom: `${PREFIXO_CONCILIADO_RECEITA}${item.idPlanilha}`, conciliadoPor: 'SISGP', conciliadoEm: `${item.data}T12:00:00.000Z`,
    sisgp: { ...item.sisgp, observacoes: item.observacoes },
    ...(lote ? { lote } : {}), alteradoPor: 'SISGP', alteradoEm: agora,
  };
}

/** Receita do caixa criada pela importação de receitas (para o "Desfazer lote"). */
export function ehReceitaCaixaSisgp(d: Record<string, any>): boolean {
  return d.status === 'conciliado' && d.conciliadoPor === 'SISGP' && String(d.conciliadoCom ?? '').startsWith(PREFIXO_CONCILIADO_RECEITA);
}
