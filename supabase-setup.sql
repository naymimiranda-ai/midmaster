/* ═══════════════════════════════════════════════════════════════════════
   MINDPRO — Configuração Completa do Supabase (PostgreSQL)

   Projeto:  MindMaster — Editor de Mapas Mentais com IA
   Tabela:   mind_maps
   Versão:   1.0

   Instruções:
     1. Abra o SQL Editor do Supabase (Dashboard → SQL Editor)
     2. Cole todo o conteúdo deste arquivo
     3. Execute (Ctrl+Enter ou Cmd+Enter)
     4. Verifique usando a checklist no final

   ═══════════════════════════════════════════════════════════════════════ */

-- ═══════════════════════════════════════════════════════════════════════
--  EXTENSÕES
--  Habilita funcionalidades extras do PostgreSQL necessárias:
--    - gen_random_uuid() para gerar UUIDs automaticamente
--    - pgcrypto para funções criptográficas (incluindo UUID)
-- ═══════════════════════════════════════════════════════════════════════
CREATE EXTENSION IF NOT EXISTS "pgcrypto";


-- ═══════════════════════════════════════════════════════════════════════
--  1. TABELA PRINCIPAL: mind_maps
--
--  Colunas:
--    id         → UUID único gerado automaticamente (PK)
--    user_id    → Referência ao usuário autenticado no Supabase Auth
--    name       → Nome do mapa mental (obrigatório, não vazio)
--    data       → JSON com os nós do mapa (obrigatório)
--    created_at → Timestamp de criação (automático)
--    updated_at → Timestamp da última modificação (automático via trigger)
--
--  Compatibilidade com o frontend:
--    loadProjects()  → SELECT * FROM mind_maps ORDER BY updated_at DESC
--    openProject(id) → SELECT * FROM mind_maps WHERE id = $1
--    saveCurrentProject() → INSERT/UPDATE com name, data, user_id
--    deleteProject(id)    → DELETE FROM mind_maps WHERE id = $1
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS mind_maps (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name        TEXT        NOT NULL CHECK (char_length(trim(name)) > 0),
    data        JSONB       NOT NULL DEFAULT '{"nodes":[]}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Comentários nas colunas (úteis na documentação do Supabase)
COMMENT ON TABLE  mind_maps             IS 'Mapas mentais salvos pelos usuários';
COMMENT ON COLUMN mind_maps.id           IS 'UUID único do mapa (gerado automaticamente)';
COMMENT ON COLUMN mind_maps.user_id      IS 'ID do usuário dono do mapa (relacionado ao auth.users)';
COMMENT ON COLUMN mind_maps.name         IS 'Nome do mapa mental (exibido na biblioteca)';
COMMENT ON COLUMN mind_maps.data         IS 'JSON com os nós, estilos e conexões do mapa';
COMMENT ON COLUMN mind_maps.created_at   IS 'Data/hora de criação';
COMMENT ON COLUMN mind_maps.updated_at   IS 'Data/hora da última modificação (atualizado por trigger)';


-- ═══════════════════════════════════════════════════════════════════════
--  2. ÍNDICES
--
--  Otimizam as consultas feitas pelo frontend:
--    - Biblioteca ordenada por updated_at
--    - Busca por user_id (filtro RLS + listagem)
--    - Busca por nome (campo de pesquisa na biblioteca)
--    - Busca por id (openProject)
-- ═══════════════════════════════════════════════════════════════════════

-- Índice principal: filtra por usuário + ordena por modificação recente
-- Usado por: loadProjects() → ORDER BY updated_at DESC
CREATE INDEX IF NOT EXISTS idx_mind_maps_user_updated
    ON mind_maps (user_id, updated_at DESC);

-- Índice para busca textual no nome (B-tree simples, sem extensões extras)
-- O frontend faz filtro local (JS), mas o índice agiliza futuras consultas SQL
CREATE INDEX IF NOT EXISTS idx_mind_maps_name
    ON mind_maps (name);

-- Índice para busca por data de criação (ordenação alternativa)
CREATE INDEX IF NOT EXISTS idx_mind_maps_created
    ON mind_maps (user_id, created_at DESC);

-- ATENÇÃO: Se precisar de busca textual avançada (ILIKE com %termo%),
-- instale a extensão pg_trgm e mude para índice GIN:
-- CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- CREATE INDEX idx_mind_maps_name_trgm ON mind_maps USING gin (name gin_trgm_ops);


-- ═══════════════════════════════════════════════════════════════════════
--  3. TRIGGER: ATUALIZAR updated_at AUTOMATICAMENTE
--
--  Toda vez que um mapa for modificado (UPDATE), o updated_at é
--  atualizado para o timestamp atual sem precisar de código no frontend.
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Aplica o trigger à tabela mind_maps
-- BEFORE UPDATE garante que o updated_at seja atualizado antes de salvar
DROP TRIGGER IF EXISTS trg_mind_maps_updated_at ON mind_maps;
CREATE TRIGGER trg_mind_maps_updated_at
    BEFORE UPDATE ON mind_maps
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();


-- ═══════════════════════════════════════════════════════════════════════
--  4. ROW LEVEL SECURITY (RLS)
--
--  Ativa a segurança a nível de linha na tabela mind_maps.
--  Impedirá que qualquer usuário veja, edite ou exclua mapas de outros.
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE mind_maps ENABLE ROW LEVEL SECURITY;


-- ═══════════════════════════════════════════════════════════════════════
--  5. POLICIES DE SEGURANÇA
--
--  Cada policy segue o princípio do menor privilégio:
--    - O usuário só acessa seus próprios dados (WHERE auth.uid() = user_id)
--    - Todas as operações exigem autenticação (USING/CHECK auth.role() = 'authenticated')
--    - Nada é permitido para usuários anônimos
-- ═══════════════════════════════════════════════════════════════════════

-- 5.1 SELECT — Usuário só pode LISTAR seus próprios mapas
--      Utilizado por: loadProjects(), openProject()
DROP POLICY IF EXISTS "Usuários podem ver apenas seus próprios mapas" ON mind_maps;
CREATE POLICY "Usuários podem ver apenas seus próprios mapas"
    ON mind_maps
    FOR SELECT
    USING (auth.uid() = user_id);

-- 5.2 INSERT — Usuário só pode CRIAR mapas com seu próprio user_id
--      Utilizado por: saveCurrentProject() (primeiro save)
--      WITH CHECK garante que o user_id inserido é o do usuário logado
DROP POLICY IF EXISTS "Usuários podem criar seus próprios mapas" ON mind_maps;
CREATE POLICY "Usuários podem criar seus próprios mapas"
    ON mind_maps
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- 5.3 UPDATE — Usuário só pode EDITAR seus próprios mapas
--      Utilizado por: saveCurrentProject() (mapas já existentes)
DROP POLICY IF EXISTS "Usuários podem editar apenas seus próprios mapas" ON mind_maps;
CREATE POLICY "Usuários podem editar apenas seus próprios mapas"
    ON mind_maps
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 5.4 DELETE — Usuário só pode EXCLUIR seus próprios mapas
--      Utilizado por: deleteProject()
DROP POLICY IF EXISTS "Usuários podem excluir apenas seus próprios mapas" ON mind_maps;
CREATE POLICY "Usuários podem excluir apenas seus próprios mapas"
    ON mind_maps
    FOR DELETE
    USING (auth.uid() = user_id);


-- ═══════════════════════════════════════════════════════════════════════
--  (Opcional) POLÍTICA DE SERVIÇO — Descomente se precisar de uma
--  service_role key para operações administrativas.
--
--  Se você planeja usar a Service Role Key (apenas no backend/edge functions)
--  para migrações ou admin, esta policy permite:
-- ═══════════════════════════════════════════════════════════════════════
-- CREATE POLICY "Service role tem acesso total"
--     ON mind_maps
--     FOR ALL
--     USING (auth.role() = 'service_role');


-- ═══════════════════════════════════════════════════════════════════════
--  6. CONSTRAINT DE VALIDAÇÃO — Impedir dados inválidos
--
--  Além do CHECK NOT NULL no name, garantimos que o JSON armazenado
--  tenha a estrutura mínima esperada pelo frontend.
-- ═══════════════════════════════════════════════════════════════════════

-- Esta constraint verifica se o data é um objeto JSON com pelo menos
-- a chave "nodes" (mesmo que vazia), como esperado pelo frontend:
--   data = { nodes: [...] }
-- Se falhar, o erro "Dados do mapa inválidos" será retornado.
ALTER TABLE mind_maps DROP CONSTRAINT IF EXISTS mind_maps_data_check;
ALTER TABLE mind_maps
    ADD CONSTRAINT mind_maps_data_check
    CHECK (
        data IS NOT NULL
        AND jsonb_typeof(data) = 'object'
        AND data ? 'nodes'
    );

-- ═══════════════════════════════════════════════════════════════════════
--  MIGRAÇÃO: Garantir colunas (para re-execução segura)
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE mind_maps ADD COLUMN IF NOT EXISTS user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE mind_maps ADD COLUMN IF NOT EXISTS name TEXT NOT NULL CHECK (char_length(trim(name)) > 0);
ALTER TABLE mind_maps ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{"nodes":[]}'::jsonb;
ALTER TABLE mind_maps ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE mind_maps ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();


-- ═══════════════════════════════════════════════════════════════════════
--  CHECKLIST PÓS-EXECUÇÃO
-- ═══════════════════════════════════════════════════════════════════════
--
--  □ 1. SQL executado sem erros no SQL Editor do Supabase
--
--  □ 2. Confirmar criação da tabela:
--        SELECT * FROM mind_maps LIMIT 1;
--
--  □ 3. Confirmar RLS ativo:
--        SELECT relname, relrowsecurity FROM pg_class
--        WHERE relname = 'mind_maps';
--        (relrowsecurity deve ser true)
--
--  □ 4. Confirmar Policies criadas:
--        SELECT policyname, permissive, cmd FROM pg_policies
--        WHERE tablename = 'mind_maps';
--        (Devem aparecer 4 policies: SELECT, INSERT, UPDATE, DELETE)
--
--  □ 5. Confirmar índices:
--        SELECT indexname, indexdef FROM pg_indexes
--        WHERE tablename = 'mind_maps';
--
--  □ 6. Criar usuário de teste:
--        Opção A: Pela UI do Supabase (Authentication → Add User)
--        Opção B: Pela API (clique em "Add User" no dashboard)
--
--  □ 7. Testar fluxo completo pelo frontend:
--        - Login com o usuário de teste
--        - Criar um mapa
--        - Salvar
--        - F5 (confirmar que o mapa persiste)
--        - Editar o mapa e salvar novamente
--        - Abrir a biblioteca e confirmar que o mapa aparece
--        - Excluir o mapa
--
--  □ 8. Testar isolamento entre usuários:
--        - Criar um segundo usuário
--        - Login com o segundo usuário
--        - Abrir biblioteca → não deve ver mapas do primeiro usuário
--        - Tentativa direta via API também falha (RLS bloqueia)
--
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  EXEMPLO: INSERIR UM MAPA DE TESTE (opcional)
--
--  Descomente e execute APENAS se quiser testar a estrutura.
--  Substituir o UUID pelo ID de um usuário existente.
-- ═══════════════════════════════════════════════════════════════════════
-- INSERT INTO mind_maps (user_id, name, data)
-- VALUES (
--     'SUBSTITUA_PELO_UUID_DO_USUARIO',  -- ex: 'a1b2c3d4-...'
--     'Mapa de Teste',
--     '{"nodes":[{"id":"node-1","x":5000,"y":5000,"text":"Nó Central","style":{"bg":"#ffffff","text":"#1e293b"}}]}'::jsonb
-- );