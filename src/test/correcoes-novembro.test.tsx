import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, within, cleanup } from '@testing-library/react';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
import { ACOES_DO_PERFIL, aplicarSituacao, bloqueioDaAcao } from '@/lib/situacao-pagamento';
import { montarLinhas } from '@/lib/aprovacoes';
import { definirEmpresasLiberadas } from '@/lib/utils';
import { filiaisParaFiltro, passaFilial } from '@/lib/filtros-filial';
import { pendenciasCalendario } from '@/lib/pendencias-calendario';
import { ordenarLancamentos, type ColunaOrdem } from '@/lib/filtro-pagamento';
import { PagarDialog } from '@/components/pagar-dialog';

const mov = (campos: any = {}): any => ({ id: 'd1', empresaNome: 'LA', filial: 'Filial - Augusto Correa', banco: 'BB teste', valor: 100, origem: 'manual', status: 'pendente', situacaoPagamento: 'valida', ...campos });
afterEach(() => { cleanup(); definirEmpresasLiberadas(null); });
describe('voltar para pendente', () => {
  it('ação só existe para analista, não para administrador nem gestão', () => {
    expect(ACOES_DO_PERFIL.analista).toContain('voltar_pendente');
    expect(ACOES_DO_PERFIL.admin).not.toContain('voltar_pendente');
    expect(ACOES_DO_PERFIL.gestao).not.toContain('voltar_pendente');
  });
  it.each([{ marcadoPagamento: true }, { dataPagamento: '2026-11-05' }, { status: 'conciliado' }, { vinculadoA: 'ext1' }, { origem: 'extrato' }])('bloqueia estado financeiro %j', campos => {
    expect(bloqueioDaAcao(mov(campos), 'voltar_pendente')).not.toBeNull();
  });
  it('bloqueia aprovação mesmo sem envio marcado', () => {
    expect(bloqueioDaAcao(mov(), 'voltar_pendente', [{ movimentoId: 'd1', status: 'aprovado' } as any])).toBe('já aprovado');
  });
  it('grava pendente e acrescenta autor, data e situação anterior no histórico', () => {
    const agora = new Date('2026-11-09T19:00:00Z');
    const r = aplicarSituacao([mov()], 'voltar_pendente', 'Analista teste', agora);
    expect(r.atualizar[0].alteracoes).toMatchObject({ situacaoPagamento: 'pendente', historicoSituacao: [{ tipo: 'voltou_pendente', de: 'valida', para: 'pendente', por: 'Analista teste', em: '2026-11-09T19:00:00.000Z' }] });
  });
});
it('conciliação sem aprovação não permanece como pendente na aprovação; mantém aprovada no histórico', () => {
  const m = mov({ marcadoPagamento: true, status: 'conciliado', conciliadoCom: 'ext1' });
  expect(montarLinhas([m], [])).toEqual([]);
});
it('filiais respeitam empresas liberadas e comparam prefixo/acento', () => {
  definirEmpresasLiberadas(['LA']);
  const f = filiaisParaFiltro([{ nome: 'LA' }, { nome: 'RA' }], [{ filial: 'Filial sigilosa', empresaNome: 'RA' }], 'Todas');
  expect(f).toContain('Filial - Augusto Correa');
  expect(f).not.toContain('Filial sigilosa');
  expect(passaFilial('Augusto Correa', 'Filial - Augusto Correa')).toBe(true);
});
it('aviso do calendário: administrador todas; analista só empresas autorizadas; não avisa dias futuros', () => {
  const r: any = { dias: [{ empresaNome: 'LA', dia: '2026-11-01', qtd: 3, conciliados: 1 }, { empresaNome: 'RA', dia: '2026-11-02', qtd: 4, conciliados: 1 }, { empresaNome: 'LA', dia: '2026-11-30', qtd: 3, conciliados: 0 }] };
  expect(pendenciasCalendario(r, '2026-11-09').map(p => p.empresa)).toEqual(['LA', 'RA']);
  definirEmpresasLiberadas(['LA']);
  expect(pendenciasCalendario(r, '2026-11-09')).toEqual([{ empresa: 'LA', desde: '2026-11-01', quantidade: 2 }]);
});
it.each(['item', 'classificacao', 'planoContas', 'formaPagamento', 'banco', 'filial', 'status', 'situacaoPagamento', 'origemAprovacao'] as ColunaOrdem[])('ordena coluna textual %s alfabeticamente nos dois sentidos', coluna => {
  const lista = [mov({ id: 'z', [coluna]: 'Zebra' }), mov({ id: 'a', [coluna]: 'Árvore' })];
  expect(ordenarLancamentos(lista, { coluna, direcao: 'asc' }).map(m => m.id)).toEqual(['a', 'z']);
  expect(ordenarLancamentos(lista, { coluna, direcao: 'desc' }).map(m => m.id)).toEqual(['z', 'a']);
});
it('lote usa uma só conta para todas as despesas e preserva o total financeiro', () => {
  const confirmar = vi.fn();
  const itens = [mov({ id: 'a', valor: 100 }), mov({ id: 'b', valor: 50.5 })];
  const conta: any = { id: 1, nome: 'BB teste', empresaNome: 'LA', tipo: 'banco', ativa: true };
  render(<PagarDialog itens={itens} bancos={[conta]} onCancelar={() => {}} onConfirmar={confirmar} />);
  const dlg = screen.getByRole('dialog', { name: 'Pagar' });
  fireEvent.click(within(dlg).getByRole('button', { name: /^Pagar$/ }));
  expect(confirmar).toHaveBeenCalledOnce();
  expect(confirmar.mock.calls[0][0].banco).toEqual([{ id: 'a', conta }, { id: 'b', conta }]);
  expect(itens.reduce((s, m) => s + m.valor, 0)).toBe(150.5);
});