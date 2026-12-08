import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Extrato CSV gerado em 04/11/2026 (corte 03/11). A tarifa de 03/11 vem com saldo errado no extrato (diferença −40).
const CSV = [
  'Extrato de: Agência: 1234 | Conta: 99999-9',
  'Data da operação: 04/11/2026',
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  '02/11/2026;SALDO ANTERIOR;;;;1.000,00',
  '03/11/2026;PIX RECEBIDO REM: JOAO SILVA 31/10;123;100,00;;1.100,00',
  '03/11/2026;LIQUIDACAO DE COBRANCA 31/10;;50,00;;1.150,00',
  '03/11/2026;TARIFA BANCARIA CESTA;;;10,00;1.100,00',
  '04/11/2026;PIX RECEBIDO REM: MARIA SOUZA;;20,00;;1.120,00',
].join('\n');

const sb = vi.hoisted(() => ({ existentes: [] as any[], criados: [] as any[] }));
vi.mock('@/lib/extrato-parser', async (orig) => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async () => CSV }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const q: any = { select: () => q, gte: () => q, lte: () => q, order: () => q,
        ilike: (_c: string, nome: string) => { q.nome = nome; return q; },
        limit: async () => ({ data: sb.existentes.map(e => ({ id: e.id, dados: { ...e, banco: q.nome } })), error: null }) };
      return q;
    },
  },
}));
vi.mock('@/lib/auditoria', () => ({ registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { aposOCorte, checarSaldoNoCorte, competenciaDoExtrato, dataDeCorte, dataReferenciaDoExtrato } from '@/lib/extrato-corte';
import { parseCsvText } from '@/lib/extrato-parser';
import { paresSugeridos } from '@/lib/conciliacao-extrato';
import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';

/** Conta 99999-9 não está no mapa da importação: "Não identificada"; escolhe a conta cadastrada (id 1) para continuar. */
const escolherConta = () => { const sel = screen.queryByLabelText('Conta do extrato'); if (sel) fireEvent.change(sel, { target: { value: '1' } }); };

describe('regras de corte e competência', () => {
  it('extrato gerado em 04/11: corte 03/11; linhas de 04/11 ficam após o corte, as de 03/11 entram; sem data da operação, ontem', () => {
    const corte = dataDeCorte('2026-11-04');
    expect(corte).toBe('2026-11-03');
    expect([aposOCorte('2026-11-04', corte), aposOCorte('2026-11-03', corte)]).toEqual([true, false]);
    expect(dataDeCorte(undefined, new Date(2026, 0, 1, 10))).toBe('2025-12-31');
  });

  it('linha de 03/11 com "31/10" na descrição: competência 2026-10 (a data não muda); sem data: 2026-11', () => {
    expect(competenciaDoExtrato('PIX RECEBIDO REM: JOAO 31/10', '2026-11-03')).toBe('2026-10');
    expect(competenciaDoExtrato('TARIFA BANCARIA', '2026-11-03')).toBe('2026-11');
    expect(competenciaDoExtrato('PIX 03/11', '2026-11-03')).toBe('2026-11'); // mesmo mês
    expect(competenciaDoExtrato('PIX 30/12', '2027-01-02')).toBe('2026-12'); // virada de ano
    expect(competenciaDoExtrato('BOLETO 12345678/9', '2026-11-03')).toBe('2026-11'); // número, não data
  });

  it('liquidação de cobrança de 03/11 com "31/10": competência 2026-10 e referência D-1 (02/11) para a conciliação', () => {
    expect(competenciaDoExtrato('LIQUIDACAO DE COBRANCA 31/10', '2026-11-03')).toBe('2026-10');
    expect(dataReferenciaDoExtrato('LIQUIDAÇÃO DE COBRANÇA 31/10', '2026-11-03')).toBe('2026-11-02');
    expect(dataReferenciaDoExtrato('PIX RECEBIDO', '2026-11-03')).toBeUndefined();
    // na conciliação, casa com a venda de 02/11 (sem mudar a data do extrato)
    const extrato = { id: 'e1', origem: 'extrato', banco: 'C', valor: 50, formaPagamento: 'ENTRADA', dataPagamento: '2026-11-03', dataReferencia: '2026-11-02', item: 'LIQUIDACAO DE COBRANCA 31/10', status: 'pendente' } as any;
    const venda = { id: 'v1', origem: 'manual', banco: 'C', valor: 50, classificacao: 'RECEITAS', dataPagamento: '2026-11-02', item: 'Vendas boleto', status: 'pendente' } as any;
    expect(paresSugeridos([extrato, venda]).map(p => [p.extratoId, p.internoId, p.data])).toEqual([['e1', 'v1', '2026-11-03']]);
  });

  it('saldo no corte: confere ou mostra a diferença (com a coluna Saldo do extrato)', () => {
    const r = parseCsvText(CSV);
    expect([r.dataOperacao, r.saldoAnterior]).toEqual(['2026-11-04', 1000]);
    expect(r.rows.map(x => x.saldo)).toEqual(['1100', '1150', '1100', '1120']);
    const linhas = [{ data: '2026-11-03', valor: 100, saldo: 1100 }, { data: '2026-11-03', valor: 50, saldo: 1150 }, { data: '2026-11-03', valor: -10, saldo: 1100 }, { data: '2026-11-04', valor: 20, saldo: 1120 }];
    expect(checarSaldoNoCorte(linhas, '2026-11-03', 1000)).toMatchObject({ confere: false, diferenca: -40, saldoExtrato: 1100, saldoCalculado: 1140 });
    expect(checarSaldoNoCorte([{ data: '2026-11-03', valor: 100, saldo: 1100 }], '2026-11-03', 1000)).toMatchObject({ confere: true, diferenca: 0 });
    expect(checarSaldoNoCorte([{ data: '2026-11-03', valor: 100 }], '2026-11-03', 1000)).toBeNull(); // sem coluna Saldo
  });
});

describe('tela Importar Extratos', () => {
  beforeEach(() => {
    cleanup(); sb.criados = [];
    // Já existe na planilha o PIX de R$ 100,00 de 03/11 (mesma conta, valor e data)
    sb.existentes = [{ id: 'planilha-1', valor: 100, classificacao: 'RECEITAS', dataPagamento: '2026-11-03', item: 'PIX JOAO SILVA', origem: 'manual', status: 'pendente' }];
    useStore.setState({ empresas: [], bancos: [{ id: 1, nome: 'CONTA TESTE / 99999-9', empresaNome: 'RA' }] as any, planoDespesas: [], planoReceitas: [],
      gravarExtrato: async (m: Movimento[]) => { sb.criados.push(...m); return { gravados: m, duplicadas: [] }; }, addAtividade: () => {} } as any);
  });

  async function abrir() {
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'extrato.csv')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
    await screen.findByRole('button', { name: 'Classificar' }); escolherConta(); fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));
    await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
    return r;
  }
  const linhaDe = (texto: string) => [...document.querySelectorAll('tr[data-apos-corte]')].find(tr => tr.textContent!.includes(texto)) as HTMLElement;

  it('corte 03/11: a de 04/11 fica "Após o corte" e desmarcada; competência pela descrição; aviso de saldo sem bloquear; já existente não duplica', async () => {
    await abrir();
    expect((screen.getByLabelText('Data de corte') as HTMLInputElement).value).toBe('2026-11-03');
    const maria = linhaDe('MARIA SOUZA');
    expect(maria.getAttribute('data-apos-corte')).toBe('sim');
    expect(maria.querySelector('[data-legenda-corte]')!.textContent).toBe('Após o corte · vai no próximo fechamento');
    expect((within(maria).getByLabelText(/^Incluir/) as HTMLInputElement).checked).toBe(false);
    // competência: 31/10 → 2026-10; sem data → 2026-11; datas continuam 03/11
    expect((within(linhaDe('JOAO SILVA')).getByLabelText(/^Competência de/) as HTMLInputElement).value).toBe('2026-10');
    expect((within(linhaDe('TARIFA')).getByLabelText(/^Competência de/) as HTMLInputElement).value).toBe('2026-11');
    expect(linhaDe('LIQUIDACAO').textContent).toContain('ref. 2026-11-02');
    // o PIX de 03/11 já existe na planilha
    expect(linhaDe('JOAO SILVA').getAttribute('data-par')).toBe('sim');
    // aviso de saldo (diferença −40), sem bloquear
    expect(screen.getByRole('alert').textContent).toMatch(/Saldo no corte não confere: diferença -?R\$\s*-?40,00/);
    const enviar = screen.getByRole('button', { name: 'Enviar 2 para Validação' }); // liquidação + tarifa (PIX já existe; Maria após o corte)
    expect((enviar as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(enviar);
    await waitFor(() => expect(sb.criados).toHaveLength(2));
    expect(sb.criados.map(m => [m.dataPagamento, m.competencia]).sort()).toEqual([['2026-11-03', '2026-10'], ['2026-11-03', '2026-11']]);
    expect(sb.criados.find(m => /LIQUIDACAO/.test(m.item))!.dataReferencia).toBe('2026-11-02');
    expect(sb.criados.some(m => /JOAO SILVA|MARIA/.test(m.item))).toBe(false);
  });

  it('dá para incluir manualmente uma linha após o corte; o botão conta só as marcadas; competência editável', async () => {
    await abrir();
    fireEvent.click(within(linhaDe('MARIA SOUZA')).getByLabelText(/^Incluir/));
    fireEvent.change(within(linhaDe('TARIFA')).getByLabelText(/^Competência de/), { target: { value: '2026-12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar 3 para Validação' }));
    await waitFor(() => expect(sb.criados).toHaveLength(3));
    expect(sb.criados.find(m => /MARIA/.test(m.item))!.dataPagamento).toBe('2026-11-04');
    expect(sb.criados.find(m => /TARIFA/.test(m.item))!.competencia).toBe('2026-12');
  });
});
