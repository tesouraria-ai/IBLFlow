import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { nomeParaRegistro } from '@/lib/aprovacoes';
import { aplicarConciliacaoAutomatica, contasDoCadastroDb, ehConciliacaoAuto } from '@/lib/conciliacao-automatica';
import { foraDaConciliacao } from '@/lib/conta-conciliacao';
import { desfazerConciliacao, ehLinhaDiretaConciliada, MSG_SOMENTE_ADMIN_DESFAZER, type PlanoDesfazerConciliacao } from '@/lib/conciliacao-regras';
import type { Movimento } from '@/lib/types';

// "Desfazer conciliação" (só administrador). O cliente manda só o id de um lançamento conciliado; o servidor confere o
// papel, relê o grupo no banco, calcula o plano (lib pura), confere a regra de conta, grava com versão, relê para
// conferir e registra em atividades. Nada disto depende de a data de pagamento mudar.

const idSchema = z.object({ id: z.string().min(1).max(200) });

type Linha = { id: string; dados: Record<string, any>; updated_at: string };
type Plano = Extract<PlanoDesfazerConciliacao, { ok: true }>;

async function exigirAdmin(db: any, userId: string) {
  const { data, error } = await db.rpc('has_role', { _user_id: userId, _role: 'admin' });
  if (error) throw new Error('Não foi possível verificar seu papel.');
  if (!data) throw new Error(MSG_SOMENTE_ADMIN_DESFAZER);
}

/** Relê o lançamento e todos os membros do grupo no banco (lançamentos com o mesmo código, o ajuste AJ-…, as linhas do
 *  extrato ligadas e a linha do grupo 1:1). Devolve o plano da lib pura e as linhas com a versão atual. */
async function lerGrupo(db: any, id: string): Promise<{ plano: PlanoDesfazerConciliacao; linhas: Map<string, Linha> }> {
  const { data: anterior, error } = await db.from('movimentos').select('id, dados, updated_at').eq('id', id).maybeSingle();
  if (error) throw new Error('Não foi possível ler o lançamento.');
  if (!anterior) throw new Error('Este lançamento não existe mais (excluído por outra pessoa?).');
  const codigo = String((anterior.dados as any)?.conciliadoCom ?? '');
  const linhas = new Map<string, Linha>([[String(anterior.id), { id: String(anterior.id), dados: anterior.dados as any, updated_at: anterior.updated_at }]]);
  if (codigo) {
    const consultas = [
      db.from('movimentos').select('id, dados, updated_at').eq('dados->>conciliadoCom', codigo),
      db.from('movimentos').select('id, dados, updated_at').eq('dados->>vinculadoA', id),
      db.from('movimentos').select('id, dados, updated_at').eq('id', codigo),
    ];
    const respostas = await Promise.all(consultas);
    for (const r of respostas) {
      if (r.error) throw new Error('Não foi possível ler a conciliação.');
      for (const l of r.data ?? []) linhas.set(String(l.id), { id: String(l.id), dados: l.dados as any, updated_at: l.updated_at });
    }
  } else if (ehLinhaDiretaConciliada(anterior.dados as any)) {
    // Linha conciliada direto não tem grupo. Se algum lançamento aponta para ela, não é direta: não desfaz por aqui.
    const { data: apontam, error: erroApontam } = await db.from('movimentos').select('id').eq('dados->>conciliadoCom', id);
    if (erroApontam) throw new Error('Não foi possível ler a conciliação.');
    if (apontam?.length) throw new Error('Esta linha tem lançamento ligado a ela: desfaça a conciliação pelo lançamento.');
  }
  const todos = [...linhas.values()].map(l => ({ ...l.dados, id: l.id }));
  const plano = desfazerConciliacao(todos.find(m => String(m.id) === id), todos);
  return { plano, linhas };
}

/** Regra de conta: a linha que voltar a pendente não pode ser conciliada de novo pela conciliação automática (conta
 *  fora da conciliação). Devolve os dados já prontos para gravar. Nada é gravado aqui. */
async function prepararVolta(db: any, plano: Plano, linhas: Map<string, Linha>, origem: string) {
  const fora = foraDaConciliacao(await contasDoCadastroDb(db));
  return plano.alteracoes.map(a => {
    const linha = linhas.get(a.id);
    if (!linha) throw new Error(`«${a.descricao}» não foi encontrado: atualize a tela.`);
    const novo = aplicarConciliacaoAutomatica({ ...linha.dados, ...a.campos, id: a.id } as Record<string, any>, a.id, fora, origem);
    if (novo.status === 'conciliado' || ehConciliacaoAuto(novo)) {
      throw new Error(`«${a.descricao}» voltaria a ficar conciliado pela regra da conta ${String(novo.banco ?? '')}: nada foi desfeito. Ajuste a conta antes.`);
    }
    return { ...a, novo };
  });
}

