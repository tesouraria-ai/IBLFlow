import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { chaveDocumentoNoArquivo, dctoDiferente, documentoDoBanco, documentosRepetidos, extratoJaConciliado, paresSugeridos, paresNaImportacao, parNaImportacaoComTipo, rotuloDoParImportacao, tipoDeOperacao, type MovimentoExtrato } from '@/lib/conciliacao-extrato';

// Dados sintéticos (conta, nomes e ids inventados); valores reproduzem o formato do caso relatado.
const CONTA = 'CONTA TESTE / 99999-9';
let n = 0;
const base = (x: Partial<MovimentoExtrato>): MovimentoExtrato => ({
  id: `t${++n}`, banco: CONTA, empresaNome: 'EMPRESA TESTE', filial: 'Filial - Teste', planoContas: '', classificacao: 'DESPESAS FINANCEIRAS', item: '',
  formaPagamento: '', valor: 0, dataPagamento: '2026-11-10', dataVencimento: '2026-11-10', dataLancamento: '2026-11-10', competencia: '2026-11',
  status: 'pendente', origem: 'manual', centroCusto: '', ...x,
} as MovimentoExtrato);
/** Linha nova do extrato (coluna Dcto. opcional). */
const nova = (item: string, valor: number, dcto?: string, x: Partial<MovimentoExtrato> = {}) =>
  base({ origem: 'extrato', item, valor, formaPagamento: 'SAÍDA', ...(dcto ? { documentoBanco: { documento: dcto } } : {}), ...x });
/** Item do extrato conciliado em grupo: valor 0, valor original guardado. */
const conciliadoEmGrupo = (item: string, valorOriginal: number) => base({
  origem: 'extrato', item, valor: 0, valorOriginal, formaPagamento: 'SAÍDA', status: 'conciliado', conciliadoCom: 'CONC-1', vinculadoA: 'm1',
  conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-11T14:06:00Z',
} as any);

