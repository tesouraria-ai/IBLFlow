// Funções de servidor da Programação SISGP (gravar, confirmar, desfazer lote, trocar plano). Cada uma confere, antes de
// gravar, se a sessão pode fazer a operação (papel e opção lidos do banco agora). Com a opção ligada, só o administrador.
// A planilha genérica não tem bloqueio: analistas e aprovadores importam normalmente.
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { aplicarProgramacaoSisgp } from './sisgp-gravacao';
import type { JaExistenteSisgp } from './sisgp';
import { salvarEscolhasSisgp, confirmarSisgp, desfazerLoteSisgp, aoEscolherPlanoSisgp } from './sisgp-gravacao';
import { executarOperacaoSisgpManual } from './sisgp-manual-autorizacao';

const TEXTO = z.string().max(500);
const ESCOLHAS = z.array(z.object({ tipo: z.enum(['sisgp_escolha', 'sisgp_escolha_banco']), chave: TEXTO, valor: TEXTO })).max(5000);
const DB = (context: unknown) => (context as { supabase: any }).supabase;
const USUARIO = (context: unknown) => (context as { userId: string }).userId;

// Operações (mesma lógica das funções de servidor abaixo). Recebem o banco e o usuário da sessão; testes chamam estas
// funções diretamente com um banco simulado.
export async function operacaoGravarProgramacao(db: any, userId: string, d: { plano: any; vincular: any[]; escolhas: { tipo: 'sisgp_escolha' | 'sisgp_escolha_banco'; chave: string; valor: string }[]; agora: string }) {
  return executarOperacaoSisgpManual(db, userId, async () => {
    const escolhas = d.escolhas.length ? await salvarEscolhasSisgp(d.escolhas, db) : { salvas: 0, falhas: [] as string[] };
    const resultado = await aplicarProgramacaoSisgp(d.plano, d.agora, d.vincular as JaExistenteSisgp[], db);
    return { escolhas, resultado };
  });
}
export async function operacaoConfirmarSisgp(db: any, userId: string, d: { id: string; versao: string; dadosAtuais: any; troca: { plano?: string; classificacao?: string; banco?: string }; agora: string }) {
  return executarOperacaoSisgpManual(db, userId, () => confirmarSisgp(d.id, d.versao, d.dadosAtuais, d.troca, d.agora, db));
}
export async function operacaoDesfazerLoteSisgp(db: any, userId: string, d: { lote: string }) {
  return executarOperacaoSisgpManual(db, userId, () => desfazerLoteSisgp(d.lote, db));
}
export async function operacaoTrocarPlanoSisgp(db: any, userId: string, d: { original: any; novoPlano: string; categoria: string; agora: string }) {
  return executarOperacaoSisgpManual(db, userId, () => aoEscolherPlanoSisgp(d.original, d.novoPlano, d.categoria, d.agora, db));
}
/** Gravação da Programação SISGP: escolhas da revisão (catálogo) e a aplicação do plano, com a sessão do usuário. */
export const gravarProgramacaoSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    plano: z.any(),
    vincular: z.array(z.any()).max(5000).default([]),
    escolhas: ESCOLHAS.default([]),
    agora: z.string().max(40),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => operacaoGravarProgramacao(DB(context), USUARIO(context), data as any));

/** "Confirmar selecionados" (pagos no SISGP): confirma uma linha da programação com a versão conferida. */
export const confirmarSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    id: TEXTO, versao: TEXTO, dadosAtuais: z.any(),
    troca: z.object({ plano: TEXTO.optional(), classificacao: TEXTO.optional(), banco: TEXTO.optional() }),
    agora: z.string().max(40),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => operacaoConfirmarSisgp(DB(context), USUARIO(context), data as any));

/** "Desfazer lote" da Programação: remove só os lançamentos do lote que ainda não foram pagos nem conciliados. */
export const desfazerLoteSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ lote: z.string().min(1).max(100) }).parse(d ?? {}))
  .handler(async ({ context, data }) => operacaoDesfazerLoteSisgp(DB(context), USUARIO(context), data));

/** "Trocar plano" na Programação SISGP: grava a escolha do plano e propaga às parcelas do mesmo título. */
export const trocarPlanoSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    original: z.any(), novoPlano: TEXTO, categoria: TEXTO, agora: z.string().max(40),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => operacaoTrocarPlanoSisgp(DB(context), USUARIO(context), data as any));
