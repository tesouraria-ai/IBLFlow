import { describe, it, expect } from 'vitest';
import { aplicarConciliacaoAutomatica, aplicarConciliacaoNoServidor, contasDoCadastroDb, ehConciliacaoAuto } from '@/lib/conciliacao-automatica';
import { foraDaConciliacao } from '@/lib/conta-conciliacao';
import { desfazerPorNovaData } from '@/lib/conciliacao-regras';

// Cadastro de contas (lista lida, não fixada no código): as três contas fora da conciliação e uma com extrato.
const CONTAS = [
  { id: 1, nome: 'Dinheiro', entraConciliacao: false },
  { id: 2, nome: 'Ficha Sócio', entraConciliacao: false },
  { id: 3, nome: 'Depósitos Sistema', entraConciliacao: false },
  { id: 4, nome: 'Bradesco 123-4', entraConciliacao: true },
];
const fora = foraDaConciliacao(CONTAS);

const pago = (banco: string, extra: Record<string, unknown> = {}) => ({
  banco, status: 'pago', dataPagamento: '2026-11-20', valor: 480, item: 'DESPESA', ...extra,
});

describe('conciliação automática das contas fora da conciliação', () => {
  it('lançamento manual na Ficha Sócio com data de pagamento → conciliado, com o e-mail de quem gravou', () => {
    const r = aplicarConciliacaoAutomatica(pago('Ficha Sócio', { origem: 'manual' }), 'L1', fora, 'ana@exemplo.com');
    expect(r).toMatchObject({
      status: 'conciliado', conciliacaoManual: true, conciliadoPor: 'ana@exemplo.com',
      conciliadoCom: 'AUTO-FichaSócio-L1', conciliadoEm: '2026-11-20T12:00:00.000Z',
    });
  });

  it('despesa do IXC paga no Dinheiro → conciliada, por IXC', () => {
    const r = aplicarConciliacaoAutomatica(pago('Dinheiro', { ixcBaixa: true }), 'sync-7', fora, 'IXC');
    expect(r).toMatchObject({ status: 'conciliado', conciliadoPor: 'IXC', conciliadoCom: 'AUTO-Dinheiro-sync-7', conciliadoEm: '2026-11-20T12:00:00.000Z' });
    expect(r).not.toHaveProperty('ixcBaixa'); // "baixada no IXC, falta conciliar" deixa de valer
  });

  it('planilha no Dinheiro → conciliada, por PLANILHA', () => {
    const r = aplicarConciliacaoAutomatica(pago('Dinheiro'), 'P9', fora, 'PLANILHA');
    expect(r).toMatchObject({ status: 'conciliado', conciliadoPor: 'PLANILHA', conciliadoCom: 'AUTO-Dinheiro-P9' });
  });

  it('o banco de Depósitos Sistema também vale (lista do cadastro, sem nome fixo no código)', () => {
    const r = aplicarConciliacaoAutomatica(pago('Depósitos Sistema'), 'D1', fora, 'ana@exemplo.com');
    expect(r.status).toBe('conciliado');
  });

  it('trocar o banco de Dinheiro para Bradesco (conta com extrato) → volta a pago não conciliado', () => {
    const conciliado = aplicarConciliacaoAutomatica(pago('Dinheiro'), 'L2', fora, 'ana@exemplo.com');
    const trocado = { ...conciliado, banco: 'Bradesco 123-4' };
    const r = aplicarConciliacaoAutomatica(trocado, 'L2', fora, 'ana@exemplo.com');
    expect(r.status).toBe('pago');
    for (const k of ['conciliadoCom', 'conciliadoPor', 'conciliadoEm', 'conciliacaoManual']) expect(r).not.toHaveProperty(k);
    expect(r.dataPagamento).toBe('2026-11-20');
  });

  it('tirar a data de pagamento de um lançamento conciliado automaticamente → volta a pendente', () => {
    const conciliado = aplicarConciliacaoAutomatica(pago('Ficha Sócio'), 'L3', fora, 'ana@exemplo.com');
    const semData = { ...conciliado, dataPagamento: '' };
    const r = aplicarConciliacaoAutomatica(semData, 'L3', fora, 'ana@exemplo.com');
    expect(r.status).toBe('pendente');
    expect(r).not.toHaveProperty('conciliadoCom');
  });

  it('sem data de pagamento → não concilia (fica pendente)', () => {
    const r = aplicarConciliacaoAutomatica({ banco: 'Dinheiro', status: 'pendente', dataPagamento: '' }, 'L4', fora, 'ana@exemplo.com');
    expect(r.status).toBe('pendente');
    expect(r).not.toHaveProperty('conciliadoCom');
  });

  it('conta com extrato (Bradesco) → nada muda: mesmo objeto', () => {
    const original = pago('Bradesco 123-4');
    expect(aplicarConciliacaoAutomatica(original, 'L5', fora, 'ana@exemplo.com')).toBe(original);
  });

  it('nova data em um AUTO que continua fora da conciliação → conciliado com a nova data', () => {
    const conciliado = aplicarConciliacaoAutomatica(pago('Dinheiro'), 'L6', fora, 'ana@exemplo.com');
    const r = aplicarConciliacaoAutomatica({ ...conciliado, dataPagamento: '2026-11-25' }, 'L6', fora, 'ana@exemplo.com');
    expect(r).toMatchObject({ status: 'conciliado', conciliadoEm: '2026-11-25T12:00:00.000Z' });
  });

  it('rejeitado ou cancelado não entra', () => {
    expect(aplicarConciliacaoAutomatica(pago('Dinheiro', { status: 'rejeitado' }), 'L7', fora, 'x').status).toBe('rejeitado');
    expect(aplicarConciliacaoAutomatica(pago('Dinheiro', { situacaoPagamento: 'cancelada' }), 'L8', fora, 'x')).not.toHaveProperty('conciliadoCom');
  });
});

