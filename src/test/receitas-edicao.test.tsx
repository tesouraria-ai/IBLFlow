import { render, screen, fireEvent } from '@testing-library/react';
import { vi, it, expect } from 'vitest';
import { waitFor, within, cleanup } from '@testing-library/react';

const mover = vi.hoisted(() => vi.fn());
vi.mock('@/lib/correcoes-pagamentos.functions', () => ({ moverEmpresa: mover }));
vi.mock('@tanstack/react-start', async importOriginal => ({ ...(await importOriginal<typeof import('@tanstack/react-start')>()), useServerFn: (f: unknown) => f }));

// Perfil do usuário nos testes: admin (padrão), aprovador ou analista.
const perfil = vi.hoisted(() => ({ admin: true, aprovador: true }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => perfil.admin, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => perfil.admin || perfil.aprovador, consultarPodeAprovar: async () => perfil.admin || perfil.aprovador, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
const definirPerfil = (p: 'admin' | 'aprovador' | 'analista') => { perfil.admin = p === 'admin'; perfil.aprovador = p === 'aprovador'; };
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ update: () => ({ eq: () => ({ then: () => {} }) }) }) } }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';

// Regressão: abrir a edição quebrava a página ("Objects are not valid as a React child") porque
// a lista de planos renderizava o objeto do catálogo em vez do nome.
it('abre a edição de receita e lista os planos pelo nome', () => {
  const hoje = new Date().toISOString().slice(0, 10);
  useStore.setState({
    empresaSelecionada: 'Todas',
    mesAno: hoje.slice(0, 7), // a tela mostra o mês do topo
    modoCompetencia: false, dataReferencia: 'pagamento',
    bancos: [],
    planoReceitas: [{ codigo: '1.1.1', nome: 'Cartão', categoria: 'RECEITAS', codigoCategoria: '1.1' }],
    periodos: { [`pagamento:${hoje.slice(0, 7)}`]: { status: 'ok', movimentos: [{ id: 'r1', dataLancamento: hoje, dataVencimento: hoje, classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', banco: 'X', filial: 'F', valor: 10, status: 'pendente' }] } },
  } as any);
  render(<Receitas />);
  fireEvent.click(screen.getByTitle('Editar'));
  // campo único Classificação · Plano (rótulo "CLASSIFICAÇÃO · Plano")
  expect(screen.getByRole('option', { name: 'RECEITAS · Cartão' })).toBeTruthy();
});

it('salva a nova empresa da receita no mesmo lançamento após confirmação', async () => {
  cleanup();
  const hoje = new Date().toISOString().slice(0, 10);
  const original: any = { id: 'r-mover', empresaNome: 'LA TELECOM', filial: 'Augusto Correa', dataLancamento: hoje, dataVencimento: hoje, classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda teste', valor: 10, status: 'pendente' };
  const aplicar = vi.fn();
  mover.mockResolvedValue({ ...original, empresaNome: 'RA' });
  useStore.setState({ empresaSelecionada: 'Todas', empresas: [{ nome: 'LA TELECOM' }, { nome: 'RA TELECOM' }], mesAno: hoje.slice(0, 7), modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], aplicarMovimentos: aplicar, periodos: { [`pagamento:${hoje.slice(0, 7)}`]: { status: 'ok', movimentos: [original] } } } as any);
  render(<Receitas />);
  fireEvent.click(screen.getByTitle('Editar'));
  const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
  // A lista mostra o nome usado nos lançamentos (RA), não o do cadastro (RA TELECOM); a original abre como LA.
  expect((within(dlg).getByLabelText('Empresa') as HTMLSelectElement).value).toBe('LA');
  expect([...(within(dlg).getByLabelText('Empresa') as HTMLSelectElement).options].map(o => o.value).filter(Boolean)).toEqual(['LA', 'RA']);
  fireEvent.change(within(dlg).getByLabelText('Empresa'), { target: { value: 'RA' } });
  fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(aplicar).toHaveBeenCalledWith([expect.objectContaining({ id: 'r-mover', empresaNome: 'RA', filial: 'Augusto Correa', valor: 10 })]));
  expect(mover).toHaveBeenCalledWith({ data: expect.objectContaining({ id: 'r-mover', empresa: 'RA' }) });
});

it('"Entra no resumo do fechamento?": numa receita que já soma nas receitas mostra o aviso e não deixa salvar; num repasse grava a marcação', async () => {
  cleanup();
  const hoje = new Date().toISOString().slice(0, 10);
  const cartao: any = { id: 'r-cartao', empresaNome: 'RA', dataLancamento: hoje, dataVencimento: hoje, classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda cartão', valor: 10, status: 'pendente' };
  const repasse: any = { id: 'r-repasse', empresaNome: 'RA', dataLancamento: hoje, dataVencimento: hoje, classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'Repasse Coelho', valor: 20, status: 'pendente' };
  const update = vi.fn();
  useStore.setState({ empresaSelecionada: 'Todas', empresas: [{ nome: 'RA TELECOM' }], mesAno: hoje.slice(0, 7), modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], updateMovimento: update, periodos: { [`pagamento:${hoje.slice(0, 7)}`]: { status: 'ok', movimentos: [cartao, repasse] } } } as any);
  render(<Receitas />);
  const editar = (item: string) => fireEvent.click(within(screen.getByText(item).closest('tr')!).getByTitle('Editar'));
  editar('Venda cartão');
  let dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
  const marca = within(dlg).getByLabelText('Entra no resumo do fechamento?') as HTMLInputElement;
  expect(marca.checked).toBe(false);
  fireEvent.click(marca);
  expect(within(dlg).getByRole('alert').textContent).toMatch(/já entra nas receitas e seria contado duas vezes/);
  expect((within(dlg).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(dlg).getByRole('button', { name: 'Cancelar' }));
  editar('Repasse Coelho');
  dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
  fireEvent.click(within(dlg).getByLabelText('Entra no resumo do fechamento?'));
  expect(within(dlg).queryByRole('alert')).toBeNull();
  fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(update).toHaveBeenCalledWith('r-repasse', expect.objectContaining({ entraResumoFechamento: true })));
  expect(update.mock.calls[0]![1]).not.toHaveProperty('empresa');
});

it('edição: filial fora do cadastro mostra "Empresa/filial não cadastrada" e não deixa salvar; escolhida uma do cadastro, salva o nome exato', async () => {
  cleanup();
  const hoje = new Date().toISOString().slice(0, 10);
  const r: any = { id: 'r-filial', empresaNome: 'RA', filial: 'Cidade Inexistente', dataLancamento: hoje, dataVencimento: hoje, classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda filial', valor: 10, status: 'pendente' };
  const update = vi.fn();
  useStore.setState({ empresaSelecionada: 'Todas', empresas: [{ nome: 'RA TELECOM' }], mesAno: hoje.slice(0, 7), modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], updateMovimento: update, periodos: { [`pagamento:${hoje.slice(0, 7)}`]: { status: 'ok', movimentos: [r] } } } as any);
  render(<Receitas />);
  fireEvent.click(screen.getByTitle('Editar'));
  const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
  expect(dlg.querySelector('[data-filial-nao-cadastrada]')!.textContent).toMatch(/^Empresa\/filial não cadastrada: filial "Cidade Inexistente" em RA/);
  expect((within(dlg).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(dlg).getByLabelText('Filial'), { target: { value: 'Filial - Açailândia' } });
  expect(dlg.querySelector('[data-filial-nao-cadastrada]')).toBeNull();
  fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(update).toHaveBeenCalledWith('r-filial', expect.objectContaining({ filial: 'Filial - Açailândia' })));
});

// ---------- "Entra no resumo do fechamento?" por perfil ----------
const preparar = (movimentos: any[], update = vi.fn()) => {
  const hoje = new Date().toISOString().slice(0, 10);
  useStore.setState({ empresaSelecionada: 'Todas', empresas: [{ nome: 'RA TELECOM' }], mesAno: hoje.slice(0, 7), modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], updateMovimento: update, periodos: { [`pagamento:${hoje.slice(0, 7)}`]: { status: 'ok', movimentos: movimentos.map(m => ({ dataLancamento: hoje, dataVencimento: hoje, ...m })) } } } as any);
  return update;
};
const repasse = (x: Record<string, unknown> = {}) => ({ id: 'rp', empresaNome: 'RA', classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'Repasse Coelho', valor: 20, status: 'pendente', ...x });

it('analista: sem caixa nem texto; lançamento marcado mostra só a etiqueta; salvar outros campos mantém a flag', async () => {
  cleanup(); definirPerfil('analista');
  try {
    const update = preparar([repasse({ entraResumoFechamento: true })]);
    render(<Receitas />);
    expect(screen.queryByLabelText('Filtrar por resumo do fechamento')).toBeNull();     // filtro só para admin/aprovador
    fireEvent.click(screen.getByTitle('Editar'));
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    expect(within(dlg).queryByLabelText('Entra no resumo do fechamento?')).toBeNull();
    expect(within(dlg).queryByText(/só acrescenta o lançamento à guia Resumo saldos/)).toBeNull();
    expect(dlg.querySelector('[data-etiqueta-resumo]')!.textContent).toBe('No resumo do fechamento');
    fireEvent.change(within(dlg).getByLabelText('Descrição'), { target: { value: 'Repasse Coelho (corrigido)' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![1]).toMatchObject({ item: 'Repasse Coelho (corrigido)' });
    expect(update.mock.calls[0]![1]).not.toHaveProperty('entraResumoFechamento');      // não desmarca
  } finally { definirPerfil('admin'); }
});

it('analista: lançamento não marcado não mostra etiqueta; a coluna "Resumo do fechamento" não está no seletor', () => {
  cleanup(); definirPerfil('analista');
  try {
    preparar([repasse()]);
    render(<Receitas />);
    expect(screen.queryByLabelText('Mostrar Resumo do fechamento')).toBeNull();
    fireEvent.click(screen.getByTitle('Editar'));
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    expect(dlg.querySelector('[data-etiqueta-resumo]')).toBeNull();
    expect(within(dlg).queryByLabelText('Entra no resumo do fechamento?')).toBeNull();
  } finally { definirPerfil('admin'); }
});

it('aprovador: vê a caixa e o filtro e marca a flag', async () => {
  cleanup(); definirPerfil('aprovador');
  try {
    const update = preparar([repasse()]);
    render(<Receitas />);
    expect(screen.getByLabelText('Filtrar por resumo do fechamento')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Editar'));
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    fireEvent.click(within(dlg).getByLabelText('Entra no resumo do fechamento?'));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('rp', expect.objectContaining({ entraResumoFechamento: true })));
  } finally { definirPerfil('admin'); }
});

it('admin: desmarca a flag de um lançamento marcado', async () => {
  cleanup(); definirPerfil('admin');
  const update = preparar([repasse({ entraResumoFechamento: true })]);
  render(<Receitas />);
  fireEvent.click(screen.getByTitle('Editar'));
  const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
  const caixa = within(dlg).getByLabelText('Entra no resumo do fechamento?') as HTMLInputElement;
  expect(caixa.checked).toBe(true);
  fireEvent.click(caixa);
  fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(update).toHaveBeenCalledWith('rp', expect.objectContaining({ entraResumoFechamento: false })));
});


it('aprovador: ao marcar a flag, "Descrição no resumo" vem com a sugestão (RENTAB → RECEITA RENTABILIDADE), pode trocar, e é gravada', async () => {
  cleanup(); definirPerfil('aprovador');
  try {
    const update = preparar([repasse({ id: 'rt', classificacao: 'RECEITAS', planoContas: 'Outras Receitas', item: 'RENTAB.INVEST FACILCRED' })]);
    render(<Receitas />);
    fireEvent.click(screen.getByTitle('Editar'));
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    expect(within(dlg).queryByLabelText('Descrição no resumo')).toBeNull();          // só com a flag marcada
    fireEvent.click(within(dlg).getByLabelText('Entra no resumo do fechamento?'));
    const campo = within(dlg).getByLabelText('Descrição no resumo') as HTMLInputElement;
    expect(campo.value).toBe('RECEITA RENTABILIDADE');
    fireEvent.change(campo, { target: { value: 'receita aplicação' } });
    expect(campo.value).toBe('RECEITA APLICAÇÃO');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('rt', expect.objectContaining({ entraResumoFechamento: true, descricaoResumoFechamento: 'RECEITA APLICAÇÃO' })));
  } finally { definirPerfil('admin'); }
});

it('ação em lote (admin/aprovador): mesma "Descrição no resumo" nos selecionados marcados; analista não vê a ação', async () => {
  cleanup(); definirPerfil('admin');
  const update = preparar([repasse({ id: 'm1', item: 'Rend 1', entraResumoFechamento: true }), repasse({ id: 'm2', item: 'Rend 2', entraResumoFechamento: true }), repasse({ id: 'n1', item: 'Sem flag' })]);
  render(<Receitas />);
  for (const item of ['Rend 1', 'Rend 2', 'Sem flag']) fireEvent.click(screen.getByLabelText(`Selecionar ${item}`));
  const botao = screen.getByRole('button', { name: /Descrição no resumo \(2\)/ });
  fireEvent.click(botao);
  fireEvent.change(screen.getByLabelText('Descrição no resumo (em lote)'), { target: { value: 'receita rentabilidade' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar em 2' }));
  expect(update.mock.calls.map(c => [c[0], c[1]])).toEqual([['m1', { descricaoResumoFechamento: 'RECEITA RENTABILIDADE' }], ['m2', { descricaoResumoFechamento: 'RECEITA RENTABILIDADE' }]]);
  cleanup(); definirPerfil('analista');
  try {
    preparar([repasse({ id: 'm1', item: 'Rend 1', entraResumoFechamento: true })]);
    render(<Receitas />);
    fireEvent.click(screen.getByLabelText('Selecionar Rend 1'));
    expect(screen.queryByRole('button', { name: /Descrição no resumo/ })).toBeNull();
  } finally { definirPerfil('admin'); }
});
