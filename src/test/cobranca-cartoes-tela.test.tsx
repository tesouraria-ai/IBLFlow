import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Cadastro da cobrança (tela): cartão por analista, empresas em chips, sistema e exceções. Dados sintéticos.
const srv = vi.hoisted(() => ({ ler: vi.fn(), salvar: vi.fn(), usuarios: vi.fn() }));
vi.mock('@tanstack/react-start', () => ({
  useServerFn: (nome: string) => (nome === 'listarUsuarios' ? srv.usuarios : nome === 'lerCadastro' ? srv.ler : srv.salvar),
}));
vi.mock('@/lib/admin.functions', () => ({ listarUsuarios: 'listarUsuarios' }));
vi.mock('@/lib/cobranca-baixas.functions', () => ({ lerCadastroCobranca: 'lerCadastro', salvarCadastroCobranca: 'salvar', definirLiberacaoCobranca: 'liberar' }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { CobrancaCadastroAdmin } from '@/components/cobranca-cadastro-admin';

// Formato gravado antigo: ana tem ALFA com filial (exceção) e GAMA sem filial no SISGP (chip); bia tem BETA e LA TELECOM no IXC.
const cadastroGravado = () => ({
  analistas: [{ usuario: 'u-ana', nome: 'Ana', nomes: ['ANA SILVA'] }, { usuario: 'u-bia', nomes: ['BIA'] }],
  atribuicoes: [
    { usuario: 'u-ana', empresas: ['ALFA'], filial: 'Filial - X' },
    { usuario: 'u-bia', empresas: ['BETA', 'LA TELECOM'], sistema: 'IXC' },
    { usuario: 'u-ana', empresas: ['GAMA'], sistema: 'SISGP' },
  ],
  feriados: ['2026-12-25'],
  empresasCadastradas: ['ALFA', 'BETA', 'GAMA', 'LA TELECOM', 'DELTA'],
  liberadaParaAnalistas: false,
});
const USUARIOS = [{ id: 'u-ana', nome: 'Ana', email: 'ana@x' }, { id: 'u-bia', nome: 'Bia', email: 'bia@x' }, { id: 'u-cai', nome: 'Caio', email: 'caio@x' }];

async function abrir(cadastro: unknown = cadastroGravado()) {
  srv.ler.mockResolvedValue(cadastro);
  srv.usuarios.mockResolvedValue(USUARIOS);
  const r = render(<CobrancaCadastroAdmin />);
  await screen.findByRole('button', { name: 'Salvar cadastro da cobrança' });
  return r;
}
const cartao = (usuario: string) => document.querySelector(`[data-cartao-analista="${usuario}"]`) as HTMLElement;
const chip = (usuario: string, nome: string) => within(cartao(usuario)).getByRole('button', { name: nome });
const salvo = () => srv.salvar.mock.calls[0][0].data;
const salvarAgora = () => fireEvent.click(screen.getByRole('button', { name: 'Salvar cadastro da cobrança' }));

beforeEach(() => { srv.ler.mockReset(); srv.salvar.mockReset(); srv.usuarios.mockReset(); srv.salvar.mockResolvedValue({ ok: true }); });
afterEach(() => cleanup());

describe('cadastro da cobrança: chips, sistema e exceções', () => {
  it('carga do formato antigo: a empresa sem filial vira chip marcado; a com filial vai para Exceções', async () => {
    await abrir();
    expect(document.querySelectorAll('[data-cartao-analista]')).toHaveLength(2);
    // chips do cartão da Ana: GAMA marcada, ALFA não (está em exceção)
    expect(chip('u-ana', 'GAMA').getAttribute('aria-pressed')).toBe('true');
    expect(chip('u-ana', 'ALFA').getAttribute('aria-pressed')).toBe('false');
    // sistema do cartão da Ana: SISGP
    expect((within(cartao('u-ana')).getByRole('radio', { name: 'Só SISGP' }) as HTMLInputElement).checked).toBe(true);
    // a exceção aparece com a linha completa, dentro de "Exceções"
    const excecoes = cartao('u-ana').querySelector('[data-excecoes]') as HTMLDetailsElement;
    expect(excecoes.textContent).toContain('Exceções (filial ou sistema diferente) · 1');
    expect((within(excecoes).getByLabelText('Filial da exceção') as HTMLInputElement).value).toBe('Filial - X');
    expect(Array.from((within(excecoes).getByLabelText('Empresas da exceção') as HTMLSelectElement).selectedOptions).map(o => o.value)).toEqual(['ALFA']);
    // nome de exibição fica dentro de Exceções
    expect(within(excecoes).getByLabelText('Nome de exibição')).toHaveProperty('value', 'Ana');
    // nomes SISGP/IXC no cabeçalho
    expect(within(cartao('u-ana')).getByLabelText('Aparece no SISGP/IXC como')).toHaveProperty('defaultValue', 'ANA SILVA');
    // Bia: BETA e LA TELECOM no IXC viram chips marcados, sem exceções
    expect(chip('u-bia', 'BETA').getAttribute('aria-pressed')).toBe('true');
    expect((within(cartao('u-bia')).getByRole('radio', { name: 'Só IXC' }) as HTMLInputElement).checked).toBe(true);
  });

  it('Exceções começa fechada por padrão', async () => {
    await abrir();
    const excecoes = cartao('u-ana').querySelector('[data-excecoes]') as HTMLDetailsElement;
    expect(excecoes.open).toBe(false);
  });

  it('ida e volta sem perda: salvar grava as mesmas atribuições e analistas de antes', async () => {
    await abrir();
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    const enviado = salvo();
    expect(enviado.analistas).toEqual([{ usuario: 'u-ana', nome: 'Ana', nomes: ['ANA SILVA'] }, { usuario: 'u-bia', nomes: ['BIA'] }]);
    expect(enviado.atribuicoes).toHaveLength(3);
    expect(enviado.atribuicoes).toEqual(expect.arrayContaining([
      { usuario: 'u-ana', empresas: ['GAMA'], sistema: 'SISGP' },
      { usuario: 'u-ana', empresas: ['ALFA'], filial: 'Filial - X' },
      { usuario: 'u-bia', empresas: ['BETA', 'LA TELECOM'], sistema: 'IXC' },
    ]));
    expect(enviado.feriados).toEqual(['2026-12-25']);
    expect(JSON.stringify(enviado)).not.toMatch(/"id"/);
  });

  it('alternar um chip muda a atribuição: marcar GAMA para a Bia (IXC) entra no escopo dela', async () => {
    await abrir();
    fireEvent.click(chip('u-bia', 'GAMA'));
    expect(chip('u-bia', 'GAMA').getAttribute('aria-pressed')).toBe('true');
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().atribuicoes).toEqual(expect.arrayContaining([{ usuario: 'u-bia', empresas: ['BETA', 'LA TELECOM', 'GAMA'], sistema: 'IXC' }]));
  });

  it('desmarcar um chip tira a empresa do escopo', async () => {
    await abrir();
    fireEvent.click(chip('u-bia', 'LA TELECOM'));
    expect(chip('u-bia', 'LA TELECOM').getAttribute('aria-pressed')).toBe('false');
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().atribuicoes).toEqual(expect.arrayContaining([{ usuario: 'u-bia', empresas: ['BETA'], sistema: 'IXC' }]));
  });

  it('o sistema escolhido vale para todas as empresas marcadas do cartão', async () => {
    await abrir();
    fireEvent.click(within(cartao('u-ana')).getByRole('radio', { name: 'Só IXC' }));
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().atribuicoes).toEqual(expect.arrayContaining([{ usuario: 'u-ana', empresas: ['GAMA'], sistema: 'IXC' }]));
  });

  it('Todos (sem sistema) sai sem o campo sistema', async () => {
    await abrir();
    fireEvent.click(within(cartao('u-bia')).getByRole('radio', { name: 'Todos' }));
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().atribuicoes).toEqual(expect.arrayContaining([{ usuario: 'u-bia', empresas: ['BETA', 'LA TELECOM'] }]));
  });

  it('exceção nova: "+ Exceção" cria uma linha com empresas, filial e sistema, e vai para o salvamento', async () => {
    await abrir();
    const excecoes = cartao('u-bia').querySelector('[data-excecoes]') as HTMLElement;
    fireEvent.click(within(excecoes).getByRole('button', { name: '+ Exceção' }));
    const empresas = within(excecoes).getByLabelText('Empresas da exceção') as HTMLSelectElement;
    Array.from(empresas.options).find(o => o.value === 'DELTA')!.selected = true;
    fireEvent.change(empresas);
    fireEvent.change(within(excecoes).getByLabelText('Filial da exceção'), { target: { value: 'Filial - Z' } });
    fireEvent.change(within(excecoes).getByLabelText('Sistema da exceção'), { target: { value: 'SISGP' } });
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().atribuicoes).toEqual(expect.arrayContaining([{ usuario: 'u-bia', empresas: ['DELTA'], filial: 'Filial - Z', sistema: 'SISGP' }]));
  });

  it('remover uma exceção tira a linha do que é salvo', async () => {
    await abrir();
    const excecoes = cartao('u-ana').querySelector('[data-excecoes]') as HTMLElement;
    fireEvent.click(within(excecoes).getByRole('button', { name: 'Remover exceção' }));
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().atribuicoes.some((a: { filial?: string }) => a.filial === 'Filial - X')).toBe(false);
  });

  it('conflito: mesma empresa, mesma filial e mesmo sistema em dois analistas bloqueia com mensagem', async () => {
    await abrir({ ...cadastroGravado(), atribuicoes: [
      { usuario: 'u-ana', empresas: ['ALFA'], filial: 'Filial - X' },
      { usuario: 'u-bia', empresas: ['ALFA'], filial: 'Filial - X' },
    ] });
    salvarAgora();
    expect(await screen.findByText(/tem mais de um analista para o mesmo escopo/)).toBeTruthy();
    expect(srv.salvar).not.toHaveBeenCalled();
  });

  it('empresa sem nenhum analista aparece como aviso e não bloqueia o salvamento', async () => {
    await abrir();
    const aviso = document.querySelector('[data-empresas-sem-analista]') as HTMLElement;
    expect(aviso.textContent).toContain('DELTA');
    expect(aviso.textContent).not.toMatch(/ALFA|BETA|GAMA/);
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
  });

  it('cartão sem empresas marcadas: mostra o aviso, não gera atribuição e não bloqueia', async () => {
    await abrir();
    fireEvent.click(screen.getByRole('button', { name: '+ Analista' }));
    const novo = document.querySelectorAll('[data-cartao-analista=""]')[0] as HTMLElement;
    expect(within(novo).getByText(/Nenhuma empresa marcada/)).toBeTruthy();
    expect(within(novo).queryAllByRole('button', { pressed: true })).toHaveLength(0);
    fireEvent.change(within(novo).getByLabelText('Usuário do app'), { target: { value: 'u-cai' } });
    fireEvent.change(within(novo).getByLabelText('Aparece no SISGP/IXC como'), { target: { value: 'CAIO' } });
    fireEvent.blur(within(novo).getByLabelText('Aparece no SISGP/IXC como'));
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().analistas.map((a: { usuario: string }) => a.usuario)).toEqual(['u-ana', 'u-bia', 'u-cai']);
    expect(salvo().atribuicoes.some((a: { usuario: string }) => a.usuario === 'u-cai')).toBe(false);
  });

  it('chips são botões com aria-pressed: navegação por teclado e rótulo pelo nome da empresa', async () => {
    await abrir();
    const b = chip('u-bia', 'DELTA');
    expect(b.tagName).toBe('BUTTON');
    expect((b as HTMLButtonElement).type).toBe('button');
    expect(b.getAttribute('aria-pressed')).toBe('false');
    b.focus();
    expect(document.activeElement).toBe(b);
    fireEvent.click(b); // Enter/Espaço num botão nativo disparam o clique
    expect(b.getAttribute('aria-pressed')).toBe('true');
  });

  it('remover analista tira o cartão e as exceções dele do que é salvo', async () => {
    await abrir();
    fireEvent.click(within(cartao('u-bia')).getByRole('button', { name: 'Remover analista' }));
    expect(document.querySelector('[data-cartao-analista="u-bia"]')).toBeNull();
    salvarAgora();
    await waitFor(() => expect(srv.salvar).toHaveBeenCalledTimes(1));
    expect(salvo().analistas.map((a: { usuario: string }) => a.usuario)).toEqual(['u-ana']);
    expect(salvo().atribuicoes.some((a: { usuario: string }) => a.usuario === 'u-bia')).toBe(false);
    expect(document.querySelector('[data-empresas-sem-analista]')!.textContent).toContain('BETA');
  });

  it('mantém a caixa de liberação, os feriados e o botão de salvar', async () => {
    await abrir();
    expect(document.querySelector('[data-liberar-cobranca]')).toBeTruthy();
    expect(screen.getByText('2026-12-25'.split('-').reverse().join('/'))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Salvar cadastro da cobrança' })).toBeTruthy();
  });
});
