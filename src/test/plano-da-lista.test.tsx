import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AprovarExtratoDialog } from '@/components/aprovar-extrato-dialog';
import { aprovarSoExtrato, erroPlanoNaEdicao, MSG_PLANO_DA_LISTA, planoDaLista, vincularExtrato } from '@/lib/conciliacao-extrato';
import { criarDoExtrato, planejarConciliacao, previaCriacao } from '@/lib/conciliacao-regras';
import { planosHerdadosNoLote } from '@/lib/conciliacao-limite';
import type { Movimento, PlanoContas } from '@/lib/types';

const CL = 'DESPESAS ADMINISTRATIVAS';
const DESPESAS: PlanoContas[] = [
  { codigo: '2.1.01', nome: 'Telefonia e Internet', categoria: CL, codigoCategoria: '2.1' },
  { codigo: '2.1.02', nome: 'Honorários Contábeis', categoria: CL, codigoCategoria: '2.1' },
  { codigo: '2.1.03', nome: 'Hotel e Hospedagem', categoria: CL, codigoCategoria: '2.1' },
  { codigo: '2.1.04', nome: 'Material de Escritório', categoria: CL, codigoCategoria: '2.1' },
];
const RECEITAS: PlanoContas[] = [{ codigo: '1.1.01', nome: 'Mensalidades', categoria: 'RECEITAS', codigoCategoria: '1.1' }];
const CATALOGO = [...RECEITAS, ...DESPESAS];

const extrato = (o: Partial<Movimento> = {}): Movimento => ({
  id: 'EXT-1', origem: 'extrato', banco: 'AÇAILÂNDIA / 21754-9', item: 'PIX ENVIADO OPERADORA', historicoBanco: 'PIX ENVIADO OPERADORA',
  formaPagamento: 'SAIDA', valor: 120, dataPagamento: '2026-11-10', dataLancamento: '2026-11-10', dataVencimento: '2026-11-10',
  classificacao: '', planoContas: '', status: 'pendente', empresaNome: 'RA', filial: '', centroCusto: '', competencia: '2026-11',
  ...o,
} as Movimento);
const interno = (o: Partial<Movimento> = {}): Movimento => ({
  id: 'INT-1', origem: 'manual', banco: 'AÇAILÂNDIA / 21754-9', item: 'Conta de telefone', formaPagamento: 'PIX', valor: 120,
  dataPagamento: '2026-11-10', dataLancamento: '2026-11-05', dataVencimento: '2026-11-10', classificacao: CL, planoContas: 'Telefonia e Internet',
  status: 'pendente', empresaNome: 'RA', filial: '', centroCusto: '', competencia: '2026-11',
  ...o,
} as Movimento);

// ---------- Campo de plano no diálogo "Aprovar linha do extrato" ----------
describe('diálogo Aprovar linha do extrato: plano só da lista', () => {
  beforeEach(() => { cleanup(); localStorage.clear(); });
  const abrirDialogo = () => {
    const onConfirmar = vi.fn();
    render(<AprovarExtratoDialog extrato={extrato({ classificacao: CL })} planoDespesas={DESPESAS} planoReceitas={RECEITAS} onFechar={() => {}} onConfirmar={onConfirmar} />);
    return onConfirmar;
  };
  // Campo único Classificação · Plano (valor = classificação + plano).
  const campoPlano = () => screen.getByLabelText('Classificação · Plano') as HTMLSelectElement;
  const valor = (plano: string) => `${CL}\u0001${plano}`;
  const busca = () => screen.getByRole('combobox', { name: /^Buscar em / });
  const opcoes = () => within(screen.getByRole('listbox')).queryAllByRole('option').map(o => o.textContent);
  const aprovar = () => screen.getByRole('button', { name: 'Aprovar' }) as HTMLButtonElement;

  it('digitar "tel" mostra só os planos com "tel" (sem acento/maiúsculas, em qualquer parte); "hon" acha Honorários; linha de SAÍDA não mostra receitas', () => {
    abrirDialogo();
    fireEvent.mouseDown(campoPlano(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'tel' } });
    expect(opcoes()).toEqual([`${CL} · Hotel e Hospedagem`, `${CL} · Telefonia e Internet`]);
    fireEvent.change(busca(), { target: { value: '' } });
    expect(opcoes().some(o => /^RECEITAS/.test(String(o)))).toBe(false); // SAÍDA: só despesas
    fireEvent.change(busca(), { target: { value: 'HON' } });
    expect(opcoes()).toEqual([`${CL} · Honorários Contábeis`]);
  });

  it('"tel" sem escolher não grava: ao sair, o campo volta ao valor anterior e Aprovar fica desligado', () => {
    const onConfirmar = abrirDialogo();
    fireEvent.mouseDown(campoPlano(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'tel' } });
    fireEvent.keyDown(busca(), { key: 'Escape' });
    // continua o valor anterior: a classificação da linha, ainda sem plano ("(sem plano)", com aviso)
    expect(campoPlano().value).toBe(valor(''));
    expect(document.querySelector('[data-classificacao-plano-fora]')!.textContent).toContain('Sem plano');
    expect(aprovar().disabled).toBe(true);
    fireEvent.click(aprovar());
    expect(onConfirmar).not.toHaveBeenCalled();
  });

  it('Enter escolhe o item destacado', () => {
    const onConfirmar = abrirDialogo();
    fireEvent.mouseDown(campoPlano(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'hon' } });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    expect(campoPlano().value).toBe(valor('Honorários Contábeis'));
    fireEvent.click(aprovar());
    expect(onConfirmar).toHaveBeenCalledWith(CL, 'Honorários Contábeis');
  });

  it('Tab escolhe o item destacado (setas mudam o destaque)', () => {
    abrirDialogo();
    fireEvent.mouseDown(campoPlano(), { button: 0 });
    fireEvent.change(busca(), { target: { value: 'tel' } });
    fireEvent.keyDown(busca(), { key: 'ArrowDown' });
    fireEvent.keyDown(busca(), { key: 'Tab' });
    expect(campoPlano().value).toBe(valor('Telefonia e Internet'));
  });
});

