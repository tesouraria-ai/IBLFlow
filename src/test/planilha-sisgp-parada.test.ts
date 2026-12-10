import { describe, it, expect } from 'vitest';
import {
  alertaPlanilhaParada, avaliarMudancaPlanilha, carregarLeiturasDoMes, dentroDoExpediente, diaUtilBrasilia, formatarDataHoraBrasilia,
  horasUteisEntre, leituraDoRegistro, lerModificacaoPlanilha, marcarMudancaPlanilha, textoAvisoPlanilha, TEXTO_BANNER_PLANILHA,
  type RegistroLeituraPlanilha,
} from '@/lib/planilha-sisgp-parada';
import { lerAlertaPlanilhaSisgpDb } from '@/lib/alerta-planilha-sisgp';
import { criarClienteGoogle } from '@/lib/google-api';

/** Instante a partir da hora de Brasília (UTC−3). */
const br = (dataHora: string) => new Date(`${dataHora}:00-03:00`);
const iso = (dataHora: string) => br(dataHora).toISOString();
const reg = (dataHora: string, lidas: number, extra: Partial<RegistroLeituraPlanilha> = {}): RegistroLeituraPlanilha =>
  ({ em: iso(dataHora), mes: '2026-12', status: 'ok', lidas, ...extra });

/** Banco simulado: catálogos com filtro por tipo e dados->>campo, e a projeção "alias:dados->>campo" como no PostgREST. */
function fakeDb(linhas: { tipo: string; created_at: string; dados: Record<string, any> }[], falhar = false) {
  return {
    from: () => {
      const filtros: ((r: any) => boolean)[] = [];
      let projecao = '';
      let limite = Infinity;
      const q: any = {
        select: (p: string) => { projecao = p; return q; },
        eq: (c: string, v: unknown) => { filtros.push(r => String(c === 'tipo' ? r.tipo : r.dados?.[c.replace('dados->>', '')] ?? '') === String(v)); return q; },
        order: () => q,
        limit: (n: number) => { limite = n; return q; },
        then: (ok: any, ko: any) => {
          if (falhar) return Promise.resolve({ data: null, error: { message: 'timeout' } }).then(ok, ko);
          const rows = linhas.filter(r => filtros.every(f => f(r))).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limite)
            .map(r => Object.fromEntries(projecao.split(',').map(par => {
              const [alias, caminho] = par.split(':');
              const campo = caminho!.replace(/^dados->>?/, '');
              const v = r.dados[campo];
              return [alias, caminho!.includes('->>') ? (v === undefined || v === null ? null : String(v)) : (v ?? null)];
            })));
          return Promise.resolve({ data: rows, error: null }).then(ok, ko);
        },
      };
      return q;
    },
  };
}
const linha = (tipo: string, r: RegistroLeituraPlanilha) => ({ tipo, created_at: String(r.em), dados: r as Record<string, any> });

describe('horas úteis e expediente (Brasília)', () => {
  it('segunda a sábado é dia útil; domingo não', () => {
    expect(diaUtilBrasilia(br('2026-12-07T10:00'))).toBe(true); // segunda
    expect(diaUtilBrasilia(br('2026-12-12T10:00'))).toBe(true); // sábado
    expect(diaUtilBrasilia(br('2026-12-13T10:00'))).toBe(false); // domingo
    // 23:30 de sábado em Brasília já é domingo em UTC: vale a data de Brasília.
    expect(diaUtilBrasilia(br('2026-12-12T23:30'))).toBe(true);
  });
  it('expediente é 08:00–19:00 em dia útil', () => {
    expect(dentroDoExpediente(br('2026-12-09T07:59'))).toBe(false);
    expect(dentroDoExpediente(br('2026-12-09T08:00'))).toBe(true);
    expect(dentroDoExpediente(br('2026-12-09T18:59'))).toBe(true);
    expect(dentroDoExpediente(br('2026-12-09T19:00'))).toBe(false);
    expect(dentroDoExpediente(br('2026-12-13T10:00'))).toBe(false);
  });
  it('conta só as horas de expediente: noite e domingo não entram', () => {
    expect(horasUteisEntre(br('2026-12-08T16:04'), br('2026-12-08T19:30'))).toBeCloseTo(2 + 56 / 60);
    expect(horasUteisEntre(br('2026-12-08T16:04'), br('2026-12-09T09:00'))).toBeCloseTo(3 + 56 / 60);
    // Sábado 17:00 → segunda 10:00: 2h no sábado + 2h na segunda (domingo fora).
    expect(horasUteisEntre(br('2026-12-12T17:00'), br('2026-12-14T10:00'))).toBeCloseTo(4);
    expect(horasUteisEntre(br('2026-12-09T10:00'), br('2026-12-09T09:00'))).toBe(0);
  });
  it('formata em Brasília', () => {
    expect(formatarDataHoraBrasilia(iso('2026-12-08T16:04'))).toBe('08/12/2026 16:04');
    expect(formatarDataHoraBrasilia('inválida')).toBe('');
  });
});

