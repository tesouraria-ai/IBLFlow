// Aba "Atividades" (só administrador por enquanto). Lógica pura, sem banco: datas no fuso America/Sao_Paulo, status,
// prazos, calendário, recorrência e textos. O acesso ao banco fica em atividades-banco.ts.
// Regras do banco (sql/2026-12-06_atividades_PREVIA.sql): "todos" = atribuição com usuario_id nulo; a conclusão é por
// analista (linha própria); recorrência: quinzenal = +15 dias, mensal = +1 mês (dia limitado ao fim do mês).

export const FUSO_ATIVIDADES = 'America/Sao_Paulo';

export type Prioridade = 'alta' | 'media' | 'baixa';
export type Recorrencia = 'nenhuma' | 'quinzenal' | 'mensal';
export type Tipo = 'atividade' | 'lembrete_pessoal';
export type AvisarDiasAntes = 0 | 1 | 2;
export type Situacao = 'atrasada' | 'vence' | 'no_prazo' | 'concluida';
export type TipoFeriado = 'nacional' | 'ponto_facultativo';

export const PRIORIDADES: { valor: Prioridade; rotulo: string }[] = [
  { valor: 'alta', rotulo: 'Alta' },
  { valor: 'media', rotulo: 'Média' },
  { valor: 'baixa', rotulo: 'Baixa' },
];
export const RECORRENCIAS: { valor: Recorrencia; rotulo: string }[] = [
  { valor: 'nenhuma', rotulo: 'Não repete' },
  { valor: 'quinzenal', rotulo: 'Quinzenal' },
  { valor: 'mensal', rotulo: 'Mensal' },
];
export const AVISOS: { valor: AvisarDiasAntes; rotulo: string }[] = [
  { valor: 2, rotulo: '2 dias antes' },
  { valor: 1, rotulo: '1 dia antes' },
  { valor: 0, rotulo: 'No dia' },
];

export type Atribuicao = {
  /** null = "todos os analistas". */
  usuarioId: string | null;
  concluida: boolean;
  concluidaEm: string | null;
  concluidaPor: string | null;
};

export type Demanda = {
  id: string;
  titulo: string;
  descricao: string | null;
  /** Nome da empresa do cadastro; null = geral. */
  empresa: string | null;
  /** AAAA-MM-DD */
  prazo: string;
  prioridade: Prioridade;
  tipo: Tipo;
  recorrencia: Recorrencia;
  avisarDiasAntes: AvisarDiasAntes;
  origemId: string | null;
  criadoPor: string | null;
  criadoEm: string;
  atribuicoes: Atribuicao[];
};

export type Feriado = { data: string; nome: string; tipo: TipoFeriado };

const DIA_MS = 86_400_000;
const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const DIAS_SEMANA_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const pad2 = (n: number) => String(n).padStart(2, '0');
/** AAAA-MM-DD → meia-noite UTC (aritmética de dias sem efeito de fuso ou horário de verão). */
const emUtc = (iso: string) => {
  const [a, m, d] = iso.split('-').map(Number);
  return Date.UTC(a, m - 1, d);
};
const isoDeUtc = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

/** Partes da data (ano, mês 1–12, dia) no fuso de Brasília, para um instante. */
export function partesSP(agora: Date = new Date()): { ano: number; mes: number; dia: number; iso: string } {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_ATIVIDADES, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(agora);
  const pega = (t: string) => partes.find(p => p.type === t)?.value ?? '';
  const ano = Number(pega('year'));
  const mes = Number(pega('month'));
  const dia = Number(pega('day'));
  return { ano, mes, dia, iso: `${ano}-${pad2(mes)}-${pad2(dia)}` };
}

/** Hoje (AAAA-MM-DD) no fuso de Brasília. Todo status é calculado com esta data. */
export function hojeSP(agora: Date = new Date()): string {
  return partesSP(agora).iso;
}

/** Dias de calendário de `de` até `ate` (positivo = `ate` depois de `de`). */
export function diasEntre(de: string, ate: string): number {
  return Math.round((emUtc(ate) - emUtc(de)) / DIA_MS);
}

export function somarDias(iso: string, dias: number): string {
  return isoDeUtc(emUtc(iso) + dias * DIA_MS);
}

