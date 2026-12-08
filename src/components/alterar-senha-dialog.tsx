import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MSG_SENHA_ALTERADA, trocarPropriaSenha, validarNovaSenha } from '@/lib/troca-senha';
import { registrarSenhaAlterada } from '@/lib/senha.functions';
import { SENHA_MINIMA } from '@/lib/telefone';

function CampoSenha({ id, rotulo, valor, setValor, autoComplete }: { id: string; rotulo: string; valor: string; setValor: (v: string) => void; autoComplete: string }) {
  const [ver, setVer] = useState(false);
  return (
    <label htmlFor={id} className="block text-sm space-y-1">
      <span>{rotulo}</span>
      <span className="flex items-center gap-1">
        <input id={id} type={ver ? 'text' : 'password'} autoComplete={autoComplete} value={valor} onChange={e => setValor(e.target.value)} className="field flex-1" />
        <button type="button" onClick={() => setVer(v => !v)} className="p-2 rounded hover:bg-muted" aria-label={ver ? `Ocultar ${rotulo.toLowerCase()}` : `Mostrar ${rotulo.toLowerCase()}`} aria-pressed={ver}>
          {ver ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </span>
    </label>
  );
}

/** Formulário de troca da própria senha. `obrigatoria`: aberto no login por exigência do administrador (sem fechar). */
export function AlterarSenhaForm({ onConcluir, onCancelar, obrigatoria }: { onConcluir: () => void; onCancelar?: () => void; obrigatoria?: boolean }) {
  const registrar = useServerFn(registrarSenhaAlterada);
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const invalido = validarNovaSenha({ atual, nova, confirmacao });
    if (invalido) { setErro(invalido); return; }
    setErro(null); setSalvando(true);
    try {
      const r = await trocarPropriaSenha(supabase as any, { atual, nova, confirmacao }, () => registrar());
      toast.success(MSG_SENHA_ALTERADA);
      if (r.avisoAuditoria) toast.error(r.avisoAuditoria);
      onConcluir();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível alterar a senha.');
    } finally { setSalvando(false); }
  };
  return (
    <form onSubmit={enviar} className="space-y-3" data-alterar-senha>
      <CampoSenha id="senha-atual" rotulo="Senha atual" valor={atual} setValor={setAtual} autoComplete="current-password" />
      <CampoSenha id="senha-nova" rotulo="Nova senha" valor={nova} setValor={setNova} autoComplete="new-password" />
      <CampoSenha id="senha-confirmacao" rotulo="Confirmar nova senha" valor={confirmacao} setValor={setConfirmacao} autoComplete="new-password" />
      <p className="text-xs text-muted-foreground">Mínimo de {SENHA_MINIMA} caracteres, com letras e números, diferente da atual.</p>
      {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-400" data-erro-senha>{erro}</p>}
      <div className="flex justify-end gap-2">
        {!obrigatoria && onCancelar && <button type="button" onClick={onCancelar} className="px-3 py-1.5 rounded border" disabled={salvando}>Cancelar</button>}
        <button type="submit" disabled={salvando} className="px-3 py-1.5 rounded bg-primary text-primary-foreground disabled:opacity-60">{salvando ? 'Salvando...' : 'Alterar senha'}</button>
      </div>
    </form>
  );
}

export function AlterarSenhaDialog({ aberto, setAberto }: { aberto: boolean; setAberto: (v: boolean) => void }) {
  return (
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Alterar senha</DialogTitle>
          <DialogDescription>Confirme a senha atual e escolha a nova.</DialogDescription>
        </DialogHeader>
        {aberto && <AlterarSenhaForm onConcluir={() => setAberto(false)} onCancelar={() => setAberto(false)} />}
        <DialogFooter className="hidden" />
      </DialogContent>
    </Dialog>
  );
}
