import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

// Listas de seleção com busca (SelectBusca): o próprio <select>, com a lista de busca por cima. Dados sintéticos.
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike', 'neq', 'maybeSingle']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), signOut: async () => ({}) }, channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {} } };
});
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/lib/lancamento-manual', async orig => ({ ...(await orig<any>()), verificarManualNoExtrato: async () => 'encontrado' }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@tanstack/react-start', async orig => ({ ...(await orig<any>()), useServerFn: () => async () => ({}) }));

import { filtrarOpcoes, lerRecentes, opcaoCasa } from '@/lib/busca-opcoes';
import { SelectBusca } from '@/components/select-busca';
import { useStore } from '@/lib/store';
import { NovoLancamentoDialog } from '@/components/pages/novo-lancamento-dialog';
import { TopBar } from '@/components/top-bar';
import { ContasBancarias } from '@/components/pages/contas-bancarias';

/** Abre a lista do campo digitando (como no teclado), digita o texto e confirma com Enter. */
async function digitarEEscolher(select: HTMLElement, texto: string) {
  fireEvent.keyDown(select, { key: texto[0] });                           // a 1ª letra abre a lista com ela
  const busca = await screen.findByRole('combobox', { name: /^Buscar em / });
  fireEvent.change(busca, { target: { value: texto } });
  fireEvent.keyDown(busca, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('combobox', { name: /^Buscar em / })).toBeNull());
}
const opcoesVisiveis = () => within(screen.getByRole('listbox')).queryAllByRole('option').map(o => o.textContent);

beforeEach(() => { cleanup(); try { localStorage.clear(); } catch { /* */ } });

describe('busca nas opções', () => {
  it('sem acento, sem maiúsculas, sem "Filial - "; código do plano e número da conta', () => {
    expect(opcaoCasa({ value: 'Filial - Açailândia', label: 'Filial - Açailândia' }, 'acail')).toBe(true);
    expect(opcaoCasa({ value: 'x', label: '2.10.4 – Transferencias bancarias entre filiais' }, '2.10')).toBe(true);
    expect(opcaoCasa({ value: 'Aluguel', label: 'Aluguel', busca: '2.6.1' }, '2.6.1')).toBe(true);
    expect(opcaoCasa({ value: '7', label: 'RONDON / 24278-0' }, '24278')).toBe(true);
    expect(opcaoCasa({ value: '7', label: 'PARAGOMINAS (IBL) / 14455-0' }, 'ibl paragom')).toBe(true);   // todas as palavras
    expect(opcaoCasa({ value: '7', label: 'PARAGOMINAS (IBL) / 14455-0' }, 'ibl capanema')).toBe(false);
    expect(filtrarOpcoes([{ value: 'a', label: 'Filial - Santa Inês' }, { value: 'b', label: 'Filial - Inês Nova' }], 'ines').map(o => o.value)).toEqual(['b', 'a']); // começa por → antes
  });
});

function Exemplo({ opcoes, inicial = '' }: { opcoes: [string, string][]; inicial?: string }) {
  const [v, setV] = useState(inicial);
  return (
    <div>
      <SelectBusca aria-label="Filial" value={v} onChange={e => setV(e.target.value)} className="field"><option value="">Todas</option>{opcoes.map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}</SelectBusca>
      <input aria-label="Próximo campo" />
      <output data-valor>{v}</output>
    </div>
  );
}
const FILIAIS: [string, string][] = ['Açailândia', 'Balsas', 'Imperatriz', 'Santa Inês', 'Marabá'].map(n => [`Filial - ${n}`, `Filial - ${n}`]);
const valor = () => document.querySelector('[data-valor]')!.textContent;

