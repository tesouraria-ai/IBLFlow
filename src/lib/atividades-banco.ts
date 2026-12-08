// Acesso ao banco da aba Atividades (tabelas demandas, demandas_atribuicoes, feriados, notificacoes_lidas).
// A segurança é da RLS e da função atividades_marcar (sql/2026-12-06_atividades_PREVIA.sql). Aqui só se monta a
// consulta e se trata o erro de forma legível.
import { supabase } from '@/integrations/supabase/client';
import { carregarCargos } from '@/lib/cargos';
import { listarUsuarios } from '@/lib/admin.functions';
import { usuarioAtual } from '@/lib/usuario-atual';
import { exibirTelefone } from '@/lib/telefone';
import type { AvisarDiasAntes, Demanda, Feriado, Prioridade, Recorrencia, Tipo } from './atividades';

const tabela = (nome: string) => supabase.from(nome as any) as any;

/** Tabela ou função ainda não existe no banco (SQL de atividades não aplicado). */
const naoAplicado = (e: any) =>
  ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(String(e?.code ?? '')) ||
  /does not exist|could not find the (table|function)/i.test(String(e?.message ?? ''));

function erroDoBanco(acao: string, e: any): Error {
  if (naoAplicado(e)) return new Error('A aba Atividades ainda não está disponível neste banco. Peça ao administrador para aplicar a migração de Atividades.');
  return new Error(`${acao}: ${[e?.code, e?.message].filter(Boolean).join(' · ') || 'erro desconhecido'}`);
}

/** Lê todas as linhas de uma consulta paginada (o PostgREST corta cada resposta em 1000 linhas). */
async function todasAsLinhas(consulta: () => any, pagina = 500): Promise<any[]> {
  const linhas: any[] = [];
  for (let de = 0; ; de += pagina) {
    const { data, error } = await consulta().range(de, de + pagina - 1);
    if (error) throw error;
    linhas.push(...(data ?? []));
    if (!data || data.length < pagina) break;
  }
  return linhas;
}

type LinhaDemanda = {
  id: string; titulo: string; descricao: string | null; empresa: string | null; prazo: string;
  prioridade: Prioridade; tipo: Tipo; recorrencia: Recorrencia; avisar_dias_antes: AvisarDiasAntes;
  origem_id: string | null; criado_por: string | null; criado_em: string;
  demandas_atribuicoes: { id: string; usuario_id: string | null; concluida: boolean; concluida_em: string | null; concluida_por: string | null }[];
};

const paraDemanda = (r: LinhaDemanda): Demanda => ({
  id: r.id,
  titulo: r.titulo,
  descricao: r.descricao,
  empresa: r.empresa,
  prazo: String(r.prazo).slice(0, 10),
  prioridade: r.prioridade,
  tipo: r.tipo,
  recorrencia: r.recorrencia,
  avisarDiasAntes: r.avisar_dias_antes,
  origemId: r.origem_id,
  criadoPor: r.criado_por,
  criadoEm: r.criado_em,
  atribuicoes: (r.demandas_atribuicoes ?? []).map(a => ({
    usuarioId: a.usuario_id,
    concluida: !!a.concluida,
    concluidaEm: a.concluida_em,
    concluidaPor: a.concluida_por,
  })),
});

/** Todas as demandas com as atribuições (a tela filtra por mês, analista e situação). */
export async function carregarDemandas(): Promise<Demanda[]> {
  try {
    // Recorrentes já vencidas ganham a próxima ocorrência (idempotente, no banco). Erro aqui não impede a leitura.
    await (supabase.rpc as any)('atividades_gerar_recorrencias');
    const linhas = await todasAsLinhas(() =>
      tabela('demandas')
        .select('id, titulo, descricao, empresa, prazo, prioridade, tipo, recorrencia, avisar_dias_antes, origem_id, criado_por, criado_em, demandas_atribuicoes(id, usuario_id, concluida, concluida_em, concluida_por)')
        .order('prazo', { ascending: true })
        .order('id', { ascending: true }));
    return linhas.map(paraDemanda);
  } catch (e) {
    throw erroDoBanco('Não foi possível carregar as atividades', e);
  }
}

export async function carregarFeriados(): Promise<Feriado[]> {
  try {
    const linhas = await todasAsLinhas(() => tabela('feriados').select('data, nome, tipo').order('data', { ascending: true }));
    return linhas.map(l => ({ data: String(l.data).slice(0, 10), nome: String(l.nome), tipo: l.tipo }));
  } catch (e) {
    throw erroDoBanco('Não foi possível carregar os feriados', e);
  }
}

export type Pessoa = { id: string; nome: string; papel: string; cargo: string | null };

/** Usuários (nome para exibição) e os analistas (cargo Analista) que recebem atribuições. */
export async function carregarPessoas(): Promise<{ pessoas: Pessoa[]; analistas: string[] }> {
  const [usuarios, cargos] = await Promise.all([listarUsuarios(), carregarCargos()]);
  const pessoas: Pessoa[] = (usuarios as any[]).map(u => ({
    id: String(u.id),
    nome: String(u.nome || (u.telefone ? exibirTelefone(u.telefone) : '') || u.email || 'Sem nome'),
    papel: String(u.papel ?? 'user'),
    cargo: cargos[String(u.id)] ?? null,
  }));
  const analistas = pessoas.filter(p => p.cargo === 'Analista').map(p => p.id);
  return { pessoas, analistas };
}

