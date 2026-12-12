import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const servidor = vi.hoisted(() => ({
  ativa: true,
  copiarLote: vi.fn(),
  resumo: vi.fn(),
}));

vi.mock('@/lib/migracao-dados.functions', () => ({
  migracaoStatus: async () => ({ ativa: servidor.ativa }),
  migracaoResumo: (...a: unknown[]) => servidor.resumo(...a),
  migracaoCopiarLote: (...a: unknown[]) => servidor.copiarLote(...a),
}));

import { MigracaoDadosSecao } from '@/components/migracao-dados-admin';

const resumoPadrao = {
  tabelas: [
    { tabela: 'bancos', copiavel: true, origem: 3, local: 0, diferenca: 3 },
    { tabela: 'saldos_grupos', copiavel: true, origem: 10, local: 0, diferenca: 10 },
  ],
};

beforeEach(() => {
  try { localStorage.clear(); } catch { /* */ }
  servidor.ativa = true;
  servidor.resumo.mockReset(); servidor.resumo.mockResolvedValue(resumoPadrao);
  servidor.copiarLote.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function abrir() {
  const r = render(<MigracaoDadosSecao chave="teste-migracao" />);
  fireEvent.click(await r.findByRole('button', { name: /Migração de dados/ }));
  return r;
}

describe('seção Migração de dados (temporária)', () => {
  it('some quando MIGRACAO_ATIVA não é "sim" no servidor', async () => {
    servidor.ativa = false;
    const r = render(<MigracaoDadosSecao chave="teste-migracao-2" />);
    await waitFor(() => expect(servidor.resumo).not.toHaveBeenCalled());
    expect(r.queryByText(/Migração de dados \(temporária\)/)).toBeNull();
  });

  it('com a ferramenta ligada, mostra o aviso, a ordem de carga e as contagens', async () => {
    const r = await abrir();
    expect(await r.findByText('Rode só depois que o administrador do banco liberar a carga de movimentos.')).toBeTruthy();
    expect(r.getByText(/Ordem de carga: 1\. bancos/)).toBeTruthy();
    const linha = (await r.findByText('bancos')).closest('tr') as HTMLElement;
    const celulas = within(linha).getAllByRole('cell').map(c => c.textContent);
    expect(celulas.slice(1, 4)).toEqual(['3', '0', '3']); // origem, local, diferença
    expect(within(linha).getByRole('button', { name: 'Copiar' })).toBeTruthy();
  });

  it('lista atividades, atividades_perfis, demandas e demandas_atribuicoes com contagem Origem × Local e botão de cópia', async () => {
    servidor.resumo.mockResolvedValue({ tabelas: [
      { tabela: 'atividades', copiavel: true, origem: 12, local: 0, diferenca: 12 },
      { tabela: 'atividades_perfis', copiavel: true, origem: 4, local: 1, diferenca: 3 },
      { tabela: 'demandas', copiavel: true, origem: 30, local: 0, diferenca: 30 },
      { tabela: 'demandas_atribuicoes', copiavel: true, origem: 55, local: 10, diferenca: 45 },
    ] });
    const r = await abrir();
    const esperado: Record<string, string[]> = {
      atividades: ['12', '0', '12'],
      atividades_perfis: ['4', '1', '3'],
      demandas: ['30', '0', '30'],
      demandas_atribuicoes: ['55', '10', '45'],
    };
    for (const [tabela, valores] of Object.entries(esperado)) {
      const linha = (await r.findByText(tabela)).closest('tr') as HTMLElement;
      expect(within(linha).getAllByRole('cell').map(c => c.textContent).slice(1, 4)).toEqual(valores);
      expect(within(linha).getByRole('button', { name: 'Copiar' })).toBeTruthy();
    }
  });

  it('saldos_grupos (chave de 8 colunas) tem botão de cópia', async () => {
    const r = await abrir();
    const linha = (await r.findByText('saldos_grupos')).closest('tr') as HTMLElement;
    expect(within(linha).getByRole('button', { name: 'Copiar' })).toBeTruthy();
  });

  it('Copiar faz o laço de lotes pelo cursor até acabar', async () => {
    servidor.copiarLote
      .mockResolvedValueOnce({ gravadas: 2, proximoCursor: '2', totalLocal: 2 })
      .mockResolvedValueOnce({ gravadas: 1, proximoCursor: null, totalLocal: 3 });
    const r = await abrir();
    const linha = (await r.findByText('bancos')).closest('tr') as HTMLElement;
    fireEvent.click(within(linha).getByRole('button', { name: 'Copiar' }));
    await waitFor(() => expect(servidor.copiarLote).toHaveBeenCalledTimes(2));
    expect(servidor.copiarLote.mock.calls[0][0]).toEqual({ data: { tabela: 'bancos', cursor: null } });
    expect(servidor.copiarLote.mock.calls[1][0]).toEqual({ data: { tabela: 'bancos', cursor: '2' } });
  });

  it('Parar interrompe depois do lote atual (não busca o próximo)', async () => {
    let liberar!: (v: unknown) => void;
    servidor.copiarLote.mockImplementationOnce(() => new Promise(ok => { liberar = ok; }));
    const r = await abrir();
    const linha = (await r.findByText('bancos')).closest('tr') as HTMLElement;
    fireEvent.click(within(linha).getByRole('button', { name: 'Copiar' }));
    fireEvent.click(await r.findByRole('button', { name: /Parar/ }));
    liberar({ gravadas: 500, proximoCursor: '500', totalLocal: 500 });
    await waitFor(() => expect(r.queryByRole('button', { name: /Parar/ })).toBeNull());
    expect(servidor.copiarLote).toHaveBeenCalledTimes(1);
  });

  it('Copiar na ordem pede confirmação e não copia se o administrador cancelar', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const r = await abrir();
    fireEvent.click(await r.findByRole('button', { name: /Copiar na ordem/ }));
    expect(window.confirm).toHaveBeenCalled();
    expect(servidor.copiarLote).not.toHaveBeenCalled();
  });
});
