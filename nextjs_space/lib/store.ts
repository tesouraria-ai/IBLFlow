'use client';
import { create } from 'zustand';
import type { Empresa, ContaBancaria, PlanoContas, CentroCusto, FormaPagamento, SaldoFilial, Movimento, Atividade } from './types';
import { empresaDaConta, empresaDoContexto, filialDaConta, generateId } from './utils';
import { detectarFilial } from './classificador';

interface AppState {
  empresas: Empresa[];
  bancos: ContaBancaria[];
  planoDespesas: PlanoContas[];
  planoReceitas: PlanoContas[];
  centrosCusto: CentroCusto[];
  formasPagamento: FormaPagamento[];
  saldosFiliais: SaldoFilial[];
  movimentos: Movimento[];
  atividades: Atividade[];
  loaded: boolean;
  empresaSelecionada: string;
  filialSelecionada: string;
  bancoSelecionado: string;
  mesAno: string; // YYYY-MM
  modoLocal: boolean;
  setEmpresa: (e: string) => void;
  setFilial: (f: string) => void;
  setBanco: (b: string) => void;
  setMesAno: (m: string) => void;
  loadSeedData: () => Promise<void>;
  clearData: () => void;
  addMovimentos: (movs: Movimento[]) => void;
  updateMovimento: (id: string, updates: Partial<Movimento>) => void;
  updateBanco: (id: number, updates: Partial<ContaBancaria>) => void;
  addAtividade: (a: Omit<Atividade, 'id'>) => void;
}

const STORAGE_KEY = 'conciliaflow_data';

