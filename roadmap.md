# Correções para teste no preview
- [ ] Painel: medição direta por competência/pagamento bloqueada em produção por 42501 no papel de leitura. Configurações lidas: authenticator 8 s, service_role sem rolconfig, sessão de diagnóstico 2 min; função sem timeout próprio. Estatísticas agregadas: 523 execuções, média 4,966 s, mín. 0,201 s, máx. 7,986 s (não distinguem mês/critério). Índices de competência/pagamento e campos ausentes já existem; não há evidência para propor migração. Nenhum SQL/configuração alterado.
- [x] Painel: cache de 3 minutos por mês e instância, single-flight, anterior com menos de 30 minutos em falhas, cargas sequenciais e uma retentativa após 1 s no 57014; critérios mantidos.
- [x] Painel: cache, concorrência, falhas, retentativa e campos testados; sete URLs simultâneas no preview retornaram 200 e mesmo calculado_em; consulta seguinte com cache:true em 3 ms. Nenhuma publicação.
- [x] Importação de Contas a Pagar usa o nome exato da empresa cadastrada (RA → RA TELECOM), inclusive na revisão; 87 testes passaram e revisão conferida com sessão, sem gravar dados reais ou publicar. Lançamentos anteriores não foram alterados.
- [x] Administrador pode corrigir empresa de despesas e receitas na edição, preservando o lançamento e filial; proteção de gravação e testes adicionados. Conferido com sessão, sem mover dados reais nem publicar.
- [x] Reconhecer TAR COMANDADA COBRANCA de saída como tarifa e ampliar rolagem das tabelas de extratos; 21 testes passaram e fluxo conferido com sessão no preview, sem gravar nem publicar.
- [x] Pagamento em lote: conta única, total, seleção entre páginas, envio à aprovação.
- [x] Retorno a pendente exclusivo do analista, bloqueios e histórico.
- [x] Filtros de status/situação e filial autorizada em Contas a Pagar.
- [x] Datas apenas no período Personalizado.
- [x] Receitas: filtros de filial/conta e ordenação de todas as colunas de dados nas duas telas.
- [x] Edição de lançamentos em diálogo.
- [x] Calendário: aviso de pendência conforme acesso às empresas.
- [x] Aprovação: excluir dos pendentes conciliadas sem aprovação.
- [x] Extratos: repasses conforme sinal e mensagens de duplicidade/documento.
- [x] Testes de regras e acesso ao preview; Apuração sem alterações em sua carga.
- [ ] Verificação com usuário autenticado e desempenho da Apuração no publicado: bloqueada por ausência de sessão; tentativa de acesso à conta solicitante não encontrou usuário correspondente. Entrar no preview para permitir validação; não publicar para testar.
- [x] Primeiro acesso: migração atômica promover_primeiro_admin aplicada, executável somente pelo service_role.
- [x] Primeiro acesso: servidor sem autenticação prévia e formulário condicional em /auth, sem alterar o login existente.
- [x] Primeiro acesso: 5 testes novos e 14 testes de login passaram; npx vitest run executado sem criar administrador real.
- [ ] Suíte geral fora do primeiro acesso: 5 arquivos ainda falham por migrações ausentes no remix e pelo teste IXC que pressupõe secrets ausentes.
- [ ] Segredos: nove atualizações aguardam os novos valores do usuário; nenhum valor foi alterado.

Fora do escopo: L797 e regra de competência “antes de dezembro”. Não publicar nem executar operações Git.