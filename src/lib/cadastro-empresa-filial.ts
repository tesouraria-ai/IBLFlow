// Empresa e filial SEMPRE do cadastro do app (importação de planilha, importação de extrato, recebimentos em dinheiro do
// IXC e criação/edição de lançamento):
//  - Empresa: o texto recebido casa com as empresas do cadastro aceitando apelidos (RA TELECOM, IBL, LA TELECOM,
//    OLIVEIRA ABREU…); grava sempre o nome usado nos lançamentos e contas (empresaCanonica: RA, IBL NET, LA, OLIVEIRA…).
//  - Filial: casa com a lista oficial da empresa (filiais das contas bancárias + filiais cadastradas pelo administrador,
//    catálogo filiais_extras, + a lista do app), comparando sem o prefixo "Filial - ", sem acento, sem maiúsculas e sem
//    espaços extras; grava sempre o nome exato do cadastro ("Tailândia", "FILIAL - TAILANDIA" → "Filial - Tailândia").
//  - Sem correspondência: "Empresa/filial não cadastrada" (a linha fica bloqueada até escolher). Nunca grava texto livre.
//  - Filial que só existe em outra empresa: grava a filial do cadastro e avisa para conferir (não bloqueia).
import type { ContaBancaria } from './types';
import { chaveFilial, filiaisDaEmpresa } from './opcoes-edicao';
import { contaDeTodasEmpresas, empresaCanonica, grupoCanonico, mesmaEmpresa } from './utils';

export const MOTIVO_NAO_CADASTRADA = 'Empresa/filial não cadastrada';

/** Chave de comparação da filial: sem "Filial - ", acento, maiúsculas e espaços extras (inclusive em volta do hífen:
 *  "Igarape - Açu" = "Igarapé-Açu"). */
export const chaveDeFilial = (f?: string | null) => chaveFilial(f).replace(/\s*[-–—]\s*/g, '-').replace(/\s+/g, ' ').trim();

