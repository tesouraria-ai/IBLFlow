import { describe, it, expect } from 'vitest';
import {
  CONTA_PRINCIPAL_PADRAO, DE_PARA_NATUREZA_PADRAO, INICIO_SISGP_PADRAO, chaveDoTitulo, codigoFornecedor, dataSisgp, ehDas, ehFornecedorGenerico,
  ehLayoutSisgp, filialDoEmitente, idSisgp, marcaJaProgramadoSisgp, planejarProgramacaoSisgp, planoDaPalavra, sugerirBanco, sugerirPlano, textoDoFornecedor,
  type ContextoSisgp, type LinhaSisgp,
} from '@/lib/sisgp';

const PLANOS = [
  'Energia', 'Aluguel Posteamento', 'Vale Transporte', 'DAS - Simples Nacional', 'Maquinas e Equipamentos', 'Material de Instalação',
  'Material Suporte Tecnico', 'Publicidade e Propaganda (Marketing)', 'Honorários', 'Retirada Leonardo Oliveira',
  'Retirada Otavio Socorro Alves Santa Rosa', 'Despesas com Sistemas', 'Água', 'Tarifas Bancárias', 'Aluguel - Maquinas e Equipamentos',
  'Salarios a Pagar', 'Material Rota / Backbone', 'Parcelamento Estadual', 'ICMS Normal', 'Outras Despesas Operacionais',
  'Transferencias bancarias entre filiais',
].map(nome => ({ nome, categoria: 'CATEGORIA' }));

const ctx = (movimentos: any[] = [], extra: Partial<ContextoSisgp> = {}): ContextoSisgp => ({
  inicio: INICIO_SISGP_PADRAO, contaPrincipal: CONTA_PRINCIPAL_PADRAO, deParaNatureza: DE_PARA_NATUREZA_PADRAO, planos: PLANOS,
  filiais: [{ empresa: 'RA', filial: 'Filial - Açailândia' }], contas: [], escolhas: {}, movimentos, ...extra,
});

const linha = (p: Partial<LinhaSisgp> & { numeroTitulo: string }): LinhaSisgp => {
  const descricao = p.descricao ?? '4288 - ENERGIA EQUATORIAL - Parcela 1/3';
  return {
    empresa: 'RA', linha: 2, status: 'PENDENTE', vencimento: '2026-12-10', valor: 500, natureza: '', descricao, codigoFornecedor: codigoFornecedor(descricao),
    emitente: 'Filial - Açailândia', dataLancamento: '2026-11-20', centroCusto: '', bancoOrigem: '', dataBaixa: '', ...p,
  };
};

/** Lançamento do app (campos no nível de cima, como o carregamento entrega). */
const mov = (id: string, item: string, planoContas: string, extra: Record<string, unknown> = {}) => ({
  id, updated_at: 'v1', empresaNome: 'RA', item, planoContas, competencia: '2026-10', dataVencimento: '2026-10-10', ...extra,
});

describe('leitura e chaves', () => {
  it('layout, id com empresa, código e nome do fornecedor, chave do título com NF', () => {
    expect(ehLayoutSisgp(['dataVencimento', 'natureza', 'fornecedor_historico', 'valorOriginal', 'valorBaixa', 'dataBaixa', 'numeroTitulo', 'OBS'])).toBe(true);
    expect(idSisgp('RA', '777')).toBe('sisgp-ra-777');
    expect(codigoFornecedor('4288 - EQUATORIAL MA - Parcela 1/3')).toBe('4288');
    expect(textoDoFornecedor('4288 - EQUATORIAL MA - Parcela 1/3')).toBe('EQUATORIAL MA');
    expect(chaveDoTitulo('4288 - EQUATORIAL - FATURA NF:123 - Parcela 1/3')).toBe('NF123');
    expect(chaveDoTitulo('4288 - EQUATORIAL - FATURA - Parcela 1/3')).toBe(chaveDoTitulo('4288 - EQUATORIAL - FATURA - Parcela 2/3'));
    expect(dataSisgp('10/12/2026')).toBe('2026-12-10');
  });

  it('fornecedor genérico (banco, Secretaria, INSS) não usa histórico', () => {
    expect(ehFornecedorGenerico('1 - BANCO BRADESCO - TARIFA')).toBe(true);
    expect(ehFornecedorGenerico('1 - SECRETARIA DA FAZENDA - GUIA')).toBe(true);
    expect(ehFornecedorGenerico('1 - CALAZANS ADVOCACIA - HONORARIOS')).toBe(false);
  });
});