/** Passo 1 (leitura): o que mudaria, sem gravar. Usado na confirmação. */
export async function previaDesfazerParaUsuario(db: any, userId: string, id: string) {
  await exigirAdmin(db, userId);
  const { plano, linhas } = await lerGrupo(db, id);
  if (!plano.ok) throw new Error(plano.motivo);
  await prepararVolta(db, plano, linhas, 'USUARIO');
  return { codigo: plano.codigo, lista: plano.lista, quantidade: plano.alteracoes.length + plano.remover.length };
}

/** Passo 2 (gravação): grava com versão, relê e confere, e registra em atividades. */
export async function confirmarDesfazerParaUsuario(db: any, userId: string, email: string | null, id: string) {
  await exigirAdmin(db, userId);
  const { data: usuario, error: erroUsuario } = await db.auth.getUser();
  if (erroUsuario || !usuario?.user) throw new Error('Entre novamente.');
  const nome = nomeParaRegistro(usuario.user) ?? email ?? userId;

  const { plano, linhas } = await lerGrupo(db, id);
  if (!plano.ok) throw new Error(plano.motivo);
  const prontos = await prepararVolta(db, plano, linhas, nome);

  // Gravação: lançamento e linhas do extrato primeiro; o ajuste sai por último. Cada escrita confere a versão lida.
  const agora = new Date().toISOString();
  let feitos = 0;
  for (const p of prontos) {
    const versao = linhas.get(p.id)!.updated_at;
    const { data: salvo, error } = await db.from('movimentos').update({ dados: p.novo as any, updated_at: agora }).eq('id', p.id).eq('updated_at', versao).select('id');
    if (error || !salvo?.length) throw new Error(`${feitos} alterado(s); «${p.descricao}» mudou ou não pôde ser salvo. Atualize a tela e confira antes de repetir.`);
    feitos++;
  }
  for (const r of plano.remover) {
    const versao = linhas.get(r.id)!.updated_at;
    const { data: apagado, error } = await db.from('movimentos').delete().eq('id', r.id).eq('updated_at', versao).select('id');
    if (error || !apagado?.length) throw new Error(`Lançamentos revertidos, mas o ajuste «${r.descricao}» mudou ou não pôde ser removido. Atualize a tela e confira.`);
  }

  // Gravação conferida: relê as linhas tocadas e confere o estado pedido (pendente, sem marca, valor original; ajuste sumiu).
  const ids = [...prontos.map(p => p.id), ...plano.remover.map(r => r.id)];
  const { data: relidos, error: erroRelida } = await db.from('movimentos').select('id, dados').in('id', ids);
  if (erroRelida) throw new Error('Desfeito, mas não foi possível reler para conferir. Atualize a tela.');
  const porId = new Map<string, Record<string, any>>((relidos ?? []).map((r: any) => [String(r.id), r.dados as Record<string, any>] as [string, Record<string, any>]));
  for (const p of prontos) {
    const d = porId.get(p.id);
    const valorOk = p.campos.valor === undefined || Math.abs(Number(d?.valor) - Number(p.campos.valor)) < 0.005;
    if (!d || d.status !== 'pendente' || d.conciliadoCom || d.conciliadoPor || d.vinculadoA || d.mescladoEm || !valorOk) {
      throw new Error(`A gravação de «${p.descricao}» não confere ao reler. Atualize a tela e confira antes de repetir.`);
    }
  }
  for (const r of plano.remover) {
    if (porId.has(r.id)) throw new Error(`O ajuste «${r.descricao}» continua no cadastro. Atualize a tela e confira.`);
  }

  // Registro em atividades: quem desfez, quando, o que voltou e o que saiu.
  const quando = agora;
  const registro = {
    id: `DESFAZER-CONC-${plano.codigo}-${Date.now()}`, tipo: 'ajuste', data: quando.slice(0, 10), quando, usuarioId: userId, usuario: nome,
    descricao: `Conciliação ${plano.codigo} desfeita por ${nome}: voltaram a pendente ${plano.lista}`,
    conta: '-', quantidade: ids.length, status: 'Desfeita', codigo: plano.codigo, alvoId: id,
    voltaramPendentes: prontos.map(p => p.id), removidos: plano.remover.map(r => r.id),
  };
  const { error: erroRegistro } = await db.from('atividades').insert({ id: registro.id, dados: registro, created_by: userId });
  if (erroRegistro) throw new Error('Conciliação desfeita, mas o registro em atividades falhou. Avise o administrador.');

  return {
    codigo: plano.codigo,
    lista: plano.lista,
    alterados: prontos.map(p => ({ ...p.novo, id: p.id }) as Movimento),
    removidos: plano.remover.map(r => r.id),
  };
}

export const previaDesfazerConciliacao = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => idSchema.parse(input))
  .handler(async ({ data, context }) => previaDesfazerParaUsuario(context.supabase, context.userId, data.id));

export const confirmarDesfazerConciliacao = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => idSchema.parse(input))
  .handler(async ({ data, context }) => confirmarDesfazerParaUsuario(context.supabase, context.userId, (context as any).claims?.email ?? null, data.id));
