'use client';
import { useMemo, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import { definirCadastroEmpresas, ehLinhaSemEmpresa, salvarCadastroEmpresa, type CadastroEmpresa } from '@/lib/empresas-cadastro';

/** Configurações > Empresas: apelido (somente leitura), razão social e CNPJ. Todos veem; só o administrador edita. */
export function EmpresasAdmin({ isAdmin }: { isAdmin: boolean }) {
  const empresas: CadastroEmpresa[] = useStore(s => s.empresas);
  const ordenadas = useMemo(() => [...empresas].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' })), [empresas]);
  return <div className="space-y-3" data-testid="empresas-admin">
    <p className="text-xs text-muted-foreground">Razão social (nome completo) e CNPJ de cada empresa. O apelido é a chave usada pelo sistema e não muda aqui.{isAdmin ? '' : ' Somente administradores podem alterar.'}</p>
    <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Empresas">
      <thead className="bg-muted/50"><tr>
        <th className="text-left p-2">Apelido<span className="block text-[11px] font-normal text-muted-foreground">usado pelo sistema, não editável</span></th>
        <th className="text-left p-2">Razão social</th>
        <th className="text-left p-2">CNPJ</th>
        <th className="p-2" />
      </tr></thead>
      <tbody>{ordenadas.map(e => <LinhaEmpresa key={`${e.nome}|${e.razaoSocial ?? ''}|${e.cnpj ?? ''}`} empresa={e} isAdmin={isAdmin} />)}</tbody>
    </table></div>
  </div>;
}

function LinhaEmpresa({ empresa, isAdmin }: { empresa: CadastroEmpresa; isAdmin: boolean }) {
  const semEdicao = !isAdmin || ehLinhaSemEmpresa(empresa.nome);
  const [razao, setRazao] = useState(String(empresa.razaoSocial ?? ''));
  const [cnpj, setCnpj] = useState(String(empresa.cnpj ?? ''));
  const [salvando, setSalvando] = useState(false);
  const alterada = razao.trim() !== String(empresa.razaoSocial ?? '').trim() || cnpj.trim() !== String(empresa.cnpj ?? '').trim();

  const salvar = async () => {
    setSalvando(true);
    try {
      const r = await salvarCadastroEmpresa(empresa.nome, { razaoSocial: razao, cnpj });
      if (r.alterado) {
        // Atualiza a tela e o cache do helper razaoSocialDaEmpresa; o apelido (nome) continua o mesmo.
        const novaLista = useStore.getState().empresas.map(e => e.nome === empresa.nome ? { ...e, razaoSocial: r.razaoSocial, cnpj: r.cnpj } : e);
        useStore.setState({ empresas: novaLista });
        definirCadastroEmpresas(novaLista);
      }
      setRazao(r.razaoSocial); setCnpj(r.cnpj);
      if (!r.alterado) toast.info('Nada para salvar.');
      else if (r.auditoriaOk) toast.success('Empresa salva.');
      else toast.warning('Empresa salva, mas o registro na auditoria falhou.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível salvar a empresa.');
    } finally { setSalvando(false); }
  };

  return <tr className="border-t" data-empresa={empresa.nome} data-sem-edicao={semEdicao ? 'sim' : undefined}>
    <td className="p-2 font-medium" title="usado pelo sistema, não editável">{empresa.nome}</td>
    <td className="p-2">{ehLinhaSemEmpresa(empresa.nome)
      ? <span className="text-xs text-muted-foreground">Não é empresa: sem edição</span>
      : <input className="field min-w-[260px]" value={razao} readOnly={semEdicao} onChange={e => setRazao(e.target.value)} aria-label={`Razão social de ${empresa.nome}`} placeholder="Nome completo" />}
    </td>
    <td className="p-2">{ehLinhaSemEmpresa(empresa.nome) ? null
      : <input className="field min-w-[180px]" value={cnpj} readOnly={semEdicao} onChange={e => setCnpj(e.target.value)} aria-label={`CNPJ de ${empresa.nome}`} placeholder="Opcional" inputMode="numeric" />}
    </td>
    <td className="p-2 text-right whitespace-nowrap">{!semEdicao && <button type="button" onClick={() => void salvar()} disabled={!alterada || salvando} aria-label={`Salvar ${empresa.nome}`} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50">
      {salvando ? <Loader2 className="w-4 h-4 inline animate-spin" /> : <><Save className="w-4 h-4 inline mr-1" />Salvar</>}
    </button>}</td>
  </tr>;
}
