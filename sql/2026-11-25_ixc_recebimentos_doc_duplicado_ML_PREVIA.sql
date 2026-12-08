-- ConciliaFlow · Recebimentos IXC (ML): "doc.: N" repetido na descrição · PRÉVIA — NÃO APLICADA
-- Antes: "Rec. NOME doc.: 4148577 doc.: 4148577 - Dinheiro (CAIXA GERAL CPN)"
-- Depois: "Rec. NOME doc.: 4148577 - Dinheiro (CAIXA GERAL CPN)"
-- Só o campo item dos recebimentos da ML (ixc.acesso = 'mlnet', ixc.recurso = 'fn_areceber_baixas') em que o documento
-- aparece duas vezes em seguida. Atualiza updated_at (a versão usada nas gravações com checagem de versão).
-- Ordem: 1) backup (falha se a tabela já existir); 2) confere 277 linhas; 3) atualiza na mesma transação.

-- 1) BACKUP (schema backup). Falha se a tabela já existir: não sobrescreve um backup anterior.
create schema if not exists backup;
create table backup.movimentos_recebimentos_doc_20261125 as
select m.*
from public.movimentos m
where m.dados->'ixc'->>'acesso' = 'mlnet'
  and m.dados->'ixc'->>'recurso' = 'fn_areceber_baixas'
  and m.dados->>'item' ~ 'doc\.: *([0-9]+) doc\.: *\1';

begin;

-- 2) Confere a quantidade do backup (esperado: 277). Qualquer outro número cancela tudo.
do $$
declare n integer;
begin
  select count(*) into n from backup.movimentos_recebimentos_doc_20261125;
  if n <> 277 then
    raise exception 'Backup com % linhas (esperado 277): nada foi alterado', n;
  end if;
end $$;

-- 3) Atualiza: mantém o primeiro "doc.: N" e tira o repetido.
update public.movimentos m
set dados = jsonb_set(m.dados, '{item}', to_jsonb(regexp_replace(m.dados->>'item', '(doc\.: *[0-9]+) doc\.: *\1', '\1'))),
    updated_at = now()
where m.dados->'ixc'->>'acesso' = 'mlnet'
  and m.dados->'ixc'->>'recurso' = 'fn_areceber_baixas'
  and m.dados->>'item' ~ 'doc\.: *([0-9]+) doc\.: *\1';

-- Conferência: deve mostrar 277 linhas atualizadas e 0 com o padrão repetido.
select count(*) as atualizadas from public.movimentos m
where m.dados->'ixc'->>'acesso' = 'mlnet' and m.dados->'ixc'->>'recurso' = 'fn_areceber_baixas'
  and m.id in (select b.id from backup.movimentos_recebimentos_doc_20261125 b);
select count(*) as ainda_repetidas from public.movimentos m
where m.dados->'ixc'->>'acesso' = 'mlnet' and m.dados->'ixc'->>'recurso' = 'fn_areceber_baixas'
  and m.dados->>'item' ~ 'doc\.: *([0-9]+) doc\.: *\1';

-- Se a conferência estiver certa: commit;  Se não: rollback; (o backup continua no schema backup).
commit;
