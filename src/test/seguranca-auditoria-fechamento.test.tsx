import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Supabase simulado: cada tabela devolve o que o teste preparar; registra as chamadas.
const sb = vi.hoisted(() => ({
  respostas: {} as Record<string, any>,
  chamadas: [] as { tabela: string; op: string; args: any[] }[],
  rpc: vi.fn(),
  admin: true,
  usuario: null as null | { id: string },
}));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (tabela: string) => {
    const q: any = {};
    for (const op of ['select', 'eq', 'order', 'limit', 'insert', 'delete']) {
      q[op] = (...args: any[]) => { sb.chamadas.push({ tabela, op, args }); return q; };
    }
    q.then = (ok: any, erro: any) => {
      const ultimaOp = [...sb.chamadas].reverse().find(c => c.tabela === tabela && ['insert', 'delete', 'select'].includes(c.op) && c.op !== 'select')?.op;
      const r = sb.respostas[`${tabela}:${ultimaOp ?? 'select'}`] ?? sb.respostas[tabela] ?? { data: [], error: null };
      return Promise.resolve(typeof r === 'function' ? r() : r).then(ok, erro);
    };
    return q;
  };
  return { supabase: { from: (t: string) => builder(t), rpc: (...a: any[]) => sb.rpc(...a), auth: { getUser: async () => ({ data: { user: sb.usuario } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.admin, useUserEmail: () => 'adm@x.com' }));

import { diferencas, buscarHistorico, ehLoteDeImportacao, mesesDaImportacao, registrarImportacao } from '@/lib/auditoria';
import { fecharMes, listarMesesFechados, mensagemMesFechado, reabrirMes } from '@/lib/meses-fechados';
import { buscarSaldoDiarioConta, limparCacheSaldoConta } from '@/lib/saldo-conta';
import { HistoricoLancamento } from '@/components/historico-lancamento';
import { FechamentoMes } from '@/components/fechamento-mes';

beforeEach(() => { cleanup(); sb.respostas = {}; sb.chamadas.length = 0; sb.rpc.mockReset(); sb.admin = true; sb.usuario = null; limparCacheSaldoConta(); });

describe('auditoria (histórico do lançamento)', () => {
  it('diferenças entre versões: só o que mudou, com rótulos, ignorando id/lote', () => {
    expect(diferencas({ id: 'a', lote: 'L1', valor: 10, status: 'pendente', item: 'X' }, { id: 'a', lote: 'L2', valor: 12, status: 'conciliado', item: 'X' }))
      .toEqual([{ campo: 'valor', rotulo: 'Valor', de: 10, para: 12 }, { campo: 'status', rotulo: 'Situação', de: 'pendente', para: 'conciliado' }]);
    expect(diferencas(null, { valor: 1 })).toEqual([{ campo: 'valor', rotulo: 'Valor', de: null, para: 1 }]);
  });

  it('botão Histórico lista criação e alterações, mais recente primeiro', async () => {
    sb.respostas.auditoria = { data: [
      { id: 2, acao: 'UPDATE', usuario_id: 'abcdef12-0000-4000-8000-000000000000', antes: { valor: 10, status: 'pendente' }, depois: { valor: 12.5, status: 'conciliado' }, criado_em: '2026-11-04T10:00:00Z' },
      { id: 1, acao: 'INSERT', usuario_id: null, antes: null, depois: { valor: 10, classificacao: 'RECEITAS', banco: 'AÇAILÂNDIA' }, criado_em: '2026-11-03T10:00:00Z' },
    ], error: null };
    render(<HistoricoLancamento id="M1" titulo="Venda" />);
    fireEvent.click(screen.getByRole('button', { name: 'Histórico do lançamento Venda' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Histórico do lançamento' });
    await waitFor(() => expect(dialogo.querySelectorAll('[data-acao]')).toHaveLength(2));
    const texto = dialogo.textContent!.replace(/\s/g, ' ');
    expect(texto).toContain('Alterado');
    expect(texto).toContain('Valor: R$ 10,00 → R$ 12,50');
    expect(texto).toContain('Situação: pendente → conciliado');
    expect(texto).toContain('por usuário abcdef12');
    expect(texto).toContain('Criado');
    expect(texto).toContain('por servidor');
    expect(sb.chamadas.filter(c => c.tabela === 'auditoria' && c.op === 'eq').map(c => c.args)).toEqual([['tabela', 'movimentos'], ['registro_id', 'M1']]);
  });

  it('sem a tabela de auditoria no banco: sem erro e sem a mensagem de migração pendente', async () => {
    sb.respostas.auditoria = { data: null, error: { code: '42P01', message: 'relation "public.auditoria" does not exist' } };
    expect(await buscarHistorico('M1')).toEqual({ disponivel: false, registros: [], erro: undefined });
    render(<HistoricoLancamento id="M1" />);
    fireEvent.click(screen.getByRole('button', { name: /Histórico do lançamento/ }));
    expect(await screen.findByText('Nenhum evento registrado para este lançamento.')).toBeTruthy();
    expect(screen.queryByText(/migração de auditoria/)).toBeNull();
  });
});

describe('auditoria de importação: uma linha por importação', () => {
  it('lotes de importação (planilha e extrato) x inclusão manual', () => {
    expect(ehLoteDeImportacao('IMPORT-PLANILHA-1793469586697')).toBe(true);
    expect(ehLoteDeImportacao('IMPORT-RECEITAS-1793469586697')).toBe(true);
    expect(ehLoteDeImportacao('LOTE-1793469586697')).toBe(true);
    expect(ehLoteDeImportacao('MANUAL-1793469586697')).toBe(false);
    expect(ehLoteDeImportacao(undefined)).toBe(false);
    expect(mesesDaImportacao(['2026-02', '2026-01', '2026-01', undefined, 'x'])).toEqual({ mes: '2026-01, 2026-02', meses: ['2026-01', '2026-02'] });
  });

  it('grava arquivo, mês, total de linhas e o usuário, em nome do próprio usuário', async () => {
    sb.usuario = { id: 'u-123' };
    sb.respostas['auditoria:insert'] = { data: null, error: null };
    expect(await registrarImportacao({ arquivo: 'RA janeiro.xlsx', lote: 'IMPORT-PLANILHA-1', tipo: 'planilha (despesas)', total: 16020, competencias: ['2026-01', '2026-01'] })).toBe(true);
    expect(sb.chamadas.find(c => c.op === 'insert')!.args[0]).toEqual({
      tabela: 'importacoes', registro_id: 'IMPORT-PLANILHA-1', acao: 'IMPORT', usuario_id: 'u-123', antes: null,
      depois: { arquivo: 'RA janeiro.xlsx', mes: '2026-01', meses: ['2026-01'], total_linhas: 16020, lote: 'IMPORT-PLANILHA-1', tipo: 'planilha (despesas)' },
    });
  });

  it('sem a auditoria no banco, a importação não é atrapalhada', async () => {
    sb.usuario = { id: 'u-123' };
    sb.respostas['auditoria:insert'] = { data: null, error: { code: '42P01', message: 'relation "public.auditoria" does not exist' } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await registrarImportacao({ arquivo: 'x.xlsx', lote: 'IMPORT-PLANILHA-2', tipo: 'planilha', total: 1, competencias: [] })).toBe(false);
  });

  it('Histórico de um lançamento importado mostra a importação de origem', async () => {
    sb.respostas.auditoria = { data: [{ id: 9, acao: 'IMPORT', usuario_id: 'abcdef12-0000-4000-8000-000000000000', antes: null, depois: { arquivo: 'RA janeiro.xlsx', mes: '2026-01', total_linhas: 16020 }, criado_em: '2026-11-04T10:00:00Z' }], error: null };
    render(<HistoricoLancamento id="IMPORT-PLANILHA-1-Jan-L2" titulo="Salário" lote="IMPORT-PLANILHA-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Histórico do lançamento Salário' }));
    const dialogo = await screen.findByRole('dialog');
    await waitFor(() => expect(dialogo.querySelector('[data-acao="IMPORT"]')).toBeTruthy());
    expect(dialogo.textContent!.replace(/\s/g, ' ')).toContain('Arquivo RA janeiro.xlsx · competência 2026-01 · 16.020 linha(s) na importação');
    expect(sb.chamadas.filter(c => c.op === 'eq' && c.args[0] === 'tabela').map(c => c.args[1])).toEqual(['movimentos', 'importacoes']);
  });
});

describe('meses fechados', () => {
  it('listar, fechar e reabrir; mensagens de permissão', async () => {
    sb.respostas.meses_fechados = { data: [{ competencia: '2026-01', fechado_por: null, fechado_em: '2026-11-04T10:00:00Z' }], error: null };
    expect((await listarMesesFechados()).meses.map(m => m.competencia)).toEqual(['2026-01']);
    sb.respostas['meses_fechados:insert'] = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
    await expect(fecharMes('2026-02')).rejects.toThrow('Apenas o administrador pode fechar o mês.');
    await expect(fecharMes('2026-13')).rejects.toThrow('Competência inválida.');
    sb.respostas['meses_fechados:delete'] = { data: [], error: null }; // RLS: nada apagado
    await expect(reabrirMes('2026-01')).rejects.toThrow('Apenas o administrador pode reabrir o mês.');
    expect(mensagemMesFechado({ message: 'Competência 2026-01 fechada: não é possível lançar nela. Peça ao administrador.' })).toContain('2026-01 fechada');
    expect(mensagemMesFechado({ message: 'outro erro' })).toBeNull();
  });

  it('Comparativo: administrador fecha o mês só depois de confirmar', async () => {
    sb.respostas.meses_fechados = { data: [], error: null };
    sb.respostas['meses_fechados:insert'] = { data: null, error: null };
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<FechamentoMes competencia="2026-03" />);
    const botao = await screen.findByRole('button', { name: 'Fechar mês' });
    await act(async () => { fireEvent.click(botao); });
    expect(sb.chamadas.some(c => c.op === 'insert')).toBe(false); // cancelou
    await act(async () => { fireEvent.click(botao); });
    expect(confirmar).toHaveBeenCalledTimes(2);
    expect(sb.chamadas.find(c => c.op === 'insert')!.args[0]).toEqual({ competencia: '2026-03' });
  });

  it('competência fechada: administrador vê "Reabrir mês"; usuário comum só vê a situação', async () => {
    sb.respostas.meses_fechados = { data: [{ competencia: '2026-03', fechado_por: null, fechado_em: '2026-11-04T10:00:00Z' }], error: null };
    render(<FechamentoMes competencia="2026-03" />);
    expect(await screen.findByRole('button', { name: 'Reabrir mês' })).toBeTruthy();
    expect(screen.getByText(/Competência 03\/2026 fechada/)).toBeTruthy();
    cleanup();
    sb.admin = false;
    render(<FechamentoMes competencia="2026-03" />);
    await screen.findByText(/Competência 03\/2026 fechada/);
    expect(screen.queryByRole('button', { name: /mês/ })).toBeNull();
  });
});

describe('saldo diário da conta (função saldo_diario_conta)', () => {
  const linhas = [
    { dia: '2026-01-01', receitas: 0, despesas: 0, resultado: 0, acumulado: 338601.29, quantidade: 0 },
    { dia: '2026-01-02', receitas: 643876.73, despesas: 526675.54, resultado: 117201.19, acumulado: 455802.48, quantidade: 900 },
  ];
  it('uma chamada por mês/conta; abertura = acumulado do 1º dia − resultado; cache dos 3 últimos', async () => {
    sb.rpc.mockResolvedValue({ data: linhas, error: null });
    const r = await buscarSaldoDiarioConta('2026-01', 13, 'pagamento');
    expect(r!.saldoAbertura).toBe(338601.29);
    expect(r!.dias[1]).toEqual({ dia: '2026-01-02', receitas: 643876.73, despesas: 526675.54, resultado: 117201.19, acumulado: 455802.48, quantidade: 900 });
    await buscarSaldoDiarioConta('2026-01', 13, 'pagamento');
    expect(sb.rpc).toHaveBeenCalledTimes(1); // em cache
    expect(sb.rpc).toHaveBeenCalledWith('saldo_diario_conta', { _mes: '2026-01', _conta_id: 13, _referencia: 'pagamento' });
    for (const m of ['2026-02', '2026-03', '2026-04']) await buscarSaldoDiarioConta(m, 13, 'pagamento');
    await buscarSaldoDiarioConta('2026-01', 13, 'pagamento'); // saiu do cache (limite 3)
    expect(sb.rpc).toHaveBeenCalledTimes(5);
  });

  it('função ainda não criada: devolve null e não insiste a cada troca de mês', async () => {
    sb.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.saldo_diario_conta' } });
    expect(await buscarSaldoDiarioConta('2026-01', 13, 'pagamento')).toBeNull();
    expect(await buscarSaldoDiarioConta('2026-02', 13, 'pagamento')).toBeNull();
    expect(sb.rpc).toHaveBeenCalledTimes(1);
  });
});

describe('migrações (supabase/migrations) — revisão automática antes de aplicar', () => {
  const pasta = join(process.cwd(), 'supabase', 'migrations');
  const arquivos = readdirSync(pasta).filter(f => /^2026\d{10}_.*\.sql$/.test(f)).sort();
  const ler = (f: string) => readFileSync(join(pasta, f), 'utf8');

  it('as migrações existem, com data no nome, na ordem certa', () => {
    expect(arquivos).toEqual(['20261104090000_seguranca_rls.sql', '20261104090100_desempenho_indices_rpc.sql', '20261104090200_auditoria.sql', '20261104090300_meses_fechados.sql', '20261110090000_grupos_acesso.sql', '20261110090100_grupos_acesso_empresas.sql', '20261110090200_listar_usuarios_acesso.sql', '20261112090000_configuracao_menu.sql', '20261113090000_aprovacoes_pagamento.sql', '20261113090100_desempenho_indices_v2.sql', '20261113090200_fichas_saldo_fechamento.sql', '20261114090000_fechamento_historico.sql', '20261114090000_tem_acesso_aprovador.sql', '20261114090100_fechamento_resumo_linhas.sql', '20261115090000_corrigir_usuario_nome_aprovacao.sql', '20261116090000_pagseguro_todas_empresas.sql', '20261116090000_saldos_grupos.sql', '20261117090000_indique_vendas_online_todas.sql', '20261118090000_calendario_so_pagos.sql', '20261119090000_tipos_receita.sql', '20261120090000_fichas_saldo_inicial.sql', '20261121090000_apuracao_saldos.sql', '20261122090000_orcamento_gravacao_admin_aprovador.sql', '20261123090000_proteger_resumo_fechamento.sql', '20261124090000_saldos_grupos_permissoes.sql', '20261125090000_rejeitado_fora_dos_totais.sql', '20261130090000_movimentos_indices_paginacao.sql']);
  });

  it('cada uma tem a trava de aprovação antes de qualquer alteração', () => {
    for (const f of arquivos) {
      const sql = ler(f);
      const trava = sql.indexOf("current_setting('conciliaflow.aprovado', true)");
      expect(trava, f).toBeGreaterThan(0);
      const primeiraAlteracao = sql.search(/^\s*(CREATE|DROP|ALTER|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b/m);
      expect(primeiraAlteracao, f).toBeGreaterThan(0);
      expect(trava, f).toBeLessThan(primeiraAlteracao);
    }
  });

  it('nenhuma política nova usa true; cada CREATE POLICY tem DROP antes', () => {
    for (const f of arquivos) {
      const sql = ler(f);
      const creates = [...sql.matchAll(/CREATE POLICY "([^"]+)" ON public\.(\w+)[^;]*;/g)];
      for (const [texto, nome, tabela] of creates) {
        expect(texto, `${f}: ${nome}`).not.toMatch(/USING \(true\)|WITH CHECK \(true\)/);
        const drop = sql.indexOf(`DROP POLICY IF EXISTS "${nome}" ON public.${tabela};`);
        expect(drop, `${f}: falta DROP de ${nome}`).toBeGreaterThan(-1);
        expect(drop).toBeLessThan(sql.indexOf(texto));
      }
    }
  });

  it('segurança troca exatamente as políticas que hoje usam true', () => {
    const sql = ler('20261104090000_seguranca_rls.sql');
    for (const antiga of ['Logados leem movimentos', 'Logados inserem movimentos', 'Logados editam movimentos', 'Logados leem bancos', 'Logados editam bancos', 'Logados leem catálogos', 'Logados leem atividades', 'Logados inserem atividades']) {
      expect(sql).toContain(`DROP POLICY IF EXISTS "${antiga}"`);
    }
    expect(sql).not.toMatch(/DROP POLICY IF EXISTS "Admin apaga/); // exclusão continua só admin
  });

  it('desempenho: os 3 índices pedidos e as funções do app', () => {
    const sql = ler('20261104090100_desempenho_indices_rpc.sql');
    for (const idx of ["movimentos_data_pagamento_idx ON public.movimentos ((dados->>'dataPagamento'))", "movimentos_banco_idx ON public.movimentos ((dados->>'banco'))", "movimentos_competencia_idx ON public.movimentos ((dados->>'competencia'))"]) {
      expect(sql).toContain(`CREATE INDEX IF NOT EXISTS ${idx}`);
    }
    for (const fn of ['saldo_diario_conta(_mes text, _conta_id integer', 'resumo_saldos_movimentos()', 'resumo_mes_movimentos(_mes text']) expect(sql).toContain(`FUNCTION public.${fn}`);
  });

  it('toda definição de tem_acesso inclui o papel aprovador (aplicar um arquivo antigo não pode tirar o acesso)', () => {
    for (const f of arquivos) {
      for (const [def] of ler(f).matchAll(/FUNCTION public\.tem_acesso\(_user_id uuid\)[\s\S]*?\$(?:function)?\$[\s\S]*?\$(?:function)?\$/g)) {
        expect(def, f).toContain("has_role(_user_id, 'aprovador')");
      }
    }
  });

  it('auditoria e bloqueio: triggers nos momentos certos', () => {
    const auditoria = ler('20261104090200_auditoria.sql');
    expect(auditoria).toMatch(/AFTER INSERT OR UPDATE OR DELETE ON public\.movimentos/);
    // Lote de importação não gera linha por lançamento; o app só grava o resumo da importação, em nome próprio.
    expect(auditoria).toContain("coalesce(d->>'lote', '') ~ '^(IMPORT-|LOTE-)'");
    expect(auditoria).toMatch(/IF NOT public\.eh_lote_de_importacao\(NEW\.dados\) THEN/);
    expect(auditoria).toMatch(/tabela = 'importacoes' AND acao = 'IMPORT'\s+AND usuario_id = auth\.uid\(\)/);
    expect(auditoria).not.toMatch(/FOR (UPDATE|DELETE) TO authenticated/);
    const bloqueio = ler('20261104090300_meses_fechados.sql');
    expect(bloqueio).toMatch(/BEFORE INSERT OR UPDATE OR DELETE ON public\.movimentos/);
    expect(bloqueio).toContain("public.has_role(auth.uid(), 'admin')");
  });
});
