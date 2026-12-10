import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { cenario, chamadas, zerar } from './consulta-conciliacao-fake';

const mock = vi.hoisted(() => ({ bancos: [] as { nome: string; entraConciliacao: boolean }[] }));

vi.mock('@/integrations/supabase/client', async () => {
  const m = await import('./consulta-conciliacao-fake');
  return { supabase: m.criarDbFalso() };
});
// Só as contas da tela vêm do store; o resto da tela não é usado aqui.
vi.mock('@/lib/store', () => ({ useStore: (sel: (s: unknown) => unknown) => sel({ bancos: mock.bancos }) }));

import { ConsultaConciliacao } from '@/components/consulta-conciliacao';

const CONTA = 'CASTANHAL / 32334-9';
const EXTRATO_1 = { id: 'e1', origem: 'extrato', status: 'conciliado', banco: CONTA, empresaNome: 'OLIVEIRA', valorOriginal: 100, valor: 0, vinculadoA: 'l1', conciliadoCom: 'l1', item: 'PIX ENVIADO 1 - X', dataPagamento: '2026-12-05', conciliadoPor: 'Ana', conciliadoEm: '2026-12-05T12:00:00.000Z' };
const LANCAMENTO_1 = { id: 'l1', origem: 'manual', status: 'conciliado', banco: CONTA, empresaNome: 'OLIVEIRA', classificacao: 'CUSTOS DOS PRODUTOS E INSU.', valor: 100, conciliadoCom: 'e1', item: 'Fornecedor X', sisgp: { numeroTitulo: '5521' }, dataVencimento: '2026-12-05', dataPagamento: '2026-12-05', conciliadoPor: 'Ana', conciliadoEm: '2026-12-05T12:00:00.000Z' };

const botaoBuscar = () => screen.getAllByRole('button', { name: /^Buscar$/ })[0] as HTMLButtonElement;
const botaoAtualizar = () => screen.getByRole('button', { name: /Atualizar/ }) as HTMLButtonElement;
const marcarConta = (nome: string) => fireEvent.click(screen.getByLabelText(nome));
const dataDe = (iso: string) => fireEvent.change(screen.getByLabelText('Conciliado de'), { target: { value: iso } });
const dataAte = (iso: string) => fireEvent.change(screen.getByLabelText('Conciliado até'), { target: { value: iso } });

beforeEach(() => {
  zerar();
  mock.bancos = [{ nome: CONTA, entraConciliacao: true }];
  cenario.linhas = [EXTRATO_1];
  cenario.lancamentos = [LANCAMENTO_1];
  cenario.total = 1;
});

describe('aba Consultar conciliação (tela)', () => {
  it('abrir a aba não dispara nenhuma consulta', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    expect(screen.getByText('Selecione uma ou mais contas e o período e clique em Buscar.')).toBeTruthy();
    expect(chamadas).toHaveLength(0);
    await new Promise(r => setTimeout(r, 30));
    expect(chamadas).toHaveLength(0);
  });

  it('sem conta selecionada o botão Buscar fica desabilitado e nada é consultado', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    expect(botaoBuscar().disabled).toBe(true);
    expect(screen.getByText('Selecione pelo menos 1 conta.')).toBeTruthy();
    fireEvent.click(botaoBuscar());
    expect(chamadas).toHaveLength(0);
  });

  it('com conta, Buscar faz a consulta (contagem, página e vínculos em lote) e mostra a lista', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    marcarConta(CONTA);
    expect(botaoBuscar().disabled).toBe(false);
    fireEvent.click(botaoBuscar());
    await waitFor(() => expect(screen.getAllByText('1:1 com título').length).toBeGreaterThan(1));
    expect(chamadas).toHaveLength(3);
    expect(screen.getByText(/Mostrando conciliações de/)).toBeTruthy();
  });

  it('período de mais de 15 dias bloqueia o botão com "Período máximo de 15 dias"', () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    marcarConta(CONTA);
    dataDe('2026-12-01');
    dataAte('2026-12-20');
    expect(screen.getByText('Período máximo de 15 dias')).toBeTruthy();
    expect(botaoBuscar().disabled).toBe(true);
  });

  it('mais de 5 contas: a sexta fica desabilitada', () => {
    mock.bancos = ['A', 'B', 'C', 'D', 'E', 'F'].map(n => ({ nome: `CONTA ${n}`, entraConciliacao: true }));
    render(<ConsultaConciliacao isAdmin={false} />);
    ['A', 'B', 'C', 'D', 'E'].forEach(n => marcarConta(`CONTA ${n}`));
    expect((screen.getByLabelText('CONTA F') as HTMLInputElement).disabled).toBe(true);
  });

  it('acima de 2.000 resultados mostra o aviso e não carrega a lista', async () => {
    cenario.total = 2001;
    render(<ConsultaConciliacao isAdmin={false} />);
    marcarConta(CONTA);
    fireEvent.click(botaoBuscar());
    expect(await screen.findByText('Muitos resultados. Reduza o período ou as contas.')).toBeTruthy();
    expect(chamadas.filter(c => c.ops.some(o => o[0] === 'range'))).toHaveLength(0);
  });

  it('enquanto uma busca roda, o botão fica desabilitado (sem busca dupla)', async () => {
    cenario.travado = true;
    render(<ConsultaConciliacao isAdmin={false} />);
    marcarConta(CONTA);
    fireEvent.click(botaoBuscar());
    await waitFor(() => expect(botaoBuscar().disabled).toBe(true));
    expect(screen.getByText('Consultando…')).toBeTruthy();
    fireEvent.click(botaoBuscar());
    expect(chamadas).toHaveLength(1);
  });

  it('Atualizar repete a última busca, uma vez', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    marcarConta(CONTA);
    fireEvent.click(botaoBuscar());
    await waitFor(() => expect(screen.getAllByText('1:1 com título').length).toBeGreaterThan(1));
    const antes = chamadas.length;
    fireEvent.click(botaoAtualizar());
    await waitFor(() => expect(chamadas.length).toBe(antes + 3));
    await new Promise(r => setTimeout(r, 30));
    expect(chamadas.length).toBe(antes + 3);
  });

  it('erro mostra mensagem e "Tentar de novo" refaz só quando clicado', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    marcarConta(CONTA);
    cenario.erro = true;
    fireEvent.click(botaoBuscar());
    expect(await screen.findByText(/Não foi possível ler as conciliações/)).toBeTruthy();
    const antes = chamadas.length;
    await new Promise(r => setTimeout(r, 30));
    expect(chamadas.length).toBe(antes);
    cenario.erro = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.getAllByText('1:1 com título').length).toBeGreaterThan(1));
  });

  it('busca reversa por título não usa período', async () => {
    cenario.lancamentos = [{ ...LANCAMENTO_1, id: 'l9', sisgp: { numeroTitulo: '999' }, conciliadoCom: undefined, status: 'pendente' }];
    render(<ConsultaConciliacao isAdmin={false} />);
    const antes = chamadas.length;
    fireEvent.change(screen.getByLabelText(/Busca reversa/), { target: { value: '999' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^Buscar$/ })[1]!); // o segundo "Buscar" é o da busca reversa
    await waitFor(() => expect(chamadas.length).toBeGreaterThan(antes));
    const novas = chamadas.slice(antes).flatMap(c => c.ops.map(o => `${o[0]}:${o[1]}`));
    expect(novas.some(o => o.includes('conciliadoEm'))).toBe(false);
  });
});
