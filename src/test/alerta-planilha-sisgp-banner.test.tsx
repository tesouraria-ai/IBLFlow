import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

// Resposta simulada do servidor (função simples: a rejeição fica só na cadeia que o componente trata).
const estado: { chamadas: number; resposta: () => Promise<unknown> } = { chamadas: 0, resposta: async () => null };
const ler = (..._a: unknown[]) => { estado.chamadas++; return estado.resposta(); };
vi.mock('@/lib/alerta-planilha-sisgp.functions', () => ({ lerAlertaPlanilhaSisgp: ler }));

import { AlertaPlanilhaSisgp } from '@/components/alerta-planilha-sisgp';

const TEXTO = 'A planilha do SISGP não foi atualizada desde 08/12/2026 16:04. Receitas e baixas recentes podem estar faltando no app.';

describe('banner da planilha SISGP parada', () => {
  beforeEach(() => { estado.chamadas = 0; });

  it('mostra o texto quando o servidor diz que a planilha está parada', async () => {
    estado.resposta = async () => ({ mostrar: true, desde: '2026-12-08T19:04:00.000Z', texto: TEXTO, fontes: [] });
    render(<AlertaPlanilhaSisgp />);
    expect(await screen.findByRole('alert')).toHaveTextContent(TEXTO);
  });

  it('sem alerta não mostra nada', async () => {
    estado.resposta = async () => ({ mostrar: false, desde: null, texto: null, fontes: [] });
    const { container } = render(<AlertaPlanilhaSisgp />);
    await waitFor(() => expect(estado.chamadas).toBeGreaterThan(0));
    expect(container.querySelector('[data-alerta-planilha-sisgp]')).toBeNull();
  });

  it('falha na leitura não quebra a tela', async () => {
    estado.resposta = async () => { throw new Error('rede'); };
    const { container } = render(<AlertaPlanilhaSisgp />);
    await waitFor(() => expect(estado.chamadas).toBeGreaterThan(0));
    await new Promise(r => setTimeout(r, 0));
    expect(container.querySelector('[data-alerta-planilha-sisgp]')).toBeNull();
  });
});
