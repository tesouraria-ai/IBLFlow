'use client';
// Gráficos da Visão Geral (recharts). A tela carrega este módulo sob demanda: a biblioteca não entra no carregamento inicial.
// Mesmos dados e mesma aparência de antes; só mudou de arquivo.
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency } from '@/lib/utils';

export function valorCompacto(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 });
}

function Vazio() {
  return <div className="h-[300px] flex items-center justify-center text-sm text-muted-foreground">Sem lançamentos nesta competência</div>;
}

export function GraficoReceitasDespesas({ dados }: { dados: { nome: string; total: number; cor: string }[] }) {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={dados} margin={{ top: 16, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
        <XAxis dataKey="nome" tickLine={false} axisLine={false} fontSize={12} />
        <YAxis tickFormatter={valorCompacto} tickLine={false} axisLine={false} fontSize={11} width={72} />
        <Tooltip formatter={(v) => formatCurrency(Number(v))} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
        <Bar dataKey="total" name="Total" radius={[4, 4, 0, 0]} maxBarSize={80}>
          {dados.map(d => <Cell key={d.nome} fill={d.cor} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function BarrasHorizontais({ dados, cor }: { dados: { nome: string; total: number }[]; cor: string }) {
  if (dados.length === 0) return <Vazio />;
  const altura = Math.max(300, dados.length * 32 + 24);
  return (
    <div className="max-h-[420px] overflow-y-auto" data-barras={dados.map(d => d.nome).join('|')}>
      <ResponsiveContainer width="100%" height={altura}>
        <BarChart data={dados} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e5e7eb" />
          <XAxis type="number" tickFormatter={valorCompacto} tickLine={false} axisLine={false} fontSize={11} />
          <YAxis type="category" dataKey="nome" width={150} tickLine={false} axisLine={false} fontSize={11}
            tickFormatter={(v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v)} />
          <Tooltip formatter={(v) => formatCurrency(Number(v))} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
          <Bar dataKey="total" name="Total" fill={cor} radius={[0, 4, 4, 0]} barSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
