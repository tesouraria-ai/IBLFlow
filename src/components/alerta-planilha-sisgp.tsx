'use client';
// Banner "A planilha do SISGP não foi atualizada desde …" (Configurações, Importação, Calendário e Conciliação). Lê o
// alerta no servidor ao abrir a tela e a cada 10 minutos; sem alerta, ou se a leitura falhar, não mostra nada.
// A função de servidor é carregada sob demanda (como em desfazer-conciliacao): o banner nunca impede a tela de abrir.
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { AlertaPlanilhaSisgp as Alerta } from '@/lib/planilha-sisgp-parada';

export const INTERVALO_ALERTA_PLANILHA_MS = 10 * 60_000;

export function AlertaPlanilhaSisgp() {
  const [alerta, setAlerta] = useState<Alerta | null>(null);
  useEffect(() => {
    let ativo = true;
    const buscar = () => {
      import('@/lib/alerta-planilha-sisgp.functions')
        .then(({ lerAlertaPlanilhaSisgp }) => lerAlertaPlanilhaSisgp() as Promise<Alerta>)
        .then(r => { if (ativo) setAlerta(r ?? null); })
        .catch(() => { /* sem alerta: a leitura falhou, a tela segue normal */ });
    };
    buscar();
    const t = setInterval(buscar, INTERVALO_ALERTA_PLANILHA_MS);
    return () => { ativo = false; clearInterval(t); };
  }, []);

  if (!alerta?.mostrar || !alerta.texto) return null;
  return (
    <div role="alert" data-alerta-planilha-sisgp className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
      <span>{alerta.texto}</span>
    </div>
  );
}