describe('leitura que vale para comparar', () => {
  it('receitas e despesas usam "lidas"; programação usa os títulos da aba inteira', () => {
    expect(leituraDoRegistro('receitas', { status: 'ok', lidas: 10 })).toBe(10);
    expect(leituraDoRegistro('programacao', { status: 'simulacao', lidas: 50, lidasDaAba: 5124 })).toBe(5124);
    expect(leituraDoRegistro('programacao', { status: 'aviso', lidas: 50 })).toBeNull();
  });
  it('erro, em andamento e desligada não são leitura', () => {
    for (const status of ['erro', 'em_andamento', 'interrompida', 'desligada']) expect(leituraDoRegistro('receitas', { status, lidas: 10 })).toBeNull();
    expect(leituraDoRegistro('receitas', { status: 'ok', lidas: 0 })).toBeNull();
  });
});

describe('cada execução compara com a anterior do mesmo mês', () => {
  it('execução idêntica à anterior em dia útil gera o aviso, com a data da última mudança', () => {
    const historico = [reg('2026-12-08T16:03', 10551, { ultimaMudancaPlanilha: iso('2026-12-08T16:03') })];
    const r = avaliarMudancaPlanilha({ fonte: 'receitas', atual: 10551, agora: br('2026-12-09T08:35'), historico });
    expect(r.ultimaMudancaPlanilha).toBe(iso('2026-12-08T16:03'));
    expect(r.avisoPlanilha).toBe('Planilha sem alteração desde 08/12/2026 16:03');
    expect(r.avisoPlanilha).toBe(textoAvisoPlanilha(iso('2026-12-08T16:03')));
  });
  it('a data da última mudança atravessa várias execuções iguais', () => {
    const historico = [
      reg('2026-12-09T11:35', 10551, { ultimaMudancaPlanilha: iso('2026-12-08T16:03') }),
      reg('2026-12-09T08:35', 10551, { ultimaMudancaPlanilha: iso('2026-12-08T16:03') }),
    ];
    expect(avaliarMudancaPlanilha({ fonte: 'receitas', atual: 10551, agora: br('2026-12-10T08:35'), historico }).ultimaMudancaPlanilha).toBe(iso('2026-12-08T16:03'));
  });
  it('registros antigos (sem o campo): a última mudança é a primeira execução que viu o mesmo valor', () => {
    const historico = [reg('2026-12-09T11:35', 10551), reg('2026-12-09T08:35', 10551), reg('2026-12-08T16:03', 10551), reg('2026-12-08T11:35', 10240)];
    expect(avaliarMudancaPlanilha({ fonte: 'receitas', atual: 10551, agora: br('2026-12-10T08:35'), historico }).ultimaMudancaPlanilha).toBe(iso('2026-12-08T16:03'));
  });
  it('execução com mudança limpa o aviso: a última mudança passa a ser agora', () => {
    const historico = [reg('2026-12-09T11:35', 10551, { ultimaMudancaPlanilha: iso('2026-12-08T16:03'), avisoPlanilha: 'Planilha sem alteração desde 08/12/2026 16:03' } as any)];
    const agora = br('2026-12-10T09:20');
    const r = avaliarMudancaPlanilha({ fonte: 'receitas', atual: 13468, agora, historico });
    expect(r).toEqual({ ultimaMudancaPlanilha: agora.toISOString(), avisoPlanilha: null });
  });
  it('primeira execução do mês: sem aviso', () => {
    const agora = br('2026-12-01T08:35');
    expect(avaliarMudancaPlanilha({ fonte: 'receitas', atual: 100, agora, historico: [] })).toEqual({ ultimaMudancaPlanilha: agora.toISOString(), avisoPlanilha: null });
  });
  it('domingo: guarda a última mudança, mas não marca o aviso', () => {
    const historico = [reg('2026-12-12T16:03', 500, { ultimaMudancaPlanilha: iso('2026-12-12T16:03') })];
    const r = avaliarMudancaPlanilha({ fonte: 'receitas', atual: 500, agora: br('2026-12-13T10:00'), historico });
    expect(r).toEqual({ ultimaMudancaPlanilha: iso('2026-12-12T16:03'), avisoPlanilha: null });
  });
  it('erros e execuções sem leitura não servem de base', () => {
    const historico = [reg('2026-12-09T11:35', 0, { status: 'erro' }), reg('2026-12-09T08:35', 10551, { ultimaMudancaPlanilha: iso('2026-12-08T16:03') })];
    expect(avaliarMudancaPlanilha({ fonte: 'receitas', atual: 10551, agora: br('2026-12-09T14:35'), historico }).avisoPlanilha).toBe('Planilha sem alteração desde 08/12/2026 16:03');
  });
  it('execução sem leitura (erro) não ganha nem aviso nem data', () => {
    expect(avaliarMudancaPlanilha({ fonte: 'receitas', atual: null, agora: br('2026-12-09T08:35'), historico: [reg('2026-12-08T16:03', 1)] }))
      .toEqual({ ultimaMudancaPlanilha: null, avisoPlanilha: null });
  });
  it('programação: as empresas da mesma rodada (menos de 30 min) não contam como execução anterior', () => {
    const rodadaAnterior = reg('2026-12-09T12:30', 0, { lidasDaAba: 4937, status: 'ok', ultimaMudancaPlanilha: iso('2026-12-09T12:30') });
    const mesmaRodada = reg('2026-12-10T07:45', 0, { lidasDaAba: 5124, status: 'ok', execucaoId: 'emp1' });
    const r = avaliarMudancaPlanilha({ fonte: 'programacao', atual: 5124, agora: br('2026-12-10T07:47'), historico: [mesmaRodada, rodadaAnterior], execucaoId: 'emp2' });
    expect(r.avisoPlanilha).toBeNull();
    expect(r.ultimaMudancaPlanilha).toBe(br('2026-12-10T07:47').toISOString());
  });
  it('programação: o próprio registro "em andamento" da execução fica fora', () => {
    const proprio = { em: iso('2026-12-10T07:00'), mes: '2026-12', status: 'em_andamento', lidas: 0, execucaoId: 'x' };
    expect(avaliarMudancaPlanilha({ fonte: 'programacao', atual: 5124, agora: br('2026-12-10T07:45'), historico: [proprio], execucaoId: 'x' }).avisoPlanilha).toBeNull();
  });
});

