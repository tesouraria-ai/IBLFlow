'use client';
import { SelectBusca } from '@/components/select-busca';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useServerFn } from '@tanstack/react-start';
import { useStore } from '@/lib/store';
import { listarUsuarios } from '@/lib/admin.functions';
import {
  atribuirGrupo, calcularAcesso, carregarGruposEVinculos, GRUPO_TODAS, GRUPOS_FIXOS, listarUsuariosAcesso, removerGrupo,
  salvarEmpresasDoGrupo, vinculoValido, type GrupoAcesso, type UsuarioAcesso, type Vinculo,
} from '@/lib/acesso';
import { contaDeTodasEmpresas, formatDate, grupoCanonico } from '@/lib/utils';
import { exibirTelefone } from '@/lib/telefone';

/** Empresas existentes nos cadastros e contas (sem "Todas"), pelo grupo canônico. */
export function empresasDoCadastro(empresas: Array<{ nome?: string }>, bancos: Array<{ empresaNome?: string }>): string[] {
  const nomes = [...(empresas ?? []).map(e => e?.nome ?? ''), ...(bancos ?? []).filter(b => !contaDeTodasEmpresas(b)).map(b => b?.empresaNome ?? '')];
  return [...new Set(nomes.filter(Boolean).map(n => grupoCanonico(n) ?? n.trim()))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Configurações > Acessos: grupos de empresas e usuários (somente administrador; a tela não é montada para os demais). */
export function AcessosAdmin({ isAdmin }: { isAdmin: boolean }) {
  const { empresas, bancos } = useStore();
  // Reserva enquanto a RPC listar_usuarios_acesso não existir no banco (referência estável: não recarrega a cada desenho).
  const listarPeloServidor = useRef(useServerFn(listarUsuarios));
  const [dados, setDados] = useState<{ carregando: boolean; erro?: string; naoConfigurado?: boolean; grupos: GrupoAcesso[]; vinculos: Vinculo[]; usuarios: UsuarioAcesso[] }>({ carregando: true, grupos: [], vinculos: [], usuarios: [] });
  const [versao, setVersao] = useState(0);
  const [salvando, setSalvando] = useState(false);
  const todasEmpresas = useMemo(() => empresasDoCadastro(empresas as any, bancos as any), [empresas, bancos]);

  useEffect(() => {
    if (!isAdmin) return;
    let ativo = true;
    setDados(d => ({ ...d, carregando: true, erro: undefined }));
    Promise.all([
      carregarGruposEVinculos(),
      listarUsuariosAcesso(isAdmin, async () => (await listarPeloServidor.current()).map((u: any) => ({ id: u.id, nome: u.nome, email: u.email, telefone: u.telefone, admin: u.admin }))),
    ]).then(([g, usuarios]) => { if (ativo) setDados({ carregando: false, ...g, usuarios }); })
      .catch(e => { if (ativo) setDados(d => ({ ...d, carregando: false, erro: e?.message ?? 'Não foi possível ler os acessos.' })); });
    return () => { ativo = false; };
  }, [isAdmin, versao]);

  const executar = useCallback(async (acao: () => Promise<void>, ok: string) => {
    setSalvando(true);
    try { await acao(); toast.success(ok); setVersao(v => v + 1); }
    catch (e: any) { toast.error(e?.message ?? 'Não foi possível salvar.'); }
    finally { setSalvando(false); }
  }, []);

  if (!isAdmin) return null;
  const grupos = GRUPOS_FIXOS.map(nome => dados.grupos.find(g => g.nome === nome)).filter((g): g is GrupoAcesso => !!g);

  return (
    <section className="space-y-4" aria-label="Acessos">
      {dados.carregando && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Carregando acessos…</p>}
      {dados.erro && <p className="text-sm text-destructive">{dados.erro}</p>}
      {dados.naoConfigurado && (
        <p className="text-sm text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-300 rounded-lg p-3">
          O controle de acesso ainda não existe no banco (tabelas grupos_acesso e usuarios_grupos). Enquanto isso, todos continuam vendo todas as empresas.
          O SQL está em supabase/migrations/20261110090000_grupos_acesso.sql, aguardando aprovação.
        </p>
      )}

      {grupos.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
          <h3 className="font-display font-semibold">Grupos de empresas</h3>
          <p className="text-xs text-muted-foreground">Nomes fixos. "Todas" não tem lista: libera todas as empresas, inclusive as futuras.</p>
          {grupos.map(g => <EditorGrupo key={`${g.id}-${versao}`} grupo={g} empresas={todasEmpresas} salvando={salvando}
            onSalvar={lista => executar(() => salvarEmpresasDoGrupo(g, lista, isAdmin), `Empresas de ${g.nome} salvas.`)} />)}
        </div>
      )}

      {!dados.carregando && (
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="p-4 border-b"><h3 className="font-display font-semibold">Usuários e grupos</h3>
            <p className="text-xs text-muted-foreground">Um usuário pode ter vários grupos. O prazo é opcional; ao vencer, o grupo deixa de valer sozinho.</p></div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]" aria-label="Usuários e grupos de acesso">
              <thead className="bg-muted/50"><tr>
                <th className="text-left p-2 font-medium">Usuário</th><th className="text-left p-2 font-medium">Grupos</th>
                <th className="text-left p-2 font-medium">Empresas liberadas</th><th className="text-left p-2 font-medium">Expira em</th>
              </tr></thead>
              <tbody>{dados.usuarios.map(u => (
                <LinhaUsuario key={u.id} usuario={u} grupos={grupos} vinculos={dados.vinculos.filter(v => v.userId === u.id)} salvando={salvando || !!dados.naoConfigurado}
                  onAtribuir={(grupoId, prazo) => executar(() => atribuirGrupo(u.id, grupoId, prazo, isAdmin), 'Grupo atribuído.')}
                  onRemover={grupoId => executar(() => removerGrupo(u.id, grupoId, isAdmin), 'Grupo removido.')} />
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function EditorGrupo({ grupo, empresas, salvando, onSalvar }: { grupo: GrupoAcesso; empresas: string[]; salvando: boolean; onSalvar: (lista: string[]) => void }) {
  const [lista, setLista] = useState<string[]>(grupo.empresas.map(e => grupoCanonico(e) ?? e));
  const opcoes = [...new Set([...empresas, ...lista])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const alterado = JSON.stringify([...lista].sort()) !== JSON.stringify(grupo.empresas.map(e => grupoCanonico(e) ?? e).sort());
  return (
    <div className="border rounded-lg p-3 space-y-2" data-grupo={grupo.nome}>
      <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-primary" /><span className="font-medium">{grupo.nome}</span>
        {!grupo.ativo && <span className="text-xs text-muted-foreground">(inativo)</span>}</div>
      {grupo.nome === GRUPO_TODAS ? <p className="text-xs text-muted-foreground">Todas as empresas, inclusive futuras.</p> : <>
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Empresas de ${grupo.nome}`}>
          {opcoes.map(e => (
            <label key={e} className={`text-xs px-2 py-1 rounded-full border cursor-pointer ${lista.includes(e) ? 'bg-primary text-primary-foreground border-primary' : 'bg-card'}`}>
              <input type="checkbox" className="sr-only" checked={lista.includes(e)} onChange={() => setLista(l => (l.includes(e) ? l.filter(x => x !== e) : [...l, e]))} />{e}
            </label>
          ))}
        </div>
        <button type="button" disabled={!alterado || salvando} onClick={() => onSalvar(lista)} className="text-xs px-3 py-1.5 rounded-lg bg-primary text-primary-foreground disabled:opacity-50">Salvar empresas</button>
      </>}
    </div>
  );
}

function LinhaUsuario({ usuario, grupos, vinculos, salvando, onAtribuir, onRemover }: {
  usuario: UsuarioAcesso; grupos: GrupoAcesso[]; vinculos: Vinculo[]; salvando: boolean;
  onAtribuir: (grupoId: number, prazo: string | null) => void; onRemover: (grupoId: number) => void;
}) {
  const [novoGrupo, setNovoGrupo] = useState('');
  const [prazo, setPrazo] = useState('');
  const acesso = calcularAcesso({ isAdmin: usuario.admin, grupos, vinculos, userId: usuario.id });
  const porId = new Map(grupos.map(g => [g.id, g]));
  const identificacao = usuario.nome || usuario.email || (usuario.telefone ? exibirTelefone(usuario.telefone) : usuario.id);
  return (
    <tr className="border-t align-top" data-usuario={usuario.id}>
      <td className="p-2"><div className="font-medium">{identificacao}</div>
        <div className="text-xs text-muted-foreground">{[usuario.email, usuario.telefone && exibirTelefone(usuario.telefone)].filter(Boolean).join(' · ')}</div>
        {usuario.admin && <span className="text-[11px] px-1.5 py-0.5 rounded bg-primary/10 text-primary">Administrador</span>}</td>
      <td className="p-2 space-y-1">
        {vinculos.map(v => {
          const g = porId.get(v.grupoId);
          const valido = vinculoValido(v);
          return <div key={v.grupoId} className={`flex items-center gap-2 text-xs ${valido && g?.ativo ? '' : 'text-muted-foreground line-through'}`}>
            <span>{g?.nome ?? `#${v.grupoId}`}{v.validoAte ? ` até ${formatDate(v.validoAte.slice(0, 10))}` : ''}{!valido ? ' (vencido)' : ''}</span>
            <button type="button" disabled={salvando} onClick={() => onRemover(v.grupoId)} className="p-0.5 rounded hover:bg-muted text-red-600" aria-label={`Remover ${g?.nome ?? ''} de ${identificacao}`}><Trash2 className="w-3.5 h-3.5" /></button>
          </div>;
        })}
        <div className="flex flex-wrap items-center gap-1">
          <SelectBusca value={novoGrupo} onChange={e => setNovoGrupo(e.target.value)} className="field py-1 text-xs w-36" aria-label={`Grupo para ${identificacao}`}>
            <option value="">Adicionar grupo</option>{grupos.map(g => <option key={g.id} value={g.id}>{g.nome}</option>)}
          </SelectBusca>
          <input type="date" value={prazo} onChange={e => setPrazo(e.target.value)} className="field py-1 text-xs w-36" aria-label={`Prazo para ${identificacao}`} title="Prazo (opcional): vale até o fim deste dia" />
          <button type="button" disabled={!novoGrupo || salvando} onClick={() => { onAtribuir(Number(novoGrupo), prazo || null); setNovoGrupo(''); setPrazo(''); }}
            className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50">Atribuir</button>
        </div>
      </td>
      <td className="p-2 text-xs" data-empresas>{acesso.todas ? 'Todas as empresas' : acesso.semAcesso ? <span className="text-red-600">Sem acesso</span> : acesso.empresas.join(', ')}</td>
      <td className="p-2 text-xs" data-expira>{usuario.admin ? '—' : acesso.expiraEm ? formatDate(acesso.expiraEm.slice(0, 10)) : (acesso.semAcesso ? '—' : 'Sem prazo')}</td>
    </tr>
  );
}
