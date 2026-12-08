// Medição de desempenho (carga inicial e troca de aba) com volumes reais simulados.
// Não roda na suíte normal. Para medir: MEDIR=1 npx vitest run src/test/desempenho-abas.test.tsx
// Cenários: "janeiro" (16.020 lançamentos, como a planilha de janeiro) e "março a outubro" (~126 mil lançamentos).
// O Supabase é simulado em memória com 20 ms de latência por requisição; os filtros (gte/lt/eq/is) e a
// paginação (range) são aplicados no "servidor" simulado, como no banco real.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';

const LATENCIA_MS = 20;
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
type Linha = { id: string; dados: any; created_at: string };
// Supabase simulado: filtros e páginas no "servidor", máximo de 1.000 linhas por resposta (como o Supabase), 20 ms de
// latência por requisição. Com RPC=1 a função resumo_mes_movimentos "existe" (calculada no servidor simulado).
const sim = vi.hoisted(() => ({ mem: null as any, rpcAtiva: false }));
vi.mock('@/integrations/supabase/client', async () => {
  const { criarSupabaseMemoria } = await import('./supabase-memoria');
  const { resumirMes } = await import('@/lib/resumo-mes');
  sim.mem = criarSupabaseMemoria({
    latenciaMs: 20, maxLinhas: 1000,
    rpc: (nome: string, a: any) => {
      if (nome !== 'resumo_mes_movimentos' || !sim.rpcAtiva) return { data: null, error: { code: 'PGRST202', message: 'função ainda não criada' } };
      const r = resumirMes(sim.mem.tabelas.movimentos.map((l: any) => l.dados), a._mes, a._criterio, a._referencia);
      const c = (x: any) => ({ banco: x.banco, empresa_nome: x.empresaNome, filial: x.filial });
      return { data: {
        dias: r.dias.map(d => ({ ...c(d), dia: d.dia, receitas: d.receitas, despesas: d.despesas, qtd: d.qtd, conciliados: d.conciliados, divergentes: d.divergentes, pendentes: d.pendentes, outro_mes: d.outroMes })),
        classes: r.classes.map(d => ({ ...c(d), receita: d.receita, classificacao: d.classificacao, plano: d.plano, total: d.total, qtd: d.qtd, outro_mes: d.outroMes })),
        candidatos: r.candidatos.map(d => ({ ...c(d), id: d.id, dia: d.dia, sentido: d.sentido, valor: d.valor, classificacao: d.classificacao, plano: d.plano })),
        abertas: r.abertas.map(d => ({ ...c(d), vencimento: d.vencimento, total: d.total, qtd: d.qtd })),
      }, error: null };
    },
  });
  return { supabase: new Proxy({}, { get: (_t, k) => sim.mem.supabase[k] }) };
});
const tabelas = new Proxy({} as Record<string, Linha[]>, { get: (_t, k: string) => sim.mem.tabelas[k], set: (_t, k: string, v) => { sim.mem.tabelas[k] = v; return true; } });
const requisicoesFeitas = () => sim.mem.consultas.length;
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn(), conciliarEmLote: vi.fn(), marcarConciliadoSemBanco: vi.fn(), excluirFilial: vi.fn(), apagarLancamentosDoMes: vi.fn(), contarLancamentosDoMes: vi.fn() }));
// Mantém o módulo real (createMiddleware é usado pelo middleware de autenticação) e troca só o useServerFn.
vi.mock('@tanstack/react-start', async orig => ({ ...(await orig<typeof import('@tanstack/react-start')>()), useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { somarMeses } from '@/lib/comparativo';
import { VisaoGeral } from '@/components/pages/visao-geral';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Receitas } from '@/components/pages/receitas';
import { CalendarioConciliacao } from '@/components/pages/calendario';
import { Comparativo } from '@/components/pages/comparativo';
import { Conciliacao } from '@/components/pages/conciliacao';

const CONTAS = Array.from({ length: 40 }, (_, i) => `CONTA ${String(i + 1).padStart(2, '0')} / ${10000 + i}-${i % 10}`);
const CLASSES = ['CUSTOS TRABALHISTAS', 'DESPESAS FINANCEIRAS', 'OUTRAS DESPESAS OPERACIONAIS', 'RECEITAS', 'REPASSES ( C )', 'REPASSES ( D )'];

function gerar(meses: string[], total: number) {
  const linhas: Linha[] = [];
  let semente = 7;
  const aleatorio = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
  for (let i = 0; i < total; i++) {
    const mes = meses[i % meses.length];
    const dia = String(1 + Math.floor(aleatorio() * 28)).padStart(2, '0');
    const data = `${mes}-${dia}`;
    const id = `M${String(i).padStart(7, '0')}`;
    linhas.push({ id, created_at: '2026-11-01', dados: {
      id, dataLancamento: data, dataVencimento: data, dataPagamento: data, competencia: mes, classificacao: CLASSES[i % CLASSES.length],
      planoContas: `Plano ${i % 30}`, item: `Item ${i}`, formaPagamento: '', banco: CONTAS[i % CONTAS.length], centroCusto: '', filial: `Filial - ${i % 12}`,
      valor: Math.round(aleatorio() * 500000) / 100, origem: 'manual', empresaNome: 'RA', status: i % 3 === 0 ? 'conciliado' : 'pendente', lote: 'L',
    } });
  }
  return linhas;
}

function prepararCatalogos() {
  tabelas.catalogos = [{ id: 'c1', created_at: '', dados: { id: 4, nome: 'RA TELECOM', cnpj: '' }, tipo: 'empresas', posicao: 1 } as any];
  tabelas.bancos = CONTAS.map((nome, i) => ({ id: String(i + 1), created_at: '', dados: { nome, empresaNome: 'RA', saldoInicial: 1000 } }));
  tabelas.atividades = [];
  // catálogos: o filtro por tipo é feito no cliente (lerTudo lê a tabela inteira)
}

const paginas: [string, () => React.ReactElement][] = [
  ['Visão Geral', () => <VisaoGeral onNavigate={() => {}} />],
  ['Contas a Pagar', () => <ContasPagar />],
  ['Receitas', () => <Receitas />],
  ['Calendário', () => <CalendarioConciliacao />],
  ['Comparativo', () => <Comparativo />],
  ['Conciliação', () => <Conciliacao />],
];

async function esperarCarregar() {
  for (let i = 0; i < 2000; i++) {
    const st = useStore.getState();
    const ocupado = [...Object.values(st.periodos), ...Object.values(st.resumos)].some((p: any) => p.status === 'carregando');
    await act(async () => { await new Promise(r => setTimeout(r, 2)); });
    if (!ocupado && i > 1) return;
  }
}

async function medirCenario(nome: string, meses: string[], total: number, mesTopo: string) {
  tabelas.movimentos = gerar(meses, total);
  prepararCatalogos();
  useStore.setState({ loaded: false, movimentos: [], mesAno: mesTopo, empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento' } as any);
  const s0: any = useStore.getState();
  if (s0.limparCachePeriodos) s0.limparCachePeriodos();
  sim.mem.consultas.length = 0;
  const t0 = performance.now();
  await act(async () => { await useStore.getState().loadSeedData(); });
  const carga = performance.now() - t0;
  const reqCarga = requisicoesFeitas();
  // Espera os saldos anteriores (cálculo em segundo plano), se houver.
  const t1 = performance.now();
  const s1: any = useStore.getState();
  if (s1.aguardarSaldosAnteriores) await act(async () => { await s1.aguardarSaldosAnteriores(); });
  const saldos = performance.now() - t1;
  const naMemoria = useStore.getState().movimentos.length;
  const resultado: Record<string, number> = {};
  const trocaMes: string[] = [];
  // Primeira passada aquece (cache do período, JIT); a segunda é a troca de aba "de verdade".
  for (let passada = 0; passada < 2; passada++) {
    for (const [titulo, pagina] of paginas) {
      const ini = performance.now();
      await act(async () => { render(pagina()); });
      await esperarCarregar();
      resultado[titulo] = Math.round(performance.now() - ini);
      cleanup();
    }
  }
  // Troca de mês (mês anterior e volta) nas telas de resumo: tempo até a tela estar com os dados do novo mês.
  const anterior = somarMeses(mesTopo, -1);
  for (const [titulo, pagina] of paginas.filter(([t]) => ['Visão Geral', 'Calendário', 'Comparativo'].includes(t))) {
    await act(async () => { useStore.setState({ mesAno: mesTopo, resumos: {} } as any); });
    await act(async () => { render(pagina()); });
    await esperarCarregar();
    for (const [rotulo, mes] of [[`→ ${anterior}`, anterior], [`→ ${mesTopo} (em cache)`, mesTopo]] as const) {
      sim.mem.consultas.length = 0;
      const ini = performance.now();
      await act(async () => { useStore.getState().setMesAno(mes); });
      await esperarCarregar();
      const linhas = sim.mem.consultas.filter((c: any) => c.tabela === 'movimentos').length;
      trocaMes.push(`${titulo.padEnd(12)} ${rotulo.padEnd(22)} ${String(Math.round(performance.now() - ini)).padStart(6)} ms · ${sim.mem.consultas.length} requisição(ões)${linhas ? ` (${linhas} de lançamentos)` : ''}`);
    }
    cleanup();
  }
  console.log(`\n=== ${nome}: ${total.toLocaleString('pt-BR')} lançamentos no banco, mês no topo ${mesTopo}`);
  console.log(`carga inicial: ${Math.round(carga)} ms (${reqCarga} requisições simuladas) · lançamentos na memória: ${naMemoria.toLocaleString('pt-BR')} · saldos anteriores em segundo plano: ${Math.round(saldos)} ms`);
  for (const [t, ms] of Object.entries(resultado)) console.log(`troca para ${t.padEnd(15)} ${String(ms).padStart(6)} ms`);
  for (const l of trocaMes) console.log(`troca de mês: ${l}`);
  return resultado;
}

describe.skipIf(!process.env.MEDIR)('medição de desempenho', () => {
  beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'info').mockImplementation(() => {}); sim.rpcAtiva = process.env.RPC === '1'; });
  it('janeiro (16.020 lançamentos)', async () => {
    const r = await medirCenario('Janeiro', ['2026-01'], 16020, '2026-01');
    expect(Object.keys(r)).toHaveLength(paginas.length);
  }, 600000);
  it('março a outubro (~126 mil lançamentos)', async () => {
    const r = await medirCenario('Março a outubro', ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'], 126000, '2026-10');
    expect(Object.keys(r)).toHaveLength(paginas.length);
  }, 600000);
});
