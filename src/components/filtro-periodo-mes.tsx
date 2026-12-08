'use client';
import { ehMesInteiro, limitarAoMes, periodoDoAtalho, periodoDoMes, type AtalhoPeriodo, type PeriodoMes } from '@/lib/periodo-mes';

const hojeLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ATALHOS: [AtalhoPeriodo, string][] = [['hoje', 'Hoje'], ['ontem', 'Ontem'], ['semana', 'Esta semana']];

/** "De" e "Até" presos ao mês do topo, com "Mês inteiro" e os atalhos Hoje, Ontem e Esta semana. */
export function FiltroPeriodoMes({ mes, periodo, onChange, hoje = hojeLocal() }: { mes: string; periodo: PeriodoMes; onChange: (p: PeriodoMes) => void; hoje?: string }) {
  const lim = periodoDoMes(mes);
  const inteiro = ehMesInteiro(periodo, mes);
  const botao = 'text-xs px-2.5 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent';
  return (
    <div className="flex items-end gap-2 flex-wrap" data-filtro-periodo>
      <label className="text-sm space-y-1"><span>De</span>
        <input type="date" aria-label="Data inicial do período" min={lim.de} max={lim.ate} value={periodo.de}
          onChange={e => onChange(limitarAoMes({ de: e.target.value, ate: periodo.ate }, mes))} className="field" />
      </label>
      <label className="text-sm space-y-1"><span>Até</span>
        <input type="date" aria-label="Data final do período" min={lim.de} max={lim.ate} value={periodo.ate}
          onChange={e => onChange(limitarAoMes({ de: periodo.de, ate: e.target.value }, mes))} className="field" />
      </label>
      <div className="flex gap-1.5 flex-wrap pb-0.5">
        {ATALHOS.map(([atalho, rotulo]) => {
          const p = periodoDoAtalho(atalho, mes, hoje);
          const ativo = !!p && !inteiro && p.de === periodo.de && p.ate === periodo.ate;
          return <button key={atalho} type="button" disabled={!p} onClick={() => p && onChange(p)} aria-pressed={ativo}
            title={p ? undefined : 'Fora do mês selecionado'} className={`${botao} ${ativo ? 'border-primary text-primary' : ''}`}>{rotulo}</button>;
        })}
        <button type="button" disabled={inteiro} onClick={() => onChange(lim)} className={botao}>Mês inteiro</button>
      </div>
    </div>
  );
}