describe('importação: valor atual, documento repetido e tipo de operação', () => {
  it('extrato conciliado em grupo (valor 0, valorOriginal 7.935,66): não forma par exato/conferir, mas a linha nova é reconhecida como já conciliada', () => {
    const grupo = conciliadoEmGrupo('PGTO QRCODE DINAMICO PIX 4312 DIVERSOS - SAÍDA', 7935.66);
    const pix = nova('PGTO QRCODE DINAMICO PIX 4312 DIVERSOS QRCODE DINAMICO PIX - SAÍDA', 7935.66, '4312');
    // valorOriginal nunca forma par exato/conferir
    expect(parNaImportacaoComTipo(pix, [grupo])).toBeUndefined();
    // só identifica a linha já conciliada
    expect(extratoJaConciliado(pix, [grupo])?.id).toBe(grupo.id);
    expect(paresNaImportacao([pix], [grupo]).get(pix.id)).toMatchObject({ par: { id: grupo.id }, tipo: 'conciliado' });
    expect(rotuloDoParImportacao(grupo, 'conciliado').texto).toBe('Já conciliado por Analista Teste em 11/11/2026 11:06');
    // outro dia, outra conta, outro sentido ou outro tipo de operação: não é a mesma linha
    expect(extratoJaConciliado({ ...pix, dataPagamento: '2026-11-11' }, [grupo])).toBeUndefined();
    expect(extratoJaConciliado({ ...pix, banco: 'OUTRA / 11111-1' }, [grupo])).toBeUndefined();
    expect(extratoJaConciliado({ ...pix, formaPagamento: 'ENTRADA' }, [grupo])).toBeUndefined();
    expect(extratoJaConciliado(nova('TARIFA BANCARIA - SAÍDA', 7935.66), [grupo])).toBeUndefined();
    // conciliado em grupo e ainda com valor (não é vínculo): não entra nesta regra
    expect(extratoJaConciliado(pix, [{ ...grupo, valor: 7935.66 }])).toBeUndefined();
    // e uma linha nova de valor 0 nunca casa com outra de valor 0
    expect(parNaImportacaoComTipo(nova('PGTO QRCODE DINAMICO PIX', 0, '4312'), [grupo])).toBeUndefined();
    expect(extratoJaConciliado(nova('PGTO QRCODE DINAMICO PIX', 0, '4312'), [grupo])).toBeUndefined();
  });

  it('extrato novo de 7.935,66 sem conciliação prévia continua "Novo"', () => {
    const pix = nova('PGTO QRCODE DINAMICO PIX 4312 DIVERSOS - SAÍDA', 7935.66, '4312');
    const outros = [base({ item: 'FORNECEDOR A', valor: 5460 }), base({ item: 'FORNECEDOR B', valor: 2475.66 }),
      base({ origem: 'extrato', item: 'PGTO QRCODE DINAMICO PIX 4312 - SAÍDA', valor: 0, formaPagamento: 'SAÍDA', status: 'pendente', valorOriginal: 7935.66 } as any)];
    expect(paresNaImportacao([pix], outros).size).toBe(0);
  });

  it('tarifa de 1,80 com o mesmo Dcto. e o mesmo tipo de operação continua par exato', () => {
    const antes = base({ origem: 'extrato', item: 'TARIFA BANCARIA 9 LIQUIDACAO QRCODE PIX - Tarifas Bancárias', valor: 1.8, formaPagamento: 'SAÍDA', documentoBanco: { documento: '9' }, status: 'conciliado' });
    const tarifa = nova('TARIFA BANCARIA 9 LIQUIDACAO QRCODE PIX - Tarifas Bancárias', 1.8, '9');
    expect(paresNaImportacao([tarifa], [antes]).get(tarifa.id)).toMatchObject({ par: { id: antes.id }, tipo: 'exato' });
  });

  it('transferência de 6.000 sem documento na planilha continua "Conferir"', () => {
    const planilha = base({ item: 'TRANSFERENCIA ENTRE CONTAS', valor: 6000, classificacao: 'DESPESAS ADMINISTRATIVAS' });
    const transf = nova('TRANSF CC PARA CC 1947054 FULANO DE TAL - SAÍDA', 6000, '1947054');
    expect(paresNaImportacao([transf], [planilha]).get(transf.id)).toMatchObject({ par: { id: planilha.id }, tipo: 'conferir' });
  });

  it('dois PIX com o mesmo Dcto. 4312, mesmo dia e valor: não viram par exato entre si nem com o que já existe', () => {
    const a = nova('PGTO QRCODE DINAMICO PIX 4312 DIVERSOS - SAÍDA', 50, '4312');
    const b = nova('PGTO QRCODE DINAMICO PIX 4312 DIVERSOS - SAÍDA', 50, '4312');
    expect(documentosRepetidos([a, b])).toEqual(new Set([chaveDocumentoNoArquivo(a)]));
    // só linhas do arquivo: nenhum par (nunca casam entre si)
    expect(paresNaImportacao([a, b], []).size).toBe(0);
    // com um extrato já gravado de mesmo Dcto., valor e tipo: o Dcto. repetido não basta — um "conferir", o outro é novo
    const antes = base({ origem: 'extrato', item: 'PGTO QRCODE DINAMICO PIX 4312 DIVERSOS - SAÍDA', valor: 50, formaPagamento: 'SAÍDA', documentoBanco: { documento: '4312' } });
    const pares = paresNaImportacao([a, b], [antes]);
    expect([...pares.values()].map(p => p.tipo)).toEqual(['conferir']);
    // sozinho no arquivo, o mesmo par seria exato
    expect(paresNaImportacao([a], [antes]).get(a.id)?.tipo).toBe('exato');
  });

  it('mesmo Dcto., valor e dia, mas outro tipo de operação (PIX × TARIFA): "Conferir", não exato', () => {
    const antes = base({ origem: 'extrato', item: 'TARIFA BANCARIA 4312 - Tarifas', valor: 20, formaPagamento: 'SAÍDA', documentoBanco: { documento: '4312' } });
    const pix = nova('PGTO QRCODE DINAMICO PIX 4312 - SAÍDA', 20, '4312');
    expect(parNaImportacaoComTipo(pix, [antes])?.tipo).toBe('conferir');
  });

  it('tipo de operação pelo início do histórico', () => {
    expect(tipoDeOperacao('PGTO QRCODE DINAMICO PIX 4312')).toBe('PAGTO QRCODE');
    expect(tipoDeOperacao('PAGTO ELETRON COBRANCA 4100')).toBe('PAGTO ELETRON');
    expect(tipoDeOperacao('TRANSFERENCIAS PIX 4312')).toBe('TRANSF');
    expect(tipoDeOperacao('TRANSF CC PARA CC 1947054')).toBe('TRANSF');
    expect(tipoDeOperacao('PIX QR CODE DINAMICO 1718544')).toBe('PIX');
    expect(tipoDeOperacao('tarifa bancária 9')).toBe('TARIFA');
  });
});