describe('DAS (classificador): palavra isolada em contexto de imposto', () => {
  it('DAS só com termo de imposto: "DAS SIMPLES", "SIMPLES NACIONAL" ou "DOCUMENTO DE ARRECADACAO"; DAS isolado não', () => {
    expect(ehDas('DAS SIMPLES NACIONAL 10/2026')).toBe(true);
    expect(ehDas('IMPOSTO SIMPLES NACIONAL')).toBe(true);
    expect(ehDas('DOCUMENTO DE ARRECADACAO 10/2026')).toBe(true);
    expect(ehDas('PAGTO DAS MENSAL')).toBe(false);
    expect(ehDas('DAS')).toBe(false);
    expect(ehDas('MARIA DAS DORES DIAS DO VALE')).toBe(false);
    expect(ehDas('SIND DAS EMP DE TRANSP')).toBe(false);
    expect(planoDaPalavra('1234 - PASSE FACIL - SIND DAS EMP DE TRANSP', PLANOS)).toBeUndefined();
    expect(planoDaPalavra('1234 - MARIA DAS DORES DIAS DO VALE', PLANOS)).toBeUndefined();
    expect(planoDaPalavra('1234 - DAS SIMPLES NACIONAL', PLANOS)).toBe('DAS - Simples Nacional');
  });
});

