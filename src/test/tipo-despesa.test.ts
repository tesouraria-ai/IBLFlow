import { describe, expect, it, vi } from 'vitest';
import {
  CONTEXTO_TIPO_VAZIO, TIPO_CATALOGO_TIPO_DESPESA, avisoLoteTipoDespesa, camposHerdadosNovo, camposTipoEscolhido, chaveTipoDespesa, contextoParaCriacao,
  escolhasDoCatalogo, fornecedorDoTipo, gravarLembrancaPorChave, gravarTipoEmLote, lerContextoTipoDespesa, passaFiltroTipoDespesa, planejarLoteTipoDespesa, planosComTipoPadrao,
  rotuloTipoDespesa, tipoDeDespesa, tipoHerdado,
} from '@/lib/tipo-despesa';
import { formularioDeEdicao, prepararEdicao } from '@/lib/edicao-lancamento';
import { montarAbasExportacao, CABECALHO_TIPO_DESPESA_EXCEL } from '@/lib/exportacao-lancamentos';
import { CAMPOS_RAROS, lancamentoLeve } from '@/lib/contas-pagar-lancamentos';

const FORNECEDOR = '123 - ENERGISA S/A';
const PLANO = 'Energia Elétrica';

/** Banco simulado do catálogo: as consultas devolvem `linhas` e as gravações ficam em `gravados`/`apagados`. */
function bancoCatalogo(linhas: { tipo: string; dados: any }[] = []) {
  const gravados: any[] = []; const apagados: any[] = []; const consultas: any[] = [];
  const consulta = (resultado: unknown) => {
    const chain: any = {
      select: () => chain, in: () => chain, eq: (c: string, v: unknown) => { consultas.push([c, v]); return chain; },
      delete: () => { apagados.push(chain); return chain; },
      insert: (x: unknown) => { gravados.push(x); return chain; },
      then: (ok: any, err: any) => Promise.resolve(resultado).then(ok, err),
    };
    return chain;
  };
  return { gravados, apagados, consultas, from: (t: string) => consulta(t === 'catalogos' ? { data: linhas.map(l => ({ tipo: l.tipo, dados: l.dados })), error: null } : { data: [], error: null }) };
}

describe('padrão e leitura do tipo', () => {
  it('ausente ou vazio é Não definido; só fixa e variavel são tipos', () => {
    expect(tipoDeDespesa({})).toBeNull();
    expect(tipoDeDespesa({ tipoDespesa: '' })).toBeNull();
    expect(tipoDeDespesa({ tipoDespesa: 'outra' })).toBeNull();
    expect(tipoDeDespesa({ tipoDespesa: 'fixa' })).toBe('fixa');
    expect(tipoDeDespesa({ tipoDespesa: 'variavel' })).toBe('variavel');
    expect(rotuloTipoDespesa({})).toBe('Não definido');
    expect(rotuloTipoDespesa({ tipoDespesa: 'variavel' })).toBe('Variável');
  });

  it('filtro: Todos, cada tipo e Não definido', () => {
    const fixa = { tipoDespesa: 'fixa' }; const vazia = {};
    expect(passaFiltroTipoDespesa(vazia, 'Todos')).toBe(true);
    expect(passaFiltroTipoDespesa(fixa, 'fixa')).toBe(true);
    expect(passaFiltroTipoDespesa(fixa, 'variavel')).toBe(false);
    expect(passaFiltroTipoDespesa(vazia, 'nao_definido')).toBe(true);
    expect(passaFiltroTipoDespesa({ tipoDespesa: '' }, 'nao_definido')).toBe(true);
    expect(passaFiltroTipoDespesa(fixa, 'nao_definido')).toBe(false);
  });
});

