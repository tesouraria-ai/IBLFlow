import { describe, it, expect, vi, afterEach } from 'vitest';

// Stub do cliente Supabase: a prévia não grava nada; o módulo de gravação só precisa existir.
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}) } }));

import { definirFiliaisExtras } from '@/lib/utils';
import { montarContextoSisgp, type CatalogosSisgp } from '@/lib/sisgp-gravacao';
import { CABECALHOS_SISGP, INICIO_SISGP_PADRAO, lerLinhasSisgp, planejarProgramacaoSisgp, somaDosBaldes, type LinhaSisgp } from '@/lib/sisgp';

const CATALOGOS: CatalogosSisgp = { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} };
const PLANOS = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }];
const CAB = [...CABECALHOS_SISGP, 'emitente', 'Centro de custo', 'dataLancamento'];

const ctx = (movimentos: any[] = []) => montarContextoSisgp({ bancos: [], planos: PLANOS, catalogos: CATALOGOS, movimentos, inicio: INICIO_SISGP_PADRAO });

/** Linha da aba como o leitor de planilha entrega (cabeçalhos do SISGP). */
const reg = (p: { numero: string; emitente: string; obs?: string; venc?: string; valor?: number | string; desc?: string; natureza?: string; linha: number }) => ({
  __LINHA: p.linha, dataVencimento: p.venc ?? '10/12/2026', natureza: p.natureza ?? 'Energia', fornecedor_historico: p.desc ?? `4288 - ENERGIA - NF:${p.numero} - Parcela 1/1`,
  valorOriginal: p.valor ?? 500, valorBaixa: '', dataBaixa: '', numeroTitulo: p.numero, OBS: p.obs ?? 'PENDENTE', emitente: p.emitente, 'Centro de custo': '', dataLancamento: '20/11/2026',
});

afterEach(() => definirFiliaisExtras({}));

describe('filiais: mesma fonte do app (filiais_extras), sem acento, maiúsculas nem espaços duplos', () => {
  const EXTRAS = ['Filial - Timon', 'Filial - Bacabal', 'Filial - Moju', 'Filial - Vila dos Cabanos', 'Filial - Nova Ipixuna', 'Filial - Bom Jesus',
    'Filial - São Domingos', 'Filial - João Lisboa', 'Filial - Senador La Roque', 'Filial - Pindaré Mirim', 'Filial - Abel Figueiredo', 'Filial - Brejo Grande'];

  it('títulos de cada filial extra da RA são criados com a filial certa, empresa sempre da aba', () => {
    definirFiliaisExtras({ RA: EXTRAS });
    const emitentes = ['Filial - Timon', 'Filial - ABEL  FIGUEIREDO', 'filial - brejo grande', 'FILIAL - SAO DOMINGOS', 'Filial - João Lisboa'];
    const linhas: LinhaSisgp[] = emitentes.map((em, i) => ({
      empresa: 'RA', linha: i + 2, numeroTitulo: String(100 + i), status: 'PENDENTE', vencimento: '2026-12-10', valor: 500, natureza: 'Energia',
      descricao: `4288 - ENERGIA - NF:${100 + i} - Parcela 1/1`, codigoFornecedor: '4288', emitente: em, dataLancamento: '2026-11-20', centroCusto: '', bancoOrigem: '', dataBaixa: '',
    }));
    const p = planejarProgramacaoSisgp(linhas, ctx());
    expect(p.criar.map(i => i.empresa)).toEqual(Array(emitentes.length).fill('RA'));
    expect(p.criar.map(i => i.filial)).toEqual(['Filial - Timon', 'Filial - Abel Figueiredo', 'Filial - Brejo Grande', 'Filial - São Domingos', 'Filial - João Lisboa']);
    expect(p.pendencias.filter(x => x.motivo.includes('filial não cadastrada'))).toHaveLength(0);
  });

  it('filial inexistente: o título é criado mesmo assim, com o texto do SISGP e a pendência', () => {
    definirFiliaisExtras({ RA: EXTRAS });
    const p = planejarProgramacaoSisgp([{ empresa: 'RA', linha: 2, numeroTitulo: '900', status: 'PENDENTE', vencimento: '2026-12-10', valor: 300, natureza: 'Energia', descricao: '4288 - ENERGIA - X', codigoFornecedor: '4288', emitente: 'Filial - Fantasia Norte', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '' }], ctx());
    expect(p.criar).toHaveLength(1);
    expect(p.criar[0]).toMatchObject({ filial: 'Filial - Fantasia Norte', sisgp: { filialConferir: true } });
    expect(p.pendencias.map(x => x.motivo).join(' ')).toContain('filial não cadastrada — conferir');
    expect(p.totais.criar).toBe(1);
  });
});

