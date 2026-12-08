import { describe, it, expect } from 'vitest';
import { tratarPainelStatus, totaisDoMes, SEGREDO_PAINEL, HEADER_TOKEN_PAINEL, criarCachePainel, type LeiturasPainel } from '@/lib/painel-status';
import { proximaDaRotina, AGENDA_PAINEL } from '@/lib/painel-agenda';
import { resumirMes, resumosDosTotais, totaisDoResumo, CARGAS_VAZIAS, type ResumoMes } from '@/lib/resumo-mes';
import { TIPO_EXECUCAO } from '@/lib/ixc-agenda';
import type { CriterioPeriodo } from '@/lib/periodo';

const TOKEN = 'segredo-do-painel-123';
const env = { [SEGREDO_PAINEL]: TOKEN, IXC_IBL_NET_URL: 'https://ixc.exemplo.com.br', IXC_IBL_NET_TOKEN: 'tok-ixc-secreto' };
const agora = new Date('2026-11-29T19:00:00.000Z'); // 16:00 em Brasília (domingo)

// Conjunto fixo: receita paga, despesa paga, retirada paga, rejeitada (fora dos totais) e uma despesa em aberto.
const movimentos: any[] = [
  { id: '1', banco: 'BB', empresaNome: 'IBL', filial: 'A', classificacao: 'RECEITAS OPERACIONAIS', planoContas: 'Mensalidades', valor: '1000', dataPagamento: '2026-11-10', competencia: '2026-11', status: 'conciliado' },
  { id: '2', banco: 'BB', empresaNome: 'IBL', filial: 'A', classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Aluguel', valor: '300', dataPagamento: '2026-11-11', competencia: '2026-11', status: 'pendente' },
  { id: '3', banco: 'BB', empresaNome: 'IBL', filial: 'A', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Fulano', valor: '200', dataPagamento: '2026-11-12', competencia: '2026-11', status: 'pendente' },
  { id: '4', banco: 'BB', empresaNome: 'IBL', filial: 'A', classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Aluguel', valor: '999', dataPagamento: '2026-11-12', competencia: '2026-11', status: 'rejeitado' },
  { id: '5', banco: 'BB', empresaNome: 'IBL', filial: 'A', classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Luz', valor: '50', dataVencimento: '2026-11-20', competencia: '2026-11', status: 'pendente' },
];
const cargas = { ...CARGAS_VAZIAS, emAberto: [movimentos[4]], retiradas: [movimentos[2]] };
const bruto = (criterio: CriterioPeriodo): ResumoMes => resumirMes(movimentos, '2026-11', criterio, 'pagamento');

const leituras: Partial<LeiturasPainel> = {
  resumo: async (_db, _mes, criterio) => bruto(criterio),
  cargas: async () => cargas,
  contas: async () => [{ nome: 'BB', entraConciliacao: true }],
  aprovacoesPendentes: async () => 3,
  execucoes: async (_db, tipo) => (tipo === TIPO_EXECUCAO
    ? [{ acesso: 'ibl', modo: 'mes', inicio: '2026-11-29T17:05:00Z', fim: '2026-11-29T17:06:00Z', status: 'ok', criados: 2, pagos: 1, erro: null }]
    : []),
};
const chamar = (url: string, init: RequestInit = {}) =>
  tratarPainelStatus(new Request(`https://app.exemplo/api/painel/status${url}`, init), { env, db: {} as any, agora: () => agora, leituras, cachePainel: criarCachePainel(), log: () => {} });

describe('GET /api/painel/status', () => {
  it('401 sem token e com token errado, sem explicar', async () => {
    const r1 = await chamar('');
    expect(r1.status).toBe(401);
    expect(await r1.text()).toBe('Unauthorized');
    expect((await chamar('?token=errado')).status).toBe(401);
    expect((await chamar('', { headers: { [HEADER_TOKEN_PAINEL]: 'errado' } })).status).toBe(401);
  });
  it('401 quando o segredo não está configurado', async () => {
    const r = await tratarPainelStatus(new Request(`https://app.exemplo/api/painel/status?token=${TOKEN}`), { env: {}, db: {} as any, leituras, log: () => {} });
    expect(r.status).toBe(401);
  });
  it('405 para POST', async () => {
    expect((await chamar(`?token=${TOKEN}`, { method: 'POST' })).status).toBe(405);
  });
  it('aceita o token no cabeçalho e responde sem cache', async () => {
    const r = await chamar('', { headers: { [HEADER_TOKEN_PAINEL]: TOKEN } });
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    const j = await r.json();
    expect(j.mes).toBe('2026-11');
    expect(j.atualizado_em).toBe('2026-11-29T16:00:00-03:00');
  });
  it('campo=resultado devolve valor/followers/count iguais', async () => {
    const j = await (await chamar(`?token=${TOKEN}&campo=resultado`)).json();
    expect(j).toMatchObject({ valor: 500, followers: 500, count: 500, cache: false, calculado_em: '2026-11-29T16:00:00-03:00', desatualizado: false, falhas: [] });
  });
  it('formato=texto devolve só o número', async () => {
    const r = await chamar(`?token=${TOKEN}&campo=aprovacoes_pendentes&formato=texto`);
    expect(r.headers.get('Content-Type')).toContain('text/plain');
    expect(await r.text()).toBe('3');
  });
  it('nenhuma credencial ou URL na resposta', async () => {
    const t = await (await chamar(`?token=${TOKEN}`)).text();
    expect(t).not.toContain(TOKEN);
    expect(t).not.toContain('tok-ixc-secreto');
    expect(t).not.toContain('ixc.exemplo');
    expect(t).not.toMatch(/https?:\/\//);
  });
  it('totais iguais aos do resumo do mês (Visão Geral), com o rejeitado fora', async () => {
    const j = await (await chamar(`?token=${TOKEN}`)).json();
    const t = totaisDoResumo(resumosDosTotais(bruto('competencia'), cargas).resumoPago);
    expect(j.resultado).toEqual({ receitas: t.receitas, despesas: t.despesas, retiradas: t.retiradas, resultado: t.resultado });
    expect(j.resultado).toEqual({ receitas: 1000, despesas: 300, retiradas: 200, resultado: 500 });
    expect(totaisDoMes(bruto('competencia'), cargas)).toEqual(j.resultado);
  });
  it('conciliação e alertas', async () => {
    const j = await (await chamar(`?token=${TOKEN}`)).json();
    expect(j.conciliacao.pendentes).toBeGreaterThan(0);
    expect(j.alertas.some((a: string) => /pendente/.test(a))).toBe(true);
    const ibl = j.sincronizacoes.find((s: any) => s.chave === 'ixc-ibl-mes');
    expect(ibl).toMatchObject({ status: 'ok', ultima: '2026-11-29T14:06:00-03:00', resumo: '2 criados · 1 pagos' });
  });
});

describe('próxima execução (pg_cron em UTC)', () => {
  const crons = (chave: string) => AGENDA_PAINEL.find(a => a.chave === chave)!.crons;
  it('IXC mês da ML NET: próxima par de horas em dia útil', () => {
    expect(proximaDaRotina(crons('ixc-mlnet-mes'), new Date('2026-11-27T15:30:00Z'))!.toISOString()).toBe('2026-11-27T16:00:00.000Z');
    // domingo (dow 0) fica de fora: sábado 22h UTC → segunda 10h UTC
    expect(proximaDaRotina(crons('ixc-mlnet-mes'), new Date('2026-11-28T22:00:00Z'))!.toISOString()).toBe('2026-11-30T10:00:00.000Z');
  });
  it('completa da IBL: 09:10 UTC (06:10 em Brasília) do dia seguinte', () => {
    expect(proximaDaRotina(crons('ixc-ibl-completa'), new Date('2026-11-29T09:10:00Z'))!.toISOString()).toBe('2026-11-30T09:10:00.000Z');
  });
  it('Programação SISGP tem dois horários (07:45 e 12:30 de Brasília): a próxima é a mais cedo', () => {
    expect(proximaDaRotina(crons('programacao-sisgp'), new Date('2026-11-27T10:00:00Z'))!.toISOString()).toBe('2026-11-27T10:45:00.000Z');
    expect(proximaDaRotina(crons('programacao-sisgp'), new Date('2026-11-27T11:00:00Z'))!.toISOString()).toBe('2026-11-27T15:30:00.000Z');
  });
  it('Despesas SISGP não tem job no cron: sem próxima', () => {
    expect(proximaDaRotina(crons('despesas-sisgp'), agora)).toBeNull();
  });
  it('Cobrança de baixas: a próxima entre os três jobs (IXC, SISGP e SISGP ao meio-dia)', () => {
    expect(proximaDaRotina(crons('cobranca-baixas'), new Date('2026-11-27T10:00:00Z'))!.toISOString()).toBe('2026-11-27T10:25:00.000Z');
    expect(proximaDaRotina(crons('cobranca-baixas'), new Date('2026-11-27T10:56:00Z'))!.toISOString()).toBe('2026-11-27T12:25:00.000Z');
  });
});

// Os 11 jobs ativos em cron.job (lidos do banco em 02/12/2026): nome, horário em UTC e dias. O espelho precisa cobri-los.
describe('espelho da agenda = cron.job do banco', () => {
  const JOBS_REAIS: [string, string][] = [
    ['ixc-completa-mlnet', '0 9 * * *'], ['ixc-completa-ibl', '10 9 * * *'],
    ['ixc-mes-mlnet', '0 10,12,14,16,18,20,22 * * 1-6'], ['ixc-mes-ibl', '5 10,12,14,16,18,20,22 * * 1-6'],
    ['sisgp-importacao', '35 11,14 * * 1-6'], ['sheets-exportacao', '20 10-22 * * 1-6'],
    ['programacao-sisgp', '45 10 * * 1-6'], ['programacao-sisgp-meiodia', '30 15 * * 1-6'],
    ['cobranca-baixas-ixc', '25 10,12,14,16,18,20,22 * * 1-6'], ['cobranca-baixas-sisgp', '55 10 * * 1-6'],
    ['cobranca-baixas-sisgp-meiodia', '40 15 * * 1-6'],
  ];
  it('todo job real aparece em alguma rotina do espelho, com o mesmo horário', () => {
    const todos = AGENDA_PAINEL.flatMap(a => a.crons);
    for (const [nome, cron] of JOBS_REAIS) expect(todos, nome).toContain(cron);
    expect(todos).toHaveLength(JOBS_REAIS.length);
  });
  it('nenhum horário do espelho sobra fora dos jobs reais', () => {
    const reais = new Set(JOBS_REAIS.map(([, c]) => c));
    for (const a of AGENDA_PAINEL) for (const c of a.crons) expect(reais.has(c), `${a.chave}: ${c}`).toBe(true);
  });
});

describe('painel: falha parcial', () => {
  const erroPg = { code: '42883', message: 'function public.resumo_mes_movimentos(text) does not exist em https://abc.supabase.co/rest/v1 por admin@empresa.com chave eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9abc' };
  const comFalha = (extra: Partial<LeiturasPainel>) => (url: string) => {
    const logs: string[] = [];
    const r = tratarPainelStatus(new Request(`https://app.exemplo/api/painel/status${url}`), { env, db: {} as any, agora: () => agora, leituras: { ...leituras, ...extra }, cachePainel: criarCachePainel(), log: m => logs.push(m) });
    return { r, logs };
  };
  const aprovFalha = comFalha({ aprovacoesPendentes: async () => { throw erroPg; } });

  it('uma etapa falhando devolve 200 com "falhas" e os demais blocos', async () => {
    const { r, logs } = aprovFalha(`?token=${TOKEN}`);
    const res = await r;
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.falhas).toHaveLength(1);
    expect(j.falhas[0].etapa).toBe('aprovacoes');
    expect(j.falhas[0].motivo).toContain('42883');
    expect(j.extras.aprovacoes_pendentes).toBeNull();
    expect(j.resultado).toEqual({ receitas: 1000, despesas: 300, retiradas: 200, resultado: 500 });
    expect(j.conciliacao).not.toBeNull();
    expect(logs.some(l => l.startsWith('[painel] falha aprovacoes: 42883'))).toBe(true);
  });
  it('campo= de um bloco que falhou devolve 503 com a etapa; outro campo responde normal', async () => {
    const res = await aprovFalha(`?token=${TOKEN}&campo=aprovacoes_pendentes`).r;
    expect(res.status).toBe(503);
    const j = await res.json();
    expect(j).toMatchObject({ erro: 'Painel indisponível', etapa: 'aprovacoes' });
    expect(j.motivo).toContain('42883');
    expect((await (await aprovFalha(`?token=${TOKEN}&campo=resultado`).r).json()).valor).toBe(500);
  });
  it('sincronização que falhou vem com status erro e "falha na leitura"', async () => {
    const j = await (await comFalha({ execucoes: async (_db, tipo) => { if (tipo === TIPO_EXECUCAO) throw new Error('42501 permission denied for table catalogos'); return []; } })(`?token=${TOKEN}`).r).json();
    const ixc = j.sincronizacoes.filter((s: any) => s.chave.startsWith('ixc-'));
    expect(ixc.every((s: any) => s.status === 'erro' && s.resumo === 'falha na leitura')).toBe(true);
    expect(j.falhas[0]).toEqual({ etapa: `execucoes:${TIPO_EXECUCAO}`, motivo: '42501 permission denied for table catalogos' });
  });
  it('nenhuma credencial ou URL aparece no motivo', async () => {
    const t = await (await aprovFalha(`?token=${TOKEN}`).r).text();
    expect(t).not.toMatch(/https?:\/\//);
    expect(t).not.toContain('admin@empresa.com');
    expect(t).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9abc');
    expect(t).not.toContain(TOKEN);
  });
  it('503 geral só quando tudo falha, ainda com "falhas"', async () => {
    const boom = async () => { throw new Error('x'); };
    const res = await comFalha({ resumo: boom, cargas: boom, contas: boom, aprovacoesPendentes: boom, execucoes: boom })(`?token=${TOKEN}`).r;
    expect(res.status).toBe(503);
    const j = await res.json();
    expect(j.erro).toBe('Painel indisponível');
    expect(j.falhas.length).toBeGreaterThan(5);
  });
});
