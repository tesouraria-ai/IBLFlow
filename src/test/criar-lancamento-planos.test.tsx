import { describe, it, expect, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlanoContas } from '@/lib/types';
import { criarDoExtrato, foraDoSentido, planosDoSentido, type ItemPrevia } from '@/lib/conciliacao-regras';
import { MSG_PLANO_DA_LISTA } from '@/lib/conciliacao-extrato';
import { DialogoCriarDoExtrato, DialogoDiferenca } from '@/components/conciliacao-acoes';
import type { AjusteDiferenca } from '@/lib/conciliacao-regras';

// Catálogos sintéticos, fora de ordem e com maiúsculas/acentos misturados.
const p = (categoria: string, nome: string, codigo = nome): PlanoContas => ({ categoria, nome, codigo, codigoCategoria: '' });
const RECEITAS = [p('RECEITAS', 'Pix'), p('REPASSES ( C )', 'Repasse recebido'), p('RECEITAS', 'cartão'), p('RECEITAS', 'Boleto'), p('RECEITAS', 'Área comum')];
const DESPESAS = [
  p('OUTRAS DESPESAS OPERACIONAIS', 'Energia'), p('DESPESAS FINANCEIRAS', 'Tarifas Bancárias'), p('REPASSES ( D )', 'Repasse enviado'),
  p('DESPESAS ADMINISTRATIVAS', 'Honorários'), p('despesas financeiras', 'Juros e Multas'), p('DESPESAS ADMINISTRATIVAS', 'água'),
  p('DESPESAS FINANCEIRAS', 'Tarifas Bancárias'), // repetido: aparece uma vez
];

const item = (x: Partial<ItemPrevia>): ItemPrevia => ({ id: 'e1', data: '2026-11-10', valor: 10, entrada: false, conta: 'CONTA TESTE / 99999-9', historico: 'LINHA', classificacao: '', plano: '', automatico: false, ...x });
const rotulos = (sel: HTMLSelectElement) => [...sel.options].slice(1).map(o => o.textContent);

beforeEach(() => cleanup());