describe('SelectBusca', () => {
  it('clicar abre a lista inteira (sem digitar); digitar filtra; apagar volta tudo; Enter escolhe', async () => {
    render(<Exemplo opcoes={FILIAIS} />);
    const sel = screen.getByLabelText('Filial');
    expect(sel.tagName).toBe('SELECT');                                     // mesmo campo (visual e valor) de antes
    fireEvent.mouseDown(sel, { button: 0 });
    expect(opcoesVisiveis()).toEqual(['Todas', ...FILIAIS.map(f => f[1])]);
    const busca = screen.getByRole('combobox', { name: 'Buscar em Filial' });
    fireEvent.change(busca, { target: { value: 'acail' } });
    expect(opcoesVisiveis()).toEqual(['Filial - Açailândia']);
    fireEvent.change(busca, { target: { value: '' } });
    expect(opcoesVisiveis()).toHaveLength(6);
    fireEvent.change(busca, { target: { value: 'santa ines' } });
    fireEvent.keyDown(busca, { key: 'Enter' });
    await waitFor(() => expect(valor()).toBe('Filial - Santa Inês'));
    expect((sel as HTMLSelectElement).value).toBe('Filial - Santa Inês');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('setas navegam; Esc fecha sem mudar; texto fora da lista não grava nada', async () => {
    render(<Exemplo opcoes={FILIAIS} inicial="Filial - Balsas" />);
    const sel = screen.getByLabelText('Filial');
    fireEvent.keyDown(sel, { key: 'ArrowDown' });
    const busca = screen.getByRole('combobox', { name: 'Buscar em Filial' });
    expect(within(screen.getByRole('listbox')).getByRole('option', { selected: true }).textContent).toBe('Filial - Balsas');
    fireEvent.keyDown(busca, { key: 'ArrowDown' });
    fireEvent.keyDown(busca, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(valor()).toBe('Filial - Balsas');
    fireEvent.keyDown(sel, { key: 'x' });
    const busca2 = screen.getByRole('combobox', { name: 'Buscar em Filial' });
    fireEvent.change(busca2, { target: { value: 'xyz' } });
    expect(screen.getByText('Nada encontrado.')).toBeTruthy();
    fireEvent.keyDown(busca2, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(valor()).toBe('Filial - Balsas');
  });

  it('Tab escolhe o destacado e vai para o próximo campo', async () => {
    render(<Exemplo opcoes={FILIAIS} />);
    fireEvent.keyDown(screen.getByLabelText('Filial'), { key: 'i' });
    const busca = screen.getByRole('combobox', { name: 'Buscar em Filial' });
    fireEvent.change(busca, { target: { value: 'imper' } });
    fireEvent.keyDown(busca, { key: 'Tab' });
    await waitFor(() => expect(valor()).toBe('Filial - Imperatriz'));
    expect(document.activeElement).toBe(screen.getByLabelText('Próximo campo'));
  });

  it('foco pelo Tab abre a lista; foco automático (ex.: diálogo abrindo) não', async () => {
    render(<Exemplo opcoes={FILIAIS} />);
    const sel = screen.getByLabelText('Filial');
    const agora = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);   // longe do último Tab
    act(() => sel.focus());
    expect(screen.queryByRole('listbox')).toBeNull();
    agora.mockRestore();
    act(() => { (document.activeElement as HTMLElement)?.blur(); });
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => sel.focus());
    expect(await screen.findByRole('listbox')).toBeTruthy();
  });

  it('listas longas: os recentes do usuário no topo', async () => {
    const muitas: [string, string][] = Array.from({ length: 15 }, (_, i) => [`c${i}`, `Conta ${String(i).padStart(2, '0')}`]);
    render(<Exemplo opcoes={muitas} />);
    const sel = screen.getByLabelText('Filial');
    await digitarEEscolher(sel, 'Conta 12');
    expect(lerRecentes('Filial')).toEqual(['c12']);
    fireEvent.mouseDown(sel, { button: 0 });
    expect(opcoesVisiveis().slice(0, 2)).toEqual(['Conta 12', 'Todas']);    // "Recentes" e depois a lista toda
  });
});

describe('Novo lançamento: todos os campos de lista pelo teclado (digitar + Enter)', () => {
  it('Empresa, Filial, Competência, Classificação, Plano, Forma de pagamento e Banco', async () => {
    const criados: any[] = [];
    useStore.setState({
      empresas: [{ id: 1, nome: 'RA' }], empresaSelecionada: 'Todas',
      bancos: [{ id: 7, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0, tipo: 'banco' }, { id: 8, nome: 'BALSAS / 38356-2', empresaNome: 'RA', filial: 'Filial - Balsas', saldoInicial: 0, tipo: 'banco' }],
      planoDespesas: [{ codigo: '2.6.1', nome: 'Aluguel', categoria: 'OUTRAS DESPESAS C/ IMÓVEIS' }, { codigo: '2.6.2', nome: 'Condomínio', categoria: 'OUTRAS DESPESAS C/ IMÓVEIS' }],
      planoReceitas: [], addMovimentos: (m: any[]) => { criados.push(...m); },
    } as any);
    render(<NovoLancamentoDialog tipo="despesa" onClose={() => {}} />);
    const campo = (rotulo: string) => screen.getByText(rotulo).closest('label')!.querySelector('select') as HTMLSelectElement;
    await digitarEEscolher(campo('Empresa *'), 'ra');
    await digitarEEscolher(campo('Filial da despesa *'), 'acail');
    await digitarEEscolher(screen.getByLabelText('Competência'), '10/2026');
    await digitarEEscolher(campo('Classificação · Plano *'), '2.6.2'); // campo único: busca também pelo código do plano
    await digitarEEscolher(campo('Forma de pagamento *'), 'pix');
    await digitarEEscolher(campo('Banco ou caixa da empresa (opcional até pagar)'), '21754');
    expect([campo('Empresa *'), campo('Filial da despesa *'), screen.getByLabelText('Competência'), campo('Classificação · Plano *'), campo('Forma de pagamento *'), campo('Banco ou caixa da empresa (opcional até pagar)')].map(s => (s as HTMLSelectElement).value))
      .toEqual(['RA', 'Filial - Açailândia', '2026-10', 'OUTRAS DESPESAS C/ IMÓVEIS\u0001Condomínio', 'Pix', 'AÇAILÂNDIA / 21754-9']);
    fireEvent.change(screen.getByPlaceholderText(/Descrição, código de barras/), { target: { value: 'Condomínio da loja' } });
    fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '350,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar lançamento' }));
    await waitFor(() => expect(criados).toHaveLength(1));
    expect(criados[0]).toMatchObject({ empresaNome: 'RA', filial: 'Filial - Açailândia', competencia: '2026-10', classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Condomínio', formaPagamento: 'Pix', banco: 'AÇAILÂNDIA / 21754-9', valor: 350 });
  });

  it('campo único Classificação · Plano: despesa só mostra despesas, receita só receitas; "energia" acha "OUTRAS DESPESAS C/ IMÓVEIS · Energia"', () => {
    useStore.setState({ empresas: [{ id: 1, nome: 'RA' }], bancos: [],
      planoDespesas: [{ codigo: '2.6.1', nome: 'Aluguel', categoria: 'OUTRAS DESPESAS C/ IMÓVEIS' }, { codigo: '2.6.3', nome: 'Energia', categoria: 'OUTRAS DESPESAS C/ IMÓVEIS' }, { codigo: '2.10.1', nome: 'Repasse enviado', categoria: 'REPASSES ( D )' }],
      planoReceitas: [{ codigo: '1.1.1', nome: 'Mensalidades', categoria: 'RECEITAS' }, { codigo: '1.3.1', nome: 'Repasse recebido', categoria: 'REPASSES ( C )' }] } as any);
    const { unmount } = render(<NovoLancamentoDialog tipo="despesa" onClose={() => {}} />);
    const campoUnico = () => screen.getByText('Classificação · Plano *').closest('label')!.querySelector('select') as HTMLSelectElement;
    expect(screen.queryByText('Classificação *')).toBeNull(); // sem o par de campos separado
    expect(screen.queryByText('Plano de contas *')).toBeNull();
    fireEvent.mouseDown(campoUnico(), { button: 0 });
    expect(opcoesVisiveis().slice(1)).toEqual(['OUTRAS DESPESAS C/ IMÓVEIS · Aluguel', 'OUTRAS DESPESAS C/ IMÓVEIS · Energia', 'REPASSES ( D ) · Repasse enviado']);
    fireEvent.change(screen.getByRole('combobox', { name: /^Buscar em / }), { target: { value: 'energia' } });
    expect(opcoesVisiveis()).toEqual(['OUTRAS DESPESAS C/ IMÓVEIS · Energia']);
    fireEvent.keyDown(screen.getByRole('combobox', { name: /^Buscar em / }), { key: 'Escape' });
    unmount();
    render(<NovoLancamentoDialog tipo="receita" onClose={() => {}} />);
    fireEvent.mouseDown(campoUnico(), { button: 0 });
    expect(opcoesVisiveis().slice(1)).toEqual(['RECEITAS · Mensalidades', 'REPASSES ( C ) · Repasse recebido']);
  });
});

describe('campos dependentes pelo teclado (Tab/Enter atualizam o filho na hora)', () => {
  const montar = () => {
    useStore.setState({
      empresas: [{ id: 1, nome: 'RA' }, { id: 2, nome: 'IBL NET' }], empresaSelecionada: 'Todas',
      bancos: [
        { id: 7, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0, tipo: 'banco' },
        { id: 9, nome: 'PARAGOMINAS (IBL) / 14455-0', empresaNome: 'IBL NET', filial: 'Filial - Paragominas (IBL)', saldoInicial: 0, tipo: 'banco' },
      ],
      planoDespesas: [
        { codigo: '2.1.1', nome: 'Combustível', categoria: 'CUSTOS COM VEICULOS' }, { codigo: '2.1.2', nome: 'Manutenção de veículos', categoria: 'CUSTOS COM VEICULOS' },
        { codigo: '2.6.1', nome: 'Aluguel', categoria: 'OUTRAS DESPESAS C/ IMÓVEIS' },
      ],
      planoReceitas: [], addMovimentos: () => {},
    } as any);
    render(<NovoLancamentoDialog tipo="despesa" onClose={() => {}} />);
  };
  const campo = (rotulo: string) => screen.getByText(rotulo).closest('label')!.querySelector('select') as HTMLSelectElement;
  /** Digita no campo e confirma com Tab (o foco vai para o próximo campo). */
  const digitarETab = async (select: HTMLElement, texto: string) => {
    fireEvent.keyDown(select, { key: texto[0] });
    const busca = await screen.findByRole('combobox', { name: /^Buscar em / });
    fireEvent.change(busca, { target: { value: texto } });
    fireEvent.keyDown(busca, { key: 'Tab' });
  };
  const listaAberta = async (rotulo: string) => within(await screen.findByRole('listbox', { name: `Opções de ${rotulo}` })).queryAllByRole('option').map(o => o.textContent);

  it('Empresa "ibl" + Tab: a Filial (próximo campo) abre só com as filiais da IBL NET', async () => {
    montar();
    await digitarETab(campo('Empresa *'), 'ibl');
    expect(campo('Empresa *').value).toBe('IBL NET');
    const filiais = await listaAberta('Filial da despesa *');
    expect(filiais).toContain('Filial - Paragominas (IBL)');
    expect(filiais).toContain('Filial - Tailândia');
    expect(filiais.some(f => /Açailândia|João Lisboa|Marabá/.test(String(f)))).toBe(false);
    // o Banco/caixa também segue a empresa
    fireEvent.keyDown(screen.getByRole('combobox', { name: /^Buscar em / }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    fireEvent.mouseDown(campo('Banco ou caixa da empresa (opcional até pagar)'), { button: 0 });
    expect(opcoesVisiveis()).toEqual(['Selecione a conta da empresa', 'PARAGOMINAS (IBL) / 14455-0']);
  });

  it('Classificação · Plano: "custos com ve" + Tab escolhe o primeiro plano dessa classificação e grava os dois campos', async () => {
    montar();
    fireEvent.keyDown(campo('Classificação · Plano *'), { key: 'c' });
    const busca = await screen.findByRole('combobox', { name: /^Buscar em / });
    fireEvent.change(busca, { target: { value: 'custos com ve' } });
    expect(await listaAberta('Classificação · Plano')).toEqual(['CUSTOS COM VEICULOS · Combustível', 'CUSTOS COM VEICULOS · Manutenção de veículos']);
    fireEvent.keyDown(busca, { key: 'Tab' });
    expect(campo('Classificação · Plano *').value).toBe('CUSTOS COM VEICULOS\u0001Combustível');
  });

  it('Tab sem digitar mantém o valor; trocar a empresa limpa a filial que não é dela ("Selecione…")', async () => {
    montar();
    await digitarEEscolher(campo('Empresa *'), 'ra');
    await digitarEEscolher(campo('Filial da despesa *'), 'acail');
    expect(campo('Filial da despesa *').value).toBe('Filial - Açailândia');
    // Tab sem digitar: mantém
    fireEvent.keyDown(campo('Filial da despesa *'), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('combobox', { name: /^Buscar em / }), { key: 'Tab' });
    await waitFor(() => expect(screen.queryByRole('listbox', { name: /Filial/ })).toBeNull());
    expect(campo('Filial da despesa *').value).toBe('Filial - Açailândia');
    // troca de empresa
    await digitarEEscolher(campo('Empresa *'), 'ibl');
    expect(campo('Filial da despesa *').value).toBe('');
    expect(campo('Filial da despesa *').selectedOptions[0]?.textContent).toBe('Selecione a filial');
  });
});

describe('Editar lançamento: trocar a empresa limpa filial e banco que não são dela', () => {
  it('RA → IBL NET pelo teclado: filial e banco em branco ("Selecione"); a lista de filial é a da IBL NET', async () => {
    const { EditarLancamentoDialog } = await import('@/components/editar-lancamento-dialog');
    const bancos = [
      { id: 7, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0, tipo: 'banco' },
      { id: 9, nome: 'PARAGOMINAS (IBL) / 14455-0', empresaNome: 'IBL NET', filial: 'Filial - Paragominas (IBL)', saldoInicial: 0, tipo: 'banco' },
    ];
    let ultimo: any = null;
    function Tela() {
      const [form, setForm] = useState<any>({ item: 'Aluguel', empresa: 'RA', filial: 'Filial - Açailândia', banco: 'AÇAILÂNDIA / 21754-9', classificacao: '', planoContas: '' });
      ultimo = form;
      return <EditarLancamentoDialog m={{ id: 'x1', item: 'Aluguel', empresaNome: 'RA' }} form={form} setForm={setForm} sentido="saida" planos={[]} bancos={bancos as any}
        empresas={[{ nome: 'RA' }, { nome: 'IBL NET' }]} isAdmin onSalvar={() => {}} onCancelar={() => {}} alterado={false} onAtualizar={() => {}} />;
    }
    render(<Tela />);
    await digitarEEscolher(screen.getByLabelText('Empresa'), 'ibl');
    expect(ultimo).toMatchObject({ empresa: 'IBL NET', filial: '', banco: '' });
    expect((screen.getByLabelText('Filial') as HTMLSelectElement).value).toBe('');
    fireEvent.mouseDown(screen.getByLabelText('Filial'), { button: 0 });
    expect(opcoesVisiveis()).toContain('Filial - Paragominas (IBL)');
    expect(opcoesVisiveis()).not.toContain('Filial - Açailândia');
  });
});
