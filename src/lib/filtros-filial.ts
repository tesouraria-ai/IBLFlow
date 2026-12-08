import { empresaLiberadaNoApp, filiaisDoGrupo, mesmaEmpresa } from '@/lib/utils';
const normalizarTexto = (texto: string) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();

export function filiaisParaFiltro(empresas: { nome?: string }[], bancos: { filial?: string; empresaNome?: string }[], empresa: string): string[] {
  const permitidas = empresas.filter(e => e.nome && empresaLiberadaNoApp(e.nome) && (empresa === 'Todas' || mesmaEmpresa(e.nome, empresa)));
  const filiais = permitidas.flatMap(e => filiaisDoGrupo(e.nome));
  for (const b of bancos) if (b.filial && empresaLiberadaNoApp(b.empresaNome) && (empresa === 'Todas' || mesmaEmpresa(b.empresaNome, empresa))) filiais.push(b.filial);
  return [...new Set(filiais)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}
export const passaFilial = (filial: unknown, filtro: string) => filtro === 'Todas' || normalizarTexto(String(filial ?? '')).replace(/^FILIAL\s*-\s*/, '') === normalizarTexto(filtro).replace(/^FILIAL\s*-\s*/, '');