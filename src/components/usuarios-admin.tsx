import { SelectBusca } from '@/components/select-busca';
import { useCallback, useEffect, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Users, UserPlus, ShieldCheck, KeyRound, Phone, UserCog, BadgeCheck, RotateCcwKey } from 'lucide-react';
import { toast } from 'sonner';
import { alterarPapelUsuario, criarUsuario, definirTelefoneUsuario, listarUsuarios, redefinirSenhaUsuario } from '@/lib/admin.functions';
import { exigirTrocaSenha } from '@/lib/senha.functions';
import { PAPEIS, ROTULO_PAPEL, type Papel } from '@/lib/papeis';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { exibirTelefone, mascararTelefone, paraE164, SENHA_MINIMA } from '@/lib/telefone';
import { formatDate } from '@/lib/utils';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { CARGOS, carregarCargos, ROTULO_CARGO, salvarCargo, validarCargo, type Cargo } from '@/lib/cargos';

type Usuario = { id: string; nome: string; trocarSenha?: boolean; telefone: string; email: string; confirmado: boolean; admin: boolean; papel?: Papel; criadoEm: string };
/** Papel exibido: o que o servidor informa; listas antigas sem "papel" usam o indicador admin. */
export const papelDoUsuario = (u: Pick<Usuario, 'admin' | 'papel'>): Papel => u.papel ?? (u.admin ? 'admin' : 'user');
type Acao = { id: string; tipo: 'senha' | 'telefone' } | null;