describe('plano: ordem de regras', () => {
  it('PASSE FÁCIL: natureza Vale Transporte vale; a parcela anterior em DAS fica a conferir', () => {
    const l = linha({ numeroTitulo: '11', natureza: 'Vale Transporte', descricao: '1234 - PASSE FÁCIL - SIND DAS EMP DE TRANSP - Parcela 2/2' });
    const r = sugerirPlano(l, ctx([mov('sisgp-ra-1234-10', '1234 - PASSE FÁCIL - SIND DAS EMP DE TRANSP - Parcela 1/2', 'DAS - Simples Nacional')]));
    expect(r).toMatchObject({ plano: 'Vale Transporte', origem: 'natureza', conferir: true, historicoSugeria: 'DAS - Simples Nacional' });
  });

  it('EQUATORIAL MA: natureza Aluguel Posteamento vale; histórico de Energia fica a conferir', () => {
    const hist = ['FATURA 1', 'FATURA 2', 'FATURA 3'].map((f, i) => mov(`h${i}`, `4288 - EQUATORIAL MA - ${f}`, 'Energia'));
    const r = sugerirPlano(linha({ numeroTitulo: '12', natureza: 'Aluguel Posteamento', descricao: '4288 - EQUATORIAL MA - FATURA ATUAL' }), ctx(hist));
    expect(r).toMatchObject({ plano: 'Aluguel Posteamento', origem: 'natureza', conferir: true, historicoSugeria: 'Energia' });
  });

  it('CONNECTO WAY: natureza Maquinas e Equipamentos vale; histórico de Material de Instalação fica a conferir', () => {
    const hist = ['COMPRA 1', 'COMPRA 2', 'COMPRA 3'].map((f, i) => mov(`h${i}`, `5010 - CONNECTO WAY - ${f}`, 'Material de Instalação'));
    const r = sugerirPlano(linha({ numeroTitulo: '13', natureza: 'Maquinas e Equipamentos', descricao: '5010 - CONNECTO WAY - COMPRA ATUAL' }), ctx(hist));
    expect(r.plano).toBe('Maquinas e Equipamentos');
    expect(r.historicoSugeria).toBe('Material de Instalação');
  });

  it('TEC WI: natureza com acento casa o plano do catálogo, sem criar plano', () => {
    const planosAntes = PLANOS.map(p => p.nome);
    const r = sugerirPlano(linha({ numeroTitulo: '14', natureza: 'Material Suporte Técnico', descricao: '6200 - TEC WI - SUPORTE' }), ctx());
    expect(r).toMatchObject({ plano: 'Material Suporte Tecnico', origem: 'natureza', conferir: false });
    expect(PLANOS.map(p => p.nome)).toEqual(planosAntes);
  });

  it('TROPICAL WORK: natureza Permultas (sem PERMUTA na descrição) vira Publicidade e Propaganda, banco da conta principal', () => {
    const l = linha({ numeroTitulo: '15', natureza: 'Permultas', descricao: '5555 - TROPICAL WORK - ANUNCIO' });
    expect(sugerirPlano(l, ctx())).toMatchObject({ plano: 'Publicidade e Propaganda (Marketing)', origem: 'natureza', conferir: false });
    expect(sugerirBanco(l, ctx())).toEqual({ banco: 'AÇAILÂNDIA / 21754-9', origem: 'conta principal' });
  });

  it('Joao Barbosa Costa "Permuta aprovada": plano de permuta e banco Dinheiro', () => {
    const l = linha({ numeroTitulo: '16', natureza: '', descricao: '6001 - JOAO BARBOSA COSTA - Permuta aprovada ref. anúncio' });
    expect(sugerirPlano(l, ctx())).toMatchObject({ plano: 'Publicidade e Propaganda (Marketing)', origem: 'permuta' });
    expect(sugerirBanco(l, ctx())).toEqual({ banco: 'Dinheiro', origem: 'permuta (Dinheiro)' });
  });

  it('CALAZANS natureza Honorários: vale sem alerta', () => {
    expect(sugerirPlano(linha({ numeroTitulo: '17', natureza: 'Honorários', descricao: '4100 - CALAZANS ADVOCACIA - HONORARIOS' }), ctx()))
      .toMatchObject({ plano: 'Honorários', origem: 'natureza', conferir: false });
  });

  it('CALAZANS natureza Retirada Leonardo Oliveira: mantém o plano e alerta (fornecedor não é o sócio)', () => {
    const r = sugerirPlano(linha({ numeroTitulo: '18', natureza: 'Retirada Leonardo Oliveira', descricao: '4100 - CALAZANS ADVOCACIA - PRO LABORE' }), ctx());
    expect(r.plano).toBe('Retirada Leonardo Oliveira');
    expect(r.conferir).toBe(true);
    expect(r.motivo).toContain('retirada para fornecedor que não é o sócio');
  });

  it('SMART OLT sem natureza: palavra da descrição, a conferir', () => {
    expect(sugerirPlano(linha({ numeroTitulo: '19', natureza: '', descricao: '8000 - SMART OLT - MENSALIDADE' }), ctx()))
      .toMatchObject({ plano: 'Despesas com Sistemas', origem: 'palavra da descrição', conferir: true });
  });

  it('RETIRADA OTAVIO sem natureza: plano "Retirada <nome>" do catálogo, pelo primeiro nome', () => {
    const r = sugerirPlano(linha({ numeroTitulo: '20', natureza: '', descricao: '9000 - OTAVIO SOCORRO - RETIRADA OTAVIO' }), ctx());
    expect(r.plano).toBe('Retirada Otavio Socorro Alves Santa Rosa');
    expect(r.origem).toBe('palavra da descrição');
  });

  it('FIBER PALMAS sem natureza e sem histórico: último recurso, baixa, nunca sem plano', () => {
    const r = sugerirPlano(linha({ numeroTitulo: '21', natureza: '', descricao: '7000 - FIBER PALMAS - SERVICOS NF:100 - Parcela 1/2' }), ctx());
    expect(r).toMatchObject({ plano: 'Outras Despesas Operacionais', origem: 'último recurso', confianca: 'baixa', conferir: true });
  });

  it('sem natureza: a parcela anterior do mesmo título define o plano (a conferir)', () => {
    const l = linha({ numeroTitulo: '22', natureza: '', descricao: '7000 - FIBER PALMAS - SERVICOS NF:300 - Parcela 2/2' });
    const r = sugerirPlano(l, ctx([mov('x1', '7000 - FIBER PALMAS - SERVICOS NF:300 - Parcela 1/2', 'Energia')]));
    expect(r).toMatchObject({ plano: 'Energia', origem: 'parcela anterior', conferir: true, evidencia: '1 de 1 parcelas anteriores' });
  });
});

