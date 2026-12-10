import { describe, it, expect } from 'vitest';
import type { Movimento } from '@/lib/types';
import { GravacaoLoteErro } from '@/lib/pagamento';
import { MSG_MOTIVO_REJEICAO, podeRejeitarEmLote, rejeitarEmBlocos, separarParaRejeicao, TAMANHO_BLOCO_REJEICAO, uniaoDeIds } from '@/lib/rejeicao';

// Rejeição em lote: elegibilidade, união de marcados com a linha clicada, blocos e erro parcial. Dados sintéticos.
const mov = (id: string, x: Record<string, unknown> = {}) => ({ id, item: `Lançamento ${id}`, status: 'pendente', valor: 10, ...x }) as Movimento;
const AGORA = new Date('2026-12-01T12:00:00Z');

/** Grava como o banco: devolve os lançamentos salvos; `falhas` indica ids que dão conflito de versão. */
function gravadorFalso(falhas: Set<string> = new Set()) {
  const chamadas: string[][] = [];
  const gravar = async (alteracoes: { id: string; campos: Partial<Movimento> }[]) => {
    chamadas.push(alteracoes.map(a => a.id));
    const salvos: Movimento[] = [];
    for (const a of alteracoes) {
      if (falhas.has(a.id)) throw new GravacaoLoteErro(`Não foi possível salvar ${a.id}`, salvos);
      salvos.push({ id: a.id, ...a.campos } as Movimento);
    }
    return salvos;
  };
  return { gravar, chamadas };
}

describe('elegibilidade do lote de rejeição', () => {
  it('só o pendente sem conciliação e sem vínculo pode ser rejeitado', () => {
    expect(podeRejeitarEmLote(mov('a'))).toBe(true);
    expect(podeRejeitarEmLote(mov('b', { status: 'conciliado' }))).toBe(false);
    expect(podeRejeitarEmLote(mov('c', { status: 'parcial' }))).toBe(false);
    expect(podeRejeitarEmLote(mov('d', { status: 'aprovado' }))).toBe(false);
    expect(podeRejeitarEmLote(mov('e', { conciliadoCom: 'CONC-9' }))).toBe(false);
    expect(podeRejeitarEmLote(mov('f', { vinculadoA: 'L1' }))).toBe(false);
    expect(podeRejeitarEmLote(undefined)).toBe(false);
  });

  it('separa o que será rejeitado do que é pulado, contando ausentes como ignorados', () => {
    const { elegiveis, ignorados } = separarParaRejeicao([
      mov('a'), mov('b', { status: 'conciliado' }), undefined, mov('c', { vinculadoA: 'L1' }), mov('d'),
    ]);
    expect(elegiveis.map(m => m.id)).toEqual(['a', 'd']);
    expect(ignorados).toBe(3);
  });

  it('lote vazio: nada elegível e nada ignorado', () => {
    expect(separarParaRejeicao([])).toEqual({ elegiveis: [], ignorados: 0 });
  });
});

describe('união dos ids marcados e da linha clicada', () => {
  it('une as duas fontes sem repetir, mantendo a ordem de aparição', () => {
    const marcadosBanco = new Set(['E1', 'E2']);
    const marcadosInterno = new Set(['I1', 'E2']);
    expect(uniaoDeIds(marcadosBanco, marcadosInterno, 'E1', 'I1')).toEqual(['E1', 'E2', 'I1']);
  });

  it('a linha clicada que já está marcada não conta de novo', () => {
    expect(uniaoDeIds(new Set(['I1']), new Set(), 'I1', null)).toEqual(['I1']);
  });

  it('sem nenhuma fonte, a união é vazia (botão desabilitado)', () => {
    expect(uniaoDeIds(new Set(), new Set(), null, null)).toEqual([]);
    expect(uniaoDeIds(undefined, '')).toEqual([]);
  });
});