describe('banner de planilha parada', () => {
  const porFonte = (desde: string) => ({
    receitas: [reg('2026-12-09T11:35', 10551, { ultimaMudancaPlanilha: iso(desde) })],
    despesas: [reg('2026-12-09T11:35', 255, { ultimaMudancaPlanilha: iso(desde) })],
    programacao: [reg('2026-12-09T12:30', 0, { lidasDaAba: 4937, ultimaMudancaPlanilha: iso(desde) })],
  });
  it('o caso de 09/12: parada desde 08/12 16:04, banner a partir de mais de 4 horas úteis', () => {
    expect(alertaPlanilhaParada({ porFonte: porFonte('2026-12-08T16:04'), agora: br('2026-12-09T08:30') }).mostrar).toBe(false); // 3h26 úteis
    const a = alertaPlanilhaParada({ porFonte: porFonte('2026-12-08T16:04'), agora: br('2026-12-09T09:30') });
    expect(a.mostrar).toBe(true);
    expect(a.desde).toBe(iso('2026-12-08T16:04'));
    expect(a.texto).toBe('A planilha do SISGP não foi atualizada desde 08/12/2026 16:04. Receitas e baixas recentes podem estar faltando no app.');
    expect(a.texto).toBe(TEXTO_BANNER_PLANILHA(iso('2026-12-08T16:04')));
  });
  it('domingo não mostra o banner', () => {
    expect(alertaPlanilhaParada({ porFonte: porFonte('2026-12-11T10:00'), agora: br('2026-12-13T12:00') }).mostrar).toBe(false);
  });
  it('fora do horário (antes das 08:00 e depois das 19:00) não mostra o banner', () => {
    expect(alertaPlanilhaParada({ porFonte: porFonte('2026-12-08T10:00'), agora: br('2026-12-09T07:30') }).mostrar).toBe(false);
    expect(alertaPlanilhaParada({ porFonte: porFonte('2026-12-08T10:00'), agora: br('2026-12-09T19:30') }).mostrar).toBe(false);
  });
  it('some quando a leitura volta a mudar', () => {
    const f = porFonte('2026-12-08T16:04');
    f.receitas.unshift(reg('2026-12-10T09:20', 13468, { ultimaMudancaPlanilha: iso('2026-12-10T09:20') }));
    expect(alertaPlanilhaParada({ porFonte: f, agora: br('2026-12-10T10:00') }).mostrar).toBe(false);
  });
  it('uma aba sozinha parada (período calmo) não mostra o banner', () => {
    const f = porFonte('2026-12-10T09:20');
    f.despesas = [reg('2026-12-10T09:20', 255, { ultimaMudancaPlanilha: iso('2026-12-08T16:04') })];
    const a = alertaPlanilhaParada({ porFonte: f, agora: br('2026-12-10T12:00') });
    expect(a.fontes.find(x => x.fonte === 'despesas')!.horasUteis).toBeGreaterThan(4);
    expect(a.mostrar).toBe(false);
  });
  it('sem execuções no mês: sem banner', () => {
    expect(alertaPlanilhaParada({ porFonte: {}, agora: br('2026-12-10T15:00') }).mostrar).toBe(false);
  });
  it('a execução mais recente com erro não esconde a última leitura boa', () => {
    const f = porFonte('2026-12-08T16:04');
    f.receitas.unshift(reg('2026-12-10T08:35', 0, { status: 'erro' }));
    expect(alertaPlanilhaParada({ porFonte: f, agora: br('2026-12-10T10:00') }).mostrar).toBe(true);
  });
});