function saveToLocal(state: Partial<AppState>) {
  try {
    const data = {
      movimentos: state.movimentos,
      atividades: state.atividades,
      empresas: state.empresas,
      bancos: state.bancos,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch { /* ignore */ }
}

function loadFromLocal(): Partial<AppState> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return null;
}

function planosPersonalizados(): PlanoContas[] {
  try {
    return typeof window !== 'undefined' ? JSON.parse(localStorage.getItem('conciliaflow_planos') ?? '[]') : [];
  } catch { return []; }
}

function enriquecerBancos(bancos: ContaBancaria[]): ContaBancaria[] {
  return (bancos ?? []).map((b: ContaBancaria) => {
    const filial = b.tipo === 'caixa' ? b.filial : (filialDaConta(b.nome) ?? (() => {
      const conta = b.nome?.match(/\d{3,8}-\d/)?.[0];
      return conta ? `Filial - ${detectarFilial(conta)[0]}` : b.filial;
    })());
    return {
    ...b,
    saldoAtual: Number.isFinite(b.saldoAtual) ? b.saldoAtual : (b.saldoInicial ?? 0),
    filial,
    empresaNome: empresaDaConta(b.nome) ?? empresaDoContexto(filial, b.nome) ?? b.empresaNome,
    depositos: Number.isFinite(b.depositos) ? b.depositos : 0,
    };
  });
}

function deduplicarBancos(bancos: ContaBancaria[]): ContaBancaria[] {
  const mapa = new Map<string, ContaBancaria>();
  for (const banco of bancos ?? []) {
    if (banco.tipo === 'caixa' && !banco.empresaNome) continue;
    const numero = banco.nome?.match(/\d{3,8}-\d/)?.[0];
    const empresa = banco.empresaNome ?? '';
    const chave = numero ? `conta:${numero}` : `nome:${empresa}:${String(banco.nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()}`;
    const anterior = mapa.get(chave);
    if (!anterior || String(banco.nome ?? '').includes('Ã') === false) mapa.set(chave, { ...anterior, ...banco });
  }
  return [...mapa.values()];
}

export const useStore = create<AppState>((set, get) => ({
  empresas: [],
  bancos: [],
  planoDespesas: [],
  planoReceitas: [],
  centrosCusto: [],
  formasPagamento: [],
  saldosFiliais: [],
  movimentos: [],
  atividades: [],
  loaded: false,
  empresaSelecionada: 'Todas',
  filialSelecionada: 'Todas',
  bancoSelecionado: 'Todos',
  mesAno: '2026-10',
  modoLocal: true,
  setEmpresa: (e) => set({ empresaSelecionada: e, bancoSelecionado: 'Todos', filialSelecionada: 'Todas' }),
  setFilial: (f) => set({ filialSelecionada: f }),
  setBanco: (b) => set({ bancoSelecionado: b }),
  setMesAno: (m) => set({ mesAno: m }),
  loadSeedData: async () => {
    const local = loadFromLocal();
    if (local?.movimentos && (local.movimentos as Movimento[]).length > 0) {
      let bancosLocais = (local.bancos ?? []) as ContaBancaria[];
      try {
        const bancosSeed = await fetch('/seed/bancos.json').then(r => r.json()) as ContaBancaria[];
        const chavesExistentes = new Set(bancosLocais.map(b => `${b.nome}::${b.empresaNome ?? ''}`));
        bancosLocais = [...bancosLocais, ...bancosSeed.filter(b => !chavesExistentes.has(`${b.nome}::${b.empresaNome ?? ''}`))];
      } catch { /* mantém os dados locais se o seed não estiver disponível */ }
      let catalogos: any = {};
      try {
        const [empresasSeed, planoDespesas, planoReceitas, formasPagamento] = await Promise.all([
          fetch('/seed/empresas.json').then(r => r.json()),
          fetch('/seed/plano_despesas.json').then(r => r.json()),
          fetch('/seed/plano_receitas.json').then(r => r.json()),
          fetch('/seed/formas_pagamento.json').then(r => r.json()),
        ]);
        const empresasLocais = ((local.empresas ?? []) as Empresa[]);
        const nomesEmpresas = new Set(empresasLocais.map(e => e.nome));
        catalogos = { empresas: [...empresasLocais, ...empresasSeed.filter((e: Empresa) => !nomesEmpresas.has(e.nome))], planoDespesas: [...planoDespesas, ...planosPersonalizados()], planoReceitas, formasPagamento };
      } catch { /* mantém o carregamento local mesmo sem os catálogos */ }
      set({ ...local as any, ...catalogos, bancos: deduplicarBancos(enriquecerBancos(bancosLocais)), loaded: true });
      return;
    }
    try {
      const [empresas, bancos, planoDespesas, planoReceitas, centrosCusto, formasPagamento, saldosFiliais, movimentosRaw] = await Promise.all([
        fetch('/seed/empresas.json').then(r => r.json()),
        fetch('/seed/bancos.json').then(r => r.json()),
        fetch('/seed/plano_despesas.json').then(r => r.json()),
        fetch('/seed/plano_receitas.json').then(r => r.json()),
        fetch('/seed/centros_custo.json').then(r => r.json()),
        fetch('/seed/formas_pagamento.json').then(r => r.json()),
        fetch('/seed/saldos_filiais.json').then(r => r.json()),
        fetch('/seed/movimentos.json').then(r => r.json()),
      ]);
      const movimentos = (movimentosRaw ?? []).map((m: any, i: number) => ({
        ...m,
        id: generateId() + i,
        status: Math.random() > 0.3 ? 'conciliado' : (Math.random() > 0.5 ? 'pendente' : 'parcial'),
      }));
      const atividades: Atividade[] = [
        { id: '1', tipo: 'importacao', descricao: 'Importação de extrato Bradesco', data: '2026-10-15', conta: 'AUGUSTO CORREA / 26809-7', quantidade: 48, status: 'Concluída' },
        { id: '2', tipo: 'aprovacao', descricao: 'Aprovação de lote #2026-10', data: '2026-10-14', conta: 'BRAGANÇA / 38370-8', quantidade: 35, status: 'Aprovado' },
        { id: '3', tipo: 'divergencia', descricao: 'Divergência de saldo detectada', data: '2026-10-13', conta: 'CASTANHAL / 32334-9', quantidade: 2, status: 'Pendente' },
        { id: '4', tipo: 'ajuste', descricao: 'Ajuste manual de classificação', data: '2026-10-12', conta: 'CAPANEMA / 32441-8', quantidade: 5, status: 'Concluído' },
      ];
      const bancosComVinculo = deduplicarBancos(enriquecerBancos(bancos as ContaBancaria[]));
      const state = { empresas, bancos: bancosComVinculo, planoDespesas: [...planoDespesas, ...planosPersonalizados()], planoReceitas, centrosCusto, formasPagamento, saldosFiliais, movimentos, atividades, loaded: true };
      set(state);
      saveToLocal(state);
    } catch (e) {
      console.error('Failed to load seed data:', e);
      set({ loaded: true });
    }
  },
  clearData: () => {
    localStorage.removeItem(STORAGE_KEY);
    set({ movimentos: [], atividades: [], loaded: false });
  },
  addMovimentos: (movs) => {
    const current = get().movimentos;
    const updated = [...current, ...movs];
    set({ movimentos: updated });
    saveToLocal({ ...get(), movimentos: updated });
  },
  updateMovimento: (id, updates) => {
    const movimentos = get().movimentos.map(m => m.id === id ? { ...m, ...updates } : m);
    set({ movimentos });
    saveToLocal({ ...get(), movimentos });
  },
  updateBanco: (id, updates) => {
    const bancos = get().bancos.map(b => b.id === id ? { ...b, ...updates } : b);
    set({ bancos });
    saveToLocal({ ...get(), bancos });
  },
  addAtividade: (a) => {
    const atividades = [{ ...a, id: generateId() }, ...get().atividades];
    set({ atividades });
    saveToLocal({ ...get(), atividades });
  },
}));