/** Usuários (somente administradores): acesso por telefone + senha, criado pelo administrador. */
export function UsuariosAdmin({ semCabecalho = false }: { semCabecalho?: boolean } = {}) {
  const isAdmin = useIsAdmin();
  const listar = useServerFn(listarUsuarios);
  const criar = useServerFn(criarUsuario);
  const redefinir = useServerFn(redefinirSenhaUsuario);
  const definirTelefone = useServerFn(definirTelefoneUsuario);
  const alterarPapel = useServerFn(alterarPapelUsuario);
  const exigirTroca = useServerFn(exigirTrocaSenha);
  const [gravandoTroca, setGravandoTroca] = useState<string | null>(null);
  const [trocaPapel, setTrocaPapel] = useState<{ usuario: Usuario; novo: Papel; confirmar: boolean } | null>(null);
  const [gravandoPapel, setGravandoPapel] = useState(false);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [papel, setPapel] = useState<Papel>('user');
  const [senha, setSenha] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [acao, setAcao] = useState<Acao>(null);
  const [valorAcao, setValorAcao] = useState('');

  // Cargo de cada usuário (usuarios_cargos): só o administrador altera; validado com o papel.
  const [cargos, setCargos] = useState<Record<string, Cargo>>({});
  const [gravandoCargo, setGravandoCargo] = useState<string | null>(null);
  const [erroCargos, setErroCargos] = useState<string | null>(null);
  const carregar = useCallback(() => {
    listar().then(setUsuarios).catch(() => toast.error('Não foi possível listar os usuários.'));
    // Falha ao ler os cargos: aviso discreto na lista (não interrompe as outras mensagens da tela).
    carregarCargos().then(c => { setCargos(c); setErroCargos(null); })
      .catch(e => { console.warn('[Usuários] cargos', e); setErroCargos(e instanceof Error && /cargos/.test(e.message) ? e.message : 'Não foi possível ler os cargos.'); });
  }, [listar]);
  const trocarCargo = async (u: Usuario, cargo: Cargo) => {
    setGravandoCargo(u.id);
    try {
      await salvarCargo(isAdmin, u.id, cargo, papelDoUsuario(u));
      setCargos(c => ({ ...c, [u.id]: cargo }));
      toast.success(`Cargo de ${nomeDe(u)}: ${ROTULO_CARGO[cargo]}.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar o cargo.'); }
    finally { setGravandoCargo(null); }
  };
  useEffect(() => { if (isAdmin) carregar(); }, [carregar, isAdmin]);
  // "Exigir troca de senha no próximo login": marca em user_metadata, limpa quando o usuário troca a senha.
  const alternarTroca = async (u: Usuario, exigir: boolean) => {
    setGravandoTroca(u.id);
    try {
      await exigirTroca({ data: { id: u.id, exigir } });
      setUsuarios(l => l.map(x => x.id === u.id ? { ...x, trocarSenha: exigir } : x));
      toast.success(exigir ? `${nomeDe(u)} vai trocar a senha no próximo login.` : `Troca de senha não é mais exigida de ${nomeDe(u)}.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.'); }
    finally { setGravandoTroca(null); }
  };
  if (!isAdmin) return null;

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const phone = paraE164(telefone);
    if (nome.trim().length < 2) { toast.error('Informe o nome.'); return; }
    if (!phone) { toast.error('Telefone inválido. Use um celular com DDD: (XX) XXXXX-XXXX.'); return; }
    if (senha.length < SENHA_MINIMA) { toast.error(`A senha inicial precisa ter pelo menos ${SENHA_MINIMA} caracteres.`); return; }
    setSalvando(true);
    try {
      await criar({ data: { nome: nome.trim(), telefone: phone, papel, senha } });
      toast.success(`Acesso criado para ${nome.trim()}. Entra com ${mascararTelefone(phone)} e a senha inicial.`);
      setNome(''); setTelefone(''); setSenha(''); setPapel('user');
      carregar();
    } catch (err: any) {
      // Mostra o erro real devolvido pelo servidor (código e texto do Supabase), nunca uma mensagem fixa.
      console.error('[Usuários] erro ao criar usuário', err);
      toast.error(err?.message || String(err) || 'Erro sem mensagem ao criar o usuário.');
    } finally {
      setSalvando(false);
    }
  };

  const abrir = (id: string, tipo: 'senha' | 'telefone') => { setAcao(acao?.id === id && acao.tipo === tipo ? null : { id, tipo }); setValorAcao(''); };
  const confirmarAcao = async (u: Usuario) => {
    if (!acao) return;
    try {
      if (acao.tipo === 'senha') {
        if (valorAcao.length < SENHA_MINIMA) { toast.error(`A nova senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`); return; }
        await redefinir({ data: { id: u.id, senha: valorAcao } });
        toast.success(`Senha de ${u.nome || u.email || 'usuário'} redefinida.`);
      } else {
        const phone = paraE164(valorAcao);
        if (!phone) { toast.error('Telefone inválido. Use um celular com DDD: (XX) XXXXX-XXXX.'); return; }
        await definirTelefone({ data: { id: u.id, telefone: phone } });
        toast.success(`Telefone definido. ${u.nome || u.email} já pode entrar com telefone e senha.`);
        carregar();
      }
      setAcao(null); setValorAcao('');
    } catch (err: any) {
      console.error('[Usuários] erro', err);
      toast.error(err?.message || String(err) || 'Erro sem mensagem.');
    }
  };

  const totalAdmins = usuarios.filter(u => papelDoUsuario(u) === 'admin').length;
  const nomeDe = (u: Usuario) => u.nome || u.email || (u.telefone ? exibirTelefone(u.telefone) : u.id);
  const ultimoAdmin = (u: Usuario) => papelDoUsuario(u) === 'admin' && totalAdmins <= 1;
  const confirmarPapel = async () => {
    if (!trocaPapel) return;
    setGravandoPapel(true);
    try {
      const r: any = await alterarPapel({ data: { id: trocaPapel.usuario.id, papel: trocaPapel.novo } });
      toast.success(`Papel de ${r?.nome || nomeDe(trocaPapel.usuario)}: ${ROTULO_PAPEL[(r?.anterior ?? papelDoUsuario(trocaPapel.usuario)) as Papel]} → ${ROTULO_PAPEL[(r?.novo ?? trocaPapel.novo) as Papel]}.`);
      setTrocaPapel(null);
      carregar();
    } catch (err: any) {
      console.error('[Usuários] erro ao alterar papel', err);
      toast.error(err?.message || String(err) || 'Erro sem mensagem ao alterar o papel.');
    } finally { setGravandoPapel(false); }
  };

  return (
    <div className={semCabecalho ? 'space-y-4' : 'bg-card rounded-xl border shadow-sm p-5 space-y-4'}>
      {!semCabecalho && <h3 className="font-display font-semibold flex items-center gap-2"><Users className="w-5 h-5 text-primary" /> Usuários</h3>}
      <p className="text-sm text-muted-foreground">O acesso é por telefone e senha. O administrador cria o usuário com uma senha inicial e informa à pessoa; quem esquecer a senha pede ao administrador para redefinir.</p>
      <form onSubmit={enviar} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end" noValidate aria-label="Novo usuário">
        <label className="text-sm space-y-1 md:col-span-2"><span>Nome</span>
          <input required maxLength={120} value={nome} onChange={e => setNome(e.target.value)} className="field" aria-label="Nome" />
        </label>
        <label className="text-sm space-y-1"><span>Telefone</span>
          <input type="tel" inputMode="numeric" required placeholder="(XX) XXXXX-XXXX" value={telefone} onChange={e => setTelefone(mascararTelefone(e.target.value))} className="field" aria-label="Telefone" />
        </label>
        <label className="text-sm space-y-1"><span>Papel</span>
          <SelectBusca value={papel} onChange={e => setPapel(e.target.value as Papel)} className="field" aria-label="Papel">
            {PAPEIS.map(p => <option key={p} value={p}>{ROTULO_PAPEL[p]}</option>)}
          </SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span>Senha inicial</span>
          <input type="password" required minLength={SENHA_MINIMA} autoComplete="new-password" value={senha} onChange={e => setSenha(e.target.value)} className="field" aria-label="Senha inicial" />
        </label>
        <button disabled={salvando} className="md:col-span-5 justify-self-start px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-60"><UserPlus className="w-4 h-4 inline mr-1" />{salvando ? 'Criando...' : 'Criar usuário'}</button>
      </form>
      {erroCargos && <p className="text-xs text-amber-700 dark:text-amber-300" data-erro-cargos>{erroCargos}</p>}
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-2">Nome</th><th className="text-left p-2">Telefone</th><th className="text-left p-2">Perfil</th><th className="text-left p-2">Cargo</th><th className="text-left p-2">Situação</th><th className="text-left p-2">Criado em</th><th className="text-left p-2">Ações</th></tr></thead>
        <tbody>{usuarios.map(u => (
          <tr key={u.id} className="border-t align-top">
            <td className="p-2">{u.nome || '-'}{u.email && <span className="block text-xs text-muted-foreground">{u.email}</span>}</td>
            <td className="p-2 font-mono text-xs">{u.telefone ? exibirTelefone(u.telefone) : <span className="text-amber-700 font-sans">sem telefone (entra só por email)</span>}</td>
            <td className="p-2" data-perfil>{papelDoUsuario(u) === 'admin' ? <span className="inline-flex items-center gap-1 text-primary"><ShieldCheck className="w-4 h-4" />Administrador</span>
              : papelDoUsuario(u) === 'aprovador' ? <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400"><BadgeCheck className="w-4 h-4" />Aprovador</span> : 'Usuário'}</td>
            <td className="p-2 text-xs" data-cargo={cargos[u.id] ?? ''}>
              <SelectBusca value={cargos[u.id] ?? ''} disabled={gravandoCargo === u.id} onChange={e => { if (e.target.value) void trocarCargo(u, e.target.value as Cargo); }}
                className="field py-1 text-xs" aria-label={`Cargo de ${nomeDe(u)}`}>
                <option value="" disabled>Sem cargo</option>
                {CARGOS.map(c => <option key={c} value={c} disabled={!!validarCargo(c, papelDoUsuario(u))}>{ROTULO_CARGO[c]}</option>)}
              </SelectBusca>
              {cargos[u.id] && validarCargo(cargos[u.id], papelDoUsuario(u)) && <span className="block text-amber-700 dark:text-amber-300" data-cargo-invalido>{validarCargo(cargos[u.id], papelDoUsuario(u))}</span>}
            </td>
            <td className="p-2 text-xs">{u.confirmado ? 'Ativo' : 'Ainda não entrou'}</td>
            <td className="p-2 text-xs text-muted-foreground">{formatDate(u.criadoEm?.slice(0, 10))}</td>
            <td className="p-2 text-xs space-y-1">
              <div className="flex gap-2 flex-wrap">
                <button type="button" onClick={() => abrir(u.id, 'senha')} className="text-primary hover:underline inline-flex items-center gap-1"><KeyRound className="w-3.5 h-3.5" />Redefinir senha</button>
                <button type="button" onClick={() => abrir(u.id, 'telefone')} className="text-primary hover:underline inline-flex items-center gap-1"><Phone className="w-3.5 h-3.5" />{u.telefone ? 'Alterar telefone' : 'Definir telefone'}</button>
                <button type="button" onClick={() => setTrocaPapel({ usuario: u, novo: papelDoUsuario(u), confirmar: false })} className="text-primary hover:underline inline-flex items-center gap-1" aria-label={`Alterar papel de ${nomeDe(u)}`}><UserCog className="w-3.5 h-3.5" />Alterar papel</button>
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer" title="O usuário troca a senha antes de entrar no sistema">
                <input type="checkbox" checked={!!u.trocarSenha} disabled={gravandoTroca === u.id} onChange={e => void alternarTroca(u, e.target.checked)}
                  aria-label={`Exigir troca de senha no próximo login de ${nomeDe(u)}`} data-exigir-troca={u.id} />
                <RotateCcwKey className="w-3.5 h-3.5" />Exigir troca de senha no próximo login
              </label>
              {acao?.id === u.id && (
                <div className="flex gap-2 items-center">
                  {acao.tipo === 'senha'
                    ? <input type="password" autoComplete="new-password" placeholder={`Nova senha (mín. ${SENHA_MINIMA})`} value={valorAcao} onChange={e => setValorAcao(e.target.value)} className="field py-1 text-xs" aria-label={`Nova senha de ${u.nome || u.email}`} />
                    : <input type="tel" inputMode="numeric" placeholder="(XX) XXXXX-XXXX" value={valorAcao} onChange={e => setValorAcao(mascararTelefone(e.target.value))} className="field py-1 text-xs" aria-label={`Telefone de ${u.nome || u.email}`} />}
                  <button type="button" onClick={() => confirmarAcao(u)} className="px-2 py-1 rounded bg-primary text-primary-foreground">Salvar</button>
                  <button type="button" onClick={() => setAcao(null)} className="px-2 py-1 rounded border">Cancelar</button>
                </div>
              )}
            </td>
          </tr>
        ))}</tbody>
      </table></div>

      <Dialog open={!!trocaPapel} onOpenChange={o => { if (!o && !gravandoPapel) setTrocaPapel(null); }}>
        <DialogContent>
          {trocaPapel && (() => {
            const u = trocaPapel.usuario;
            const atual = papelDoUsuario(u);
            const bloqueado = ultimoAdmin(u) && trocaPapel.novo !== 'admin';
            return <>
              <DialogHeader>
                <DialogTitle>Alterar papel de {nomeDe(u)}</DialogTitle>
                <DialogDescription>Papel atual: <strong>{ROTULO_PAPEL[atual]}</strong></DialogDescription>
              </DialogHeader>
              {!trocaPapel.confirmar ? (
                <label className="text-sm space-y-1 block"><span>Novo papel</span>
                  <SelectBusca value={trocaPapel.novo} onChange={e => setTrocaPapel({ ...trocaPapel, novo: e.target.value as Papel })} className="field" aria-label="Novo papel">
                    {PAPEIS.map(p => <option key={p} value={p}>{ROTULO_PAPEL[p]}</option>)}
                  </SelectBusca>
                </label>
              ) : (
                <p className="text-sm" data-resumo-papel>{nomeDe(u)}: <strong>{ROTULO_PAPEL[atual]}</strong> → <strong>{ROTULO_PAPEL[trocaPapel.novo]}</strong>. A mudança fica registrada em atividades.</p>
              )}
              {bloqueado && <p className="text-sm text-destructive" role="alert">Este é o último administrador: não pode deixar de ser administrador. Dê o papel de Administrador a outra pessoa antes.</p>}
              <DialogFooter className="gap-2">
                <button type="button" disabled={gravandoPapel} onClick={() => setTrocaPapel(null)} className="px-4 py-2 rounded-md border text-sm">Cancelar</button>
                {!trocaPapel.confirmar
                  ? <button type="button" disabled={bloqueado || trocaPapel.novo === atual} onClick={() => setTrocaPapel({ ...trocaPapel, confirmar: true })} className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50">Continuar</button>
                  : <button type="button" disabled={bloqueado || gravandoPapel} onClick={confirmarPapel} className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50">{gravandoPapel ? 'Gravando...' : 'Confirmar'}</button>}
              </DialogFooter>
            </>;
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
