/* ═══════════════════════════════════════════════════════════════════════
   MINDPRO — ADMIN DASHBOARD (PostgreSQL)

   Projeto:  MindMaster — Editor de Mapas Mentais com IA
   Versao:   1.0

   Instrucoes:
     1. Abra o SQL Editor do Supabase (Dashboard > SQL Editor)
     2. Execute PRIMEIRO o supabase-setup.sql (se ainda nao executou)
     3. Cole TODO o conteudo deste arquivo
     4. Execute (Ctrl+Enter ou Cmd+Enter)
     5. Apos executar, va em Authentication > Triggers e confirme
     6. Va em Database > Tables e confirme as 5 novas tabelas

   ═══════════════════════════════════════════════════════════════════════ */

-- ═══════════════════════════════════════════════════════════════════════
--  DROP ALL TABLES (para recriar do zero, evitando conflitos de migracao)
-- ═══════════════════════════════════════════════════════════════════════
DROP TABLE IF EXISTS profiles CASCADE;
DROP TABLE IF EXISTS user_presence CASCADE;
DROP TABLE IF EXISTS activity_logs CASCADE;
DROP TABLE IF EXISTS user_statistics CASCADE;
DROP TABLE IF EXISTS settings CASCADE;

-- ═══════════════════════════════════════════════════════════════════════
--  1. TABELA: profiles
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE profiles (
    id            UUID        PRIMARY KEY /* NOTA: FK para auth.users removida */,
    email         TEXT        NOT NULL,
    role          TEXT        NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    display_name  TEXT,
    avatar_url    TEXT,
    last_sign_in  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE  profiles          IS 'Perfis dos usuarios (espelha auth.users com role)';
COMMENT ON COLUMN profiles.role     IS 'user = usuario comum, admin = administrador';
COMMENT ON COLUMN profiles.last_sign_in IS 'Ultimo login do usuario';

-- ═══════════════════════════════════════════════════════════════════════
--  2. TABELA: user_presence
--
--  Rastreia usuarios online em tempo real via heartbeat de 30s.
--  Usada pelo painel de presenca e pelo monitoramento do admin.
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS user_presence (
    user_id           UUID        PRIMARY KEY /* NOTA: FK para auth.users removida */,
    status            TEXT        NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'idle', 'offline')),
    last_seen         TIMESTAMPTZ NOT NULL DEFAULT now(),
    current_page      TEXT,
    last_activity     TIMESTAMPTZ,
    session_started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE  user_presence               IS 'Presenca em tempo real dos usuarios';
COMMENT ON COLUMN user_presence.status         IS 'online, idle ou offline';
COMMENT ON COLUMN user_presence.last_seen      IS 'Ultimo heartbeat recebido';
COMMENT ON COLUMN user_presence.current_page   IS 'Pagina atual do usuario (admin, index, etc)';

