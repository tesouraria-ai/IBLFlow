'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useState } from 'react';
import { contaDeTodasEmpresas, empresaLiberadaNoApp, grupoCanonico } from '@/lib/utils';

/** Empresa usada para filtrar as entradas e saídas de uma conta. Contas "Todas" (Dinheiro, Ficha Sócio) ganham um
 *  filtro próprio (começa na empresa do topo); as demais seguem a empresa do contexto. */
export function useEmpresaDaConta(conta: { empresaNome?: string } | null | undefined, empresaContexto?: string) {
  const compartilhada = contaDeTodasEmpresas(conta);
  const [empresa, setEmpresa] = useState(empresaContexto || 'Todas');
  useEffect(() => { setEmpresa(empresaContexto || 'Todas'); }, [empresaContexto, compartilhada]);
  return { compartilhada, empresa: compartilhada ? empresa : (empresaContexto || 'Todas'), setEmpresa };
}

/** Lista de empresas para o filtro: grupos canônicos, sem duplicar, sem a própria "Todas" e só as liberadas ao usuário. */
export function empresasParaFiltro(empresas: Array<{ nome?: string } | string> | null | undefined): string[] {
  const nomes = (empresas ?? []).map(e => (typeof e === 'string' ? e : e?.nome ?? '')).filter(n => n && n !== 'Todas');
  return [...new Set(nomes.map(n => grupoCanonico(n) ?? n))].filter(empresaLiberadaNoApp).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export function FiltroEmpresaDaConta({ empresa, setEmpresa, empresas, className = 'field' }: {
  empresa: string; setEmpresa: (e: string) => void; empresas: string[]; className?: string;
}) {
  return (
    <label className="text-sm space-y-1"><span className="block">Empresa do lançamento</span>
      <SelectBusca value={empresa} onChange={e => setEmpresa(e.target.value)} className={className} aria-label="Empresa do lançamento">
        <option value="Todas">Todas</option>
        {empresas.map(e => <option key={e} value={e}>{e}</option>)}
      </SelectBusca>
    </label>
  );
}