describe('escolha à mão e lembrança', () => {
  it('escolha manual grava só o tipo, quem e quando (não mexe em mais nada)', () => {
    expect(Object.keys(camposTipoEscolhido('fixa', 'Ana', '2026-12-07T10:00:00Z')).sort()).toEqual(
      ['tipoDespesa', 'tipoDespesaEm', 'tipoDespesaManual', 'tipoDespesaPor'].sort());
    expect(camposTipoEscolhido('variavel', 'Ana', '2026-12-07T10:00:00Z')).toMatchObject({ tipoDespesa: 'variavel', tipoDespesaManual: true, tipoDespesaPor: 'Ana' });
  });

  it('fornecedor: código do SISGP/IXC; sem código, o favorecido (como o app mostra) da primeira linha; sem acento e sem caixa', () => {
    expect(fornecedorDoTipo('123 - ENERGISA S/A - NF 45')).toBe('c:123');
    // Descrição manual "Favorecido - detalhe": o favorecido é o texto antes do " - ", igual ao resto do app.
    expect(fornecedorDoTipo('Imobiliária Centro - aluguel março')).toBe(fornecedorDoTipo('imobiliaria centro - aluguel abril'));
    expect(fornecedorDoTipo('Aluguel loja março\nlinha 2')).toBe(fornecedorDoTipo('ALUGUEL  LOJA MARÇO'));
    expect(fornecedorDoTipo('')).toBe('');
  });

  it('lembrança do fornecedor + plano herda em lançamento novo (manual = false, origem lembrada)', () => {
    const ctx = { escolhas: { [chaveTipoDespesa('c:123', PLANO)]: 'fixa' as const }, planoPadrao: {} };
    expect(tipoHerdado({ item: FORNECEDOR, planoContas: PLANO }, ctx)).toEqual({ tipo: 'fixa', origem: 'lembrado' });
    expect(camposHerdadosNovo({ item: FORNECEDOR, planoContas: PLANO }, ctx)).toEqual({ tipoDespesa: 'fixa', tipoDespesaManual: false, tipoDespesaOrigem: 'lembrado' });
  });

  it('outro fornecedor, ou outro plano, não herda a lembrança', () => {
    const ctx = { escolhas: { [chaveTipoDespesa('c:123', PLANO)]: 'fixa' as const }, planoPadrao: {} };
    expect(camposHerdadosNovo({ item: '999 - OUTRA', planoContas: PLANO }, ctx)).toEqual({});
    expect(camposHerdadosNovo({ item: FORNECEDOR, planoContas: 'Água' }, ctx)).toEqual({});
  });

  it('sem lembrança, herda o tipo padrão do plano; plano misto fica em Não definido', () => {
    const planos = planosComTipoPadrao([{ nome: 'Aluguel', tipoDespesaPadrao: 'fixa' }, { nome: 'Combustível', tipoDespesaPadrao: '' }, { nome: 'Misto' }]);
    expect(planos).toEqual({ ALUGUEL: 'fixa' });
    expect(camposHerdadosNovo({ item: 'Qualquer', planoContas: 'Aluguel' }, { escolhas: {}, planoPadrao: planos })).toEqual({ tipoDespesa: 'fixa', tipoDespesaManual: false, tipoDespesaOrigem: 'plano' });
    expect(camposHerdadosNovo({ item: 'Qualquer', planoContas: 'Combustível' }, { escolhas: {}, planoPadrao: planos })).toEqual({});
  });

  it('a lembrança vale antes do padrão do plano', () => {
    const ctx = { escolhas: { [chaveTipoDespesa('c:123', 'Aluguel')]: 'variavel' as const }, planoPadrao: { ALUGUEL: 'fixa' as const } };
    expect(camposHerdadosNovo({ item: FORNECEDOR, planoContas: 'Aluguel' }, ctx)).toMatchObject({ tipoDespesa: 'variavel', tipoDespesaOrigem: 'lembrado' });
  });

  it('importação não sobrescreve: lançamento que já tem tipoDespesa (inclusive vazio) não recebe herança', () => {
    const ctx = { escolhas: { [chaveTipoDespesa('c:123', PLANO)]: 'fixa' as const }, planoPadrao: {} };
    expect(camposHerdadosNovo({ item: FORNECEDOR, planoContas: PLANO, tipoDespesa: 'variavel' }, ctx)).toEqual({});
    expect(camposHerdadosNovo({ item: FORNECEDOR, planoContas: PLANO, tipoDespesa: '' }, ctx)).toEqual({});
  });

  it('lê e grava a lembrança no catálogo existente (uma linha por chave, a nova substitui a anterior)', async () => {
    const linhas = [{ tipo: TIPO_CATALOGO_TIPO_DESPESA, dados: { chave: chaveTipoDespesa('c:123', PLANO), tipoDespesa: 'variavel' } }];
    expect(escolhasDoCatalogo(linhas.map(l => ({ dados: l.dados })))).toEqual({ [chaveTipoDespesa('c:123', PLANO)]: 'variavel' });
    const db = bancoCatalogo();
    const chave = chaveTipoDespesa('c:123', PLANO);
    expect(await gravarLembrancaPorChave(db, chave, 'fixa')).toBe(true);
    expect(db.apagados).toHaveLength(1);
    expect(db.gravados).toEqual([{ tipo: TIPO_CATALOGO_TIPO_DESPESA, posicao: 0, dados: { chave, tipoDespesa: 'fixa' } }]);
    expect(await gravarLembrancaPorChave(db, 'chave sem fornecedor', 'fixa')).toBe(false);
    expect(await gravarLembrancaPorChave(db, chave, 'movimentos' as any)).toBe(false);
  });

  it('contexto de criação: lembranças e padrão dos planos numa leitura; falha de leitura não bloqueia (sem herança)', async () => {
    const db = bancoCatalogo([
      { tipo: TIPO_CATALOGO_TIPO_DESPESA, dados: { chave: chaveTipoDespesa('c:123', PLANO), tipoDespesa: 'fixa' } },
      { tipo: 'plano_despesas', dados: { nome: 'Aluguel', tipoDespesaPadrao: 'variavel' } },
    ]);
    const ctx = await lerContextoTipoDespesa(db);
    expect(ctx.escolhas[chaveTipoDespesa('c:123', PLANO)]).toBe('fixa');
    expect(ctx.planoPadrao).toEqual({ ALUGUEL: 'variavel' });
    const quebrado = { from: () => { throw new Error('offline'); } };
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await contextoParaCriacao(quebrado)).toBe(CONTEXTO_TIPO_VAZIO);
    aviso.mockRestore();
  });
});