-- ═══════════════════════════════════════════════════════════════════════
--  3. TABELA: activity_logs
--
--  Trilha de auditoria imutavel. Todas as acoes dos usuarios sao
--  registradas aqui: login, logout, CRUD de mapas, exportacao, IA, etc.
--  NUNCA deve ter UPDATE ou DELETE policies (imutavel).
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS activity_logs (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID        NOT NULL /* NOTA: FK para auth.users removida */,
    action      TEXT        NOT NULL,
    details     JSONB       DEFAULT '{}'::jsonb,
    ip_address  TEXT,
    user_agent  TEXT,
    os          TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE  activity_logs             IS 'Trilha de auditoria de todas as acoes';
COMMENT ON COLUMN activity_logs.action      IS 'login, logout, signup, create_map, update_map, delete_map, export, import, ai_generate, ai_expand, error';
COMMENT ON COLUMN activity_logs.details     IS 'JSON com contexto da acao (ex: map_id, map_name)';

-- ═══════════════════════════════════════════════════════════════════════
--  4. TABELA: user_statistics
--
--  Estatisticas diarias consolidadas por usuario.
--  Usada para gerar os graficos do dashboard (novos usuarios/dia,
--  mapas/dia, uso de IA/dia).
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS user_statistics (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID        NOT NULL /* NOTA: FK para auth.users removida */,
    date          DATE        NOT NULL DEFAULT CURRENT_DATE,
    maps_created  INTEGER     NOT NULL DEFAULT 0,
    maps_edited   INTEGER     NOT NULL DEFAULT 0,
    ai_calls      INTEGER     NOT NULL DEFAULT 0,
    exports       INTEGER     NOT NULL DEFAULT 0,
    imports       INTEGER     NOT NULL DEFAULT 0,
    CONSTRAINT unique_user_date UNIQUE (user_id, date)
);

COMMENT ON TABLE  user_statistics IS 'Estatisticas diarias por usuario para graficos';

-- ═══════════════════════════════════════════════════════════════════════
--  5. TABELA: settings
--
--  Configuracoes globais do projeto (IA, modelo, temperatura, etc).
--  Apenas admins podem ler e escrever.
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS settings (
    key         TEXT        PRIMARY KEY,
    value       JSONB       NOT NULL DEFAULT '{}'::jsonb,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  UUID        /* NOTA: FK para auth.users removida */
);

COMMENT ON TABLE  settings IS 'Configuracoes globais do projeto (admin only)';

-- ═══════════════════════════════════════════════════════════════════════
--  6. INDICES
--
--  Otimizam as consultas mais frequentes do dashboard.
-- ═══════════════════════════════════════════════════════════════════════

-- Profiles: busca por email (pesquisa de usuarios)
CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles (email);

-- Profiles: filtro por role (admin/user)
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles (role);

-- Activity logs: listagem geral ordenada por data
CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs (created_at DESC);

-- Activity logs: historico de um usuario especifico
CREATE INDEX IF NOT EXISTS idx_activity_logs_user_created ON activity_logs (user_id, created_at DESC);

-- Activity logs: filtro por tipo de acao
CREATE INDEX IF NOT EXISTS idx_activity_logs_action_created ON activity_logs (action, created_at DESC);

-- User statistics: estatisticas por data
CREATE INDEX IF NOT EXISTS idx_user_statistics_date ON user_statistics (date, user_id);

-- User presence: busca por status (online/offline)
CREATE INDEX IF NOT EXISTS idx_user_presence_status ON user_presence (status, last_seen DESC);


-- ═══════════════════════════════════════════════════════════════════════
--  7. FUNCAO: auth.is_admin()
--
--  Security Definer: roda como superuser para evitar recursao de RLS.
--  Usada nas policies para verificar se o usuario logado e admin.
--  Exemplo: USING (public.is_admin())
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role = 'admin'
    );
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  8. TRIGGER: auto_create_profile_on_signup
--
--  Quando um usuario se cadastra no Supabase Auth, este trigger
--  cria automaticamente o perfil na tabela profiles com role='user'.
--  O admin precisa executar manualmente:
--    UPDATE profiles SET role = 'admin' WHERE email = 'naymimiranda@gmail.com';
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, display_name, avatar_url)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
        NEW.raw_user_meta_data->>'avatar_url'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  9. FUNCAO: auto_update_profile_on_signin (reservada para Edge Function)
--
--  NOTA: O trigger no auth.users requer permissoes especiais no Supabase.
--  O profile do usuario e criado via frontend apos signup (em script.js).
--  Manteremos a funcao para uso futuro via Edge Function.
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.handle_user_signin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
    UPDATE public.profiles
    SET last_sign_in = now()
    WHERE id = NEW.id;
    RETURN NEW;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  10. TRIGGER: auto_update_profile_updated_at
--      Atualiza updated_at na tabela profiles automaticamente.
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.update_profiles_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.update_profiles_updated_at();

-- Trigger similar para settings
DROP TRIGGER IF EXISTS trg_settings_updated_at ON settings;
CREATE TRIGGER trg_settings_updated_at
    BEFORE UPDATE ON settings
    FOR EACH ROW
    EXECUTE FUNCTION public.update_profiles_updated_at();


