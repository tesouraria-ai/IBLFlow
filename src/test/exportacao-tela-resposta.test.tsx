import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CONFIG_PADRAO } from '@/lib/exportacao-sheets';

const sb = vi.hoisted(() => ({ toasts: [] as string[], iniciar: vi.fn(), aba: vi.fn(), estado: null as any }));
vi.mock('@tanstack/react-start', async (orig) => ({ ...(await orig<any>()), useServerFn: (f: any) => f }));
vi.mock('sonner', () => ({
  toast: {
    success: (m: string) => sb.toasts.push(`ok: ${m}`),
    error: (m: string) => sb.toasts.push(`erro: ${m}`),
    info: (m: string) => sb.toasts.push(`info: ${m}`),
  },
}));
vi.mock('@/lib/exportacao-sheets.functions', () => ({
  lerExportacaoSheets: async () => sb.estado,
  lerHistoricoExportacaoSheets: async () => ({ itens: [], temMais: false }),
  salvarExportacaoSheets: async () => ({}),
  iniciarExportacaoSheets: (...a: unknown[]) => sb.iniciar(...a),
  exportarAbaSheets: (...a: unknown[]) => sb.aba(...a),
  importarReceitasSisgpAgora: async () => ({}),
  importarDespesasSisgpAgora: async () => ({}),
  salvarUsuariosBloqueadosDespesas: async () => ({}),
  trocarPlanoDespesaSisgpAgora: async () => ({}),
  salvarModoProgramacaoSisgpAgora: async () => ({ modo: 'simulacao' }),
  rodarProgramacaoSisgpAgora: async () => ({ status: 'simulacao' }),
}));

import { ExportacaoSheetsAdmin, TEXTO_DEMORA_EXPORTACAO } from '@/components/exportacao-sheets-admin';

const estado = () => ({
  config: { ...CONFIG_PADRAO, ativo: true, emails: [], janela: { inicio: '07:00', fim: '19:00' }, planilhaId: '' },
  execucoes: [], receitasHistorico: [], despesasHistorico: [], usuariosBloqueados: ['DENISE'], planosDespesas: [], modoProgramacao: 'simulacao', programacaoHistorico: [], credencialConfigurada: true,
});

beforeEach(() => { sb.toasts = []; sb.iniciar.mockReset(); sb.aba.mockReset(); sb.estado = estado(); });

const ABAS = ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'] as const;
const iniciado = { ok: true, execucaoId: 'exec-1', ano: 2026, mes: 11, planilha: 'P', abas: [...ABAS] };
const resultadoAba = (aba: string, concluida: boolean, status = 'ok') => ({ aba: { aba, status: 'ok', quantidade: 1, erro: null, duracaoMs: 5 }, resultado: { status, mes: '2026-11', planilha: 'P', em: '', abas: [], erro: null }, concluida });

describe('tela da exportação com resposta vazia ou falha de rede', () => {
  it('resposta vazia ao iniciar não quebra a tela: mensagem de demora, sem erro de JavaScript', async () => {
    sb.iniciar.mockResolvedValue(undefined);
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Atualizar agora/ }));
    await waitFor(() => expect(sb.toasts).toContain(`info: ${TEXTO_DEMORA_EXPORTACAO}`));
    expect(sb.toasts.join(' ')).not.toMatch(/reading 'status'|Cannot read/);
  });

  it('erro de rede ao iniciar: mensagem clara, não a mensagem técnica', async () => {
    sb.iniciar.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Atualizar agora/ }));
    await waitFor(() => expect(sb.toasts).toContain(`info: ${TEXTO_DEMORA_EXPORTACAO}`));
    expect(sb.toasts.join(' ')).not.toMatch(/Failed to fetch/);
  });

  it('"já em andamento" tem mensagem própria (não é erro) e não chama nenhuma aba', async () => {
    sb.iniciar.mockResolvedValueOnce({ ok: false, resultado: { status: 'ja_em_andamento', erro: 'Já há uma exportação em andamento para esta planilha. Confira o histórico.', mes: '2026-11', planilha: 'P', em: '', abas: [] } });
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Atualizar agora/ }));
    await waitFor(() => expect(sb.toasts.some(t => t.startsWith('info: Já há uma exportação'))).toBe(true));
    expect(sb.toasts.some(t => t.startsWith('erro:'))).toBe(false);
    expect(sb.aba).not.toHaveBeenCalled();
  });

  it('uma aba por chamada, na ordem; para na última; mostra o progresso e segura os botões enquanto roda', async () => {
    sb.iniciar.mockResolvedValueOnce(iniciado);
    let liberar!: (v: unknown) => void;
    sb.aba.mockImplementation(({ data }: { data: { aba: string } }) => (data.aba === 'Em aberto'
      ? new Promise(r => { liberar = r; })
      : Promise.resolve(resultadoAba(data.aba, data.aba === 'Receitas IXC'))));
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Atualizar agora/ }));
    await waitFor(() => expect(screen.getByText('Exportando Em aberto (2 de 4)…')).toBeTruthy());
    expect((screen.getByRole('button', { name: /Atualizar agora/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Reprocessar mês/ }) as HTMLButtonElement).disabled).toBe(true);
    liberar(resultadoAba('Em aberto', false));
    await waitFor(() => expect(sb.aba).toHaveBeenCalledTimes(4));
    expect(sb.aba.mock.calls.map(c => c[0].data.aba)).toEqual(['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC']);
    expect(sb.aba.mock.calls.every(c => c[0].data.execucaoId === 'exec-1')).toBe(true);
    await waitFor(() => expect(screen.queryByText(/Exportando /)).toBeNull());
    expect((screen.getByRole('button', { name: /Atualizar agora/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('se a exportação termina antes de todas as abas (ex.: planilha não existe), não chama as demais', async () => {
    sb.iniciar.mockResolvedValueOnce(iniciado);
    sb.aba.mockResolvedValueOnce(resultadoAba('ANALITICO', true, 'erro'));
    render(<ExportacaoSheetsAdmin isAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: /Atualizar agora/ }));
    await waitFor(() => expect(sb.aba).toHaveBeenCalledTimes(1));
    expect(sb.toasts.some(t => t.startsWith('erro:'))).toBe(true);
  });
});
