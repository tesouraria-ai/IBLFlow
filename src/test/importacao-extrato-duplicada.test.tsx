import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

// Caso DOM ELISEU (16/11): o mesmo extrato importado de novo ~10 min depois entrou inteiro como "Novo". Aqui o banco é
// uma tabela em memória com a mesma consulta da API (ilike/gte/lte/order/range e upsert). A gravação passa pela função
// do servidor de verdade (executarGravarLinhasExtrato) e pelo store de verdade (gravarExtrato → cache).
// Dados sintéticos (conta do mapa da importação, nomes e documentos inventados).
const CSV = [
  'Extrato de: Agência: 1234 | Conta: 26809-7', 'Data da operação: 14/11/2026', 'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  '13/11/2026;DEP DINHEIRO ATM AG01947MAQ011036SEQ05237;1036237;100,00;;',
  '13/11/2026;PIX QR CODE DINAMIC REM: CLIENTE UM     13/11;1103480;108,17;;',
  '13/11/2026;PIX QR CODE DINAMIC REM: CLIENTE DOIS   13/11;1057448;108,17;;',
  '13/11/2026;TARIFA BANCARIA Max Empresarial 1;31126;;183,60;',
  '13/11/2026;TARIFA REGISTRO COBRANCA NA BAIXA POR PAGAMENTO  00000002;4029270;;1,78;',
].join('\n');
const CONTA = 'AUGUSTO CORREA / 26809-7';

