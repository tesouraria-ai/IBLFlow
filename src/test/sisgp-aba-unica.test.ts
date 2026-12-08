import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), rpc: () => ({}) } }));

import { montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { CABECALHOS_SISGP, INICIO_SISGP_PADRAO, lerLinhasSisgp, planejarProgramacaoSisgp, somaDosBaldes, temColunaEmpresa } from '@/lib/sisgp';

const CAB = [...CABECALHOS_SISGP, 'emitente', 'Centro de custo', 'dataLancamento'];
const PLANOS = [{ nome: 'Energia', categoria: 'CAT' }, { nome: 'Honorários', categoria: 'CAT' }];
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const ctx = () => montarContextoSisgp({ bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos: [], inicio: INICIO_SISGP_PADRAO });

/** Linha do SISGP (sem a empresa, que depende do formato). */
const reg = (numero: string, extra: Record<string, unknown> = {}) => ({
  __LINHA: Number(numero) % 1000, dataVencimento: '10/12/2026', natureza: 'Energia',
  fornecedor_historico: `4288 - ENERGIA - NF:${numero} - Parcela 1/1`, valorOriginal: 500 + Number(numero) % 50, valorBaixa: '', dataBaixa: '',
  numeroTitulo: numero, OBS: 'PENDENTE', emitente: 'Filial - Açailândia', 'Centro de custo': '', dataLancamento: '20/11/2026', ...extra,
});
const ATALAIA = [reg('101'), reg('102'), reg('103', { OBS: 'PAGO', usuario: 'LOJA', dataBaixa: '20/11/2026', valorBaixa: 480 })];
const RA = [reg('201'), reg('202', { natureza: 'Honorários' })];
const LA = [reg('301', { OBS: 'CANCELADO' })];

const porAba = () => [
  { nome: 'ATALAIA', cabecalhos: CAB, linhas: ATALAIA },
  { nome: 'RA', cabecalhos: CAB, linhas: RA },
  { nome: 'LA', cabecalhos: CAB, linhas: LA },
];
const aba = (linhas: Record<string, unknown>[]) => ({ nome: 'Geral', cabecalhos: [...CAB, 'Empresa'], linhas });
const unica = () => [aba([
  ...ATALAIA.map(l => ({ ...l, Empresa: 'ATALAIA' })),
  ...RA.map(l => ({ ...l, Empresa: 'RA' })),
  ...LA.map(l => ({ ...l, Empresa: 'LA' })),
])];

describe('formato com a coluna Empresa (aba única)', () => {
  it('detecta a coluna Empresa', () => {
    expect(temColunaEmpresa(unica()[0]!.cabecalhos)).toBe(true);
    expect(temColunaEmpresa(porAba()[0]!.cabecalhos)).toBe(false);
  });

  it('mesmo conteúdo em aba única e em uma aba por empresa: prévias idênticas', () => {
    const p1 = planejarProgramacaoSisgp(lerLinhasSisgp(porAba() as any).linhas, ctx());
    const p2 = planejarProgramacaoSisgp(lerLinhasSisgp(unica() as any).linhas, ctx());
    expect(JSON.stringify(p2)).toBe(JSON.stringify(p1));
    expect(p1.criar.length).toBe(4);
  });

  it('a empresa vem da coluna: o nome da aba é ignorado', () => {
    const l = lerLinhasSisgp([{ nome: 'QUALQUER', cabecalhos: [...CAB, 'Empresa'], linhas: [{ ...reg('401'), Empresa: 'h3' }] }] as any);
    expect(l.linhas[0]!.empresa).toBe('H3');
    expect(l.abas).toEqual([expect.objectContaining({ nome: 'QUALQUER · H3', empresa: 'H3', sisgp: true, linhas: 1 })]);
  });

  it('"Não classificada" vai para o balde próprio, não é importada e aparece na prévia', () => {
    const abas = [aba([
      ...RA.map(l => ({ ...l, Empresa: 'RA' })),
      { ...reg('901', { emitente: 'Filial - Timon', valorOriginal: 777 }), Empresa: 'Não classificada' },
      { ...reg('902'), Empresa: '' },
    ])];
    const p = planejarProgramacaoSisgp(lerLinhasSisgp(abas as any).linhas, ctx());
    expect(p.criar.map(i => i.numeroTitulo).sort()).toEqual(['201', '202']);
    expect(p.naoReconhecidas).toEqual([
      expect.objectContaining({ empresaTexto: 'NAO CLASSIFICADA', numeroTitulo: '901', filial: 'Filial - Timon', valor: 777 }),
      expect.objectContaining({ empresaTexto: '(vazia)', numeroTitulo: '902' }),
    ]);
    expect(p.totais.naoReconhecida).toBe(2);
  });

  it('linhas lidas por empresa e a soma dos baldes fecham, inclusive com empresa não reconhecida', () => {
    const abas = [aba([
      ...RA.map(l => ({ ...l, Empresa: 'RA' })),
      { ...reg('901'), Empresa: 'Não classificada' },
      { ...reg('903', { OBS: 'PAGO', usuario: 'LOJA', dataBaixa: '20/11/2026', valorBaixa: 10 }), Empresa: 'Não classificada' },
    ])];
    const leitura = lerLinhasSisgp(abas as any);
    const p = planejarProgramacaoSisgp(leitura.linhas, ctx());
    for (const [e, r] of Object.entries(p.porEmpresa)) {
      const daAba = leitura.abas.filter(a => a.sisgp && a.empresa === e).reduce((s, a) => s + a.linhas, 0);
      expect(r.lidas, e).toBe(daAba);
      expect(somaDosBaldes(r), e).toBe(r.lidas);
    }
    expect(p.porEmpresa['NAO CLASSIFICADA']).toMatchObject({ lidas: 2, naoReconhecida: 2 });
  });
});
