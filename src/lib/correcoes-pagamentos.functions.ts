import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { aplicarSituacao } from '@/lib/situacao-pagamento';
import { alteracaoDeEdicao, nomeParaRegistro, type EventoAprovacao } from '@/lib/aprovacoes';
import type { Movimento } from '@/lib/types';
import { corrigirEmpresa } from '@/lib/mover-empresa';
import { sentidoNaEdicao } from '@/lib/utils';
import { aplicarConciliacaoNoServidor } from '@/lib/conciliacao-automatica';

export const moverEmpresa = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; empresa: string; campos: Record<string, unknown> }) => {
    if (typeof input.id !== 'string' || !input.id || typeof input.empresa !== 'string' || !input.empresa || !input.campos || typeof input.campos !== 'object') throw new Error('Lançamento inválido.');
    const permitidos = ['item', 'classificacao', 'planoContas', 'filial', 'banco', 'competencia', 'formaPagamento', 'dataVencimento', 'dataLancamento', 'valor'];
    const campos = Object.fromEntries(Object.entries(input.campos).filter(([k]) => permitidos.includes(k)));
    if (Object.entries(campos).some(([k, v]) => k === 'valor' ? typeof v !== 'number' || !Number.isFinite(v) : typeof v !== 'string')) throw new Error('Campos inválidos.');
    return { id: input.id, empresa: input.empresa, campos };
  })
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { data: admin, error: erroRole } = await db.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
    if (erroRole || !admin) throw new Error('Somente o administrador pode alterar a empresa.');
    const [registro, catalogo] = await Promise.all([
      db.from('movimentos').select('id, dados, updated_at').eq('id', data.id).single(),
      db.from('catalogos').select('dados').eq('tipo', 'empresas'),
    ]);
    if (registro.error || !registro.data || catalogo.error) throw new Error('Não foi possível ler o lançamento e as empresas.');
    const original = registro.data.dados as unknown as Movimento;
    const { bloqueio } = sentidoNaEdicao(original, data.campos);
    if (bloqueio) throw new Error(bloqueio);
    const corrigido = corrigirEmpresa({ ...original, ...data.campos, id: data.id }, data.empresa, (catalogo.data ?? []).map(r => r.dados as unknown as { nome: string }), admin);
    const { data: usuario, error: erroUsuario } = await db.auth.getUser();
    if (erroUsuario || !usuario.user) throw new Error('Entre novamente.');
    const novo = await aplicarConciliacaoNoServidor(db, { ...corrigido, ...alteracaoDeEdicao(original, corrigido, nomeParaRegistro(usuario.user)) }, data.id, usuario.user.email ?? 'USUARIO');
    const { data: salvo, error } = await db.from('movimentos').update({ dados: novo as any, updated_at: new Date().toISOString() }).eq('id', data.id).eq('updated_at', registro.data.updated_at).select('id');
    if (error || !salvo?.length) throw new Error('O lançamento mudou ou não pôde ser salvo. Atualize a tela e tente novamente.');
    return novo;
  });

export const voltarPendente = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { ids: string[] }) => {
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 1000 || input.ids.some(id => typeof id !== 'string')) throw new Error('Seleção inválida.');
    return { ids: [...new Set(input.ids)] };
  })
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const [admin, aprovador, cargo] = await Promise.all([
      db.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),
      db.rpc('has_role', { _user_id: context.userId, _role: 'aprovador' }),
      db.from('usuarios_cargos').select('cargo').eq('user_id', context.userId).maybeSingle(),
    ]);
    if (admin.error || aprovador.error || cargo.error) throw new Error('Não foi possível verificar seu cargo.');
    if (admin.data || aprovador.data || cargo.data?.cargo !== 'Analista') throw new Error('Somente o analista pode voltar para pendente.');
    const { data: usuario, error: erroUsuario } = await db.auth.getUser();
    if (erroUsuario || !usuario.user) throw new Error('Entre novamente.');
    const { data: linhas, error } = await db.from('movimentos').select('id, dados, updated_at').in('id', data.ids);
    if (error || linhas?.length !== data.ids.length) throw new Error('Não foi possível ler todos os lançamentos selecionados.');
    const { data: decisoes, error: erroDecisoes } = await db.from('aprovacoes_pagamento').select('movimento_id, status').in('movimento_id', data.ids);
    if (erroDecisoes) throw new Error('Não foi possível verificar as aprovações.');
    const eventos = (decisoes ?? []).map(e => ({ movimentoId: e.movimento_id, status: e.status })) as EventoAprovacao[];
    const atuais = linhas.map(r => ({ ...(r.dados as object), id: String(r.id) })) as Movimento[];
    const resultado = aplicarSituacao(atuais, 'voltar_pendente', nomeParaRegistro(usuario.user), new Date(), eventos);
    if (resultado.ignorados.length) throw new Error(resultado.ignorados.map(i => `${i.m.id}: ${i.motivo}`).join(' · '));
    const atualizados: Movimento[] = [];
    for (const a of resultado.atualizar) {
      const row = linhas.find(r => String(r.id) === a.id);
      const atual = atuais.find(m => String(m.id) === a.id);
      if (!row || !atual) throw new Error('Lançamento não encontrado.');
      const novo = await aplicarConciliacaoNoServidor(db, { ...atual, ...a.alteracoes }, a.id, usuario.user.email ?? 'USUARIO');
      const { data: salvo, error: erro } = await db.from('movimentos').update({ dados: novo as any, updated_at: new Date().toISOString() }).eq('id', a.id).eq('updated_at', row.updated_at).select('id');
      if (erro || !salvo?.length) throw new Error(`${atualizados.length} alterado(s); o lançamento ${a.id} mudou ou não pôde ser salvo. Atualize a tela.`);
      atualizados.push(novo);
    }
    return atualizados;
  });