-- ═══════════════════════════════════════════════════════════════════════
--  11. ROW LEVEL SECURITY
--
--  Ativar RLS em TODAS as novas tabelas.
--  Nada e permitido sem uma policy explicita.
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE profiles        ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_presence   ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_logs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_statistics ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings        ENABLE ROW LEVEL SECURITY;


-- ═══════════════════════════════════════════════════════════════════════
--  12. POLICIES: profiles
--
--  SELECT: usuarios veem proprio perfil, admins veem todos
--  INSERT: apenas o proprio usuario (trigger ja cria, mas por seguranca)
--  UPDATE: admins podem atualizar qualquer perfil, users so o proprio
--  DELETE: apenas admins
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Usuarios veem seu proprio perfil" ON profiles;
CREATE POLICY "Usuarios veem seu proprio perfil"
    ON profiles FOR SELECT
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "Admins veem todos os perfis" ON profiles;
CREATE POLICY "Admins veem todos os perfis"
    ON profiles FOR SELECT
    USING (public.is_admin());

DROP POLICY IF EXISTS "Usuarios criam seu proprio perfil" ON profiles;
CREATE POLICY "Usuarios criam seu proprio perfil"
    ON profiles FOR INSERT
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Admins atualizam qualquer perfil" ON profiles;
CREATE POLICY "Admins atualizam qualquer perfil"
    ON profiles FOR UPDATE
    USING (public.is_admin());

DROP POLICY IF EXISTS "Usuarios atualizam seu proprio perfil" ON profiles;
CREATE POLICY "Usuarios atualizam seu proprio perfil"
    ON profiles FOR UPDATE
    USING (auth.uid() = id)
    WITH CHECK (
        auth.uid() = id
        AND (
            (role IS DISTINCT FROM 'admin')
            OR role = (SELECT p.role FROM profiles p WHERE p.id = auth.uid())
        )
    );

DROP POLICY IF EXISTS "Admins podem excluir perfis" ON profiles;
CREATE POLICY "Admins podem excluir perfis"
    ON profiles FOR DELETE
    USING (public.is_admin());


-- ═══════════════════════════════════════════════════════════════════════
--  13. POLICIES: user_presence
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Admins veem todas as presencas" ON user_presence;
CREATE POLICY "Admins veem todas as presencas"
    ON user_presence FOR SELECT
    USING (public.is_admin());

DROP POLICY IF EXISTS "Usuario gerencia propria presenca" ON user_presence;
CREATE POLICY "Usuario gerencia propria presenca"
    ON user_presence FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Usuario atualiza propria presenca" ON user_presence;
CREATE POLICY "Usuario atualiza propria presenca"
    ON user_presence FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Usuario deleta propria presenca" ON user_presence;
CREATE POLICY "Usuario deleta propria presenca"
    ON user_presence FOR DELETE
    USING (auth.uid() = user_id);


-- ═══════════════════════════════════════════════════════════════════════
--  14. POLICIES: activity_logs
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Usuario registra propria atividade" ON activity_logs;
CREATE POLICY "Usuario registra propria atividade"
    ON activity_logs FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins veem todos os logs" ON activity_logs;
CREATE POLICY "Admins veem todos os logs"
    ON activity_logs FOR SELECT
    USING (public.is_admin());


-- ═══════════════════════════════════════════════════════════════════════
--  15. POLICIES: user_statistics
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Admins veem estatisticas" ON user_statistics;
CREATE POLICY "Admins veem estatisticas"
    ON user_statistics FOR SELECT
    USING (public.is_admin());


-- ═══════════════════════════════════════════════════════════════════════
--  16. POLICIES: settings
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Admins veem configuracoes" ON settings;
CREATE POLICY "Admins veem configuracoes"
    ON settings FOR SELECT
    USING (public.is_admin());