describe('gravação e leitura no histórico (catálogos)', () => {
  const T = 'receitas_sisgp_execucao';
  it('marca a execução idêntica com o aviso e lê só o mês da execução', async () => {
    const db = fakeDb([
      linha(T, reg('2026-12-08T16:03', 10551, { ultimaMudancaPlanilha: iso('2026-12-08T16:03') })),
      linha(T, { ...reg('2026-11-30T16:03', 10551), mes: '2026-11' }),
    ]);
    const r = await marcarMudancaPlanilha({ db, tipo: T, fonte: 'receitas', agora: br('2026-12-09T08:35'), resultado: { em: iso('2026-12-09T08:35'), mes: '2026-12', status: 'ok', lidas: 10551 } });
    expect(r.avisoPlanilha).toBe('Planilha sem alteração desde 08/12/2026 16:03');
    expect(r.ultimaMudancaPlanilha).toBe(iso('2026-12-08T16:03'));
    const nov = await marcarMudancaPlanilha({ db, tipo: T, fonte: 'receitas', agora: br('2026-12-09T08:35'), resultado: { em: iso('2026-12-09T08:35'), mes: '2026-11', status: 'ok', lidas: 999 } });
    expect(nov.avisoPlanilha).toBeNull();
  });
  it('lê os números da projeção (dados->lidas) e o texto (dados->>em)', async () => {
    const db = fakeDb([linha(T, reg('2026-12-08T16:03', 10551))]);
    const [r] = await carregarLeiturasDoMes(db, T, '2026-12');
    expect(r).toMatchObject({ em: iso('2026-12-08T16:03'), lidas: 10551, status: 'ok' });
  });
  it('erro ao ler o histórico não derruba a importação: o resultado segue sem o aviso', async () => {
    const resultado = { em: iso('2026-12-09T08:35'), mes: '2026-12', status: 'ok', lidas: 10551, criadas: 3 };
    const r = await marcarMudancaPlanilha({ db: fakeDb([], true), tipo: T, fonte: 'receitas', agora: br('2026-12-09T08:35'), resultado });
    expect(r).toEqual(resultado);
    const quebrado = { from: () => { throw new Error('sem conexão'); } };
    expect(await marcarMudancaPlanilha({ db: quebrado, tipo: T, fonte: 'receitas', agora: br('2026-12-09T08:35'), resultado })).toEqual(resultado);
  });
  it('execução com erro de leitura da aba: sem aviso e sem data, e não consulta o histórico', async () => {
    const quebrado = { from: () => { throw new Error('não deveria ler'); } };
    const r = await marcarMudancaPlanilha({ db: quebrado, tipo: T, fonte: 'receitas', agora: br('2026-12-09T08:35'), resultado: { mes: '2026-12', status: 'erro', lidas: 0, erro: 'Google respondeu HTTP 500.' } });
    expect(r).toMatchObject({ status: 'erro', ultimaMudancaPlanilha: null, avisoPlanilha: null });
  });
  it('banner no servidor: junta as três rotinas; falha em todas devolve "sem alerta"', async () => {
    const desde = '2026-12-08T16:04';
    const tipos = { receitas: 'r', despesas: 'd', programacao: 'p' };
    const db = fakeDb([
      linha('r', reg('2026-12-09T11:35', 10551, { ultimaMudancaPlanilha: iso(desde) })),
      linha('d', reg('2026-12-09T11:35', 255, { ultimaMudancaPlanilha: iso(desde) })),
      linha('p', reg('2026-12-09T12:30', 0, { lidasDaAba: 4937, ultimaMudancaPlanilha: iso(desde) })),
    ]);
    const a = await lerAlertaPlanilhaSisgpDb(db, '2026-12', br('2026-12-09T14:00'), tipos);
    expect(a.mostrar).toBe(true);
    expect(a.fontes.map(f => f.fonte)).toEqual(['receitas', 'despesas', 'programacao']);
    expect((await lerAlertaPlanilhaSisgpDb(fakeDb([], true), '2026-12', br('2026-12-09T14:00'), tipos)).mostrar).toBe(false);
  });
});

describe('data de modificação no Google Drive', () => {
  it('lê modifiedTime do arquivo com o escopo do Drive já usado (sem segredo na URL)', async () => {
    const urls: string[] = [];
    const g = criarClienteGoogle('tok', (async (url: string) => { urls.push(String(url)); return new Response(JSON.stringify({ modifiedTime: '2026-12-10T12:20:00.000Z' }), { status: 200 }); }) as any);
    expect(await lerModificacaoPlanilha(g, 'PLAN')).toBe('2026-12-10T12:20:00.000Z');
    expect(urls[0]).toBe('https://www.googleapis.com/drive/v3/files/PLAN?fields=modifiedTime&supportsAllDrives=true');
  });
  it('sem permissão ou com falha: null, sem lançar', async () => {
    const g = criarClienteGoogle('tok', (async () => new Response('{}', { status: 403 })) as any);
    expect(await lerModificacaoPlanilha(g, 'PLAN')).toBeNull();
    expect(await lerModificacaoPlanilha({}, 'PLAN')).toBeNull();
    expect(await lerModificacaoPlanilha(g, null)).toBeNull();
  });
});
