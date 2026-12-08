'use client';
import { forwardRef, useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { formatarDigitado, normalizarColado, textoDoValor, valorDoTexto } from '@/lib/valor-reais';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'type' | 'inputMode'> & {
  /** Texto do campo (o que onChange devolveu) ou o número gravado. */
  value?: string | number | null;
  /** Texto formatado ("61.645,19") e o número correspondente (null se vazio ou incompleto). */
  onChange?: (texto: string, numero: number | null) => void;
  /** Só onde o campo já aceitava valor negativo (ajustes e saldos). */
  negativo?: boolean;
};

/**
 * Campo único de valor em reais: aceita só dígitos e uma vírgula decimal (e "-" quando `negativo`), ignora letras e
 * símbolos ao digitar e ao colar, formata em pt-BR enquanto digita (no máximo 2 casas) e abre o teclado numérico.
 */
export const CampoReais = forwardRef<HTMLInputElement, Props>(function CampoReais({ value, onChange, negativo = false, onPaste, onBlur, ...resto }, ref) {
  const [texto, setTexto] = useState(() => textoDoValor(value, { negativo }));
  const ultimo = useRef(texto);
  // Valor trocado de fora (registro aberto, "Confirmar saldo", campo limpo depois de salvar): mostra o novo valor.
  // O eco do próprio onChange (o mesmo texto, ou o mesmo número) não mexe no que está sendo digitado ("12," continua "12,").
  useEffect(() => {
    if (value === ultimo.current) return;
    const vazio = value === null || value === undefined || value === '';
    const externo = vazio ? null : valorDoTexto(value);
    const atual = valorDoTexto(ultimo.current);
    if (externo === atual) return;
    if (atual === null && (externo === null || externo === 0)) return; // texto vazio/incompleto ("-", ",") e o pai guardou '' ou 0
    const novo = textoDoValor(value, { negativo });
    ultimo.current = novo; setTexto(novo);
  }, [value, negativo]);
  const mudar = (novo: string) => {
    setTexto(novo);
    if (novo === ultimo.current) return;
    ultimo.current = novo;
    onChange?.(novo, valorDoTexto(novo));
  };
  return (
    <input
      {...resto}
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={texto}
      onChange={e => {
        const novo = e.target.value;
        // Uma tecla (um caractere a mais) ou apagar: digitação. Troca do conteúdo de uma vez (autopreenchimento, arrastar):
        // lido como texto colado, para "1234.56" continuar 1.234,56.
        const umaTecla = novo.length < texto.length || (novo.length === texto.length + 1 && [...novo].some((_, i) => novo.slice(0, i) + novo.slice(i + 1) === texto));
        mudar(umaTecla
          ? formatarDigitado(novo, { negativo, pontoFinalEhVirgula: novo.length > texto.length })
          : formatarDigitado(normalizarColado(novo), { negativo }));
      }}
      onPaste={e => {
        onPaste?.(e);
        if (e.defaultPrevented) return;
        const colado = e.clipboardData.getData('text');
        e.preventDefault();
        const el = e.currentTarget;
        const ini = el.selectionStart ?? texto.length; const fim = el.selectionEnd ?? texto.length;
        const antes = texto.slice(0, ini).replace(/\./g, ''); const depois = texto.slice(fim).replace(/\./g, '');
        const limpo = normalizarColado(colado);
        // Colar com sinal no começo do campo mantém o sinal (só se o campo aceitar negativo).
        const sinal = limpo.startsWith('-') && !antes ? '-' : '';
        mudar(formatarDigitado(`${sinal}${antes}${limpo.replace(/^-/, '')}${depois}`, { negativo }));
      }}
      onBlur={onBlur}
    />
  );
});