/** Empresas do cadastro pelo nome usado nos lançamentos (RA, IBL NET…): catálogo de empresas + empresas das contas. */
export function empresasDoCadastro(empresas: ({ nome?: string } | string)[] | null | undefined, bancos?: ContaBancaria[] | null): string[] {
  const nomes = [
    ...(empresas ?? []).map(e => (typeof e === 'string' ? e : e?.nome ?? '')),
    ...(bancos ?? []).filter(b => b && !contaDeTodasEmpresas(b)).map(b => String(b.empresaNome ?? '')),
  ].map(n => empresaCanonica(n)).filter(n => n && n.toUpperCase() !== 'TODAS');
  return [...new Set(nomes)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Empresa do cadastro (nome canônico) para o texto recebido; undefined se não houver UMA correspondência. */
export function empresaDoCadastroApp(nome: string | null | undefined, cadastradas: string[]): string | undefined {
  const texto = String(nome ?? '').trim();
  if (!texto) return undefined;
  const iguais = [...new Set(cadastradas.filter(e => mesmaEmpresa(e, texto)).map(e => empresaCanonica(e)))];
  return iguais.length === 1 ? iguais[0] : undefined;
}

/** Lista oficial de filiais da empresa (nomes exatos do cadastro). */
export const filiaisOficiais = (bancos: ContaBancaria[] | null | undefined, empresa?: string | null): string[] =>
  empresa ? filiaisDaEmpresa(bancos, empresaCanonica(empresa)) : [];

export type FilialResolvida = { filial?: string; outraEmpresa?: string };
/** Filial do cadastro para o texto recebido. Primeiro na lista da empresa; senão, se a filial existir em UMA outra
 *  empresa, devolve-a com `outraEmpresa` (aviso para conferir). Sem correspondência: {}. */
export function filialDoCadastroApp(filial: string | null | undefined, empresa: string | null | undefined, bancos: ContaBancaria[] | null | undefined, cadastradas: string[] = []): FilialResolvida {
  const k = chaveDeFilial(filial);
  if (!k) return {};
  const iguais = (lista: string[]) => [...new Set(lista.filter(f => chaveDeFilial(f) === k))];
  if (empresa) {
    const propria = iguais(filiaisOficiais(bancos, empresa));
    if (propria.length === 1) return { filial: propria[0] };
    if (propria.length > 1) return {};
  }
  const outras = cadastradas.filter(e => !empresa || !mesmaEmpresa(e, empresa))
    .flatMap(e => iguais(filiaisOficiais(bancos, e)).map(f => ({ f, e: empresaCanonica(e) })));
  const nomes = [...new Set(outras.map(o => o.f))];
  if (nomes.length !== 1) return {};
  return { filial: nomes[0], outraEmpresa: [...new Set(outras.map(o => o.e))].join(', ') };
}

/** Empresas cuja lista oficial tem a filial (nome exato ou mesma chave). */
export function empresasDaFilial(filial: string | null | undefined, bancos: ContaBancaria[] | null | undefined, cadastradas: string[]): string[] {
  const k = chaveDeFilial(filial);
  if (!k) return [];
  return cadastradas.filter(e => filiaisOficiais(bancos, e).some(f => chaveDeFilial(f) === k)).map(e => empresaCanonica(e));
}

export const avisoFilialDeOutraEmpresa = (filial: string, outra: string, empresa?: string) =>
  `Conferir: a filial ${filial} é da ${outra}${empresa ? `, não da ${empresaCanonica(empresa)}` : ''}.`;

export type ConferenciaEmpresaFilial = { empresa?: string; filial?: string; bloqueio?: string; aviso?: string };
/** Confere empresa e filial de um lançamento contra o cadastro. Filial vazia é aceita (fica vazia); texto que não casa
 *  bloqueia. Devolve os nomes do cadastro a gravar. */
export function conferirEmpresaFilial(p: { empresa?: string | null; filial?: string | null }, bancos: ContaBancaria[] | null | undefined, cadastradas: string[]): ConferenciaEmpresaFilial {
  const textoEmpresa = String(p.empresa ?? '').trim();
  const textoFilial = String(p.filial ?? '').trim();
  const empresa = textoEmpresa ? empresaDoCadastroApp(textoEmpresa, cadastradas) : undefined;
  if (textoEmpresa && !empresa) return { bloqueio: `${MOTIVO_NAO_CADASTRADA}: empresa "${textoEmpresa}"` };
  if (!textoFilial) return { empresa, filial: '' };
  const r = filialDoCadastroApp(textoFilial, empresa, bancos, cadastradas);
  if (!r.filial) return { empresa, bloqueio: `${MOTIVO_NAO_CADASTRADA}: filial "${textoFilial}"${empresa ? ` em ${empresa}` : ''}` };
  return { empresa, filial: r.filial, ...(r.outraEmpresa ? { aviso: avisoFilialDeOutraEmpresa(r.filial, r.outraEmpresa, empresa) } : {}) };
}

/** Grupo onde o administrador cadastra a filial (catálogo filiais_extras): o nome canônico da empresa. */
export const grupoDaEmpresa = (empresa: string) => grupoCanonico(empresa) ?? empresaCanonica(empresa);

/** Edição/criação de lançamento: a empresa vem do seletor do cadastro (nome canônico); a filial tem de ser do cadastro.
 *  Devolve a filial exata a gravar, o bloqueio (filial fora do cadastro) e o aviso (filial de outra empresa). */
export function conferirFilialDaEdicao(form: { empresa?: string | null; filial?: string | null }, bancos: ContaBancaria[] | null | undefined, empresas: ({ nome?: string } | string)[] | null | undefined): ConferenciaEmpresaFilial {
  const empresa = String(form.empresa ?? '').trim() ? empresaCanonica(form.empresa) : '';
  const cadastradas = [...new Set([...empresasDoCadastro(empresas, bancos), ...(empresa ? [empresa] : [])])];
  return conferirEmpresaFilial({ empresa, filial: form.filial }, bancos, cadastradas);
}