// ---------- Gravação: plano do catálogo e do mesmo sentido ----------
describe('gravação: só plano cadastrado e do sentido da linha', () => {
  it('aprovarSoExtrato: plano fora do catálogo é bloqueado com "Escolha um plano da lista"', () => {
    expect(() => aprovarSoExtrato(extrato(), CL, 'tel', CATALOGO)).toThrow(MSG_PLANO_DA_LISTA);
    expect(() => aprovarSoExtrato(extrato(), CL, 'Plano Inventado', CATALOGO)).toThrow(MSG_PLANO_DA_LISTA);
    expect(aprovarSoExtrato(extrato(), CL, 'telefonia  e internet', CATALOGO)).toMatchObject({ planoContas: 'telefonia  e internet', status: 'conciliado' });
  });

  it('plano de sentido contrário é bloqueado (receita numa saída; despesa numa entrada)', () => {
    expect(planoDaLista('Mensalidades', 'saida', CATALOGO)).toBe(false);
    expect(planoDaLista('Telefonia e Internet', 'entrada', CATALOGO)).toBe(false);
    expect(() => aprovarSoExtrato(extrato(), CL, 'Mensalidades', CATALOGO)).toThrow(MSG_PLANO_DA_LISTA);
    expect(() => aprovarSoExtrato(extrato({ formaPagamento: 'ENTRADA' }), 'RECEITAS', 'Telefonia e Internet', CATALOGO)).toThrow(MSG_PLANO_DA_LISTA);
  });

  it('sem vínculo, o plano é obrigatório', () => {
    expect(() => aprovarSoExtrato(extrato(), CL, '', CATALOGO)).toThrow(/plano de contas/);
  });

  it('criarDoExtrato: plano fora da lista bloqueia todas as linhas e diz qual', () => {
    const e = extrato();
    const itens = previaCriacao([e]).map(i => ({ ...i, classificacao: CL, plano: 'Telefone' }));
    expect(() => criarDoExtrato([e], itens, { nome: 'Ana' }, CATALOGO)).toThrow(`${MSG_PLANO_DA_LISTA}: PIX ENVIADO OPERADORA (Telefone)`);
    const ok = criarDoExtrato([e], itens.map(i => ({ ...i, plano: 'Telefonia e Internet' })), { nome: 'Ana' }, CATALOGO);
    expect(ok[0].campos).toMatchObject({ planoContas: 'Telefonia e Internet', status: 'conciliado' });
  });
});