describe('edição de lançamento (Contas a Pagar)', () => {
  const original = { id: 'L1', item: FORNECEDOR, classificacao: 'DESPESAS', planoContas: PLANO, dataVencimento: '2026-12-10', competencia: '2026-12', valor: 100, filial: '', banco: '', empresaNome: 'IBL' } as any;
  const planos = [{ nome: PLANO, categoria: 'DESPESAS', codigo: '1' }] as any;
  const salvar = (form: Record<string, any>, extra: Record<string, unknown> = {}) => prepararEdicao({
    form, original, planos, bancos: [], empresas: [], podeResumo: false, quem: 'Ana', agora: '2026-12-07T10:00:00Z', ...extra,
  } as any);

  it('formulário de despesa traz Não definido por padrão; receita não recebe o campo', () => {
    expect(formularioDeEdicao(original, 'IBL', false, true)).toMatchObject({ tipoDespesa: '' });
    expect('tipoDespesa' in formularioDeEdicao(original, 'IBL', false)).toBe(false);
    expect(formularioDeEdicao({ ...original, tipoDespesa: 'fixa' }, 'IBL', false, true)).toMatchObject({ tipoDespesa: 'fixa' });
  });

  it('Não definido não bloqueia o salvamento e não grava nada quando já estava assim', () => {
    const r = salvar({ ...formularioDeEdicao(original, 'IBL', false, true), competencia: '2026-12' });
    expect(r.erro).toBeUndefined();
    expect(r).toHaveProperty('alteracoes');
    expect('tipoDespesa' in (r as any).alteracoes).toBe(false);
  });

  it('escolha à mão grava o tipo com manual = true e quem/quando', () => {
    const r = salvar({ ...formularioDeEdicao(original, 'IBL', false, true), tipoDespesa: 'fixa' });
    expect((r as any).alteracoes).toMatchObject({ tipoDespesa: 'fixa', tipoDespesaManual: true, tipoDespesaPor: 'Ana', tipoDespesaEm: '2026-12-07T10:00:00Z' });
  });

  it('desfazer a escolha para Não definido também conta como mudança (grava vazio)', () => {
    const r = salvar({ ...formularioDeEdicao({ ...original, tipoDespesa: 'variavel' }, 'IBL', false, true), tipoDespesa: '' }, { original: { ...original, tipoDespesa: 'variavel' } });
    expect((r as any).alteracoes).toMatchObject({ tipoDespesa: '', tipoDespesaManual: true });
  });
});

