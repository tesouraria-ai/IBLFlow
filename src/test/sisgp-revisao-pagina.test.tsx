// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { RevisaoSisgp } from '@/components/revisao-sisgp';
import { planejarProgramacaoSisgp, INICIO_SISGP_PADRAO, type LinhaSisgp, type ContextoSisgp } from '@/lib/sisgp';

const PLANOS = [{ nome: 'Energia', categoria: 'CAT' }];
const ctx: ContextoSisgp = { inicio: INICIO_SISGP_PADRAO, contaPrincipal: {}, deParaNatureza: {}, planos: PLANOS, filiais: [{ empresa: 'RA', filial: 'Filial - Açailândia' }], contas: [], movimentos: [] };
const linha = (i: number): LinhaSisgp => ({
  empresa: 'RA', linha: i, numeroTitulo: String(5000 + i), status: 'PENDENTE', vencimento: '2026-12-10', valor: 100 + i, natureza: 'Energia',
  descricao: `4288 - ENERGIA - NF:${5000 + i} - Parcela 1/1`, codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '',
});

describe('revisão: lista paginada (50 por página)', () => {
  it('120 títulos: 50 por página, com paginação, e o total na prévia', () => {
    const p = planejarProgramacaoSisgp(Array.from({ length: 120 }, (_, i) => linha(i + 1)), ctx);
    const { container, getByText } = render(<RevisaoSisgp plano={p} planos={PLANOS} bancos={[]} gravando={false} onVoltar={() => {}} onGravar={() => {}} />);
    // Natureza "Energia" dá confiança alta: só dúvidas (padrão ligado) esconde tudo. Desligo o filtro para medir a lista.
    fireEvent.click(container.querySelector('[data-so-duvidas]')!);
    expect(container.querySelectorAll('[data-revisao-linha]')).toHaveLength(50);
    expect(getByText(/Página 1 de 3 · 120 títulos/)).toBeTruthy();
    fireEvent.click(getByText('Próxima'));
    expect(container.querySelectorAll('[data-revisao-linha]')).toHaveLength(50);
    expect(getByText(/Página 2 de 3/)).toBeTruthy();
  });
});