/** Soma meses no dia `diaAlvo` (padrão: o dia de `iso`), limitado ao último dia do mês de destino (31/01 + 1 mês = 28/02). */
export function somarMeses(iso: string, meses: number, diaAlvo?: number): string {
  const [a, m, d] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return `${alvo.getUTCFullYear()}-${pad2(alvo.getUTCMonth() + 1)}-${pad2(Math.min(diaAlvo ?? d, ultimo))}`;
}

/** Próximo prazo de uma recorrência (null = não repete). Mesma regra de atividades_proximo_prazo no banco:
 *  quinzenal: até o dia 15 → último dia do mês; depois do 15 → dia 15 do mês seguinte.
 *  mensal: dia da âncora (dia da 1ª ocorrência, padrão: o dia do prazo), limitado ao último dia do mês. */
export function proximoPrazo(prazo: string, recorrencia: Recorrencia, ancora?: number): string | null {
  const [a, m, d] = prazo.split('-').map(Number);
  if (recorrencia === 'quinzenal') {
    if (d <= 15) return `${a}-${pad2(m)}-${pad2(new Date(Date.UTC(a, m, 0)).getUTCDate())}`;
    const seguinte = new Date(Date.UTC(a, m, 1));
    return `${seguinte.getUTCFullYear()}-${pad2(seguinte.getUTCMonth() + 1)}-15`;
  }
  if (recorrencia === 'mensal') return somarMeses(prazo, 1, ancora ?? d);
  return null;
}

/** Situação: concluída; atrasada (prazo antes de hoje); vence (dentro do aviso da própria demanda); no prazo. */
export function situacaoDe(d: { prazo: string; concluida: boolean; avisarDiasAntes: number }, hoje: string): Situacao {
  if (d.concluida) return 'concluida';
  const diff = diasEntre(hoje, d.prazo);
  if (diff < 0) return 'atrasada';
  if (diff <= d.avisarDiasAntes) return 'vence';
  return 'no_prazo';
}

/** Texto do prazo relativo: "Atrasada há 3 dias", "Vence hoje", "Vence amanhã", "Em 5 dias". */
export function rotuloPrazo(prazo: string, hoje: string, concluida: boolean): string {
  if (concluida) return 'Concluída';
  const diff = diasEntre(hoje, prazo);
  if (diff < -1) return `Atrasada há ${-diff} dias`;
  if (diff === -1) return 'Atrasada desde ontem';
  if (diff === 0) return 'Vence hoje';
  if (diff === 1) return 'Vence amanhã';
  return `Em ${diff} dias`;
}

/** Data curta em português: "qui, 03 dez". */
export function dataCurta(iso: string): string {
  const d = new Date(emUtc(iso));
  return `${DIAS_CURTOS[d.getUTCDay()]}, ${pad2(d.getUTCDate())} ${MESES_CURTOS[d.getUTCMonth()]}`;
}

/** Data longa para detalhes: "03/12/2026". */
export function dataBr(iso: string): string {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

/** Mês (AAAA-MM) de um instante, no fuso de Brasília. */
export function mesSP(instante: string | null | undefined): string | null {
  if (!instante) return null;
  const p = partesSP(new Date(instante));
  return `${p.ano}-${pad2(p.mes)}`;
}

export function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return '?';
  const primeira = partes[0][0] ?? '';
  const ultima = partes.length > 1 ? partes[partes.length - 1][0] ?? '' : '';
  return (primeira + ultima).toUpperCase();
}

/** Concluída: lembrete/atividade de uma pessoa = a linha dela; "todos" = cada analista concluiu a sua. */
export function concluidaDe(d: Pick<Demanda, 'atribuicoes'>, analistas: string[]): boolean {
  const todos = d.atribuicoes.some(a => a.usuarioId === null);
  if (todos) return analistas.length > 0 && analistas.every(id => d.atribuicoes.some(a => a.usuarioId === id && a.concluida));
  const alvo = d.atribuicoes.filter(a => a.usuarioId !== null);
  return alvo.length > 0 && alvo.every(a => a.concluida);
}

/** Data da última conclusão (instante ISO) quando a demanda está concluída; null caso contrário. */
export function concluidaEmDe(d: Pick<Demanda, 'atribuicoes'>, analistas: string[]): string | null {
  if (!concluidaDe(d, analistas)) return null;
  const quando = d.atribuicoes
    .filter(a => a.concluida && a.concluidaEm)
    .map(a => a.concluidaEm as string)
    .sort();
  return quando.length ? quando[quando.length - 1] : null;
}