describe('exportação Excel (Contas a Pagar)', () => {
  const LISTA = [
    { id: 'a', dataLancamento: '2026-08-10', dataVencimento: '2026-08-15', classificacao: 'DESPESAS', planoContas: 'Energia', item: 'Conta', formaPagamento: 'Boleto', banco: 'BB', filial: 'Matriz', valor: 100, dataPagamento: '', status: 'pendente', origem: 'manual', competencia: '2026-08', tipoDespesa: 'fixa' },
    { id: 'b', dataLancamento: '2026-08-10', dataVencimento: '2026-08-15', classificacao: 'DESPESAS', planoContas: 'Água', item: 'Água', formaPagamento: 'Boleto', banco: 'BB', filial: 'Matriz', valor: 50, dataPagamento: '', status: 'pendente', origem: 'manual', competencia: '2026-08' },
  ];
  const abas = (tela: 'contas-pagar' | 'receitas') => montarAbasExportacao({
    tela, movimentos: LISTA, porCompetencia: false, origem: () => 'Sem aprovação', incluiNoTotal: () => true, eventos: [], hoje: '2026-08-20', filtros: [['Tipo de despesa (filtro)', 'Todos']], usuario: '', agora: new Date('2026-08-20T12:00:00Z'),
  });
  const celulaTexto = (c: any) => (c !== null && typeof c === 'object' ? c.v : c);

  it('Contas a Pagar: coluna "Tipo de despesa" no fim da aba Lançamentos, com Fixa, Não definido e o total', () => {
    const lanc = abas('contas-pagar')[0]!;
    expect(lanc.linhas[0]!.map(celulaTexto).at(-1)).toBe(CABECALHO_TIPO_DESPESA_EXCEL);
    expect(lanc.linhas[1]!.map(celulaTexto).at(-1)).toBe('Fixa');
    expect(lanc.linhas[2]!.map(celulaTexto).at(-1)).toBe('Não definido');
    expect(lanc.filtro).toBe(`A1:P${LISTA.length + 1}`);
    expect(lanc.larguras).toHaveLength(16);
  });

  it('Receitas e o CSV do Relatórios ficam como antes (sem a coluna)', () => {
    const lanc = abas('receitas')[0]!;
    expect(lanc.linhas[0]!.map(celulaTexto)).not.toContain(CABECALHO_TIPO_DESPESA_EXCEL);
    expect(lanc.linhas[0]!).toHaveLength(15);
  });

  it('aba Filtros traz o filtro de tipo', () => {
    const filtros = abas('contas-pagar').find(a => a.nome === 'Filtros')!;
    expect(filtros.linhas.map(l => l.map(celulaTexto))).toContainEqual(['Tipo de despesa (filtro)', 'Todos']);
  });
});

describe('ação em lote (Marcar fixa / variável)', () => {
  const alvo = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });

  it('pago e conciliado entram; cancelado e recusado saem, com a contagem para o aviso', () => {
    const lista = [
      alvo('pago', { dataPagamento: '2026-08-12', status: 'pago' }),
      alvo('conciliado', { status: 'conciliado', dataPagamento: '2026-08-12' }),
      alvo('cancelado', { situacaoPagamento: 'cancelada' }),
      alvo('recusado', { status: 'rejeitado' }),
      alvo('pendente'),
    ];
    const situacao = (m: any) => (m.situacaoPagamento === 'cancelada' ? 'cancelada' : m.status === 'rejeitado' ? 'recusada' : null);
    const r = planejarLoteTipoDespesa(lista, situacao);
    expect(r.aplicar.map(m => m.id)).toEqual(['pago', 'conciliado', 'pendente']);
    expect(r.cancelados).toBe(1);
    expect(r.recusados).toBe(1);
    expect(avisoLoteTipoDespesa('fixa', 3, 1, 1)).toBe('3 lançamento(s) marcados como Fixa · ignorado(s) 1 cancelado(s) · ignorado(s) 1 recusado(s)');
    expect(avisoLoteTipoDespesa('variavel', 0, 2, 0)).toBe('Nenhum lançamento marcado · ignorado(s) 2 cancelado(s)');
  });

  it('o lote grava só o tipo, quem e quando (nenhum outro campo do lançamento)', () => {
    const alteracao = camposTipoEscolhido('variavel', 'Ana', '2026-12-07T10:00:00Z');
    expect(Object.keys(alteracao).sort()).toEqual(['tipoDespesa', 'tipoDespesaEm', 'tipoDespesaManual', 'tipoDespesaPor'].sort());
  });
});