describe('rejeição em blocos', () => {
  it('grava de 100 em 100 e aplica cada bloco à medida que grava', async () => {
    const alvos = Array.from({ length: 250 }, (_, i) => mov(`m${i}`));
    const { gravar, chamadas } = gravadorFalso();
    const aplicados: number[] = [];
    const progresso: [number, number][] = [];
    const r = await rejeitarEmBlocos({
      alvos, motivo: 'valor errado', por: 'Ana', gravar, agora: AGORA,
      aoGravarBloco: g => aplicados.push(g.length), aoProgredir: (f, t) => progresso.push([f, t]),
    });
    expect(TAMANHO_BLOCO_REJEICAO).toBe(100);
    expect(chamadas.map(c => c.length)).toEqual([100, 100, 50]);
    expect(aplicados).toEqual([100, 100, 50]);
    expect(progresso).toEqual([[100, 250], [200, 250], [250, 250]]);
    expect(r.rejeitados).toHaveLength(250);
    expect(r.naoRejeitados).toEqual([]);
    expect(r.erro).toBeNull();
  });

  it('cada alteração leva status rejeitado, motivo sem espaços, quem e quando', async () => {
    let enviadas: { id: string; campos: Partial<Movimento> }[] = [];
    await rejeitarEmBlocos({
      alvos: [mov('a')], motivo: '  duplicado  ', por: 'Ana', agora: AGORA,
      gravar: async a => { enviadas = a; return a.map(x => ({ id: x.id, ...x.campos }) as Movimento); },
    });
    expect(enviadas[0].campos).toMatchObject({ status: 'rejeitado', motivoRejeicao: 'duplicado', rejeitadoPor: 'Ana', rejeitadoEm: AGORA.toISOString() });
  });

  it('motivo vazio não grava nada', async () => {
    const { gravar, chamadas } = gravadorFalso();
    await expect(rejeitarEmBlocos({ alvos: [mov('a')], motivo: '  ', por: 'Ana', gravar })).rejects.toThrow(MSG_MOTIVO_REJEICAO);
    expect(chamadas).toHaveLength(0);
  });

  it('erro parcial em bloco: o que já foi gravado fica rejeitado, o resto é contado como não rejeitado e os blocos seguintes continuam', async () => {
    // 250 alvos: bloco 1 (0-99) ok; bloco 2 (100-199) falha em m130, então m100..m129 ficam gravados;
    // m131..m199 não são tentados; bloco 3 (200-249) ok.
    const alvos = Array.from({ length: 250 }, (_, i) => mov(`m${i}`));
    const { gravar } = gravadorFalso(new Set(['m130']));
    const aplicados: string[][] = [];
    const r = await rejeitarEmBlocos({
      alvos, motivo: 'valor errado', por: 'Ana', gravar, agora: AGORA,
      aoGravarBloco: g => aplicados.push(g.map(x => String(x.id))),
    });
    expect(r.rejeitados).toHaveLength(100 + 30 + 50);
    expect(r.naoRejeitados).toHaveLength(70);
    expect(r.naoRejeitados[0]).toBe('m130');
    expect(r.naoRejeitados).toContain('m199');
    expect(r.naoRejeitados).not.toContain('m129');
    expect(r.erro).toContain('m130');
    // Os parciais do bloco com falha também são aplicados (ficam salvos na tela).
    expect(aplicados[1]).toHaveLength(30);
  });

  it('bloco que falha sem nada gravado: todo o bloco volta como não rejeitado', async () => {
    const alvos = Array.from({ length: 3 }, (_, i) => mov(`m${i}`));
    const r = await rejeitarEmBlocos({
      alvos, motivo: 'x', por: 'Ana', tamanho: 2,
      gravar: async a => { if (a[0].id === 'm0') throw new Error('rede caiu'); return a.map(x => ({ id: x.id }) as Movimento); },
    });
    expect(r.naoRejeitados).toEqual(['m0', 'm1']);
    expect(r.rejeitados).toEqual(['m2']);
    expect(r.erro).toBe('rede caiu');
  });
});
