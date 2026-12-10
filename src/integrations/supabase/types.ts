export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      aprovacoes_pagamento: {
        Row: {
          criado_em: string
          fotografia: NonNullable<Json>
          id: number
          motivo: string | null
          movimento_id: string
          status: string
          usuario_id: string
          usuario_nome: string | null
        }
        ComputedFields: never
        Insert: {
          criado_em?: string
          fotografia?: NonNullable<Json>
          id?: never
          motivo?: string | null
          movimento_id: string
          status: string
          usuario_id?: string
          usuario_nome?: string | null
        }
        Update: {
          criado_em?: string
          fotografia?: NonNullable<Json>
          id?: never
          motivo?: string | null
          movimento_id?: string
          status?: string
          usuario_id?: string
          usuario_nome?: string | null
        }
        Relationships: []
      }
      apuracao_saldos_contas: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          competencia: string
          conta: string
          diferenca: number | null
          empresa: string
          id: number
          observacao: string
          saldo_calculado: number
          saldo_informado: number | null
          saldo_inicial: number | null
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          competencia: string
          conta: string
          diferenca?: number | null
          empresa: string
          id?: never
          observacao?: string
          saldo_calculado: number
          saldo_informado?: number | null
          saldo_inicial?: number | null
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          competencia?: string
          conta?: string
          diferenca?: number | null
          empresa?: string
          id?: never
          observacao?: string
          saldo_calculado?: number
          saldo_informado?: number | null
          saldo_inicial?: number | null
        }
        Relationships: []
      }
      apuracao_saldos_fechamentos: {
        Row: {
          competencia: string
          empresa: string
          fechado_em: string
          fechado_por: string | null
          id: number
          linhas: NonNullable<Json>
          total: number
          total_entradas: number
          total_saidas: number
        }
        ComputedFields: never
        Insert: {
          competencia: string
          empresa: string
          fechado_em?: string
          fechado_por?: string | null
          id?: never
          linhas?: NonNullable<Json>
          total?: number
          total_entradas?: number
          total_saidas?: number
        }
        Update: {
          competencia?: string
          empresa?: string
          fechado_em?: string
          fechado_por?: string | null
          id?: never
          linhas?: NonNullable<Json>
          total?: number
          total_entradas?: number
          total_saidas?: number
        }
        Relationships: []
      }
      apuracao_saldos_manuais: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          chave: string
          competencia: string
          descricao: string
          empresa: string
          id: number
          tipo: string
          valor: number
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          chave: string
          competencia: string
          descricao?: string
          empresa: string
          id?: never
          tipo: string
          valor?: number
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          chave?: string
          competencia?: string
          descricao?: string
          empresa?: string
          id?: never
          tipo?: string
          valor?: number
        }
        Relationships: []
      }
      atividades: {
        Row: {
          created_at: string
          created_by: string | null
          dados: NonNullable<Json>
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          dados: NonNullable<Json>
          id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          dados?: NonNullable<Json>
          id?: string
        }
        Relationships: []
      }
      atividades_perfis: {
        Row: {
          ativo: boolean
          atualizado_em: string
          perfil: string
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          atualizado_em?: string
          perfil: string
        }
        Update: {
          ativo?: boolean
          atualizado_em?: string
          perfil?: string
        }
        Relationships: []
      }
      auditoria: {
        Row: {
          acao: string
          antes: Json | null
          criado_em: string
          depois: Json | null
          id: number
          registro_id: string
          tabela: string
          usuario_id: string | null
        }
        ComputedFields: never
        Insert: {
          acao: string
          antes?: Json | null
          criado_em?: string
          depois?: Json | null
          id?: never
          registro_id: string
          tabela: string
          usuario_id?: string | null
        }
        Update: {
          acao?: string
          antes?: Json | null
          criado_em?: string
          depois?: Json | null
          id?: never
          registro_id?: string
          tabela?: string
          usuario_id?: string | null
        }
        Relationships: []
      }
      bancos: {
        Row: {
          dados: NonNullable<Json>
          id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          dados: NonNullable<Json>
          id: number
          updated_at?: string
        }
        Update: {
          dados?: NonNullable<Json>
          id?: number
          updated_at?: string
        }
        Relationships: []
      }
      catalogos: {
        Row: {
          created_at: string
          dados: NonNullable<Json>
          id: string
          posicao: number
          tipo: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dados: NonNullable<Json>
          id?: string
          posicao?: number
          tipo: string
        }
        Update: {
          created_at?: string
          dados?: NonNullable<Json>
          id?: string
          posicao?: number
          tipo?: string
        }
        Relationships: []
      }
      configuracao_menu: {
        Row: {
          atualizado_em: string
          atualizado_por: string | null
          grupos: NonNullable<Json>
          id: string
          ordem: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          atualizado_em?: string
          atualizado_por?: string | null
          grupos?: NonNullable<Json>
          id: string
          ordem?: NonNullable<Json>
        }
        Update: {
          atualizado_em?: string
          atualizado_por?: string | null
          grupos?: NonNullable<Json>
          id?: string
          ordem?: NonNullable<Json>
        }
        Relationships: []
      }
      demandas: {
        Row: {
          ancora_dia: number | null
          atualizado_em: string
          avisar_dias_antes: number
          criado_em: string
          criado_por: string | null
          descricao: string | null
          empresa: string | null
          id: string
          origem_id: string | null
          prazo: string
          prioridade: string
          recorrencia: string
          tipo: string
          titulo: string
        }
        ComputedFields: never
        Insert: {
          ancora_dia?: number | null
          atualizado_em?: string
          avisar_dias_antes?: number
          criado_em?: string
          criado_por?: string | null
          descricao?: string | null
          empresa?: string | null
          id?: string
          origem_id?: string | null
          prazo: string
          prioridade?: string
          recorrencia?: string
          tipo?: string
          titulo: string
        }
        Update: {
          ancora_dia?: number | null
          atualizado_em?: string
          avisar_dias_antes?: number
          criado_em?: string
          criado_por?: string | null
          descricao?: string | null
          empresa?: string | null
          id?: string
          origem_id?: string | null
          prazo?: string
          prioridade?: string
          recorrencia?: string
          tipo?: string
          titulo?: string
        }
        Relationships: [
          {
            foreignKeyName: "demandas_origem_id_fkey"
            columns: ["origem_id"]
            isOneToOne: false
            referencedRelation: "demandas"
            referencedColumns: ["id"]
          },
        ]
      }
      demandas_atribuicoes: {
        Row: {
          concluida: boolean
          concluida_em: string | null
          concluida_por: string | null
          criado_em: string
          demanda_id: string
          id: string
          usuario_id: string | null
        }
        ComputedFields: never
        Insert: {
          concluida?: boolean
          concluida_em?: string | null
          concluida_por?: string | null
          criado_em?: string
          demanda_id: string
          id?: string
          usuario_id?: string | null
        }
        Update: {
          concluida?: boolean
          concluida_em?: string | null
          concluida_por?: string | null
          criado_em?: string
          demanda_id?: string
          id?: string
          usuario_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demandas_atribuicoes_demanda_id_fkey"
            columns: ["demanda_id"]
            isOneToOne: false
            referencedRelation: "demandas"
            referencedColumns: ["id"]
          },
        ]
      }
      fechamento_resumo_linhas: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          chave_origem: string | null
          competencia: string
          descricao: string
          id: number
          lado: string
          ordem: number
          origem: string
          valor: number
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          chave_origem?: string | null
          competencia: string
          descricao: string
          id?: never
          lado: string
          ordem?: number
          origem?: string
          valor: number
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          chave_origem?: string | null
          competencia?: string
          descricao?: string
          id?: never
          lado?: string
          ordem?: number
          origem?: string
          valor?: number
        }
        Relationships: []
      }
      feriados: {
        Row: {
          data: string
          nome: string
          tipo: string
        }
        ComputedFields: never
        Insert: {
          data: string
          nome: string
          tipo: string
        }
        Update: {
          data?: string
          nome?: string
          tipo?: string
        }
        Relationships: []
      }
      fichas_ajustes_mes: {
        Row: {
          ajuste: number
          alterado_em: string
          alterado_por: string | null
          competencia: string
          ficha_id: number
        }
        ComputedFields: never
        Insert: {
          ajuste?: number
          alterado_em?: string
          alterado_por?: string | null
          competencia: string
          ficha_id: number
        }
        Update: {
          ajuste?: number
          alterado_em?: string
          alterado_por?: string | null
          competencia?: string
          ficha_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "fichas_ajustes_mes_ficha_id_fkey"
            columns: ["ficha_id"]
            isOneToOne: false
            referencedRelation: "fichas_socios"
            referencedColumns: ["id"]
          },
        ]
      }
      fichas_fechamentos: {
        Row: {
          ajuste: number
          competencia: string
          creditos: number
          disponivel: number
          fechado_em: string
          fechado_por: string | null
          id: number
          retirado: number
          saldo_inicial: number
          saldo_mes: number
          situacao: string | null
          socio_id: number
        }
        ComputedFields: never
        Insert: {
          ajuste?: number
          competencia: string
          creditos?: number
          disponivel?: number
          fechado_em?: string
          fechado_por?: string | null
          id?: never
          retirado?: number
          saldo_inicial?: number
          saldo_mes?: number
          situacao?: string | null
          socio_id: number
        }
        Update: {
          ajuste?: number
          competencia?: string
          creditos?: number
          disponivel?: number
          fechado_em?: string
          fechado_por?: string | null
          id?: never
          retirado?: number
          saldo_inicial?: number
          saldo_mes?: number
          situacao?: string | null
          socio_id?: number
        }
        Relationships: []
      }
      fichas_lancamentos: {
        Row: {
          competencia: string
          criado_em: string
          criado_por: string | null
          data: string
          descricao: string | null
          ficha_destino_id: number
          ficha_origem_id: number | null
          id: number
          tipo: string
          valor: number
        }
        ComputedFields: never
        Insert: {
          competencia: string
          criado_em?: string
          criado_por?: string | null
          data: string
          descricao?: string | null
          ficha_destino_id: number
          ficha_origem_id?: number | null
          id?: never
          tipo: string
          valor: number
        }
        Update: {
          competencia?: string
          criado_em?: string
          criado_por?: string | null
          data?: string
          descricao?: string | null
          ficha_destino_id?: number
          ficha_origem_id?: number | null
          id?: never
          tipo?: string
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "fichas_lancamentos_ficha_destino_id_fkey"
            columns: ["ficha_destino_id"]
            isOneToOne: false
            referencedRelation: "fichas_socios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fichas_lancamentos_ficha_origem_id_fkey"
            columns: ["ficha_origem_id"]
            isOneToOne: false
            referencedRelation: "fichas_socios"
            referencedColumns: ["id"]
          },
        ]
      }
      fichas_saldo_inicial: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          competencia: string
          id: number
          socio_id: number
          valor: number
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          competencia: string
          id?: never
          socio_id: number
          valor: number
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          competencia?: string
          id?: never
          socio_id?: number
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "fichas_saldo_inicial_socio_id_fkey"
            columns: ["socio_id"]
            isOneToOne: false
            referencedRelation: "fichas_socios"
            referencedColumns: ["id"]
          },
        ]
      }
      fichas_socios: {
        Row: {
          ativa: boolean
          criado_em: string
          id: number
          nome: string
          saldo_inicial: number
        }
        ComputedFields: never
        Insert: {
          ativa?: boolean
          criado_em?: string
          id: number
          nome: string
          saldo_inicial?: number
        }
        Update: {
          ativa?: boolean
          criado_em?: string
          id?: number
          nome?: string
          saldo_inicial?: number
        }
        Relationships: []
      }
      grupos_acesso: {
        Row: {
          ativo: boolean
          criado_em: string
          empresas: string[]
          id: number
          nome: string
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          criado_em?: string
          empresas?: string[]
          id?: never
          nome: string
        }
        Update: {
          ativo?: boolean
          criado_em?: string
          empresas?: string[]
          id?: never
          nome?: string
        }
        Relationships: []
      }
      meses_fechados: {
        Row: {
          competencia: string
          fechado_em: string
          fechado_por: string | null
        }
        ComputedFields: never
        Insert: {
          competencia: string
          fechado_em?: string
          fechado_por?: string | null
        }
        Update: {
          competencia?: string
          fechado_em?: string
          fechado_por?: string | null
        }
        Relationships: []
      }
      movimentos: {
        Row: {
          created_at: string
          created_by: string | null
          dados: NonNullable<Json>
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          dados: NonNullable<Json>
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          dados?: NonNullable<Json>
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      notificacoes_lidas: {
        Row: {
          aviso: string
          dia: string
          dispensado_em: string
          usuario_id: string
        }
        ComputedFields: never
        Insert: {
          aviso?: string
          dia: string
          dispensado_em?: string
          usuario_id: string
        }
        Update: {
          aviso?: string
          dia?: string
          dispensado_em?: string
          usuario_id?: string
        }
        Relationships: []
      }
      orcamento_mensal: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          competencia: string
          criado_em: string
          empresa: string
          grupo: string | null
          id: number
          linha: string
          tipo: string
          valor: number
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          competencia: string
          criado_em?: string
          empresa?: string
          grupo?: string | null
          id?: never
          linha: string
          tipo?: string
          valor?: number
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          competencia?: string
          criado_em?: string
          empresa?: string
          grupo?: string | null
          id?: never
          linha?: string
          tipo?: string
          valor?: number
        }
        Relationships: []
      }
      receitas_outras_mensal: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          competencia: string
          criado_em: string
          descricao: string
          empresa: string
          id: number
          valor: number
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          competencia: string
          criado_em?: string
          descricao: string
          empresa: string
          id?: never
          valor: number
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          competencia?: string
          criado_em?: string
          descricao?: string
          empresa?: string
          id?: never
          valor?: number
        }
        Relationships: []
      }
      saldos_grupos: {
        Row: {
          banco: string
          conciliado: boolean
          conta_no_saldo: boolean
          data_lancamento: string
          data_pagamento: string
          empresa_nome: string
          filial: string
          pago: boolean
          quantidade: number
          valor: number
          valor_saldo: number
        }
        ComputedFields: never
        Insert: {
          banco: string
          conciliado: boolean
          conta_no_saldo: boolean
          data_lancamento: string
          data_pagamento: string
          empresa_nome: string
          filial: string
          pago: boolean
          quantidade?: number
          valor?: number
          valor_saldo?: number
        }
        Update: {
          banco?: string
          conciliado?: boolean
          conta_no_saldo?: boolean
          data_lancamento?: string
          data_pagamento?: string
          empresa_nome?: string
          filial?: string
          pago?: boolean
          quantidade?: number
          valor?: number
          valor_saldo?: number
        }
        Relationships: []
      }
      tipos_receita: {
        Row: {
          alterado_em: string
          alterado_por: string | null
          criado_em: string
          id: number
          nome: string
          ordem: number
          regra_tipo: string
          regra_valores: string[]
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string
          alterado_por?: string | null
          criado_em?: string
          id?: never
          nome: string
          ordem?: number
          regra_tipo: string
          regra_valores?: string[]
        }
        Update: {
          alterado_em?: string
          alterado_por?: string | null
          criado_em?: string
          id?: never
          nome?: string
          ordem?: number
          regra_tipo?: string
          regra_valores?: string[]
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      usuarios_cargos: {
        Row: {
          alterado_em: string | null
          alterado_por: string | null
          cargo: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          alterado_em?: string | null
          alterado_por?: string | null
          cargo: string
          user_id: string
        }
        Update: {
          alterado_em?: string | null
          alterado_por?: string | null
          cargo?: string
          user_id?: string
        }
        Relationships: []
      }
      usuarios_grupos: {
        Row: {
          concedido_em: string
          concedido_por: string | null
          grupo_id: number
          user_id: string
          valido_ate: string | null
        }
        ComputedFields: never
        Insert: {
          concedido_em?: string
          concedido_por?: string | null
          grupo_id: number
          user_id: string
          valido_ate?: string | null
        }
        Update: {
          concedido_em?: string
          concedido_por?: string | null
          grupo_id?: number
          user_id?: string
          valido_ate?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "usuarios_grupos_grupo_id_fkey"
            columns: ["grupo_id"]
            isOneToOne: false
            referencedRelation: "grupos_acesso"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      acesso_ativo: { Args: { _user_id: string }; Returns: boolean }
      atividades_analista: { Args: { p_uid: string }; Returns: boolean }
      atividades_atribuida: {
        Args: { p_demanda: string; p_uid: string }
        Returns: boolean
      }
      atividades_criar_proxima: { Args: { p_demanda: string }; Returns: string }
      atividades_gerar_feriados: { Args: { p_ano: number }; Returns: number }
      atividades_gerar_recorrencias: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      atividades_gestao: { Args: { p_uid: string }; Returns: boolean }
      atividades_lembrete_meu: {
        Args: { p_demanda: string; p_uid: string }
        Returns: boolean
      }
      atividades_liberado: { Args: { p_uid: string }; Returns: boolean }
      atividades_marcar: {
        Args: { p_concluida: boolean; p_demanda: string; p_usuario: string }
        Returns: undefined
      }
      atividades_perfil: { Args: { p_uid: string }; Returns: string }
      atividades_proximo_prazo: {
        Args: { p_ancora: number; p_prazo: string; p_recorrencia: string }
        Returns: string
      }
      competencia_do_lancamento: { Args: { d: Json }; Returns: string }
      eh_lote_de_importacao: { Args: { d: Json }; Returns: boolean }
      empresa_liberada: {
        Args: { _empresa: string; _user_id: string }
        Returns: boolean
      }
      entrada_do_lancamento: { Args: { _dados: Json }; Returns: boolean }
      fluxo_extrato: { Args: { _dados: Json }; Returns: string }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      pode_gravar_empresa: {
        Args: { _empresa: string; _user: string }
        Returns: boolean
      }
      promover_primeiro_admin: { Args: { _user_id: string }; Returns: boolean }
      resumo_mes_movimentos: {
        Args: { _criterio?: string; _mes: string; _referencia?: string }
        Returns: Json
      }
      resumo_saldos_movimentos: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      saldo_diario_conta: {
        Args: { _conta_id: number; _mes: string; _referencia?: string }
        Returns: {
          acumulado: number
          despesas: number
          dia: string
          quantidade: number
          receitas: number
          resultado: number
        }[]
      }
      saldos_grupos_aplicar: {
        Args: { d: Json; sinal: number }
        Returns: undefined
      }
      sheets_export_token_confere: {
        Args: { p_token: string }
        Returns: boolean
      }
      sisgp_lancamentos_do_historico: {
        Args: { p_codigos: string[]; p_competencia: string; p_data: string }
        Returns: {
          banco: string
          competencia: string
          data_pagamento: string
          data_vencimento: string
          empresa_nome: string
          filial: string
          id: string
          item: string
          plano_contas: string
          situacao_pagamento: string
          status: string
          updated_at: string
          valor: number
        }[]
      }
      tem_acesso: { Args: { _user_id: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "user" | "aprovador"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user", "aprovador"],
    },
  },
} as const
