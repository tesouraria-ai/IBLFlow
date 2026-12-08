'use client';
import { CheckCircle, WifiOff } from 'lucide-react';
import { useConexao } from '@/lib/conexao';

/** Faixa fixa no topo: sem conexão (âmbar, como os outros avisos do app) e "Conexão restabelecida" por alguns segundos.
 *  Usa o mesmo estado do indicador da barra superior. Não bloqueia a tela nem apaga dados em memória. */
export function AvisoConexao() {
  const { estado, voltou } = useConexao();
  if (estado === 'conectado' && !voltou) return null;
  return (
    <div className="fixed top-0 inset-x-0 z-[60] flex justify-center pointer-events-none px-4 pt-2" data-aviso-conexao={estado === 'conectado' ? 'voltou' : estado}>
      {estado === 'conectado'
        ? <div role="status" className="pointer-events-auto rounded-lg border border-green-300 bg-green-50 dark:bg-green-500/10 px-4 py-2 text-xs text-green-900 dark:text-green-200 shadow-sm flex items-center gap-2"><CheckCircle className="w-4 h-4" /> Conexão restabelecida</div>
        : <div role="alert" className="pointer-events-auto rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-500/10 px-4 py-2 text-xs text-amber-900 dark:text-amber-200 shadow-sm flex items-center gap-2"><WifiOff className="w-4 h-4" /> Sem conexão: os dados podem estar desatualizados.{estado === 'reconectando' ? ' Reconectando…' : ''}</div>}
    </div>
  );
}