const db = vi.hoisted(() => ({ linhas: new Map<string, any>(), falharConsulta: false, consultas: 0 }));
const fakeDb = vi.hoisted(() => ({
  from: (_t: string) => {
    const f: { padrao?: string; de?: string; ate?: string; ultimo?: string } = {};
    const q: any = {
      select: () => q, order: () => q,
      ilike: (_c: string, v: string) => { f.padrao = v; return q; },
      gte: (_c: string, v: string) => { f.de = v; return q; },
      lte: (_c: string, v: string) => { f.ate = v; return q; },
      gt: (_c: string, v: string) => { f.ultimo = v; return q; },
      limit: async (n: number) => {
        db.consultas++;
        if (db.falharConsulta) return { data: null, error: { message: 'tempo esgotado (simulado)' } };
        const re = new RegExp(`^${String(f.padrao).replace(/\\([%_\\])/g, '$1').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i');
        const lista = [...db.linhas.values()].filter(d => re.test(String(d.banco)) && String(d.dataPagamento) >= f.de! && String(d.dataPagamento) <= f.ate!)
          .sort((x, y) => String(x.id).localeCompare(String(y.id)));
        const ordenada = lista.filter(d => !f.ultimo || String(d.id) > String(f.ultimo));
        return { data: ordenada.slice(0, n).map(d => ({ id: d.id, dados: d })), error: null };
      },
      upsert: async (rows: any[]) => { for (const r of rows) if (!db.linhas.has(r.id)) db.linhas.set(r.id, { ...r.dados, id: r.id }); return { error: null }; },
    };
    return q;
  },
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: fakeDb }));
vi.mock('@/lib/extrato-gravacao.functions', async orig => {
  const real = await orig<typeof import('@/lib/extrato-gravacao.functions')>();
  return { ...real, gravarLinhasExtrato: ({ data }: any) => real.executarGravarLinhasExtrato(fakeDb, data) };
});
vi.mock('@/lib/extrato-parser', async orig => ({ ...(await orig<typeof import('@/lib/extrato-parser')>()), lerTextoDeArquivo: async () => CSV }));
vi.mock('@/lib/auditoria', () => ({ registrarImportacao: () => {} }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));

import { useStore } from '@/lib/store';
import { ImportarExtratos } from '@/components/pages/importar-extratos';
import { executarGravarLinhasExtrato } from '@/lib/extrato-gravacao.functions';
import { MOTIVO_DUPLICADA, separarDuplicadas } from '@/lib/extrato-duplicadas';
import { movimentosDoExtrato, paraGravar } from '@/lib/extrato-importacao';
import { parseCsvText } from '@/lib/extrato-parser';
import { definirEmpresasLiberadas } from '@/lib/utils';

const BANCOS = [{ id: 1, nome: CONTA, empresaNome: 'LA', filial: 'Filial - Augusto Correa', saldoInicial: 0, tipo: 'banco', ativa: true }];
const linhasDoArquivo = () => movimentosDoExtrato(parseCsvText(CSV).rows, { conta: CONTA, contaNumero: '26809-7', filial: 'Filial - Augusto Correa', empresa: 'LA' }).movimentos.map(paraGravar);
const gravadasNoBanco = () => [...db.linhas.values()].filter(d => d.banco === CONTA).length;

beforeEach(() => {
  cleanup(); db.linhas.clear(); db.falharConsulta = false; db.consultas = 0;
  useStore.setState({ bancos: BANCOS as any, empresas: [{ id: 1, nome: 'LA' }] as any, planoDespesas: [], planoReceitas: [], addAtividade: () => {} } as any);
});
afterEach(() => definirEmpresasLiberadas(null));

// ---------- Tela de um arquivo ----------
async function abrirArquivo() {
  const r = render(<ImportarExtratos />);
  fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'Bradesco_extrato.CSV')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Processar Arquivo' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Classificar' }));
  return r;
}
const enviar = async () => {
  const botao = await screen.findByRole('button', { name: /^Enviar \d+ para Validação$/ });
  fireEvent.click(botao);
  await screen.findByText('Lote enviado para validação!');
};
const rotulos = () => [...document.querySelectorAll('tr[data-apos-corte]')].map(tr => tr.querySelector('[data-par-tipo]')?.textContent ?? 'Novo');

describe('extrato importado duas vezes: a segunda não grava nada', () => {
  it('tela de um arquivo: a 2ª importação mostra tudo "Já existe" e grava 0', async () => {
    await abrirArquivo();
    await waitFor(() => expect(rotulos()).toEqual(['Novo', 'Novo', 'Novo', 'Novo', 'Novo']));
    await enviar();
    expect(gravadasNoBanco()).toBe(5);
    cleanup();

    await abrirArquivo();
    await waitFor(() => expect(rotulos()).toEqual(Array(5).fill('Já existe no app')));
    expect(screen.getByRole('button', { name: 'Enviar 0 para Validação' })).toBeTruthy();
    await enviar();
    expect(gravadasNoBanco()).toBe(5);
    expect(document.querySelector('[data-resultado-importacao]')!.textContent).toContain('0 movimento(s) novo(s)');
    expect(document.querySelector('[data-resultado-importacao]')!.textContent).toContain('5 já existiam');
  });

  it('tela aberta antes da 1ª importação (a causa do caso): no envio confere de novo no banco e grava 0', async () => {
    await abrirArquivo();
    await waitFor(() => expect(rotulos()).toEqual(Array(5).fill('Novo')));   // comparação feita com o banco vazio
    // Enquanto esta tela está aberta, o mesmo extrato é gravado por outra aba.
    await executarGravarLinhasExtrato(fakeDb, { linhas: linhasDoArquivo() });
    expect(gravadasNoBanco()).toBe(5);
    expect(screen.getByRole('button', { name: 'Enviar 5 para Validação' })).toBeTruthy(); // a tela ainda acha que são novas
    await enviar();
    expect(gravadasNoBanco()).toBe(5);                                         // nada gravado de novo
    expect(document.querySelector('[data-resultado-importacao]')!.textContent).toContain('5 já existiam');
  });

  it('busca dos já gravados falhou: o envio fica bloqueado (antes, tudo virava "Novo")', async () => {
    db.falharConsulta = true;
    await abrirArquivo();
    expect((await screen.findByRole('alert')).textContent).toContain('tempo esgotado (simulado)');
    expect((screen.getByRole('button', { name: 'Envio bloqueado' }) as HTMLButtonElement).disabled).toBe(true);
    db.falharConsulta = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(rotulos()).toEqual(Array(5).fill('Novo')));
  });

  it('em lote: a 2ª importação do mesmo arquivo fica "com existentes", 0 novos e 0 gravadas', async () => {
    const lote = async () => {
      const r = render(<ImportarExtratos />);
      fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'x1.csv'), new File(['x'], 'x2.csv')] } });
      fireEvent.click(screen.getByRole('button', { name: 'Processar 2 arquivos' }));
      await waitFor(() => expect(document.querySelectorAll('tr[data-arquivo]:not([data-situacao="carregando"])')).toHaveLength(2), { timeout: 5000 });
    };
    // 1ª vez: dois arquivos iguais no mesmo lote — o 2º já reconhece o 1º.
    await lote();
    expect(document.querySelector('tr[data-arquivo="x2.csv"]')!.getAttribute('data-situacao')).toBe('com_existentes');
    fireEvent.click(screen.getByRole('button', { name: /^Importar \d+ arquivo\(s\) pronto\(s\)$/ }));
    await waitFor(() => expect(document.querySelector('[data-resumo-lote]')).toBeTruthy(), { timeout: 5000 });
    expect(gravadasNoBanco()).toBe(5);
    cleanup();

    // 2ª vez, ~10 min depois: tudo já existe.
    await lote();
    for (const n of ['x1.csv', 'x2.csv']) {
      const tr = document.querySelector(`tr[data-arquivo="${n}"]`)!;
      expect(tr.getAttribute('data-situacao')).toBe('com_existentes');
      expect(tr.textContent).toContain('0 novo(s) · 5 já importado(s)');
    }
    fireEvent.click(screen.getByRole('button', { name: /^Importar \d+ arquivo\(s\) pronto\(s\)$/ }));
    await waitFor(() => expect(document.querySelector('[data-resumo-lote]')).toBeTruthy(), { timeout: 5000 });
    expect(gravadasNoBanco()).toBe(5);
    expect(document.querySelector('[data-resumo-arquivo="x1.csv"]')!.textContent).toContain('0 criado(s) · 5 já existiam');
  });

  it('em lote: prévia feita antes de outra aba gravar; na confirmação relê o banco e grava 0', async () => {
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'x1.csv'), new File(['x'], 'outro.csv')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Processar 2 arquivos' }));
    await waitFor(() => expect(document.querySelector('tr[data-arquivo="x1.csv"]')!.getAttribute('data-situacao')).toBe('pronto'), { timeout: 5000 });
    await executarGravarLinhasExtrato(fakeDb, { linhas: linhasDoArquivo() });
    fireEvent.click(screen.getByRole('button', { name: /^Importar \d+ arquivo\(s\) pronto\(s\)$/ }));
    await waitFor(() => expect(document.querySelector('[data-resumo-lote]')).toBeTruthy(), { timeout: 5000 });
    expect(gravadasNoBanco()).toBe(5);
    expect(document.querySelector('[data-resumo-arquivo="x1.csv"]')!.textContent).toContain('0 criado(s)');
  });
});

describe('conta fora da conciliação (Contas Bancárias)', () => {
  it('Importar Extratos avisa "conta fora da conciliação" e importa normalmente', async () => {
    useStore.setState({ bancos: BANCOS.map(b => ({ ...b, entraConciliacao: false })) as any });
    await abrirArquivo();
    expect((await screen.findByText(/Conta fora da conciliação/)).closest('[data-conta-fora-conciliacao]')).toBeTruthy();
    await waitFor(() => expect(rotulos()).toEqual(Array(5).fill('Novo')));
    await enviar();
    expect(gravadasNoBanco()).toBe(5);
  });

  it('em lote: o aviso aparece no arquivo e ele continua pronto para importar', async () => {
    useStore.setState({ bancos: BANCOS.map(b => ({ ...b, entraConciliacao: false })) as any });
    const r = render(<ImportarExtratos />);
    fireEvent.change(r.container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'x1.csv'), new File(['x'], 'outro.csv')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Processar 2 arquivos' }));
    await waitFor(() => expect(document.querySelector('tr[data-arquivo="x1.csv"]')!.getAttribute('data-situacao')).toBe('pronto'), { timeout: 5000 });
    expect(document.querySelector('tr[data-arquivo="x1.csv"] [data-conta-fora-conciliacao]')).toBeTruthy();
  });
});

// ---------- Proteção no servidor ----------
describe('gravação no servidor: recusa linha já gravada (conta + data + valor + Dcto. + histórico)', () => {
  it('mesmo envio duas vezes: a 2ª grava 0 e devolve cada linha como "duplicada — não gravada"', async () => {
    const primeira = await executarGravarLinhasExtrato(fakeDb, { linhas: linhasDoArquivo() });
    expect(primeira.gravadas).toHaveLength(5);
    expect(primeira.duplicadas).toEqual([]);
    const segunda = await executarGravarLinhasExtrato(fakeDb, { linhas: linhasDoArquivo() });   // ids novos, mesmas linhas
    expect(segunda.gravadas).toEqual([]);
    expect(segunda.duplicadas).toHaveLength(5);
    expect(segunda.duplicadas.every(d => d.motivo === MOTIVO_DUPLICADA)).toBe(true);
    expect(segunda.duplicadas.find(d => d.documento === '31126')).toMatchObject({ data: '2026-11-13', valor: 183.6, historico: 'TARIFA BANCARIA MAX EMPRESARIAL 1' });
    expect(gravadasNoBanco()).toBe(5);
  });

  it('cada linha gravada conta uma vez; Dcto., valor, dia, conta, histórico ou sentido diferentes não são duplicata', () => {
    const [a] = linhasDoArquivo();
    const existente = { ...a, id: 'gravada-1' };
    const igual = { ...a, id: 'nova-1' };
    // duas linhas iguais no arquivo e uma só gravada: a outra é gravada
    expect(separarDuplicadas([igual, { ...a, id: 'nova-2' }], [existente]).novas.map(m => m.id)).toEqual(['nova-2']);
    for (const outra of [
      { documentoBanco: { documento: '999' } }, { valor: 100.01 }, { dataPagamento: '2026-11-14' }, { banco: 'OUTRA / 11111-1' },
      { item: 'DEP DINHEIRO ATM AG01947MAQ011036SEQ09999 - Depósitos' }, { formaPagamento: 'SAÍDA', classificacao: 'DESPESAS FINANCEIRAS' },
    ]) expect(separarDuplicadas([{ ...igual, ...outra } as any], [existente]).duplicadas, JSON.stringify(outra)).toEqual([]);
    // mesma linha: outro sufixo de plano no item, conta escrita de outro jeito, ou já conciliada em grupo (valor 0 + valorOriginal)
    expect(separarDuplicadas([igual], [{ ...existente, item: 'DEP DINHEIRO ATM AG01947MAQ011036SEQ05237 - Outro plano' }]).duplicadas).toHaveLength(1);
    expect(separarDuplicadas([igual], [{ ...existente, banco: 'AUGUSTO CORREA 26809-7' }]).duplicadas).toHaveLength(1);
    expect(separarDuplicadas([igual], [{ ...existente, valor: 0, valorOriginal: 100, status: 'conciliado' } as any]).duplicadas).toHaveLength(1);
  });

  it('valida o envio: só linhas de extrato, com conta, data e valor', async () => {
    const [a] = linhasDoArquivo();
    await expect(executarGravarLinhasExtrato(fakeDb, { linhas: [{ ...a, origem: 'planilha' }] })).rejects.toThrow(/Só linhas de extrato/);
    await expect(executarGravarLinhasExtrato(fakeDb, { linhas: [{ ...a, banco: '' }] })).rejects.toThrow(/sem conta/);
    await expect(executarGravarLinhasExtrato(fakeDb, { linhas: [a, a] })).rejects.toThrow(/repetida/);
    expect(gravadasNoBanco()).toBe(0);
  });

  it('um arquivo vira um lote só', () => {
    expect(new Set(linhasDoArquivo().map(m => m.lote)).size).toBe(1);
  });
});
