import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Movimento } from '@/lib/types';

vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'order', 'range', 'gte', 'lte', 'lt', 'in', 'or', 'is', 'eq', 'ilike']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} } }));
import { useState } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { CampoReais } from '@/components/campo-reais';
import { useStore } from '@/lib/store';
import { NovoLancamentoDialog } from '@/components/pages/novo-lancamento-dialog';
import { formatarDigitado, MSG_VALOR_INVALIDO, normalizarColado, textoDoValor, validarValor, valorDoTexto } from '@/lib/valor-reais';

// Dados sintéticos.
describe('valor em reais: regras', () => {
  it('letras e símbolos são ignorados; formata pt-BR', () => {
    expect(formatarDigitado('rrrrr61.645,19')).toBe('61.645,19');
    expect(formatarDigitado('abc')).toBe('');
    expect(formatarDigitado('61645')).toBe('61.645');
    expect(formatarDigitado('1234567,8')).toBe('1.234.567,8');
    expect(formatarDigitado('007,5')).toBe('7,5');
    expect(formatarDigitado(',5')).toBe('0,5');
  });
  it('no máximo 2 casas e uma vírgula', () => {
    expect(formatarDigitado('12,345')).toBe('12,34');
    expect(formatarDigitado('1,2,3')).toBe('1,23');
  });
  it('negativo só quando o campo permite', () => {
    expect(formatarDigitado('-10,5')).toBe('10,5');
    expect(formatarDigitado('-10,5', { negativo: true })).toBe('-10,5');
    expect(formatarDigitado('-', { negativo: true })).toBe('-');
    expect(formatarDigitado('1-0', { negativo: true })).toBe('10');
  });
  it('colar: "R$ 1.234,56", "1234.56" e "-R$ 50,00"', () => {
    expect(formatarDigitado(normalizarColado('R$ 1.234,56'))).toBe('1.234,56');
    expect(formatarDigitado(normalizarColado('1234.56'))).toBe('1.234,56');
    expect(formatarDigitado(normalizarColado('1.234'))).toBe('1.234');
    expect(formatarDigitado(normalizarColado('-R$ 50,00'), { negativo: true })).toBe('-50,00');
    expect(formatarDigitado(normalizarColado('-R$ 50,00'))).toBe('50,00');
  });
  it('número do texto (o que é gravado)', () => {
    expect(valorDoTexto('61.645,19')).toBe(61645.19);
    expect(valorDoTexto('1.234')).toBe(1234);
    expect(valorDoTexto('1200.5')).toBe(1200.5); // número cru vindo do banco
    expect(valorDoTexto('-10,50')).toBe(-10.5);
    expect(valorDoTexto('12,')).toBe(12);
    for (const t of ['', '-', ',', 'abc', 'rrrrr61.645,19', '1,2,3']) expect(valorDoTexto(t)).toBeNull();
  });
  it('valor existente vira texto com 2 casas, sem mudar o número', () => {
    expect(textoDoValor(1200.5)).toBe('1.200,50');
    expect(textoDoValor('-10')).toBe('-10,00');
    expect(textoDoValor(null)).toBe('');
    expect(valorDoTexto(textoDoValor(61645.19))).toBe(61645.19);
  });
  it('validação ao salvar: "Informe um valor válido"', () => {
    expect(MSG_VALOR_INVALIDO).toBe('Informe um valor válido');
    expect(validarValor('').erro).toBe(MSG_VALOR_INVALIDO);
    expect(validarValor('0,00').erro).toBe(MSG_VALOR_INVALIDO);
    expect(validarValor('0,00', { zero: true })).toEqual({ valor: 0 });
    expect(validarValor('-5,00').erro).toBe(MSG_VALOR_INVALIDO);
    expect(validarValor('-5,00', { negativo: true })).toEqual({ valor: -5 });
    expect(validarValor('abc').erro).toBe(MSG_VALOR_INVALIDO);
    expect(validarValor('', { vazio: true })).toEqual({ valor: null });
    expect(validarValor('1.234,56')).toEqual({ valor: 1234.56 });
  });
});

function Campo({ negativo, inicial = '' }: { negativo?: boolean; inicial?: string | number }) {
  const [v, setV] = useState<string | number>(inicial);
  const [n, setN] = useState<number | null>(null);
  return <>
    <CampoReais aria-label="Valor" negativo={negativo} value={v} onChange={(t, num) => { setV(t); setN(num); }} />
    <output data-testid="numero">{String(n)}</output>
  </>;
}
const digitar = (el: HTMLInputElement, teclas: string) => { for (const c of teclas) fireEvent.change(el, { target: { value: el.value + c } }); };

