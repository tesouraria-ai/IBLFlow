'use client';
import { useEffect, useState } from 'react';
import { carregarOrcamento, type LinhaOrcamento, type OutraReceita } from '@/lib/orcamento';

/** Orçamento e outras receitas do mês (recarrega quando `versao` muda). */
export function useOrcamentoDoMes(mes: string, versao = 0) {
  const [estado, setEstado] = useState<{ linhas: LinhaOrcamento[]; outras: OutraReceita[]; disponivel: boolean; carregando: boolean }>({ linhas: [], outras: [], disponivel: false, carregando: true });
  useEffect(() => {
    let ativo = true;
    setEstado(e => ({ ...e, carregando: true }));
    carregarOrcamento(mes).then(r => { if (ativo) setEstado({ ...r, carregando: false }); });
    return () => { ativo = false; };
  }, [mes, versao]);
  return estado;
}
