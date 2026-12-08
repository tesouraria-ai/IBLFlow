'use client';
import type { ReactNode } from 'react';
import { formatCurrency } from '@/lib/utils';

/** Esqueleto de carregamento no lugar de um número (nunca "R$ 0,00" ou "0" enquanto carrega). */
export const Esqueleto = ({ largura = 'w-24' }: { largura?: string }) => (
  <span className={`cf-esqueleto inline-block h-[1em] ${largura} align-middle rounded bg-muted`} aria-label="carregando" data-esqueleto />
);

/** Formatador compartilhado dos números das telas: enquanto carrega, esqueleto; depois de erro, "—"; senão, o valor
 *  (com cross-fade quando o valor muda: a key recria o elemento e a animação .cf-numero roda de novo; em tbody não anima).
 *  Uso: const v = formatoCarga({ carregando, erro }); v(total) / v(qtd, String). */
export function formatoCarga(estado: { carregando?: boolean; erro?: string | null }) {
  return (valor: number, fmt: (n: number) => string = formatCurrency): ReactNode =>
    estado.carregando ? <Esqueleto /> : estado.erro ? <span data-sem-valor title={estado.erro}>—</span> : numero(fmt(valor));
}

/** Número que entra com cross-fade (só apresentação): a key muda com o texto e recria o elemento. */
const numero = (texto: string) => <span key={texto} className="cf-numero">{texto}</span>;