/** Progresso: quantos analistas (ou o único responsável) já concluíram. */
export function progressoDe(d: Pick<Demanda, 'atribuicoes'>, analistas: string[]): { feitos: number; total: number } {
  if (d.atribuicoes.some(a => a.usuarioId === null)) {
    return { feitos: analistas.filter(id => d.atribuicoes.some(a => a.usuarioId === id && a.concluida)).length, total: analistas.length };
  }
  const alvo = d.atribuicoes.filter(a => a.usuarioId !== null);
  return { feitos: alvo.filter(a => a.concluida).length, total: alvo.length };
}

/** A demanda é para o analista (ou para todos)? */
export function atribuidaA(d: Pick<Demanda, 'atribuicoes'>, usuarioId: string): boolean {
  return d.atribuicoes.some(a => a.usuarioId === null || a.usuarioId === usuarioId);
}

/** Indica se a demanda é "todos os analistas". */
export const ehParaTodos = (d: Pick<Demanda, 'atribuicoes'>) => d.atribuicoes.some(a => a.usuarioId === null);

/** Ordena do prazo mais próximo ao mais distante; concluídas no fim (também por prazo). */
export function ordenarDemandas<T extends { prazo: string; concluida: boolean }>(itens: T[]): T[] {
  return [...itens].sort((a, b) => (Number(a.concluida) - Number(b.concluida)) || (a.prazo < b.prazo ? -1 : a.prazo > b.prazo ? 1 : 0));
}

/** Grade mensal (domingo a sábado). Células fora do mês entram para completar as semanas. */
export type CelulaMes = { iso: string; dia: number; dentroDoMes: boolean; fimDeSemana: boolean };
export function gradeDoMes(ano: number, mes1: number): CelulaMes[] {
  const primeiro = new Date(Date.UTC(ano, mes1 - 1, 1));
  const ultimoDia = new Date(Date.UTC(ano, mes1, 0)).getUTCDate();
  const total = Math.ceil((primeiro.getUTCDay() + ultimoDia) / 7) * 7;
  const celulas: CelulaMes[] = [];
  for (let i = 0; i < total; i++) {
    const ms = Date.UTC(ano, mes1 - 1, 1 - primeiro.getUTCDay() + i);
    const d = new Date(ms);
    celulas.push({
      iso: isoDeUtc(ms),
      dia: d.getUTCDate(),
      dentroDoMes: d.getUTCMonth() === mes1 - 1,
      fimDeSemana: d.getUTCDay() === 0 || d.getUTCDay() === 6,
    });
  }
  return celulas;
}

/** Feriados por data (nacional antes de ponto facultativo, quando houver mais de um no mesmo dia). */
export function feriadosPorData(feriados: Feriado[]): Map<string, Feriado> {
  const mapa = new Map<string, Feriado>();
  for (const f of [...feriados].sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'nacional' ? -1 : 1))) {
    if (!mapa.has(f.data)) mapa.set(f.data, f);
  }
  return mapa;
}

/** Texto do aviso (sino, modal): contagem de atrasadas e das que vencem dentro do aviso. */
export function textoContagem(atrasadas: number, vencem: number): string {
  const a = atrasadas === 1 ? '1 atrasada' : `${atrasadas} atrasadas`;
  const v = vencem === 1 ? '1 vence' : `${vencem} vencem`;
  return `${a} e ${v} no prazo de aviso`;
}

export type Pendencia = { id: string; titulo: string; prazo: string; situacao: 'atrasada' | 'vence'; diff: number };

/** Pendências (atrasadas e as que vencem dentro do aviso da própria demanda). Base do sino e do aviso ao abrir. */
export function pendenciasDe(demandas: Demanda[], analistas: string[], hoje: string): Pendencia[] {
  const itens: Pendencia[] = [];
  for (const d of demandas) {
    const situacao = situacaoDe({ prazo: d.prazo, concluida: concluidaDe(d, analistas), avisarDiasAntes: d.avisarDiasAntes }, hoje);
    if (situacao === 'atrasada' || situacao === 'vence') {
      itens.push({ id: d.id, titulo: d.titulo, prazo: d.prazo, situacao, diff: diasEntre(hoje, d.prazo) });
    }
  }
  return itens.sort((a, b) => (a.prazo < b.prazo ? -1 : a.prazo > b.prazo ? 1 : 0));
}