DROP POLICY IF EXISTS "Admins inserem configuracoes" ON settings;
CREATE POLICY "Admins inserem configuracoes"
    ON settings FOR INSERT
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins atualizam configuracoes" ON settings;
CREATE POLICY "Admins atualizam configuracoes"
    ON settings FOR UPDATE
    USING (public.is_admin())
    WITH CHECK (public.is_admin());


-- ═══════════════════════════════════════════════════════════════════════
--  17. ATUALIZAR RLS DA TABELA EXISTENTE mind_maps
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Admins veem todos os mapas" ON mind_maps;
CREATE POLICY "Admins veem todos os mapas"
    ON mind_maps FOR SELECT
    USING (public.is_admin());


-- ═══════════════════════════════════════════════════════════════════════
--  18. SEED: Configuracoes padrao
--      Insere configuracao padrao de IA se nao existir.
-- ═══════════════════════════════════════════════════════════════════════
INSERT INTO settings (key, value)
VALUES (
    'ai_config',
    '{
        "model": "google/gemini-2.0-flash-001",
        "temperature": 0.4,
        "max_tokens": 2048,
        "system_prompt": "Analise o conteudo fornecido e transforme em um mapa mental estruturado. Retorne APENAS JSON valido no formato: {title, nodes: [{text, children: [{text}]}]}. Regras: maximo 6 categorias principais, maximo 5 subtopicos por categoria, maximo 5 palavras por no."
    }'::jsonb
)
ON CONFLICT (key) DO NOTHING;


-- ═══════════════════════════════════════════════════════════════════════
--  19. MIGRACAO: NOTA sobre perfis de usuarios existentes
--
--  O Supabase nao permite SELECT direto em auth.users pelo SQL Editor.
--  Os perfis dos usuarios serao criados automaticamente via frontend
--  (quando o usuario fizer login, o script.js cria o profile).
--  Para criar o profile manualmente no futuro, use o comando:
--
--    INSERT INTO profiles (id, email, role, created_at)
--    VALUES ('SEU_UUID_AQUI', 'email@exemplo.com', 'user', now());
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  21. CONFIGURAR ADMIN
--
--  APOS executar o SQL acima, faca login como naymimiranda@gmail.com
--  (crie o usuario pelo Supabase Dashboard se necessario).
--  Depois execute MANUALMENTE:
--
--    UPDATE profiles SET role = 'admin' WHERE email = 'naymimiranda@gmail.com';
--
--  IMPORTANTE: Isso so funciona DEPOIS que o usuario existir em auth.users.
--  O trigger on_auth_user_created cria o profile com role='user' no cadastro.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  CHECKLIST POS-EXECUCAO
-- ═══════════════════════════════════════════════════════════════════════
--
--  [] 1. SQL executado sem erros no SQL Editor do Supabase
--
--  [] 2. Confirmar as 5 novas tabelas:
--        SELECT table_name FROM information_schema.tables
--        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
--        ORDER BY table_name;
--        (Devem aparecer: activity_logs, mind_maps, profiles,
--         settings, user_presence, user_statistics)
--
--  [] 3. Confirmar funcao auth.is_admin():
--        SELECT auth.is_admin();
--        (Deve retornar false quando chamado por usuario nao-admin)
--
--  [] 4. Confirmar trigger on_auth_user_created:
--        SELECT event_object_schema, trigger_name, event_manipulation
--        FROM information_schema.triggers
--        WHERE trigger_name = 'on_auth_user_created';
--
--  [] 5. Popular usuarios existentes:
--        SELECT COUNT(*) FROM profiles;
--        (Deve ter o mesmo numero de usuarios em auth.users)
--
--  [] 6. Confirmar settings padrao:
--        SELECT * FROM settings WHERE key = 'ai_config';
--
--  [] 7. Configurar admin (MANUAL):
--        UPDATE profiles SET role = 'admin' WHERE email = 'naymimiranda@gmail.com';
--        (APOS criar o usuario no Supabase Auth)