describe('item 1 · HONORÁRIOS 976 (724,89): "Conferir" só com candidato de mesmo valor', () => {
  // L953 da planilha: hoje vale 724,09; o valor anterior (724,89) ficou em valorOriginal após uma conciliação
  const l953 = (x: Partial<MovimentoExtrato> = {}) => base({ id: 'PLAN-teste-L953', item: 'HONORARIOS CONTABEIS', valor: 724.09, valorOriginal: 724.89, classificacao: 'DESPESAS ADMINISTRATIVAS', ...x } as any);
  const h976 = () => nova('PAGTO ELETRON COBRANCA 976 HONORARIOS - SAÍDA', 724.89, '976');
  it('724,09 (com valorOriginal 724,89) não é candidato: a linha de 724,89 fica sem par ("Novo")', () => {
    expect(paresNaImportacao([h976()], [l953()]).size).toBe(0);
    expect(paresNaImportacao([h976()], [l953({ status: 'conciliado', conciliadoCom: 'CONC-9' })]).size).toBe(0);
    expect(paresNaImportacao([h976()], [l953({ valorOriginal: undefined })]).size).toBe(0);
  });
  it('com um lançamento de 724,89 na mesma conta, sentido e dia (sem documento): "Conferir"', () => {
    const p = base({ id: 'PLAN-x', item: 'HONORARIOS', valor: 724.89, classificacao: 'DESPESAS ADMINISTRATIVAS' });
    const linha = h976();
    expect(paresNaImportacao([linha], [p]).get(linha.id)).toMatchObject({ par: { id: 'PLAN-x' }, tipo: 'conferir' });
    // outro dia, outra conta ou outro sentido: sem par
    expect(paresNaImportacao([h976()], [{ ...p, dataPagamento: '2026-11-11' }]).size).toBe(0);
    expect(paresNaImportacao([h976()], [{ ...p, banco: 'OUTRA / 11111-1' }]).size).toBe(0);
    expect(paresNaImportacao([h976()], [{ ...p, classificacao: 'RECEITAS' }]).size).toBe(0);
  });
});

describe('Dcto.: só distingue linhas do extrato na importação; na Conciliação não conta', () => {
  // Pares do caso relatado, com nomes sintéticos: mesmo valor, conta e dia; documentos diferentes.
  const PARES: [string, number, string, string][] = [
    ['PIX RECEBIDO REM: CLIENTE H', 99.9, '941543', '942321'],
    ['PIX RECEBIDO REM: CLIENTE M', 99.9, '1509235', '1509437'],
    ['PIX RECEBIDO REM: CLIENTE E', 49.95, '1111471', '1842495'],
  ];
  const entrada = (item: string, valor: number, dcto: string, x: Partial<MovimentoExtrato> = {}) =>
    nova(`${item} - Pix`, valor, dcto, { formaPagamento: 'ENTRADA', classificacao: 'RECEITAS', ...x });

  it.each(PARES)('%s %s: as duas linhas no mesmo arquivo ficam "Novo"', (item, valor, a, b) => {
    expect(paresNaImportacao([entrada(item, valor, a), entrada(item, valor, b)], []).size).toBe(0);
  });
  it.each(PARES)('%s %s: já importada com o documento %s; a de documento %s fica "Novo"', (item, valor, a, b) => {
    const antes = entrada(item, valor, a);
    expect(documentoDoBanco(antes)).toBe(a.replace(/^0+/, ''));
    expect(paresNaImportacao([entrada(item, valor, b)], [antes]).size).toBe(0);
    // controle: o mesmo documento é "Já existe"
    const mesma = entrada(item, valor, a);
    expect(paresNaImportacao([mesma], [antes]).get(mesma.id)?.tipo).toBe('exato');
  });
  it.each(PARES)('%s %s: já conciliada (valor 0) com o documento %s; a de documento %s fica "Novo", não "Já conciliado"', (item, valor, a, b) => {
    const conciliada = entrada(item, 0, a, { valorOriginal: valor, status: 'conciliado', conciliadoCom: 'CONC-2', vinculadoA: 'x' } as any);
    expect(paresNaImportacao([entrada(item, valor, b)], [conciliada]).size).toBe(0);
  });
  it.each(PARES)('%s %s: na Conciliação, extrato %s e lançamento com documento %s continuam sugeridos como par (Dcto. não conta)', (item, valor, a, b) => {
    const extrato = entrada(item, valor, b);
    const interno = base({ item: 'RECEBIMENTO CLIENTE', valor, classificacao: 'RECEITAS', documentoBanco: { documento: a } });
    expect(paresSugeridos([extrato, interno])).toHaveLength(1);
    expect(paresSugeridos([extrato, { ...interno, documentoBanco: { documento: b } }])).toHaveLength(1);
  });
  it.each(PARES)('%s %s: Dcto. digitado na planilha (%s) diferente do extrato (%s): casa ("Conferir") com aviso, sem bloqueio', (item, valor, a, b) => {
    const planilha = base({ item: 'RECEBIMENTO CLIENTE', valor, classificacao: 'RECEITAS', documentoBanco: { documento: a } });
    const linha = entrada(item, valor, b);
    expect(documentoDoBanco(planilha)).toBe('');
    expect(paresNaImportacao([linha], [planilha]).get(linha.id)).toMatchObject({ par: { id: planilha.id }, tipo: 'conferir' });
    expect(dctoDiferente(linha, planilha)).toBe(true);
    // mesmo Dcto. digitado: continua "Conferir" (o digitado não vira "Já existe"), sem aviso
    expect(paresNaImportacao([linha], [{ ...planilha, documentoBanco: { documento: b } }]).get(linha.id)?.tipo).toBe('conferir');
    expect(dctoDiferente(linha, { ...planilha, documentoBanco: { documento: b } })).toBe(false);
  });
});