// ---------- Plano em branco: só ao conciliar com um lançamento existente ----------
describe('conciliar com plano em branco herda o plano do lançamento', () => {
  it('vínculo 1:1: a linha do extrato sem plano fica com o plano e a classificação do lançamento', () => {
    const { alteracoesExtrato } = vincularExtrato(interno(), extrato());
    expect(alteracoesExtrato).toMatchObject({ planoContas: 'Telefonia e Internet', classificacao: CL, status: 'conciliado' });
    const plano = planejarConciliacao({ banco: [extrato()], internos: [interno()], isAdmin: true, usuario: { nome: 'Ana' } });
    expect(plano.erros).toEqual([]);
    expect(plano.alteracoes.find(a => a.id === 'EXT-1')!.campos).toMatchObject({ planoContas: 'Telefonia e Internet', classificacao: CL });
  });

  it('linha do extrato que já tem plano não é sobrescrita', () => {
    const { alteracoesExtrato } = vincularExtrato(interno(), extrato({ classificacao: CL, planoContas: 'Honorários Contábeis' }));
    expect(alteracoesExtrato.planoContas).toBeUndefined();
  });

  it('em lote: cada linha herda o plano e a classificação do seu par único e exato (valor ao centavo e data)', () => {
    const banco = [extrato({ id: 'E1', valor: 120 }), extrato({ id: 'E2', valor: 900 })];
    const internos = [interno({ id: 'I1', valor: 120 }), interno({ id: 'I2', valor: 900, planoContas: 'Honorários Contábeis' })];
    const plano = planejarConciliacao({ banco, internos, isAdmin: true, usuario: { nome: 'Ana' } });
    expect(plano.erros).toEqual([]);
    const de = (id: string) => plano.alteracoes.find(a => a.id === id)!.campos;
    expect(de('E1')).toMatchObject({ planoContas: 'Telefonia e Internet' });
    expect(de('E2')).toMatchObject({ planoContas: 'Honorários Contábeis' });
  });

  it('em lote sem par exato (outro valor ou outra data): a linha fica em branco', () => {
    const banco = [extrato({ id: 'E1', valor: 120.01 }), extrato({ id: 'E2', valor: 900, dataPagamento: '2026-11-11', dataLancamento: '2026-11-11' })];
    const internos = [interno({ id: 'I1', valor: 120 }), interno({ id: 'I2', valor: 900 })];
    expect(planosHerdadosNoLote(banco, internos).size).toBe(0);
    // com o par exato de E2 (mesma data), só E2 herda
    const iguais = planosHerdadosNoLote(banco, [interno({ id: 'I1', valor: 120 }), interno({ id: 'I2', valor: 900, dataPagamento: '2026-11-11' })]);
    expect([...iguais.keys()]).toEqual(['E2']);
  });

  it('em lote com par ambíguo (dois lançamentos iguais ou duas linhas iguais): fica em branco', () => {
    const banco = [extrato({ id: 'E1', valor: 50 }), extrato({ id: 'E2', valor: 50 })];
    const internos = [interno({ id: 'I1', valor: 50 }), interno({ id: 'I2', valor: 50, planoContas: 'Honorários Contábeis' })];
    const plano = planejarConciliacao({ banco, internos, isAdmin: true, usuario: { nome: 'Ana' } });
    expect(plano.erros).toEqual([]);
    for (const id of ['E1', 'E2']) expect(plano.alteracoes.find(a => a.id === id)!.campos.planoContas).toBeUndefined();
  });
});

// ---------- Edição em Contas a Pagar e Receitas ----------
describe('edição: plano conferido com o catálogo só quando alterado', () => {
  const antigo = interno({ planoContas: 'Plano Antigo Fora da Lista' });
  it('plano não alterado (mesmo fora da lista) não trava a edição dos outros campos', () => {
    expect(erroPlanoNaEdicao(antigo, { item: 'nova descrição', planoContas: 'Plano Antigo Fora da Lista' }, CATALOGO)).toBeNull();
    expect(erroPlanoNaEdicao(antigo, { item: 'nova descrição' }, CATALOGO)).toBeNull();
  });
  it('plano alterado para um fora do catálogo ou de sentido contrário é bloqueado', () => {
    expect(erroPlanoNaEdicao(antigo, { planoContas: 'Telefone' }, CATALOGO)).toBe(MSG_PLANO_DA_LISTA);
    expect(erroPlanoNaEdicao(antigo, { classificacao: 'RECEITAS', planoContas: 'Mensalidades', formaPagamento: 'SAIDA' }, CATALOGO)).toBe(MSG_PLANO_DA_LISTA);
    expect(erroPlanoNaEdicao(antigo, { planoContas: 'Honorários Contábeis' }, CATALOGO)).toBeNull();
  });
});
