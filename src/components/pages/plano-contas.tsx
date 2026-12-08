'use client';
import { useStore } from '@/lib/store';
import { BookOpen } from 'lucide-react';
import { useState } from 'react';

export function PlanoContasPage() {
  const { planoDespesas, planoReceitas } = useStore();
  const [tab, setTab] = useState<'despesas' | 'receitas'>('despesas');
  const data = tab === 'despesas' ? (planoDespesas ?? []) : (planoReceitas ?? []);
  const categories = [...new Set(data.map((p: any) => p?.codigoCategoria ?? ''))].sort();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
          <BookOpen className="w-6 h-6 text-primary" /> Plano de Contas
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Catálogo de classificações e planos de contas</p>
      </div>
      <div className="flex gap-2">
        <button onClick={() => setTab('despesas')} className={`px-4 py-2 rounded-lg text-sm font-medium transition ${tab === 'despesas' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>Despesas ({(planoDespesas ?? []).length})</button>
        <button onClick={() => setTab('receitas')} className={`px-4 py-2 rounded-lg text-sm font-medium transition ${tab === 'receitas' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>Receitas ({(planoReceitas ?? []).length})</button>
      </div>
      <div className="space-y-4">
        {categories.map(cat => {
          const items = data.filter((p: any) => p?.codigoCategoria === cat);
          const catName = items.find((p: any) => p?.categoria)?.categoria || cat;
          return (
            <div key={cat} className="bg-card rounded-xl border shadow-sm overflow-hidden">
              <div className="bg-muted/50 px-4 py-2.5 border-b">
                <h3 className="text-sm font-semibold">{cat} — {catName}</h3>
              </div>
              <div className="divide-y divide-border/50">
                {items.map((p: any, i: number) => (
                  <div key={i} className="px-4 py-2 flex items-center gap-3 hover:bg-muted/30">
                    <span className="text-xs font-mono text-muted-foreground w-12">{p?.codigo}</span>
                    <span className="text-sm">{p?.nome ?? '-'}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {data.length === 0 && <p className="text-center text-muted-foreground py-8">Nenhum plano de contas cadastrado. Carregue os dados de demonstração.</p>}
      </div>
    </div>
  );
}
