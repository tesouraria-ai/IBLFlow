'use client';
import { SelectBusca } from '@/components/select-busca';
import { exibirCompetencia, normalizarCompetencia, opcoesCompetencia } from '@/lib/competencia';

/** Competência do lançamento: lista dos próximos 2 meses e dos últimos 12 (mostra MM/AAAA, grava AAAA-MM).
 *  `manual` indica que o usuário escolheu à mão (o vencimento deixa de preencher); "usar mês do vencimento" volta ao automático. */
export function CampoCompetencia({ value, onChange, vencimento, manual, onUsarVencimento, className = 'field', rotulo = 'Competência', obrigatorio = true }: {
  value: string; onChange: (aaaaMm: string) => void; vencimento?: string; manual?: boolean; onUsarVencimento?: () => void;
  className?: string; rotulo?: string; obrigatorio?: boolean;
}) {
  const atual = normalizarCompetencia(value);
  const doVencimento = normalizarCompetencia(vencimento);
  return (
    <span className="block space-y-1">
      <SelectBusca required={obrigatorio} value={atual} onChange={e => onChange(e.target.value)} className={className} aria-label={rotulo}>
        <option value="">Selecione</option>
        {opcoesCompetencia(atual).map(c => <option key={c} value={c}>{exibirCompetencia(c)}</option>)}
      </SelectBusca>
      {manual && doVencimento && doVencimento !== atual && onUsarVencimento && (
        <button type="button" onClick={onUsarVencimento} className="text-[11px] text-primary hover:underline">Usar mês do vencimento ({exibirCompetencia(doVencimento)})</button>
      )}
    </span>
  );
}
