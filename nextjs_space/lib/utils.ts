import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number | null | undefined): string {
  const v = value ?? 0;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  try {
    const parts = dateStr.split('-');
    if (parts?.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return dateStr;
  } catch {
    return dateStr ?? '-';
  }
}

export function formatNumber(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString('pt-BR');
}

export function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

function normalizarTexto(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

const EMPRESAS_POR_CONTEXTO: Record<string, string[]> = {
  'LA TELECOM': ['AUGUSTO CORREA', 'ULIANOPOLIS', '26809-7', '37238-2'],
  'OLIVEIRA ABREU': ['CASTANHAL', '32334-9'],
  'ML NET': ['CAPANEMA', 'CAPITAO POCO', '32441-8', '39375-4'],
  'IBL': ['PARAGOMINAS (IBL)', 'TAILANDIA', 'IMPERATRIZ', '14455-0', '40983-9', '24703-0', '5153-5', '101-5'],
  'RA TELECOM': ['ATALAIA', 'BRAGANCA', 'BRAGANÃ‡A', 'DOM ELISEU', 'ITINGA', 'NOVO REP', 'TUCURUI', '38370-8', '29270-2', '40979-0', '301-8', '37212-9', '29305-9', '21754-9', '43814-6', '28463-7', '25660-9', '24865-7', '23280-7', '28397-5', '26788-0', '28675-3', '28672-9', '24863-0', '28679-6'],
  'NET PARA': ['NET PARA', '26497-0'],
  'ER DE ABREU': ['ER DE ABREU', '26517-9'],
};

const EMPRESA_POR_CONTA: Record<string, string> = {
  '26809-7': 'LA', '37238-2': 'LA',
  '32334-9': 'OLIVEIRA',
  '32441-8': 'ML NET', '39375-4': 'ML NET',
  '14455-0': 'IBL NET', '40983-9': 'IBL NET', '24703-0': 'IBL NET', '5153-5': 'IBL NET', '101-5': 'IBL NET',
  '26497-0': 'IBL NET', '26517-9': 'IBL NET',
  '38370-8': 'M2', '29270-2': 'VE', '40979-0': 'M2', '301-8': 'RA',
  '37212-9': 'H3', '29305-9': 'VE', '38827-0': 'ATALAIA', '38356-2': 'RA',
  '40382-2': 'RA', '21754-9': 'RA', '43814-6': 'RA', '28463-7': 'RA',
  '25660-9': 'RA', '24865-7': 'RA', '23280-7': 'RA', '28397-5': 'RA',
  '26788-0': 'RA', '28675-3': 'RA', '28672-9': 'RA', '24863-0': 'RA',
  '28679-6': 'RA',
};

const FILIAIS_POR_GRUPO: Record<string, string[]> = {
  ATALAIA: ['Filial - Salinopolis'],
  H3: ['Filial - Altamira', 'Filial - Novo Repartimento'],
  'IBL NET': ['Filial - Concórdia', 'Filial - Imperatriz (IBL)', 'Filial - Mãe do Rio', 'Filial - Paragominas (ER DE ABREU)', 'Filial - Paragominas (IBL)', 'Filial - Quatro bocas', 'Filial - Redenção', 'Filial - Tailândia', 'Filial - IBL NET CONTEUDOS DIGITAIS LTDA'],
  LA: ['Filial - Augusto Correa', 'Filial - Ulianopolis'],
  M2: ['Filial - Bragança', 'Filial - Itinga'],
  'ML NET': ['Filial - Capanema', 'Filial - Capitão poço', 'Filial - Ourém', 'Filial - Tracuateua'],
  'NET PARA': ['Filial - Forquilha', 'Filial - Paragominas (NET PARA)', 'Filial - Ipixuna', 'Filial - Palmares'],
  OLIVEIRA: ['Filial - Castanhal'],
  RA: ['Filial - Abaetetuba', 'Filial - Abel Figueiredo', 'Filial - Açailândia', 'Filial - Bacabal', 'Filial - Balsas', 'Filial - Barcarena', 'Filial - Benevides', 'Filial - Bom Jesus', 'Filial - Brejo Grande', 'Filial - Caxias', 'Filial - Igarapé-Açu', 'Filial - Imperatriz', 'Filial - Itinga', 'Filial - João Lisboa', 'Filial - Marabá', 'Filial - Marituba', 'Filial - Moju', 'Filial - Nova Ipixuna', 'Filial - Pindaré Mirim', 'Filial - Rondon', 'Filial - Santa Inês', 'Filial - Santa Izabel', 'Filial - Santa Maria', 'Filial - São Domingos', 'Filial - São Miguel', 'Filial - Senador La Roque', 'Filial - Timon', 'Filial - Vila dos Cabanos'],
  VE: ['Filial - Dom Eliseu', 'Filial - Tucurui'],
};

const FILIAL_POR_CONTA: Record<string, string> = {
  '26809-7': 'Filial - Augusto Correa', '37238-2': 'Filial - Ulianopolis', '32334-9': 'Filial - Castanhal',
  '32441-8': 'Filial - Capanema', '39375-4': 'Filial - Capitão poço', '14455-0': 'Filial - Paragominas (IBL)',
  '40983-9': 'Filial - Imperatriz (IBL)', '24703-0': 'Filial - Tailândia', '5153-5': 'Filial - Imperatriz (IBL)', '101-5': 'Filial - Mãe do Rio',
  '26497-0': 'Filial - Paragominas (NET PARA)', '26517-9': 'Filial - Paragominas (ER DE ABREU)',
  '38370-8': 'Filial - Bragança', '29270-2': 'Filial - Dom Eliseu', '40979-0': 'Filial - Itinga', '301-8': 'Filial - Itinga',
  '37212-9': 'Filial - Novo Repartimento', '29305-9': 'Filial - Tucurui', '38827-0': 'Filial - Salinopolis',
  '38356-2': 'Filial - Balsas', '40382-2': 'Filial - Caxias', '21754-9': 'Filial - Açailândia', '43814-6': 'Filial - Açailândia',
  '28463-7': 'Filial - Marabá', '25660-9': 'Filial - Igarapé-Açu', '24865-7': 'Filial - Barcarena', '23280-7': 'Filial - Santa Inês',
  '28397-5': 'Filial - Santa Izabel', '26788-0': 'Filial - Marituba', '28675-3': 'Filial - Benevides', '28672-9': 'Filial - Santa Maria',
  '24863-0': 'Filial - Abaetetuba', '28679-6': 'Filial - São Miguel',
};

const ALIAS_GRUPO: Record<string, string> = {
  'LA TELECOM': 'LA', LA: 'LA', 'OLIVEIRA ABREU': 'OLIVEIRA', OLIVEIRA: 'OLIVEIRA',
  IBL: 'IBL NET', 'IBL NET': 'IBL NET', 'RA TELECOM': 'RA', RA: 'RA',
  'V E SERVICOS': 'VE', VE: 'VE', H3: 'H3', M2: 'M2', ATALAIA: 'ATALAIA',
  'ML NET': 'ML NET', 'NET PARA': 'NET PARA', 'ER DE ABREU': 'IBL NET',
};

export function grupoCanonico(nome?: string): string | undefined {
  const chave = normalizarTexto(nome).replace(/\s+/g, ' ').trim();
  return Object.entries(ALIAS_GRUPO).find(([alias]) => normalizarTexto(alias) === chave)?.[1];
}

export function filiaisDoGrupo(nome?: string): string[] {
  const grupo = grupoCanonico(nome) ?? nome;
  const oficiais = grupo ? (FILIAIS_POR_GRUPO[grupo] ?? []) : [];
  try {
    const extras = typeof window !== 'undefined' ? JSON.parse(localStorage.getItem('conciliaflow_filiais') ?? '{}') : {};
    return [...new Set([...oficiais, ...(extras[grupo ?? ''] ?? [])])];
  } catch {
    return oficiais;
  }
}

export function filialDaConta(nome?: string): string | undefined {
  const conta = String(nome ?? '').match(/\d{3,8}-\d/)?.[0];
  return conta ? FILIAL_POR_CONTA[conta] : undefined;
}

export function empresaDaConta(nome?: string): string | undefined {
  const conta = String(nome ?? '').match(/\d{3,8}-\d/)?.[0];
  return conta ? EMPRESA_POR_CONTA[conta] : undefined;
}

export function empresaDoContexto(filial?: string, banco?: string): string | undefined {
  const porConta = empresaDaConta(banco);
  if (porConta) return porConta;
  const contexto = normalizarTexto(`${filial ?? ''} ${banco ?? ''}`);
  const grupo = Object.entries(EMPRESAS_POR_CONTEXTO).find(([, termos]) =>
    termos.some(termo => contexto.includes(normalizarTexto(termo)))
  )?.[0];
  return grupoCanonico(grupo);
}

export function movimentoPertenceEmpresa(movimento: { empresaNome?: string; empresa?: string; filial?: string; banco?: string }, empresa?: string): boolean {
  if (!empresa || empresa === 'Todas') return true;
  const empresaMovimento = movimento.empresaNome ?? movimento.empresa ?? empresaDoContexto(movimento.filial, movimento.banco);
  return grupoCanonico(empresaMovimento) === grupoCanonico(empresa);
}

export function contaPertenceEmpresa(conta: { empresaNome?: string; nome?: string; filial?: string; tipo?: string }, empresa?: string): boolean {
  if (!empresa || empresa === 'Todas') return true;
  if (conta.tipo === 'caixa') return grupoCanonico(conta.empresaNome) === grupoCanonico(empresa);
  const empresaConta = conta.empresaNome ?? empresaDoContexto(conta.filial, conta.nome);
  return grupoCanonico(empresaConta) === grupoCanonico(empresa);
}

export function saldoAtualCalculado(conta: { nome?: string; saldoInicial?: number }, movimentos: Array<{ banco?: string; dataLancamento?: string; valor?: number; classificacao?: string; status?: string; origem?: string }>): { saldo: number; dataConciliada?: string } {
  const daConta = (movimentos ?? []).filter(m => m.banco === conta.nome);
  const conciliados = daConta.filter(m => m.status === 'conciliado').map(m => m.dataLancamento ?? '').filter(Boolean).sort();
  const dataConciliada = conciliados[conciliados.length - 1];
  const ate = dataConciliada ? daConta.filter(m => (m.dataLancamento ?? '') <= dataConciliada && (m.status === 'conciliado' || m.origem === 'extrato')) : [];
  const saldo = (conta.saldoInicial ?? 0) + ate.reduce((total, m) => {
    const cl = String(m.classificacao ?? '').toUpperCase();
    const entrada = cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
    return total + (entrada ? Math.abs(m.valor ?? 0) : -Math.abs(m.valor ?? 0));
  }, 0);
  return { saldo: Math.round(saldo * 100) / 100, dataConciliada };
}

export function ordenarContasBancarias<T extends { nome?: string; tipo?: string; empresaNome?: string }>(contas: T[]): T[] {
  return [...(contas ?? [])].sort((a, b) => {
    const empresaA = grupoCanonico(a.empresaNome) ?? a.empresaNome ?? '';
    const empresaB = grupoCanonico(b.empresaNome) ?? b.empresaNome ?? '';
    const porEmpresa = empresaA.localeCompare(empresaB, 'pt-BR', { sensitivity: 'base' });
    if (porEmpresa !== 0) return porEmpresa;
    const caixaA = a.tipo === 'caixa' ? 2 : /\d{3,8}-\d/.test(a.nome ?? '') ? 0 : 1;
    const caixaB = b.tipo === 'caixa' ? 2 : /\d{3,8}-\d/.test(b.nome ?? '') ? 0 : 1;
    if (caixaA !== caixaB) return caixaA - caixaB;
    return String(a.nome ?? '').localeCompare(String(b.nome ?? ''), 'pt-BR', { sensitivity: 'base' });
  });
}