describe('CampoReais na tela', () => {
  beforeEach(() => cleanup());

  it('teclado numérico e digitação com letras ignoradas', () => {
    render(<Campo />);
    const el = screen.getByLabelText('Valor') as HTMLInputElement;
    expect(el.getAttribute('inputmode')).toBe('decimal');
    expect(el.type).toBe('text');
    digitar(el, 'rrrrr61645,19');
    expect(el.value).toBe('61.645,19');
    expect(screen.getByTestId('numero').textContent).toBe('61645.19');
    digitar(el, '9');
    expect(el.value).toBe('61.645,19'); // terceira casa não entra
  });

  it('teclado com "." como decimal: o ponto digitado no fim vira vírgula', () => {
    render(<Campo />);
    const el = screen.getByLabelText('Valor') as HTMLInputElement;
    digitar(el, '12.5');
    expect(el.value).toBe('12,5');
  });

  it('colar "R$ 1.234,56" vira 1.234,56', () => {
    render(<Campo />);
    const el = screen.getByLabelText('Valor') as HTMLInputElement;
    fireEvent.paste(el, { clipboardData: { getData: () => 'R$ 1.234,56' } });
    expect(el.value).toBe('1.234,56');
    expect(screen.getByTestId('numero').textContent).toBe('1234.56');
  });

  it('"12,345" fica com duas casas', () => {
    render(<Campo />);
    const el = screen.getByLabelText('Valor') as HTMLInputElement;
    fireEvent.change(el, { target: { value: '12,345' } });
    expect(el.value).toBe('12,34');
  });

  it('sinal negativo só no campo que permite', () => {
    render(<><Campo /></>);
    const el = screen.getByLabelText('Valor') as HTMLInputElement;
    digitar(el, '-50');
    expect(el.value).toBe('50');
    cleanup();
    render(<Campo negativo />);
    const neg = screen.getByLabelText('Valor') as HTMLInputElement;
    digitar(neg, '-50,5');
    expect(neg.value).toBe('-50,5');
    expect(screen.getByTestId('numero').textContent).toBe('-50.5');
  });

  it('valor gravado aparece formatado e o número não muda', () => {
    render(<Campo inicial={1200.5} />);
    expect((screen.getByLabelText('Valor') as HTMLInputElement).value).toBe('1.200,50');
  });
});

// Tela: Novo Lançamento grava o número certo; vazio, zero ou texto não gravam ("Informe um valor válido").
describe('Novo Lançamento · campo Valor', () => {
  const CONTA = 'CONTA TESTE / 00000-0';
  const PLANOS = [{ codigo: '9.1', nome: 'Energia', categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '9' }];
  const BANCOS = [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA X', filial: 'Filial - Teste', saldoInicial: 0 }];
  function preencher(acoes: (campo: HTMLInputElement) => void) {
    const adicionados: Movimento[] = [];
    useStore.setState({ empresas: [{ id: 1, nome: 'EMPRESA X' }] as any, bancos: BANCOS as any, planoDespesas: PLANOS as any, planoReceitas: [], empresaSelecionada: 'EMPRESA X', addMovimentos: (m: Movimento[]) => adicionados.push(...m) } as any);
    render(<NovoLancamentoDialog tipo="despesa" onClose={() => {}} />);
    const sel = (rotulo: RegExp, valor: string) => fireEvent.change(screen.getByText(rotulo).closest('label')!.querySelector('select,textarea,input')!, { target: { value: valor } });
    fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '2026-11-20' } });
    sel(/Filial da despesa/, 'Filial - Teste'); sel(/Classificação · Plano \*/, 'OUTRAS DESPESAS OPERACIONAIS\u0001Energia'); // campo único Classificação · Plano
    sel(/Descrição/, 'Conta de energia'); sel(/Forma de pagamento/, 'Boleto'); sel(/Banco ou caixa/, CONTA);
    const campo = screen.getByLabelText('Valor') as HTMLInputElement;
    acoes(campo);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar lançamento' }));
    return { adicionados, campo };
  }
  beforeEach(() => { cleanup(); Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); });

  it('"rrrrr61.645,19" digitado: o campo mostra 61.645,19 e grava 61645.19', () => {
    const { adicionados, campo } = preencher(c => digitar(c, 'rrrrr61645,19'));
    expect(campo.value).toBe('61.645,19');
    expect(adicionados).toHaveLength(1);
    expect(adicionados[0]!.valor).toBe(61645.19);
  });
  it('colar "R$ 1.234,56" grava 1234.56', () => {
    const { adicionados } = preencher(c => fireEvent.paste(c, { clipboardData: { getData: () => 'R$ 1.234,56' } }));
    expect(adicionados[0]!.valor).toBe(1234.56);
  });
  for (const [nome, acao] of [['vazio', () => {}], ['zero', (c: HTMLInputElement) => digitar(c, '0,00')], ['só letras', (c: HTMLInputElement) => digitar(c, 'abc')], ['sinal negativo', (c: HTMLInputElement) => digitar(c, '-5')]] as const) {
    it(`${nome}: ${nome === 'sinal negativo' ? 'o "-" é ignorado (grava 5)' : 'não grava e mostra "Informe um valor válido"'}`, () => {
      const { adicionados } = preencher(acao as (c: HTMLInputElement) => void);
      if (nome === 'sinal negativo') { expect(adicionados[0]!.valor).toBe(5); return; }
      expect(adicionados).toHaveLength(0);
      expect(screen.getByText('Informe um valor válido')).toBeTruthy();
    });
  }
});