describe('não mexe em quem já está conciliado de outro jeito', () => {
  const casos: [string, Record<string, unknown>][] = [
    ['MANUAL-', { status: 'conciliado', conciliadoCom: 'MANUAL-CAIXA-IXC-RA-55', conciliadoPor: 'Ana' }],
    ['IXC-CAIXA-', { status: 'conciliado', conciliadoCom: 'IXC-CAIXA-901', conciliadoPor: 'IXC' }],
    ['SISGP-CAIXA-', { status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-8001', conciliadoPor: 'SISGP' }],
    ['vínculo com extrato', { status: 'conciliado', conciliadoCom: 'extrato-123', conciliadoPor: 'Ana' }],
    ['vinculado a outro lançamento', { vinculadoA: 'X1' }],
    ['conciliado sem vínculo gravado', { status: 'conciliado' }],
  ];
  for (const [nome, extra] of casos) {
    it(`${nome}: fica como está`, () => {
      const original = pago('Dinheiro', extra);
      expect(aplicarConciliacaoAutomatica(original, 'Z', fora, 'ana@exemplo.com')).toBe(original);
    });
  }

  it('o marcador AUTO é reconhecido, os outros não', () => {
    expect(ehConciliacaoAuto({ conciliadoCom: 'AUTO-Dinheiro-1' })).toBe(true);
    expect(ehConciliacaoAuto({ conciliadoCom: 'MANUAL-CAIXA-IXC-RA-1' })).toBe(false);
  });
});

describe('desfazer conciliação por nova data não trata o AUTO como conciliação com extrato', () => {
  it('alterar a data de um AUTO não devolve nada e não mostra o aviso de conciliação desfeita', () => {
    const anterior = { id: 'L9', status: 'conciliado', origem: 'manual', dataPagamento: '2026-11-20', banco: 'Dinheiro', conciliadoCom: 'AUTO-Dinheiro-L9', conciliadoPor: 'ana@exemplo.com' } as any;
    expect(desfazerPorNovaData(anterior, { dataPagamento: '2026-11-25' } as any, [anterior])).toBeNull();
  });
});

describe('leitura das contas no servidor', () => {
  it('lê o cadastro do banco e aplica a mesma regra', async () => {
    const db = { from: (t: string) => ({ select: async () => (t === 'bancos' ? { data: CONTAS.map(c => ({ id: c.id, dados: c })), error: null } : { data: [], error: null }) }) };
    expect(await contasDoCadastroDb(db)).toHaveLength(4);
    const r = await aplicarConciliacaoNoServidor(db, pago('Ficha Sócio'), 'S1', 'IXC');
    expect(r).toMatchObject({ status: 'conciliado', conciliadoPor: 'IXC', conciliadoCom: 'AUTO-FichaSócio-S1' });
  });

  it('erro ao ler o cadastro não grava às cegas', async () => {
    const db = { from: () => ({ select: async () => ({ data: null, error: { message: 'falhou' } }) }) };
    await expect(aplicarConciliacaoNoServidor(db, pago('Dinheiro'), 'S2', 'IXC')).rejects.toThrow('Não foi possível ler as contas');
  });
});
