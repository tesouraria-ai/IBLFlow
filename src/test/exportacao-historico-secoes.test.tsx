import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { CONFIG_PADRAO } from '@/lib/exportacao-sheets';

const sb = vi.hoisted(() => ({ toasts: [] as string[], estado: null as any, buscarMais: vi.fn(), importarDespesas: vi.fn() }));
vi.mock('@tanstack/react-start', async (orig) => ({ ...(await orig<any>()), useServerFn: (f: any) => f }));
vi.mock('sonner', () => ({
  toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: (m: string) => sb.toasts.push(`info: ${m}`) },
}));
vi.mock('@/lib/exportacao-sheets.functions', () => ({
  lerExportacaoSheets: async () => sb.estado,
  lerHistoricoExportacaoSheets: (...a: unknown[]) => sb.buscarMais(...a),
  salvarExportacaoSheets: async () => ({}),
  iniciarExportacaoSheets: async () => ({ ok: false, resultado: { status: 'erro', erro: 'não usado aqui' } }),
  exportarAbaSheets: async () => ({}),
  importarReceitasSisgpAgora: async () => ({}),
  importarDespesasSisgpAgora: (...a: unknown[]) => sb.importarDespesas(...a),
  salvarUsuariosBloqueadosDespesas: async () => ({}),
  trocarPlanoDespesaSisgpAgora: async () => ({}),
  salvarModoProgramacaoSisgpAgora: async () => ({ modo: 'simulacao' }),
  rodarProgramacaoSisgpAgora: async () => ({ status: 'simulacao' }),
}));

import { ExportacaoSheetsAdmin } from '@/components/exportacao-sheets-admin';

/** Execução de exportação com data distinta (a mais recente tem o índice maior: 1º da lista é a de número `total`). */
const execucao = (n: number) => ({
  em: new Date(Date.UTC(2026, 10, 1, 12, n)).toISOString(), status: 'ok', mes: '2026-11', planilha: `Planilha-${n}`, erro: null, duracaoMs: 1000,
  abas: [{ aba: 'ANALITICO', status: 'ok', quantidade: n, erro: null, duracaoMs: 10 }],
});

const estado = (execucoes: any[], temMais: boolean) => ({
  config: { ...CONFIG_PADRAO, ativo: true, emails: [], janela: { inicio: '07:00', fim: '19:00' }, planilhaId: '' },
  execucoes, receitasHistorico: [], despesasHistorico: [], usuariosBloqueados: [], planosDespesas: [], modoProgramacao: 'simulacao',
  programacaoHistorico: [], credencialConfigurada: true, configProgramacao: { bloquearManualAnalistas: false, modo: 'simulacao' },
  historicoMais: { receitas: false, programacao: false, despesas: false, execucoes: temMais },
});

/** Secção de exportações (a única com itens nos testes) pelo atributo da seção. */
const secaoExecucoes = () => document.querySelector('[data-secao-historico="execucoes"]') as HTMLElement;
const itensExecucoes = () => Array.from(secaoExecucoes().querySelectorAll('[data-execucao]'));

beforeEach(() => {
  sb.toasts = []; sb.buscarMais.mockReset(); sb.importarDespesas.mockReset(); window.localStorage.clear();
  sb.estado = estado([execucao(3), execucao(2), execucao(1)], true);
});