describe('projeção leve da lista', () => {
  it('o tipo entra nos campos raros (lista e atualização depois de gravar)', () => {
    expect(CAMPOS_RAROS).toContain('tipoDespesa');
    expect(lancamentoLeve({ id: 'x', item: 'A', tipoDespesa: 'fixa' })).toMatchObject({ id: 'x', tipoDespesa: 'fixa' });
  });
});

describe('plano de contas: tipo padrão', () => {
  it('planos mistos (sem tipo padrão) não entram na herança', () => {
    expect(planosComTipoPadrao([{ nome: 'Misto', tipoDespesaPadrao: '' }])).toEqual({});
  });
});

// Importação: a herança entra só na criação (Programação SISGP grava com o cliente da rodada).
describe('importação SISGP: criação herda o tipo; sem lembrança e sem padrão fica em Não definido', () => {
  const linhasCatalogo = [
    { tipo: TIPO_CATALOGO_TIPO_DESPESA, dados: { chave: chaveTipoDespesa('c:123', 'Energia Elétrica'), tipoDespesa: 'fixa' } },
    { tipo: 'plano_despesas', dados: { nome: 'Aluguel', codigo: '2', tipoDespesaPadrao: 'variavel' } },
    { tipo: 'plano_despesas', dados: { nome: 'Misto', codigo: '3', tipoDespesaPadrao: '' } },
  ];
  const item = (id: string, plano: string, descricao: string) => ({
    id, classificacao: 'DESPESAS', plano, descricao, competencia: '2026-12', vencimento: '2026-12-10', valor: 100, empresa: 'RA', banco: 'Bradesco', filial: 'Matriz',
    sisgp: {}, numeroTitulo: id,
  });

  it('criação grava a herança no lançamento novo (lembrança, padrão do plano, ou nada)', async () => {
    const { aplicarProgramacaoSisgp } = await import('@/lib/sisgp-gravacao');
    const inserts: any[] = [];
    const cliente: any = {
      from: (t: string) => {
        if (t === 'catalogos') {
          const chain: any = { select: () => chain, in: () => chain, then: (ok: any, err: any) => Promise.resolve({ data: linhasCatalogo, error: null }).then(ok, err) };
          return chain;
        }
        return {
          insert: (p: any) => { inserts.push(p); return Promise.resolve({ error: null }); },
          update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [{ id: 'x' }], error: null }) }) }) }),
        };
      },
      rpc: async () => ({ data: null, error: null }),
    };
    const plano: any = {
      criar: [item('sisgp-ra-1', 'Energia Elétrica', '123 - ENERGISA S/A - NF 45'), item('sisgp-ra-2', 'Aluguel', '999 - IMOBILIARIA'), item('sisgp-ra-3', 'Misto', '888 - OUTRO')],
      atualizar: [], cancelar: [], pagar: [], desfazerPagamento: [], restaurar: [], extras: [], origem: [], pagosJaExistentes: [],
    };
    await aplicarProgramacaoSisgp(plano, '2026-12-05T12:00:00.000Z', [], cliente);
    const porId = (id: string) => inserts.find(p => p.id === id)!.dados;
    expect(porId('sisgp-ra-1')).toMatchObject({ tipoDespesa: 'fixa', tipoDespesaManual: false, tipoDespesaOrigem: 'lembrado' });
    expect(porId('sisgp-ra-2')).toMatchObject({ tipoDespesa: 'variavel', tipoDespesaManual: false, tipoDespesaOrigem: 'plano' });
    expect(porId('sisgp-ra-3')).not.toHaveProperty('tipoDespesa');
  });
});