describe('nenhuma linha some: a soma dos baldes fecha com as linhas lidas', () => {
  it('aba RA com todos os tipos de linha, e uma aba ignorada aparece na lista', () => {
    definirFiliaisExtras({ RA: ['Filial - Timon'] });
    const abas = [
      { nome: 'RA', cabecalhos: CAB, linhas: [
        reg({ linha: 2, numero: '1', emitente: 'Filial - Timon' }),                 // criar
        reg({ linha: 3, numero: '2', emitente: 'Filial - Nada' }),                  // criar com pendência de filial
        reg({ linha: 4, numero: '3', emitente: 'Filial - Timon', obs: 'PAGO' }),    // pagos
        reg({ linha: 5, numero: '4', emitente: 'Filial - Timon', obs: 'CANCELADO' }), // cancelados sem ação
        reg({ linha: 6, numero: '5', emitente: 'Filial - Timon', venc: '01/11/2026' }), // antes da data
        reg({ linha: 7, numero: '6', emitente: 'Filial - Timon', valor: 0 }),        // valor zero
        reg({ linha: 8, numero: '7', emitente: 'Filial - Timon', obs: 'ESTORNADO' }), // outros
        { __LINHA: 9, numeroTitulo: '', fornecedor_historico: '', OBS: '' },        // em branco
      ] },
      { nome: 'NOTAS', cabecalhos: ['Coluna A', 'Coluna B'], linhas: [{ 'Coluna A': 1, 'Coluna B': 2 }, { 'Coluna A': 3, 'Coluna B': 4 }] },
    ] as any[];
    const leitura = lerLinhasSisgp(abas);
    expect(leitura.abas).toEqual([
      expect.objectContaining({ nome: 'RA', sisgp: true, linhas: 8, empresa: 'RA' }),
      expect.objectContaining({ nome: 'NOTAS', sisgp: false, linhas: 2 }),
    ]);
    const p = planejarProgramacaoSisgp(leitura.linhas, ctx());
    const r = p.porEmpresa.RA!;
    expect(r.lidas).toBe(8);
    expect(somaDosBaldes(r)).toBe(r.lidas);
    expect(r).toMatchObject({ criar: 3, pagos: 1, canceladosSemAcao: 1, antesDoInicio: 1, valorAdefinir: 1, outros: 1, vazias: 1 });
    expect(p.pendencias.map(x => x.motivo)).toContain('filial não cadastrada — conferir (Filial - Nada)');
  });

  it('título tratado pelo analista (valor mudou) e sem alteração entram nos próprios baldes', () => {
    const tratado = { id: 'sisgp-ra-50', updated_at: 'v1', empresaNome: 'RA', item: '4288 - ENERGIA - X', planoContas: 'Energia', valor: 500, dataVencimento: '2026-12-10', banco: 'AÇAILÂNDIA / 21754-9', alteradoPor: 'Ana', status: 'pendente', dados: {} };
    const igual = { id: 'sisgp-ra-51', updated_at: 'v1', empresaNome: 'RA', item: '4288 - ENERGIA - Y', planoContas: 'Energia', valor: 500, dataVencimento: '2026-12-10', banco: 'AÇAILÂNDIA / 21754-9', alteradoPor: 'SISGP', status: 'pendente', dados: {} };
    const p = planejarProgramacaoSisgp([
      { empresa: 'RA', linha: 2, numeroTitulo: '50', status: 'PENDENTE', vencimento: '2026-12-10', valor: 650, natureza: 'Energia', descricao: '4288 - ENERGIA - X', codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '' },
      { empresa: 'RA', linha: 3, numeroTitulo: '51', status: 'PENDENTE', vencimento: '2026-12-10', valor: 500, natureza: 'Energia', descricao: '4288 - ENERGIA - Y', codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '' },
    ], ctx([tratado, igual]));
    expect(p.porEmpresa.RA).toMatchObject({ lidas: 2, conferirNoApp: 1, semAlteracao: 1, criar: 0, atualizar: 0 });
    expect(somaDosBaldes(p.porEmpresa.RA!)).toBe(2);
  });
});