describe('históricos recolhíveis da exportação', () => {
  it('recolhida por padrão: mostra a última execução no cabeçalho e nenhuma linha', async () => {
    render(<ExportacaoSheetsAdmin isAdmin />);
    await screen.findByRole('button', { name: /Atualizar agora/ });
    const secao = secaoExecucoes();
    expect(within(secao).getByRole('button', { name: /Exportações ao Google Sheets/ }).getAttribute('aria-expanded')).toBe('false');
    expect(within(secao).getByText(/Planilha-3/)).toBeTruthy();
    expect(itensExecucoes()).toHaveLength(0);
  });

  it('expandida mostra as 3 mais recentes, e "Ver mais" pede a próxima página (offset 3, 10 itens) e acrescenta', async () => {
    sb.buscarMais.mockResolvedValueOnce({ itens: Array.from({ length: 10 }, (_, i) => execucao(i + 10)).map(e => ({ ...e, planilha: `Extra-${e.abas[0]!.quantidade}` })), temMais: true });
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Exportações ao Google Sheets/ }));
    expect(itensExecucoes()).toHaveLength(3);
    fireEvent.click(within(secaoExecucoes()).getByRole('button', { name: 'Ver mais' }));
    await waitFor(() => expect(itensExecucoes()).toHaveLength(13));
    expect(sb.buscarMais).toHaveBeenCalledWith({ data: { tipo: 'execucoes', offset: 3, limite: 10 } });
  });

  it('"Ver mais" some quando não há mais; "Ver menos" volta para 3', async () => {
    sb.buscarMais
      .mockResolvedValueOnce({ itens: Array.from({ length: 10 }, (_, i) => ({ ...execucao(i + 10), planilha: `P${i}` })), temMais: true })
      .mockResolvedValueOnce({ itens: [{ ...execucao(30), planilha: 'Última' }], temMais: false });
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Exportações ao Google Sheets/ }));
    fireEvent.click(within(secaoExecucoes()).getByRole('button', { name: 'Ver mais' }));
    await waitFor(() => expect(itensExecucoes()).toHaveLength(13));
    fireEvent.click(within(secaoExecucoes()).getByRole('button', { name: 'Ver mais' }));
    await waitFor(() => expect(itensExecucoes()).toHaveLength(14));
    expect(sb.buscarMais).toHaveBeenLastCalledWith({ data: { tipo: 'execucoes', offset: 13, limite: 10 } });
    expect(within(secaoExecucoes()).queryByRole('button', { name: 'Ver mais' })).toBeNull();
    fireEvent.click(within(secaoExecucoes()).getByRole('button', { name: 'Ver menos' }));
    expect(itensExecucoes()).toHaveLength(3);
    expect(within(secaoExecucoes()).queryByRole('button', { name: 'Ver menos' })).toBeNull();
  });

  it('expansão individual mostra o detalhe da execução', async () => {
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Exportações ao Google Sheets/ }));
    const primeira = itensExecucoes()[0] as HTMLDetailsElement;
    expect(primeira.open).toBe(false);
    fireEvent.click(primeira.querySelector('summary')!);
    expect(primeira.open).toBe(true);
    expect(within(primeira).getByText(/ANALITICO: 3/)).toBeTruthy();
  });

  it('lembra se estava aberta (localStorage) e abre já expandida ao voltar', async () => {
    const { unmount } = render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Exportações ao Google Sheets/ }));
    expect(window.localStorage.getItem('cf-exportacao-secao-execucoes')).toBe('1');
    unmount();
    render(<ExportacaoSheetsAdmin isAdmin />);
    await screen.findByRole('button', { name: /Atualizar agora/ });
    expect(itensExecucoes()).toHaveLength(3);
  });

  it('histórico vazio: mensagem "Nenhuma execução ainda" e sem "Ver mais"', async () => {
    sb.estado = estado([], false);
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Exportações ao Google Sheets/ }));
    expect(within(secaoExecucoes()).getAllByText('Nenhuma execução ainda.').length).toBeGreaterThan(0);
    expect(within(secaoExecucoes()).queryByRole('button', { name: 'Ver mais' })).toBeNull();
  });

  it('botões de ação continuam funcionando com o histórico recolhido', async () => {
    sb.importarDespesas.mockResolvedValue({ status: 'ok', criadas: 0, pagas: 0, jaExistentes: 0, totalARevisar: 0 });
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Importar despesas SISGP agora/ }));
    await waitFor(() => expect(sb.importarDespesas).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /Atualizar agora/ })).toBeTruthy();
  });
});