export type DadosDemanda = {
  titulo: string;
  descricao: string;
  empresa: string | null;
  prazo: string;
  prioridade: Prioridade;
  tipo: Tipo;
  recorrencia: Recorrencia;
  avisarDiasAntes: AvisarDiasAntes;
};

/** Destino: "todos os analistas" ou uma lista de analistas. */
export type Destino = { todos: true } | { todos: false; usuarios: string[] };

const linhaDe = (d: DadosDemanda) => ({
  titulo: d.titulo.trim(),
  descricao: d.descricao.trim() || null,
  empresa: d.empresa || null,
  prazo: d.prazo,
  prioridade: d.prioridade,
  tipo: d.tipo,
  recorrencia: d.recorrencia,
  avisar_dias_antes: d.avisarDiasAntes,
});

/** Cria a demanda e as atribuições. Se as atribuições falharem, a demanda criada é removida (sem resto). */
export async function criarDemanda(dados: DadosDemanda, destino: Destino): Promise<string> {
  const { data, error } = await tabela('demandas').insert(linhaDe(dados)).select('id').single();
  if (error) throw erroDoBanco('Não foi possível criar a atividade', error);
  const id = String(data.id);
  try {
    await reconciliarAtribuicoes(id, destino);
  } catch (e) {
    await tabela('demandas').delete().eq('id', id);
    throw e;
  }
  return id;
}

/** Atualiza a demanda e ajusta as atribuições sem perder conclusões já feitas. */
export async function atualizarDemanda(id: string, dados: DadosDemanda, destino: Destino): Promise<void> {
  const { error } = await tabela('demandas').update(linhaDe(dados)).eq('id', id);
  if (error) throw erroDoBanco('Não foi possível salvar a atividade', error);
  await reconciliarAtribuicoes(id, destino);
}

/**
 * Ajusta as atribuições para o destino.
 * - "todos": garante a linha nula; linhas de analista (conclusões) são mantidas.
 * - lista: remove a linha nula e as linhas de quem saiu; acrescenta quem entrou.
 */
async function reconciliarAtribuicoes(id: string, destino: Destino): Promise<void> {
  const { data: linhas, error: erroLeitura } = await tabela('demandas_atribuicoes').select('id, usuario_id').eq('demanda_id', id);
  if (erroLeitura) throw erroDoBanco('Não foi possível ler as atribuições', erroLeitura);
  const existentes = (linhas ?? []) as { id: string; usuario_id: string | null }[];

  if (destino.todos) {
    if (!existentes.some(l => l.usuario_id === null)) {
      const { error } = await tabela('demandas_atribuicoes').insert({ demanda_id: id, usuario_id: null });
      if (error) throw erroDoBanco('Não foi possível atribuir a todos os analistas', error);
    }
    return;
  }

  const alvo = new Set(destino.usuarios);
  const sair = existentes.filter(l => l.usuario_id === null || !alvo.has(l.usuario_id)).map(l => l.id);
  if (sair.length) {
    const { error } = await tabela('demandas_atribuicoes').delete().in('id', sair);
    if (error) throw erroDoBanco('Não foi possível retirar a atribuição', error);
  }
  const jaTem = new Set(existentes.filter(l => l.usuario_id !== null).map(l => l.usuario_id as string));
  const entrar = destino.usuarios.filter(u => !jaTem.has(u)).map(u => ({ demanda_id: id, usuario_id: u }));
  if (entrar.length) {
    const { error } = await tabela('demandas_atribuicoes').insert(entrar);
    if (error) throw erroDoBanco('Não foi possível atribuir a demanda', error);
  }
}

/** Conclui (ou reabre) a atribuição de um analista. A função do banco confere permissão e gera a próxima recorrência. */
export async function marcarConclusao(demandaId: string, usuarioId: string, concluida: boolean): Promise<void> {
  const { error } = await (supabase.rpc as any)('atividades_marcar', { p_demanda: demandaId, p_usuario: usuarioId, p_concluida: concluida });
  if (error) throw erroDoBanco(concluida ? 'Não foi possível concluir' : 'Não foi possível reabrir', error);
}

export async function excluirDemanda(id: string): Promise<void> {
  const { error } = await tabela('demandas').delete().eq('id', id);
  if (error) throw erroDoBanco('Não foi possível excluir a atividade', error);
}

/** Aviso ao entrar no app: já foi dispensado hoje? ("Lembrar depois" grava o dia.) */
export async function avisoDispensadoHoje(dia: string): Promise<boolean> {
  const user = await usuarioAtual();
  if (!user) return true;
  const { data, error } = await tabela('notificacoes_lidas').select('dia').eq('usuario_id', user.id).eq('aviso', 'atividades').eq('dia', dia).maybeSingle();
  if (error) {
    if (naoAplicado(error)) return true;
    throw erroDoBanco('Não foi possível ler o aviso', error);
  }
  return !!data;
}

export async function dispensarAvisoHoje(dia: string): Promise<void> {
  const user = await usuarioAtual();
  if (!user) return;
  const { error } = await tabela('notificacoes_lidas').upsert(
    { usuario_id: user.id, aviso: 'atividades', dia },
    { onConflict: 'usuario_id,aviso,dia', ignoreDuplicates: true },
  );
  if (error) throw erroDoBanco('Não foi possível dispensar o aviso', error);
}
