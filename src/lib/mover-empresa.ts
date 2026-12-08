import { empresaCanonica, mesmaEmpresa } from '@/lib/utils';

export function corrigirEmpresa<T extends Record<string, any>>(original: T, empresa: string, empresas: { nome: string }[], isAdmin: boolean): T {
  if (!isAdmin) throw new Error('Somente o administrador pode alterar a empresa.');
  // A empresa escolhida é o nome usado nos lançamentos (RA, IBL NET…); confere que existe no cadastro (RA TELECOM, IBL…)
  // e grava sempre o nome canônico, nunca o do cadastro.
  const destino = empresas.find(e => e.nome === empresa) ?? empresas.find(e => mesmaEmpresa(e.nome, empresa));
  if (!destino) throw new Error('Selecione uma empresa cadastrada.');
  const nome = empresaCanonica(destino.nome);
  return { ...original, empresaNome: nome, ...('empresa' in original ? { empresa: nome } : {}) };
}

export function empresaFoiAlterada(original: any, destino: string): boolean {
  return !!destino && destino !== 'Todas' && !mesmaEmpresa(original?.empresaNome || original?.empresa || '', destino);
}