describe('banco sugerido', () => {
  it('FICHA DO SÓCIO na descrição vai para Ficha Sócio; sócio como fornecedor também', () => {
    expect(sugerirBanco(linha({ numeroTitulo: '30', descricao: '3000 - FULANO - FICHA DO SÓCIO' }), ctx()).banco).toBe('Ficha Sócio');
    expect(sugerirBanco(linha({ numeroTitulo: '31', descricao: '3001 - LEONARDO OLIVEIRA - PAGAMENTO' }), ctx())).toEqual({ banco: 'Ficha Sócio', origem: 'fornecedor sócio' });
  });

  it('histórico de pagamentos da mesma empresa: ≥2 e ≥80% no mesmo banco', () => {
    const pagos = [1, 2].map(i => mov(`p${i}`, '4288 - ENERGIA - X', 'Energia', { dataPagamento: '2026-10-05', banco: 'NOVO REP. / 37212-9' }));
    expect(sugerirBanco(linha({ numeroTitulo: '32', descricao: '4288 - ENERGIA - Y' }), ctx(pagos))).toEqual({ banco: 'NOVO REP. / 37212-9', origem: 'histórico de pagamentos' });
  });
});

describe('filial e prévia', () => {
  it('emitente "Filial - X" casa com o cadastro da mesma empresa', () => {
    expect(filialDoEmitente(linha({ numeroTitulo: '40', emitente: 'Filial - Açailândia' }), ctx())).toBe('Filial - Açailândia');
    expect(filialDoEmitente(linha({ numeroTitulo: '41', emitente: 'Filial - Outra' }), ctx())).toBeUndefined();
  });

  it('PAGO é ignorado; CANCELADO sem lançamento em aberto não cria nada; antes da data inicial só conta', () => {
    const p = planejarProgramacaoSisgp([
      linha({ numeroTitulo: '50', status: 'PAGO' }),
      linha({ numeroTitulo: '51', status: 'CANCELADO' }),
      linha({ numeroTitulo: '52', vencimento: '2026-11-20' }),
      linha({ numeroTitulo: '53', natureza: 'Energia', descricao: '4288 - ENERGIA - Parcela 1/3' }),
    ], ctx());
    expect(p.ignoradas).toEqual({ pagas: 1, canceladas: 1, outras: 0 });
    expect(p.antesDoInicio).toEqual({ qtd: 1, valor: 500 });
    expect(p.criar.map(i => i.id)).toEqual(['sisgp-ra-53']);
    expect(p.porEmpresa.RA).toMatchObject({ titulos: 1, criar: 1, antesDoInicio: 1 });
  });

  it('a data inicial digitada vale: título de 1º/12 com início 05/12 é antes do início', () => {
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '54', vencimento: '2026-12-01', natureza: 'Energia' })], ctx([], { inicio: '2026-12-05' }));
    expect(p.antesDoInicio.qtd).toBe(1);
    expect(p.criar).toHaveLength(0);
  });

  it('sem evidência: plano de último recurso, a conferir (nunca sem plano)', () => {
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '60', natureza: '', descricao: '7000 - FIBER PALMAS - SERVICOS' })], ctx());
    expect(p.criar[0]).toMatchObject({ plano: 'Outras Despesas Operacionais', planoConferir: true, confianca: 'baixa' });
    expect(p.criar[0]!.plano).not.toBe('');
  });

  it('reimportação: lançamento antigo "sisgp-<título>" não duplica; em aberto e sem tratamento do analista → atualiza', () => {
    const antigo = mov('sisgp-61', '4288 - ENERGIA - Parcela 1/3', 'Energia', { valor: 500, dataVencimento: '2026-12-10', banco: 'AÇAILÂNDIA / 21754-9', alteradoPor: 'SISGP', updated_at: 'v9', status: 'pendente' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '61', natureza: 'Energia', valor: 650 })], ctx([antigo]));
    expect(p.criar).toHaveLength(0);
    expect(p.atualizar).toHaveLength(1);
    expect(p.atualizar[0]).toMatchObject({ id: 'sisgp-61', versao: 'v9' });
    expect(p.atualizar[0]!.item.valor).toBe(650);
  });

  it('reimportação: lançamento tratado pelo analista nunca é sobrescrito; valor mudou vira pendência', () => {
    const tratado = mov('sisgp-ra-62', '4288 - ENERGIA - Parcela 1/3', 'Energia', { valor: 500, dataVencimento: '2026-12-10', alteradoPor: 'Ana', updated_at: 'v2', status: 'pendente' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '62', natureza: 'Energia', valor: 650 })], ctx([tratado]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.criar).toHaveLength(0);
    expect(p.pendencias[0]!.motivo).toContain('mudou no SISGP — conferir');
  });

  it('reimportação: CANCELADO no SISGP cancela o lançamento em aberto (não apaga)', () => {
    const aberto = mov('sisgp-ra-63', '4288 - ENERGIA - Parcela 1/3', 'Energia', { valor: 500, updated_at: 'v3', status: 'pendente', alteradoPor: 'SISGP' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '63', status: 'CANCELADO' })], ctx([aberto]));
    expect(p.cancelar).toEqual([expect.objectContaining({ id: 'sisgp-ra-63', versao: 'v3', motivo: 'cancelado no SISGP' })]);
  });

  it('já pago no app: não muda; PAGO no SISGP com lançamento em aberto aparece para lançar o pagamento', () => {
    const pago = mov('sisgp-ra-64', '4288 - ENERGIA - Parcela 1/3', 'Energia', { valor: 500, dataPagamento: '2026-12-05', status: 'pendente' });
    expect(planejarProgramacaoSisgp([linha({ numeroTitulo: '64', natureza: 'Energia' })], ctx([pago])).criar).toHaveLength(0);
    const aberto = mov('sisgp-ra-65', '4288 - ENERGIA - Parcela 1/3', 'Energia', { valor: 500, status: 'pendente' });
    expect(planejarProgramacaoSisgp([linha({ numeroTitulo: '65', status: 'PAGO' })], ctx([aberto])).pagoNoSisgpEmAbertoNoApp).toHaveLength(1);
  });

  it('marca "já programado" da planilha da RA: mesmo código, valor e vencimento até 5 dias', () => {
    const r = marcaJaProgramadoSisgp(
      [{ empresa: 'RA', vencimento: '2026-12-10', valor: 500, item: '4288 - ENERGIA - X' }, { empresa: 'RA', vencimento: '2026-11-01', valor: 500, item: '4288 - ENERGIA - X' }],
      [{ empresa: 'RA', vencimento: '2026-12-12', valor: 500, codigoFornecedor: '4288' }],
    );
    expect(r).toEqual([true, false]);
  });
});
