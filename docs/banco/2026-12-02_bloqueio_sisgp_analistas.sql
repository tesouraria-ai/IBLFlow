-- ============================================================================
-- JÁ APLICADO EM PRODUÇÃO (projeto Supabase do ConciliaFlow).
--   Versão 1: 2026-12-03 (ordenava a configuração por id — substituída, porque ids são UUID).
--   Versão 2 (esta, em vigor): 2026-12-03, ordena a configuração por created_at DESC.
-- Fora das migrações do projeto: foi aplicada por SQL direto, não por migração Drizzle/Lovable.
-- Se uma migração futura da Lovable falhar porque este objeto já existe, falar com o suporte da Lovable.
--
-- O que faz: com catalogos(tipo = 'programacao_sisgp_config') mais recente com
-- bloquearManualAnalistas = true, quem não é administrador NÃO insere em public.movimentos uma linha da
-- Programação SISGP (campo "sisgp" ou lote 'lote-sisgp%'). Só INSERT. Edições continuam liberadas. A planilha
-- genérica não é afetada. Sem usuário na sessão (sincronização automática) e administrador não são afetados.
--
-- Como desfazer:
--   DROP TRIGGER IF EXISTS movimentos_bloqueio_sisgp_manual ON public.movimentos;
--   DROP FUNCTION IF EXISTS public.bloquear_sisgp_manual_analista();
-- Restaurar a versão 1 (se necessário): backup.funcao_bloqueio_sisgp_20261203 guarda a definição anterior.
-- Backups: backup.triggers_movimentos_20261202 (triggers de movimentos antes da mudança),
--          backup.funcao_bloqueio_sisgp_20261202 (vazia: a função não existia antes da versão 1),
--          backup.funcao_bloqueio_sisgp_20261203 (definição da versão 1).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.bloquear_sisgp_manual_analista()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  bloqueado boolean;
BEGIN
  -- Sem usuário na sessão (sincronização automática) ou administrador: não bloqueia.
  IF auth.uid() IS NULL OR public.has_role(auth.uid(), 'admin'::app_role) THEN
    RETURN NEW;
  END IF;

  IF NOT (NEW.dados ? 'sisgp' OR coalesce(NEW.dados->>'lote', '') LIKE 'lote-sisgp%') THEN
    RETURN NEW;
  END IF;

  SELECT coalesce((dados->>'bloquearManualAnalistas')::boolean, false) INTO bloqueado
  FROM public.catalogos
  WHERE tipo = 'programacao_sisgp_config'
  ORDER BY created_at DESC
  LIMIT 1;

  IF coalesce(bloqueado, false) THEN
    RAISE EXCEPTION 'Importação manual do SISGP bloqueada pelo administrador; a programação é sincronizada automaticamente';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.bloquear_sisgp_manual_analista() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS movimentos_bloqueio_sisgp_manual ON public.movimentos;
CREATE TRIGGER movimentos_bloqueio_sisgp_manual
  BEFORE INSERT ON public.movimentos
  FOR EACH ROW EXECUTE FUNCTION public.bloquear_sisgp_manual_analista();
