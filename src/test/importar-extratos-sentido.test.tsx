import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Extrato sintético gerado em 04/11/2026 (corte 03/11): as três linhas entram no envio.
const CSV = [
  'Extrato de: Agência: 1234 | Conta: 99999-9',
  'Data da operação: 04/11/2026',
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  '03/11/2026;TAR COMANDADA COBRANCA;;;2.382,00;',
  '03/11/2026;PIX RECEBIDO REM: CLIENTE A;;100,00;;',
  '03/11/2026;TARIFA BANCARIA CESTA;;;10,00;',
].join('\n');

const sb = vi.hoisted(() => ({ criados: [] as any[] }));
vi.mock('@/lib/extrato-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async () => CSV }));
// Classificação automática do script: reproduz o caso relatado (TAR COMANDADA COBRANCA, SAÍDA → RECEITAS / Cartão).
vi.mock('@/lib/classificador', async (orig) => ({
  ...(await orig<typeof import('@/lib/classificador')>()),
  classificarMovimento: (historico: string) => /TAR COMANDADA/.test(historico) ? { classificacao: 'RECEITAS', planoContas: 'Cartão', centroCusto: '' }
    : /PIX RECEBIDO/.test(historico) ? { classificacao: 'RECEITAS', planoContas: 'Pix', centroCusto: '' }
    : { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', centroCusto: '' },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => { const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q, ilike: () => q, limit: async () => ({ data: [], error: null }), gt: () => q }; return q; } },
}));
vi.mock('@/lib/auditoria', () => ({ registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';

/** Conta 99999-9 não está no mapa da importação: "Não identificada"; escolhe a conta cadastrada (id 1) para continuar. */
const escolherConta = () => { const sel = screen.queryByLabelText('Conta do extrato'); if (sel) fireEvent.change(sel, { target: { value: '1' } }); };

const MSG_RECEITA = 'Classificação RECEITAS é entrada, e esta linha é saída: escolha uma despesa ou confira o sinal';
const linhaDe = (texto: string) => [...document.querySelectorAll('tr[data-apos-corte]')].find(tr => tr.textContent!.includes(texto)) as HTMLElement;
// Campo único Classificação · Plano (valor = classificação + plano, gravados separados).
const campoDe = (texto: string) => within(linhaDe(texto)).getByLabelText(/^Classificação · Plano de/) as HTMLSelectElement;
const classificar = (texto: string, classificacao: string, plano: string) => fireEvent.change(campoDe(texto), { target: { value: `${classificacao}\u0001${plano}` } });
const botaoEnviar = () => screen.getByRole('button', { name: /^Enviar \d+ para Validação$/ }) as HTMLButtonElement;

async function abrir() {
  const r = render(<ImportarExtratos />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'extrato.csv')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
  await screen.findByRole('button', { name: 'Classificar' }); escolherConta(); fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
  await screen.findByRole('button', { name: 'Enviar 3 para Validação' });
}

describe('Importar Extratos · sentido contrário à classificação', () => {
  beforeEach(() => {
    cleanup(); sb.criados = [];
    // Catálogo: a classificação e o plano só podem ser escolhidos da lista (SelectBusca).
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: 'CONTA TESTE / 99999-9', empresaNome: 'RA' }] as any,
      planoDespesas: [{ codigo: '2.4.01', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS', codigoCategoria: '2.4' }],
      planoReceitas: [{ codigo: '1.1.01', nome: 'Pix', categoria: 'RECEITAS', codigoCategoria: '1.1' }, { codigo: '1.1.02', nome: 'Cartão', categoria: 'RECEITAS', codigoCategoria: '1.1' }],
      gravarExtrato: async (m: Movimento[]) => { sb.criados.push(...m); return { gravados: m, duplicadas: [] }; }, addAtividade: () => {} } as any);
  });

  it('classificação automática contrária (RECEITAS com saída): erro em vermelho na linha e na Descrição; envio desabilitado', async () => {
    await abrir();
    const tar = linhaDe('TAR COMANDADA');
    expect(within(tar).getByRole('alert').textContent).toBe(MSG_RECEITA);
    expect(tar.querySelector('[data-erro-sentido-descricao]')).toBeTruthy(); // visível também em tela estreita
    expect(botaoEnviar().disabled).toBe(true);
    expect(document.querySelector('[data-bloqueio-sentido]')!.textContent).toContain('1 linha(s)');
    fireEvent.click(botaoEnviar());
    expect(sb.criados).toEqual([]);
    // nada corrigido sozinho
    expect(campoDe('TAR COMANDADA').value).toBe('RECEITAS\u0001Cartão');
    expect(campoDe('TAR COMANDADA').selectedOptions[0]!.textContent).toBe('RECEITAS · Cartão (fora do sentido)');
  });

  it('o campo só oferece o sentido da linha: ENTRADA só receitas, SAÍDA só despesas', async () => {
    await abrir();
    const rotulos = (texto: string) => [...campoDe(texto).options].map(o => String(o.textContent)).filter(r => !/^Escolha|fora d/.test(r));
    expect(rotulos('PIX RECEBIDO')).toEqual(['RECEITAS · Cartão', 'RECEITAS · Pix']);
    expect(rotulos('TARIFA BANCARIA')).toEqual(['DESPESAS FINANCEIRAS · Tarifas Bancárias']);
  });

  it('corrigida a classificação, as linhas certas são enviadas normalmente (valor e sinal sem mudança)', async () => {
    await abrir();
    classificar('TAR COMANDADA', 'DESPESAS FINANCEIRAS', 'Tarifas Bancárias');
    expect(document.querySelectorAll('[data-erro-sentido]')).toHaveLength(0);
    expect(botaoEnviar().disabled).toBe(false);
    fireEvent.click(botaoEnviar());
    await waitFor(() => expect(sb.criados).toHaveLength(3));
    expect(sb.criados.map(m => [m.item.split(' - ')[0], m.classificacao, m.formaPagamento, m.valor])).toEqual([
      ['TAR COMANDADA COBRANCA', 'DESPESAS FINANCEIRAS', 'SAÍDA', 2382], ['PIX RECEBIDO REM: CLIENTE A', 'RECEITAS', 'ENTRADA', 100], ['TARIFA BANCARIA CESTA', 'DESPESAS FINANCEIRAS', 'SAÍDA', 10],
    ]);
  });

  it('linha com classificação contrária bloqueia o envio inteiro; desmarcada, as demais são enviadas', async () => {
    await abrir();
    expect(document.querySelectorAll('[data-erro-sentido]')).toHaveLength(1); // TAR COMANDADA (regra: RECEITAS numa saída)
    expect(botaoEnviar().disabled).toBe(true);
    fireEvent.click(botaoEnviar());
    expect(sb.criados).toEqual([]);
    fireEvent.click(within(linhaDe('TAR COMANDADA')).getByLabelText(/^Incluir/));
    expect(botaoEnviar().disabled).toBe(false);
    fireEvent.click(botaoEnviar());
    await waitFor(() => expect(sb.criados).toHaveLength(2));
    expect(sb.criados.map(m => [m.classificacao, m.formaPagamento])).toEqual([['RECEITAS', 'ENTRADA'], ['DESPESAS FINANCEIRAS', 'SAÍDA']]);
  });
});
