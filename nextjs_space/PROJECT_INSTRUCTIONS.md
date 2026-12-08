## ConciliaFlow — Decisões e Padrões

### Identidade
- **Nome**: ConciliaFlow — sistema de conciliação bancária e gestão financeira
- **Paleta**: verde escuro (#1B5E20 / hsl 130 50% 20%) para navegação, verde médio para entradas, vermelho-terracota para saídas/vencidos, azul para futuro/info, amarelo para pendências, fundo claro
- **Idioma**: todo o texto em português do Brasil, valores R$ formato brasileiro, datas DD/MM/AAAA

### Arquitetura
- **100% client-side** — sem Prisma, sem banco interno, sem autenticação
- Dados armazenados em localStorage como fallback; seed vem de `/public/seed/*.json`
- Estado global via Zustand (`lib/store.ts`)
- Navegação SPA via componente `AppShell` com sidebar e páginas internas

### Dados reais
- Seed extraído de 3 arquivos XLSB fornecidos pelo usuário (CONCILIAÇÃO - 2026, CONCILIAÇÃO PROGRAMAÇÃO - 2026, CONCILIAÇÃO ML - 2026)
- Catálogos: PC_Rec, PC_Des, PC_Banco, PC_CC, PC_Cli — extraídos e salvos como JSON
- Movimentos: filtrados para Set-Out 2026 (~3000 registros), deduplicados pela chave composta
- Empresas: LA TELECOM, ML NET, OLIVEIRA ABREU, RA TELECOM, IBL, NET PARA, ER DE ABREU

### Classificador
- Motor de classificação portado de `conciliador_extratos_Final.py` → `lib/classificador.ts`
- Regras: map_filiais (detecção por sufixo da conta), tarifas CIELO/TED/IOF, PIX QR CODE, PIX REM/recebido, intercompany, depósitos, cartão, retorno

### Módulos implementados
1. Visão Geral (dashboard com cards vencidos/vencendo/futuro/conciliação, entradas×saídas, saldo das contas, categorias de despesas, atividade recente)
2. Contas a Pagar (indicadores, filtros, tabela com status)
3. Receitas (análogo)
4. Importar Extratos (4 etapas: upload → conferir → classificar → validação; CSV; nunca publica automaticamente)
5. Conciliação (split view banco × interno, aprovar/rejeitar/conciliar 1:1)
6. Calendário de Conciliação (grade mensal seg-dom, cores por status, painel lateral do dia, resumo por conta, último dia consecutivo conciliado)
7. Contas Bancárias (cards + saldos por filial)
8. Plano de Contas (abas despesas/receitas, agrupadas por categoria)
9. Relatórios (resumo + exportação CSV)
10. Configurações (carregar demo, limpar dados, info Google Sheets futuro)

### Decisões do usuário
- Sem login/senha interno (sem `initialize_auth`)
- Google Sheets como BD futuro — viewer connector first-party (não implementado ainda, placeholder nas Configurações)
- Dados reais dos XLSB como base, nunca inventar números
- Módulo importação aceita CSV (XLSB/XLSX planejado para próxima iteração com SheetJS)