describe('rótulo do par', () => {
  it('"Já existe no app" para lançamento manual ou pendente; "Já conciliado por <nome> em <data/hora>" para extrato conciliado', () => {
    const manual = base({ id: 'man-1', item: 'TARIFA', valor: 1.8, status: 'pendente', origem: 'manual' });
    expect(rotuloDoParImportacao(manual, 'exato').texto).toBe('Já existe no app');
    const pendente = base({ id: 'ext-1', origem: 'extrato', item: 'TARIFA', valor: 1.8, status: 'pendente' });
    expect(rotuloDoParImportacao(pendente, 'exato').texto).toBe('Já existe no app');
    const conc = base({ id: 'ext-2', origem: 'extrato', item: 'TARIFA BANCARIA 9', valor: 1.8, status: 'conciliado', conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-11T14:06:00Z' });
    const r = rotuloDoParImportacao(conc, 'exato');
    expect(r.texto).toBe('Já conciliado por Analista Teste em 11/11/2026 11:06');
    expect(r.tooltip.split('\n')).toEqual(['Lançamento ext-2', 'TARIFA BANCARIA 9', 'Data: 10/11/2026', 'Valor: 1,80', 'Origem: extrato', 'Status: conciliado', 'Conciliado por: Analista Teste em 11/11/2026 11:06']);
    expect(rotuloDoParImportacao(conc, 'conferir').texto).toBe('Conferir');
  });
});

// ---------------- Tela: o caso relatado, com dados sintéticos ----------------
const CSV = [
  'Extrato de: Agência: 1234 | Conta: 99999-9',
  'Data da operação: 11/11/2026',
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  '10/11/2026;PGTO QRCODE DINAMICO PIX 4312 DIVERSOS QRCODE DINAMICO PIX;4312;;7.935,66;',
  '10/11/2026;TRANSFERENCIAS PIX 4312 DVS TRANSFERENCIAS PIX;4312;;1.949,95;',
  '10/11/2026;TARIFA BANCARIA 9 LIQUIDACAO QRCODE PIX;9;;1,80;',
  '10/11/2026;TRANSF CC PARA CC 1947054 FULANO DE TAL;1947054;;6.000,00;',
  '10/11/2026;PAGTO ELETRON COBRANCA 976 HONORARIOS;976;;724,89;',
  '10/11/2026;PAGTO ELETRON COBRANCA 977 SISTEMAS;977;;350,00;',
  '10/11/2026;TARIFA PACOTE SERVICOS;555;;45,50;',
  '10/11/2026;PAGTO ELETRON COBRANCA 4100 FORNECEDOR NOVO;4100;;300,00;',
].join('\n');

const sb = vi.hoisted(() => ({ existentes: [] as any[], consultas: 0, criados: [] as any[], avisos: [] as string[], csv: '' }));
vi.mock('@/lib/extrato-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async () => sb.csv || CSV }));
vi.mock('@/lib/classificador', async (orig) => ({
  ...(await orig<typeof import('@/lib/classificador')>()),
  classificarMovimento: (h: string) => /SEM CLASSE/.test(h) ? { classificacao: '', planoContas: '', centroCusto: '' } : { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', centroCusto: '' },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => { const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q, ilike: () => q,
    limit: async () => { sb.consultas++; return { data: sb.existentes.map(d => ({ id: d.id, dados: d })), error: null }; }, gt: () => q }; return q; } },
}));
vi.mock('@/lib/auditoria', () => ({ registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: (m: string) => { sb.avisos.push(m); } } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos, ordenarParaClassificar } from '@/components/pages/importar-extratos';

/** Conta 99999-9 não está no mapa da importação: "Não identificada"; escolhe a conta cadastrada (id 1) para continuar. */
const escolherConta = () => { const sel = screen.queryByLabelText('Conta do extrato'); if (sel) fireEvent.change(sel, { target: { value: '1' } }); };

const linhaDe = (texto: string) => [...document.querySelectorAll('tr[data-apos-corte]')].find(tr => tr.textContent!.includes(texto)) as HTMLElement;
const rotulo = (texto: string) => linhaDe(texto).querySelector('[data-par-tipo]')?.textContent ?? within(linhaDe(texto)).getByText('Novo').textContent;
const caixa = (texto: string) => linhaDe(texto).querySelector('input[type="checkbox"]') as HTMLInputElement;
const estado = (texto: string) => ({ rotulo: rotulo(texto), habilitada: !caixa(texto).disabled, marcada: caixa(texto).checked });
const botaoEnviar = () => screen.getByRole('button', { name: /^Enviar \d+ para Validação$/ }) as HTMLButtonElement;
const JA_CONCILIADO = 'Já conciliado por Analista Teste em 11/11/2026 11:06';

async function abrir() {
  const r = render(<ImportarExtratos />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'extrato.csv')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
  await screen.findByRole('button', { name: 'Classificar' }); escolherConta(); fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
  await screen.findAllByText('Conferir');
}

describe('Importar Extratos · "Conferir" é só aviso; "Já existe"/"Já conciliado" bloqueiam (sintético)', () => {
  beforeEach(() => {
    cleanup(); sb.consultas = 0; sb.criados = []; sb.avisos = []; sb.csv = '';
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA TESTE' }] as any, planoDespesas: [], planoReceitas: [],
      gravarExtrato: async (m: any[]) => { sb.criados.push(...m); return { gravados: m, duplicadas: [] }; }, addAtividade: () => {} } as any);
    sb.existentes = [
      // PIX conciliados em grupo (valor 0, valor original guardado)
      { ...conciliadoEmGrupo('PGTO QRCODE DINAMICO PIX 4312 DIVERSOS - SAÍDA', 7935.66), id: 'grp-1' },
      { ...conciliadoEmGrupo('TRANSFERENCIAS PIX 4312 DVS - SAÍDA', 1949.95), id: 'grp-2' },
      // tarifa já conciliada (mantém o valor)
      base({ id: 'tar-1', origem: 'extrato', item: 'TARIFA BANCARIA 9 LIQUIDACAO QRCODE PIX - Tarifas Bancárias', valor: 1.8, formaPagamento: 'SAÍDA',
        documentoBanco: { documento: '9' }, status: 'conciliado', conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-11T14:06:00Z' }),
      // planilha sem documento: "Conferir"
      base({ id: 'PLAN-teste-L1', item: 'TRANSFERENCIA FULANO', valor: 6000, classificacao: 'DESPESAS ADMINISTRATIVAS' }),
      // L953: 724,09 (valor anterior 724,89 em valorOriginal) — não é candidato para a linha de 724,89
      base({ id: 'PLAN-teste-L953', item: 'HONORARIOS CONTABEIS', valor: 724.09, valorOriginal: 724.89, classificacao: 'DESPESAS ADMINISTRATIVAS' } as any),
      base({ id: 'PLAN-teste-L3', item: '977 SISTEMAS', valor: 350, classificacao: 'DESPESAS ADMINISTRATIVAS' }),
      // extrato importado antes, pendente, mesmo Dcto. e tipo: "Já existe no app"
      base({ id: 'ext-pend', origem: 'extrato', item: 'TARIFA PACOTE SERVICOS - Tarifas Bancárias', valor: 45.5, formaPagamento: 'SAÍDA', documentoBanco: { documento: '555' } }),
    ];
  });

  it('rótulos e caixas: Conferir habilitada e desmarcada; Já conciliado e Já existe bloqueados; Novo marcado', async () => {
    await abrir();
    expect(estado('PGTO QRCODE')).toEqual({ rotulo: JA_CONCILIADO, habilitada: false, marcada: false });
    expect(estado('TRANSFERENCIAS PIX')).toEqual({ rotulo: JA_CONCILIADO, habilitada: false, marcada: false });
    expect(estado('TARIFA BANCARIA')).toEqual({ rotulo: JA_CONCILIADO, habilitada: false, marcada: false });
    expect(estado('TARIFA PACOTE')).toEqual({ rotulo: 'Já existe no app', habilitada: false, marcada: false });
    expect(estado('TRANSF CC PARA CC')).toEqual({ rotulo: 'Conferir', habilitada: true, marcada: false });
    expect(estado('976 HONORARIOS')).toEqual({ rotulo: 'Novo', habilitada: true, marcada: true }); // item 1
    expect(estado('977 SISTEMAS')).toEqual({ rotulo: 'Conferir', habilitada: true, marcada: false });
    expect(estado('FORNECEDOR NOVO')).toEqual({ rotulo: 'Novo', habilitada: true, marcada: true });
    // o aviso continua visível: tooltip com a linha da planilha
    expect(linhaDe('977 SISTEMAS').querySelector('td[title]:has([data-par-tipo])')!.getAttribute('title')).toContain('Lançamento PLAN-teste-L3');
    expect(linhaDe('PGTO QRCODE').querySelector('td[title]:has([data-par-tipo])')!.getAttribute('title')).toContain('Valor: 0,00 (original 7.935,66)');
    // "Enviar N" conta só as marcadas e habilitadas: os dois "Novo"
    expect(botaoEnviar().textContent).toBe('Enviar 2 para Validação');
    expect(document.querySelectorAll('[data-aviso-conferir]')).toHaveLength(0);
    expect(sb.consultas).toBe(1);
  });

  it('marcar uma linha "Conferir" mostra o aviso e a inclui no envio; as bloqueadas nunca entram', async () => {
    await abrir();
    fireEvent.click(caixa('977 SISTEMAS'));
    // item 2: aviso no momento da marcação (toast e na linha), sem bloquear
    const AVISO = 'Será criado um extrato novo. Depois, concilie com o lançamento PLAN-teste-L3 na tela Conciliação.';
    expect(sb.avisos).toEqual([AVISO]);
    expect(linhaDe('977 SISTEMAS').querySelector('[data-aviso-conferir]')!.textContent).toBe(AVISO);
    expect(estado('977 SISTEMAS')).toEqual({ rotulo: 'Conferir', habilitada: true, marcada: true });
    fireEvent.click(caixa('TRANSF CC PARA CC'));
    expect(sb.avisos).toHaveLength(2);
    expect(botaoEnviar().textContent).toBe('Enviar 4 para Validação');
    // desmarcar tira o aviso da linha e a linha do envio
    fireEvent.click(caixa('977 SISTEMAS'));
    expect(linhaDe('977 SISTEMAS').querySelector('[data-aviso-conferir]')).toBeNull();
    expect(botaoEnviar().textContent).toBe('Enviar 3 para Validação');
    fireEvent.click(caixa('977 SISTEMAS'));
    // bloqueada: clicar não muda nada
    fireEvent.click(caixa('TARIFA PACOTE'));
    expect(caixa('TARIFA PACOTE').checked).toBe(false);
    fireEvent.click(botaoEnviar());
    await waitFor(() => expect(sb.criados.length).toBeGreaterThan(0));
    const criados = sb.criados.map(m => String(m.item).split(' - ')[0]).sort();
    expect(criados).toEqual(['PAGTO ELETRON COBRANCA 4100 FORNECEDOR NOVO', 'PAGTO ELETRON COBRANCA 976 HONORARIOS', 'PAGTO ELETRON COBRANCA 977 SISTEMAS', 'TRANSF CC PARA CC 1947054 FULANO DE TAL']);
    // item 3: o número do documento do extrato vai gravado na linha criada
    expect(sb.criados.find(m => String(m.item).includes('976 HONORARIOS'))!.documentoBanco).toMatchObject({ documento: '976' });
  });
});

describe('Importar Extratos · aviso de Dcto. diferente (sem bloqueio)', () => {
  beforeEach(() => {
    cleanup(); sb.consultas = 0; sb.criados = []; sb.avisos = [];
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA TESTE' }] as any, planoDespesas: [], planoReceitas: [],
      gravarExtrato: async (m: any[]) => { sb.criados.push(...m); return { gravados: m, duplicadas: [] }; }, addAtividade: () => {} } as any);
    sb.csv = ['Extrato de: Agência: 1234 | Conta: 99999-9', 'Data da operação: 11/11/2026', 'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
      '10/11/2026;PIX RECEBIDO REM: CLIENTE H;941543;99,90;;', '10/11/2026;PIX RECEBIDO REM: CLIENTE H;942321;99,90;;',
      '10/11/2026;PIX RECEBIDO REM: CLIENTE M;1509235;99,90;;', '10/11/2026;PIX RECEBIDO REM: CLIENTE M;1509437;99,90;;',
      '10/11/2026;PIX RECEBIDO REM: CLIENTE E;1111471;49,95;;', '10/11/2026;PIX RECEBIDO REM: CLIENTE E;1842495;49,95;;',
      '10/11/2026;PAGTO ELETRON COBRANCA 3001 FORNECEDOR X;3001;;80,00;'].join('\n');
    sb.existentes = [
      // extrato já importado de CLIENTE E com outro Dcto.: não é par pelo Dcto., mas a chave (conta, dia, valor e
      // histórico) é a mesma → uma das duas linhas de CLIENTE E é "Possível duplicidade" (n-ésima ocorrência)
      base({ id: 'ext-e', origem: 'extrato', item: 'PIX RECEBIDO REM: CLIENTE E - Pix', valor: 49.95, formaPagamento: 'ENTRADA', classificacao: 'RECEITAS', documentoBanco: { documento: '999999' } }),
      // planilha com Dcto. digitado diferente: "Conferir" com aviso
      base({ id: 'PLAN-dcto', item: 'FORNECEDOR X', valor: 80, classificacao: 'DESPESAS ADMINISTRATIVAS', documentoBanco: { documento: '7777' } }),
    ];
  });

  it('pares com Dcto. diferente ficam "Novo" e marcados (salvo a possível duplicidade com outro lote); Dcto. diferente do existente que casou mostra o aviso, sem bloquear', async () => {
    await abrir();
    const linhas = [...document.querySelectorAll('tr[data-apos-corte]')].filter(tr => /CLIENTE [HME]/.test(tr.textContent!));
    expect(linhas).toHaveLength(6);
    const dup = linhas.filter(tr => tr.querySelector('[data-par-tipo="duplicidade"]'));
    expect(dup.map(tr => /CLIENTE E/.test(tr.textContent!))).toEqual([true]);
    expect((dup[0]!.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
    expect(dup[0]!.querySelector('[data-lote-origem]')!.textContent).toBe('Lote de origem: lote sem identificação');
    // aviso: a conta já tem outro lote no período do arquivo, com as linhas repetidas
    expect(document.querySelector('[data-lote-sobreposto]')!.textContent).toContain('Linhas deste arquivo repetidas nele: 1.');
    for (const tr of linhas.filter(tr => !dup.includes(tr))) {
      expect(tr.querySelector('[data-par-tipo]')).toBeNull();
      expect((tr.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    }
    const fx = linhaDe('FORNECEDOR X');
    expect(estado('FORNECEDOR X')).toEqual({ rotulo: 'Conferir', habilitada: true, marcada: false });
    expect(fx.querySelector('[data-aviso-dcto]')!.textContent).toBe('Dcto diferente do lançamento existente; confira');
    expect(document.querySelectorAll('[data-aviso-dcto]')).toHaveLength(1);
    fireEvent.click(caixa('FORNECEDOR X'));
    expect(botaoEnviar().textContent).toBe('Enviar 6 para Validação');
    // "Importar mesmo assim" inclui a linha com possível duplicidade
    fireEvent.click(dup[0]!.querySelector('[data-importar-mesmo-assim]')!);
    expect(botaoEnviar().textContent).toBe('Enviar 7 para Validação');
  });
});

describe('Classificar · ordem: sem classificação no topo, por data', () => {
  it('lib: sem classificação primeiro, cada grupo por data; empate mantém a ordem', () => {
    const l = (id: string, classificacao: string, data: string) => ({ id, classificacao, dataPagamento: data });
    const ordem = ordenarParaClassificar([l('a', 'X', '2026-11-03'), l('b', '', '2026-11-05'), l('c', 'X', '2026-11-01'), l('d', '', '2026-11-02'), l('e', ' ', '2026-11-02')]);
    expect(ordem.map(m => m.id)).toEqual(['d', 'e', 'b', 'c', 'a']);
  });

  it('tela: as sem classificação aparecem primeiro, em ordem de data; classificar uma linha não a tira do lugar nem perde a seleção', async () => {
    cleanup(); sb.existentes = []; sb.criados = [];
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA TESTE' }] as any,
      planoDespesas: [{ codigo: '2.4.01', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS', codigoCategoria: '2.4' }], planoReceitas: [],
      gravarExtrato: async (m: any[]) => { sb.criados.push(...m); return { gravados: m, duplicadas: [] }; }, addAtividade: () => {} } as any);
    sb.csv = ['Extrato de: Agência: 1234 | Conta: 99999-9', 'Data da operação: 11/11/2026', 'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
      '05/11/2026;TARIFA A CLASSIFICADA;11;;1,00;', '09/11/2026;SEM CLASSE NOVE;12;;2,00;', '03/11/2026;TARIFA B CLASSIFICADA;13;;3,00;',
      '04/11/2026;SEM CLASSE QUATRO;14;;4,00;', '01/11/2026;TARIFA C CLASSIFICADA;15;;5,00;'].join('\n');
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'extrato.csv')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
    await screen.findByRole('button', { name: 'Classificar' }); escolherConta(); fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
    await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
    const ordem = () => [...document.querySelectorAll('tr[data-apos-corte]')].map(tr => (tr.textContent!.match(/SEM CLASSE \w+|TARIFA \w/) ?? [''])[0]);
    expect(ordem()).toEqual(['SEM CLASSE QUATRO', 'SEM CLASSE NOVE', 'TARIFA C', 'TARIFA B', 'TARIFA A']);
    // desmarca uma linha e classifica outra: ordem e seleção ficam
    fireEvent.click(caixa('TARIFA B'));
    fireEvent.change(within(linhaDe('SEM CLASSE QUATRO')).getByLabelText(/^Classificação · Plano de/), { target: { value: 'DESPESAS FINANCEIRAS\u0001Tarifas Bancárias' } });
    expect(ordem()).toEqual(['SEM CLASSE QUATRO', 'SEM CLASSE NOVE', 'TARIFA C', 'TARIFA B', 'TARIFA A']);
    expect(caixa('TARIFA B').checked).toBe(false);
    expect(caixa('TARIFA A').checked).toBe(true);
  });
});

describe('Dcto. repetido no arquivo: só conta como repetido com o mesmo valor, dia e sentido', () => {
  // Formato do extrato do ATALAIA (dados sintéticos): o mesmo Dcto. 4038827 em todas as liquidações e tarifas;
  // "1" e "2" nas tarifas.
  const liq = (valor: number, dataPagamento = '2026-11-12', x: Partial<MovimentoExtrato> = {}) =>
    nova('LIQUIDACAO DE COBRANCA 4038827 - ENTRADA', valor, '4038827', { formaPagamento: 'ENTRADA', classificacao: '', dataPagamento, ...x });
  const jaConciliada = (valor: number, dataPagamento = '2026-11-12') => base({
    origem: 'extrato', item: 'LIQUIDACAO DE COBRANCA 4038827 - ENTRADA', valor, formaPagamento: 'ENTRADA', classificacao: '', dataPagamento,
    documentoBanco: { documento: '4038827' }, status: 'conciliado', conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-12T18:30:00Z',
  } as any);

  it('(a) mesmo Dcto. em outras linhas com valor ou dia diferente: a linha já gravada vira "exato" e mostra "Já conciliado"; a outra é "Novo"', () => {
    const gravada = jaConciliada(9083.73);
    const a = liq(9083.73);                       // já está no app
    const b = liq(1520.4);                        // mesmo Dcto., outro valor
    const c = liq(9083.73, '2026-11-11');         // mesmo Dcto. e valor, outro dia
    const tarifa1 = nova('TARIFA BANCARIA 1 LIQUIDACAO COBRANCA - Tarifas', 2.5, '1');
    const tarifa1b = nova('TARIFA BANCARIA 1 LIQUIDACAO COBRANCA - Tarifas', 2.5, '1', { dataPagamento: '2026-11-11' });
    const tarifaConv = nova('TARIFA BANCARIA 4038827 - Tarifas', 9083.73, '4038827', { dataPagamento: '2026-11-12' }); // mesmo Dcto., valor e dia, mas SAÍDA
    expect(documentosRepetidos([a, b, c, tarifa1, tarifa1b, tarifaConv])).toEqual(new Set());
    const pares = paresNaImportacao([a, b, c, tarifa1, tarifa1b, tarifaConv], [gravada]);
    expect(pares.get(a.id)).toMatchObject({ par: { id: gravada.id }, tipo: 'exato' });
    expect(rotuloDoParImportacao(gravada, 'exato').texto).toBe('Já conciliado por Analista Teste em 12/11/2026 15:30');
    for (const outra of [b, c, tarifa1, tarifa1b, tarifaConv]) expect(pares.has(outra.id)).toBe(false); // "Novo"
  });

  it('(b) duas linhas com o mesmo Dcto., valor, dia e sentido: continuam "conferir"', () => {
    const gravada = jaConciliada(9083.73);
    const a = liq(9083.73); const b = liq(9083.73);
    expect(documentosRepetidos([a, b])).toEqual(new Set([chaveDocumentoNoArquivo(a)]));
    expect(chaveDocumentoNoArquivo(a)).toBe(chaveDocumentoNoArquivo(b));
    expect([...paresNaImportacao([a, b], [gravada]).values()].map(p => p.tipo)).toEqual(['conferir']);
  });

  it('(c) linha sem documento: continua "conferir"', () => {
    const gravada = jaConciliada(9083.73);
    const semDcto = nova('LIQUIDACAO DE COBRANCA - ENTRADA', 9083.73, undefined, { formaPagamento: 'ENTRADA', classificacao: '', dataPagamento: '2026-11-12' });
    expect(chaveDocumentoNoArquivo(semDcto)).toBe('');
    expect(paresNaImportacao([semDcto], [gravada]).get(semDcto.id)).toMatchObject({ par: { id: gravada.id }, tipo: 'conferir' });
  });

  it('documento diferente continua sendo outra operação', () => {
    const gravada = jaConciliada(9083.73);
    expect(paresNaImportacao([nova('LIQUIDACAO DE COBRANCA 777 - ENTRADA', 9083.73, '777', { formaPagamento: 'ENTRADA', classificacao: '', dataPagamento: '2026-11-12' })], [gravada]).size).toBe(0);
  });
});
