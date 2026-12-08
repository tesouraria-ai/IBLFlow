import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// Dados sintéticos. Um analista e uma responsabilidade chegam sem as listas (nomes, empresas): a tela não pode quebrar.
const fns = vi.hoisted(() => ({
  ler: async () => ({ analistas: [{ usuario: 'u-1' }], atribuicoes: [{ usuario: 'u-1' }], feriados: [], empresasCadastradas: ['ALFA'], liberadaParaAnalistas: false }),
  usuarios: async () => [{ id: 'u-1', nome: 'Ana', email: 'ana@x' }],
}));
vi.mock('@tanstack/react-start', () => ({ useServerFn: (nome: string) => (nome === 'listarUsuarios' ? fns.usuarios : fns.ler) }));
vi.mock('@/lib/admin.functions', () => ({ listarUsuarios: 'listarUsuarios' }));
vi.mock('@/lib/cobranca-baixas.functions', () => ({ lerCadastroCobranca: 'ler', salvarCadastroCobranca: 'salvar', definirLiberacaoCobranca: 'liberar' }));

import { CobrancaCadastroAdmin } from '@/components/cobranca-cadastro-admin';

describe('cadastro da cobrança com itens sem listas', () => {
  it('desenha sem quebrar quando um analista ou uma responsabilidade vem sem nomes ou empresas', async () => {
    render(<CobrancaCadastroAdmin />);
    expect(await screen.findByText(/Analistas e atribuições/)).toBeTruthy();
    expect(await screen.findByText('Empresas que cobra')).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Analista' })).toBeTruthy();
  });
});