describe('Criar lançamento e conciliar · planos por sentido e em ordem alfabética', () => {
  it('lib: saída só despesas (com REPASSES ( D )); entrada só receitas (com REPASSES ( C )); ordem por classificação e plano (pt-BR)', () => {
    // "DESPESAS FINANCEIRAS" e "despesas financeiras" são a mesma classificação na ordem (sem diferenciar maiúsculas)
    expect(planosDoSentido(false, RECEITAS, DESPESAS).map(x => `${x.categoria} · ${x.nome}`)).toEqual([
      'DESPESAS ADMINISTRATIVAS · água', 'DESPESAS ADMINISTRATIVAS · Honorários',
      'despesas financeiras · Juros e Multas', 'DESPESAS FINANCEIRAS · Tarifas Bancárias',
      'OUTRAS DESPESAS OPERACIONAIS · Energia', 'REPASSES ( D ) · Repasse enviado',
    ]);
    const saida = planosDoSentido(false, RECEITAS, DESPESAS);
    expect(saida.map(x => x.nome)).toEqual(['água', 'Honorários', 'Juros e Multas', 'Tarifas Bancárias', 'Energia', 'Repasse enviado']);
    expect(saida.every(x => !/RECEITA|REPASSES \( C \)/i.test(x.categoria))).toBe(true);
    const entrada = planosDoSentido(true, RECEITAS, DESPESAS);
    expect(entrada.map(x => `${x.categoria} · ${x.nome}`)).toEqual([
      'RECEITAS · Área comum', 'RECEITAS · Boleto', 'RECEITAS · cartão', 'RECEITAS · Pix', 'REPASSES ( C ) · Repasse recebido',
    ]);
  });

  it('REPASSES ( C ) fica na entrada e REPASSES ( D ) na saída, mesmo cadastrados no outro catálogo', () => {
    const trocados = { rec: [p('REPASSES ( D )', 'D no catálogo de receitas')], desp: [p('REPASSES ( C )', 'C no catálogo de despesas')] };
    expect(planosDoSentido(true, trocados.rec, trocados.desp).map(x => x.nome)).toEqual(['C no catálogo de despesas']);
    expect(planosDoSentido(false, trocados.rec, trocados.desp).map(x => x.nome)).toEqual(['D no catálogo de receitas']);
  });

  it('tela: linha de saída mostra só despesas, linha de entrada só receitas, em ordem; escolher grava classificação e plano', () => {
    let confirmados: ItemPrevia[] = [];
    render(<DialogoCriarDoExtrato itens={[item({ id: 's', historico: 'SAIDA X' }), item({ id: 'e', historico: 'ENTRADA Y', entrada: true })]}
      planoReceitas={RECEITAS} planoDespesas={DESPESAS} onCancelar={() => {}} onConfirmar={i => { confirmados = i; }} />);
    const saida = screen.getByLabelText('Plano de SAIDA X') as HTMLSelectElement;
    const entrada = screen.getByLabelText('Plano de ENTRADA Y') as HTMLSelectElement;
    expect(rotulos(saida)).toEqual(['DESPESAS ADMINISTRATIVAS · água', 'DESPESAS ADMINISTRATIVAS · Honorários', 'despesas financeiras · Juros e Multas', 'DESPESAS FINANCEIRAS · Tarifas Bancárias', 'OUTRAS DESPESAS OPERACIONAIS · Energia', 'REPASSES ( D ) · Repasse enviado']);
    expect(rotulos(entrada)).toEqual(['RECEITAS · Área comum', 'RECEITAS · Boleto', 'RECEITAS · cartão', 'RECEITAS · Pix', 'REPASSES ( C ) · Repasse recebido']);
    fireEvent.change(saida, { target: { value: [...saida.options].find(o => o.textContent === 'REPASSES ( D ) · Repasse enviado')!.value } });
    fireEvent.change(entrada, { target: { value: [...entrada.options].find(o => o.textContent === 'REPASSES ( C ) · Repasse recebido')!.value } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar 2 e conciliar' }));
    expect(confirmados.map(i => [i.id, i.classificacao, i.plano])).toEqual([['s', 'REPASSES ( D )', 'Repasse enviado'], ['e', 'REPASSES ( C )', 'Repasse recebido']]);
    expect(document.querySelectorAll('[data-fora-do-sentido]')).toHaveLength(0);
  });

  it('plano de sentido contrário: marcado "fora do sentido", fora da lista, não confirma e é bloqueado ao gravar', () => {
    let confirmados: ItemPrevia[] = [];
    const fora = item({ id: 'f', historico: 'SAIDA AUTO', classificacao: 'RECEITAS', plano: 'Pix', automatico: true });
    expect(foraDoSentido(fora)).toBe(true);
    expect(foraDoSentido(item({ classificacao: 'REPASSES ( D )', plano: 'x' }))).toBe(false);
    expect(foraDoSentido(item({ entrada: true, classificacao: 'REPASSES ( D )', plano: 'x' }))).toBe(true);
    render(<DialogoCriarDoExtrato itens={[fora]} planoReceitas={RECEITAS} planoDespesas={DESPESAS} onCancelar={() => {}} onConfirmar={i => { confirmados = i; }} />);
    const sel = screen.getByLabelText('Plano de SAIDA AUTO') as HTMLSelectElement;
    // o plano de entrada não é opção numa linha de saída: o campo pede um plano da lista
    expect(sel.value).toBe('');
    expect(sel.selectedOptions[0]!.textContent).toBe('Escolha o plano…');
    expect(rotulos(sel).every(r => !/^RECEITAS|^REPASSES \( C \)/.test(r!))).toBe(true);
    expect(document.querySelector('[data-fora-do-sentido]')!.textContent).toBe('fora do sentido: RECEITAS é entrada e a linha é saída');
    expect(screen.getByRole('alert').textContent).toBe('Plano não cadastrado para esta operação: selecione uma opção da lista.');
    const criar = screen.getByRole('button', { name: 'Criar 1 e conciliar' }) as HTMLButtonElement;
    expect(criar.disabled).toBe(true);
    fireEvent.click(criar);
    expect(confirmados).toEqual([]);
    // na gravação também: classificação de entrada numa saída é recusada; plano de entrada com classificação de saída,
    // "Escolha um plano da lista"
    const extrato = { id: 'f', origem: 'extrato', formaPagamento: 'SAÍDA', valor: 10, item: 'SAIDA AUTO', historicoBanco: 'SAIDA AUTO', dataPagamento: '2026-11-10', status: 'pendente' } as any;
    const catalogo = [...RECEITAS, ...DESPESAS];
    expect(() => criarDoExtrato([extrato], [fora], { nome: 'Ana' }, catalogo)).toThrow(/RECEITAS é entrada, e esta linha é saída/);
    expect(() => criarDoExtrato([extrato], [{ ...fora, classificacao: 'DESPESAS FINANCEIRAS' }], { nome: 'Ana' }, catalogo)).toThrow(`${MSG_PLANO_DA_LISTA}: SAIDA AUTO (Pix)`);
  });
});

describe('Conciliar com diferença · plano do ajuste por sentido e em ordem alfabética', () => {
  const totais = (diferenca: number) => ({ qtdBanco: 2, totalBanco: 0, qtdInterno: 1, totalInterno: 0, diferenca });
  const abrir = (diferenca: number) => {
    const confirmados: AjusteDiferenca[] = [];
    render(<DialogoDiferenca totais={totais(diferenca)} internos={[{ id: 'i1', item: 'LANCAMENTO', valor: 10 }]} umParaUm={false} isAdmin
      planoReceitas={RECEITAS} planoDespesas={DESPESAS} erros={[]} onCancelar={() => {}} onConfirmar={a => confirmados.push(a)} />);
    return { confirmados, plano: () => screen.getByLabelText('Plano da operação de ajuste') as HTMLSelectElement };
  };

  it('diferença de saída: só despesas (com REPASSES ( D )), em ordem por classificação e plano', () => {
    const { plano } = abrir(-5);
    expect(rotulos(plano())).toEqual(['DESPESAS ADMINISTRATIVAS · água', 'DESPESAS ADMINISTRATIVAS · Honorários', 'despesas financeiras · Juros e Multas',
      'DESPESAS FINANCEIRAS · Tarifas Bancárias', 'OUTRAS DESPESAS OPERACIONAIS · Energia', 'REPASSES ( D ) · Repasse enviado']);
  });

  it('diferença de entrada: só receitas (com REPASSES ( C )), em ordem', () => {
    const { plano } = abrir(5);
    expect(rotulos(plano())).toEqual(['RECEITAS · Área comum', 'RECEITAS · Boleto', 'RECEITAS · cartão', 'RECEITAS · Pix', 'REPASSES ( C ) · Repasse recebido']);
  });

  it('o plano sugerido pelo motivo continua pré-selecionado; a escolha grava classificação e plano da opção', () => {
    const { plano, confirmados } = abrir(-5);
    fireEvent.change(screen.getByLabelText('Motivo da diferença'), { target: { value: 'tarifa' } });
    expect(plano().selectedOptions[0]!.textContent).toBe('DESPESAS FINANCEIRAS · Tarifas Bancárias');
    fireEvent.change(plano(), { target: { value: [...plano().options].find(o => o.textContent === 'REPASSES ( D ) · Repasse enviado')!.value } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar conciliação' }));
    expect(confirmados).toEqual([{ motivo: 'tarifa', destino: { tipo: 'ajuste', classificacao: 'REPASSES ( D )', plano: 'Repasse enviado' } }]);
  });
});
