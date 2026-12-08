// Medição de desempenho da prévia SISGP com o tamanho real (1.949 linhas, ~126 mil lançamentos). Não roda na suíte:
// MEDIR_SISGP=1 npx vitest run src/test/sisgp-desempenho.test.tsx  (grava os números em MEDIR_SAIDA).
import { describe, it } from 'vitest';
import { vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}) } }));
import { writeFileSync } from 'node:fs';




import { montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { CABECALHOS_SISGP, INICIO_SISGP_PADRAO, lerLinhasSisgp, planejarProgramacaoSisgp } from '@/lib/sisgp';

const SEMENTE = { v: 12345 };
const rnd = () => { SEMENTE.v = (SEMENTE.v * 1103515245 + 12345) & 0x7fffffff; return SEMENTE.v / 0x7fffffff; };
const escolha = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;

const EMPRESAS = ['ATALAIA', 'H3', 'LA', 'M2', 'OLIVEIRA', 'RA', 'VE'];
const CODIGOS = Array.from({ length: 300 }, (_, i) => String(1000 + i * 7));
const PLANOS = ['Energia', 'Aluguel', 'Água', 'Honorários', 'Material Rota / Backbone', 'Material de Instalação e Manutenção', 'EPI',
  'Outras Despesas Operacionais', 'Plano de Saude', 'Limpeza e Conservação', 'Maquinas e Equipamentos', 'Tarifas Bancárias'].map(nome => ({ nome, categoria: 'CAT' }));
const FILIAIS = ['Açailândia', 'Timon', 'Bacabal', 'Moju', 'Imperatriz', 'Balsas', 'Caxias', 'Marabá'];
const BANCOS = [
  { nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }, { nome: 'NOVO REP. / 37212-9', empresaNome: 'H3', filial: 'Filial - Novo Repartimento' },
  { nome: 'DINHEIRO', empresaNome: 'TODAS', filial: '' },
];
const MESES = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

function gerarPlanilha(total: number) {
  const abas: Record<string, any[]> = Object.fromEntries(EMPRESAS.map(e => [e, []]));
  for (let i = 1; i <= total; i++) {
    const emp = EMPRESAS[i % EMPRESAS.length]!;
    const cod = escolha(CODIGOS);
    const t = 1 + Math.floor(rnd() * 12); const p = 1 + Math.floor(rnd() * t);
    const r = rnd();
    const obs = r < 0.8 ? 'PENDENTE' : r < 0.9 ? 'PAGO' : r < 0.95 ? 'CANCELADO' : 'OUTRO';
    const pago = obs === 'PAGO';
    abas[emp]!.push({
      __LINHA: i, dataVencimento: `${String(1 + (i % 27)).padStart(2, '0')}/12/2026`, natureza: escolha(['Energia', 'Honorários', 'Aluguel', '', 'Material Rota', 'Permultas', 'Água']),
      fornecedor_historico: `${cod} - FORNECEDOR ${cod} - SERVICO ${i} NF:${10000 + i} - Parcela ${p}/${t}`, valorOriginal: rnd() < 0.03 ? 0 : Math.round(rnd() * 90000) / 100,
      valorBaixa: pago ? Math.round(rnd() * 90000) / 100 : '', dataBaixa: pago ? `${String(1 + (i % 14)).padStart(2, '0')}/11/2026` : '',
      numeroTitulo: String(100000 + i), OBS: obs, usuario: pago ? escolha(['LOJA', 'LOJA', 'TESOURARIA', 'DENISE']) : '',
      emitente: `Filial - ${escolha(FILIAIS)}`, 'Centro de custo': '', dataLancamento: '20/11/2026',
    });
  }
  return EMPRESAS.map(nome => ({ nome, cabecalhos: [...CABECALHOS_SISGP, 'usuario', 'emitente', 'Centro de custo', 'dataLancamento'], linhas: abas[nome]! }));
}

function gerarLancamentos(total: number) {
  const out: Record<string, any>[] = [];
  for (let i = 0; i < total; i++) {
    const cod = escolha(CODIGOS);
    const dinheiro = rnd() < 0.004;
    const dados: Record<string, any> = {
      item: `${cod} - FORNECEDOR ${cod} - ITEM ${i} - Parcela ${1 + (i % 9)}/9`, planoContas: escolha(PLANOS).nome, banco: dinheiro ? 'Dinheiro' : escolha(BANCOS).nome,
      empresaNome: escolha(EMPRESAS), filial: `Filial - ${escolha(FILIAIS)}`, competencia: escolha(MESES), dataVencimento: `${escolha(MESES)}-10`,
      dataPagamento: rnd() < 0.7 ? `${escolha(MESES)}-${String(1 + (i % 28)).padStart(2, '0')}` : '', valor: Math.round(rnd() * 90000) / 100,
      classificacao: rnd() < 0.05 ? 'RECEITAS' : 'DESPESAS', status: escolha(['pendente', 'pago', 'conciliado']),
    };
    out.push({ id: `PLAN-${i}`, updated_at: 'v1', dados, ...dados });
  }
  return out;
}

const MEDIR = !!process.env.MEDIR_SISGP;
describe.skipIf(!MEDIR)('desempenho da prévia SISGP (1.949 linhas)', () => {
  it('mede as etapas e grava os números da prévia', () => {
    const tempos: Record<string, number> = {};
    const t = (nome: string, fn: () => any) => { const a = performance.now(); const r = fn(); tempos[nome] = Math.round(performance.now() - a); return r; };
    const abas = t('ler planilha (xlsx → linhas)', () => gerarPlanilha(1949));
    const leitura = t('ler planilha (linhas)', () => lerLinhasSisgp(abas as any));
    const movs = t('gerar lançamentos (sintético)', () => gerarLancamentos(126000));
    const ctx = t('montar contexto', () => montarContextoSisgp({ bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} },
      movimentos: movs, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: { inicio: '2026-11-01', fim: '2026-11-15' } }));
    const p = t('classificar e conferir Dinheiro (prévia)', () => planejarProgramacaoSisgp(leitura.linhas, ctx));
    const resumo = {
      lidas: leitura.linhas.length, criar: p.criar.length, atualizar: p.atualizar.length, cancelar: p.cancelar.length,
      pagosJaExistentes: p.pagosJaExistentes.map((x: any) => `${x.id}->${x.existenteId}`).sort(),
      pendencias: p.pendencias.length, porEmpresa: p.porEmpresa, totais: p.totais, dinheiro: p.dinheiro,
      criarIds: p.criar.map((i: any) => `${i.id}|${i.plano}|${i.banco}|${i.valor}|${i.confianca}`).sort(),
    };
    const saida = process.env.MEDIR_SAIDA ?? '/tmp/sisgp-prévia.json';
    writeFileSync(saida, JSON.stringify(resumo, null, 1));
    writeFileSync(saida.replace('.json', '-tempos.json'), JSON.stringify(tempos, null, 1));
    console.info('TEMPOS', JSON.stringify(tempos));
  }, 600000);
});
