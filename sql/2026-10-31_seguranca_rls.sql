-- SUBSTITUÍDO por supabase/migrations/20261104090000_seguranca_rls.sql (não aplicar este arquivo; mantido só como histórico).
-- ConciliaFlow · Segurança (RLS) · revisar antes de aplicar.
-- NÃO está em drizzle/migrations: rode manualmente no editor SQL do Supabase/Lovable.
-- Pode ser executado mais de uma vez.
--
-- Regra nova:
--   * ler e lançar (movimentos, atividades): usuário com papel em user_roles (admin ou user);
--   * contas bancárias: leitura para quem tem papel; cadastrar, editar e excluir só admin;
--   * catálogos: leitura para quem tem papel; escrita só admin (já era assim);
--   * excluir movimentos/atividades: só admin.
-- Um usuário autenticado SEM linha em user_roles deixa de ver ou gravar qualquer dado.

BEGIN;

CREATE OR REPLACE FUNCTION public.tem_acesso(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role IN ('admin', 'user'))
$$;

-- catalogos -------------------------------------------------------------------
DROP POLICY IF EXISTS "Logados leem catálogos" ON public.catalogos;
DROP POLICY IF EXISTS "Com papel leem catálogos" ON public.catalogos;
CREATE POLICY "Com papel leem catálogos" ON public.catalogos FOR SELECT TO authenticated
  USING (public.tem_acesso(auth.uid()));

-- bancos ----------------------------------------------------------------------
DROP POLICY IF EXISTS "Logados leem bancos" ON public.bancos;
DROP POLICY IF EXISTS "Logados editam bancos" ON public.bancos;
DROP POLICY IF EXISTS "Com papel leem bancos" ON public.bancos;
DROP POLICY IF EXISTS "Admin altera bancos" ON public.bancos;
CREATE POLICY "Com papel leem bancos" ON public.bancos FOR SELECT TO authenticated
  USING (public.tem_acesso(auth.uid()));
CREATE POLICY "Admin altera bancos" ON public.bancos FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
-- "Admin insere bancos" e "Admin apaga bancos" já existem e continuam.

-- movimentos ------------------------------------------------------------------
DROP POLICY IF EXISTS "Logados leem movimentos" ON public.movimentos;
DROP POLICY IF EXISTS "Logados inserem movimentos" ON public.movimentos;
DROP POLICY IF EXISTS "Logados editam movimentos" ON public.movimentos;
DROP POLICY IF EXISTS "Com papel leem movimentos" ON public.movimentos;
DROP POLICY IF EXISTS "Com papel inserem movimentos" ON public.movimentos;
DROP POLICY IF EXISTS "Com papel editam movimentos" ON public.movimentos;
CREATE POLICY "Com papel leem movimentos" ON public.movimentos FOR SELECT TO authenticated
  USING (public.tem_acesso(auth.uid()));
CREATE POLICY "Com papel inserem movimentos" ON public.movimentos FOR INSERT TO authenticated
  WITH CHECK (public.tem_acesso(auth.uid()));
CREATE POLICY "Com papel editam movimentos" ON public.movimentos FOR UPDATE TO authenticated
  USING (public.tem_acesso(auth.uid())) WITH CHECK (public.tem_acesso(auth.uid()));
-- "Admin apaga movimentos" já existe e continua.

-- atividades ------------------------------------------------------------------
DROP POLICY IF EXISTS "Logados leem atividades" ON public.atividades;
DROP POLICY IF EXISTS "Logados inserem atividades" ON public.atividades;
DROP POLICY IF EXISTS "Com papel leem atividades" ON public.atividades;
DROP POLICY IF EXISTS "Com papel inserem atividades" ON public.atividades;
CREATE POLICY "Com papel leem atividades" ON public.atividades FOR SELECT TO authenticated
  USING (public.tem_acesso(auth.uid()));
CREATE POLICY "Com papel inserem atividades" ON public.atividades FOR INSERT TO authenticated
  WITH CHECK (public.tem_acesso(auth.uid()));
-- "Admin apaga atividades" já existe e continua.

-- Conferência: não deve sobrar nenhuma política com "true" para authenticated.
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND ('true' IN (qual, with_check))
ORDER BY tablename, policyname;

COMMIT;  -- ou ROLLBACK; se a conferência mostrar algo inesperado
