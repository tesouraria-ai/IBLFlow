import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const dados = vi.hoisted(() => ({
  pendencias: [{ chave: 'falta_baixar|SISGP|sisgp-alfa-1', tipo: 'falta_baixar', sistema: 'SISGP', empresa: 'ALFA', filial: 'Filial - X', titulo: '1', fornecedor: 'Fornecedor Teste', valor: 150, dataFato: '2026-11-20', diasAtraso: 8, responsavel: { usuario: 'u-ana', fonte: 'tabela' }, evidenciaId: 'sisgp-alfa-1' }],
  analistas: [{ usuario: 'u-ana', nome: 'Ana' }],
}));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({
  papel: 'admin', escopo: 'todas', liberada: false, podeAtribuir: true, ...dados, atualizadoEm: '2026-11-28T15:00:00.000Z', leituras: { sisgp: { valida: false, ultima: '2026-11-20T10:00:00.000Z' }, ixc: { valida: true, ultima: '2026-11-28T12:00:00.000Z' } },
  indicadores: { tempoMedioPorAnalista: { 'u-ana': 3 }, resolvidasNaSemana: 2, abertasPorIdade: { ate2: 0, de3a7: 0, mais7: 1 }, ranking: [{ chave: 'falta_baixar|SISGP|sisgp-alfa-1', diasAtraso: 8 }] },
}) }));
vi.mock('@/lib/cobranca-baixas.functions', () => ({ lerCobranca: 'lerCobranca', atribuirCobranca: 'atribuirCobranca', decidirPlanoCobranca: 'decidirPlanoCobranca', corrigirPlanoNoAppCobranca: 'corrigirPlanoNoAppCobranca' }));

import { CobrancaBaixas } from '@/components/pages/cobranca-baixas';

describe('tela da Cobrança de baixas', () => {
  it('mostra os cartões, a lista, o aviso de leitura desatualizada e o responsável com nome', async () => {
    render(<CobrancaBaixas />);
    await waitFor(() => expect(screen.getByText('Cobrança de baixas')).toBeTruthy());
    expect(screen.getByText(/Leitura do SISGP desatualizada desde 20\/11/)).toBeTruthy();
    expect(screen.getAllByText('Fornecedor Teste').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Exportar Excel/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Copiar mensagem · Ana/ })).toBeTruthy();
    // admin: responsável editável
    expect(screen.getByLabelText('Responsável de 1')).toBeTruthy();
  });
});
