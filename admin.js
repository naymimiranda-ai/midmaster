/**
 * AdminDashboard — Painel Administrativo do MindMaster
 * Acesso restrito a usuarios com role = 'admin' na tabela profiles.
 */
class AdminDashboard {
    constructor() {
        this.supabaseUrl = 'https://oqogivdkdcblopqfvulg.supabase.co';
        this.supabaseKey = 'sb_publishable_TMWkmPQM8yJNouFX6vQt4g_ssHhRuXN';
        this.supabase = supabase.createClient(this.supabaseUrl, this.supabaseKey, {
            auth: { autoRefreshToken: true, persistSession: true }
        });
        this.user = null;
        this.profile = null;
        this.currentSection = 'dashboard';
        this.paginationState = { users: 1, logs: 1 };
        this.paginationTotal = { users: 1, logs: 1 };
        this.presenceChannel = null;
        this.heartbeatTimer = null;
        this.sessionStart = new Date().toISOString();
        this.searchTerms = { users: '', logs: '' };
        this.filters = { role: '', status: '', action: '' };
        this.chartCache = {};
        this.init();
    }

    async init() {
        const ok = await this.checkAdminAccess();
        if (!ok) return;
        this.showLoading('Carregando dashboard...');
        this.setupNavigation();
        this.setupEventListeners();
        this.updateUserInfo();
        await this.loadDashboard();
        this.hideLoading();
        this.startHeartbeat();
        this.setupPresenceChannel();
        this.updateLastUpdate();
    }

    async checkAdminAccess() {
        try {
            const { data: { session }, error: sessionError } = await this.supabase.auth.getSession();
            if (sessionError || !session) {
                this._showAccessDenied('Você precisa fazer login primeiro.');
                return false;
            }
            this.user = session.user;

            // Verificacao 1: apenas o email autorizado pode acessar
            if (this.user.email !== 'naymimiranda@gmail.com') {
                this._showAccessDenied('Apenas administradores autorizados podem acessar este painel.');
                return false;
            }

            // Verificacao 2: tentar buscar/criar profile na tabela profiles (opcional)
            try {
                const { data: profile, error: profileError } = await this.supabase
                    .from('profiles')
                    .select('*')
                    .eq('id', this.user.id)
                    .single();

                if (!profileError && profile) {
                    this.profile = profile;
                } else {
                    // Tenta criar o profile se nao existir (silencioso)
                    await this.supabase.from('profiles').upsert({
                        id: this.user.id,
                        email: this.user.email,
                        role: 'admin'
                    }, { onConflict: 'id' });
                    this.profile = { id: this.user.id, email: this.user.email, role: 'admin' };
                }
            } catch (dbErr) {
                // profiles table pode nao existir — nao bloqueia o acesso
                console.warn('Admin: profiles table not available:', dbErr.message);
                this.profile = { id: this.user.id, email: this.user.email, role: 'admin' };
            }

            document.getElementById('access-denied').classList.remove('active');
            document.getElementById('admin-app').style.display = 'grid';
            return true;

        } catch (err) {
            console.error('Admin access check error:', err);
            this._showAccessDenied('Erro de conexão. Verifique sua internet.');
            return false;
        }
    }

    _showAccessDenied(message) {
        const denied = document.getElementById('access-denied');
        denied.classList.add('active');
        const msg = denied.querySelector('p');
        if (msg) msg.textContent = message;
        document.getElementById('admin-app').style.display = 'none';
    }

    updateUserInfo() {
        if (!this.profile) return;
        const emailEl = document.getElementById('admin-email');
        if (emailEl) emailEl.textContent = this.profile.email || this.user.email;
        const avatarEl = document.getElementById('admin-avatar');
        if (avatarEl) avatarEl.textContent = this._getInitials(this.profile.email || this.user.email);
    }

    /* ─── NAVEGAÇÃO ─── */
    setupNavigation() {
        document.querySelectorAll('.nav-item').forEach(item => {
            item.addEventListener('click', () => {
                const section = item.dataset.section;
                if (!section) return;
                document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
                item.classList.add('active');
                this.switchSection(section);
            });
        });
    }

    switchSection(section) {
        this.currentSection = section;
        document.querySelectorAll('.admin-section').forEach(s => s.classList.remove('active'));
        const target = document.getElementById(`section-${section}`);
        if (target) target.classList.add('active');

        const titles = { dashboard: 'Dashboard', users: 'Usuários', 'user-profile': 'Perfil do Usuário', logs: 'Auditoria', presence: 'Presença', settings: 'Configurações' };
        const titleEl = document.getElementById('section-title');
        if (titleEl) titleEl.textContent = titles[section] || 'Dashboard';

        // Carregar dados da secao
        switch (section) {
            case 'dashboard': this.loadDashboard(); break;
            case 'users': this.loadUsers(1); break;
            case 'logs': this.loadActivityLogs(1); break;
            case 'presence': this.loadPresence(); break;
            case 'settings': this.loadSettings(); break;
        }
    }

    setupEventListeners() {
        // Logout
        document.getElementById('btn-admin-logout')?.addEventListener('click', () => this.signOut());

        // Busca usuarios (debounce)
        const userSearch = document.getElementById('users-search');
        if (userSearch) {
            userSearch.addEventListener('input', this._debounce(() => {
                this.searchTerms.users = userSearch.value.trim();
                this.loadUsers(1);
            }, 300));
        }

        // Filtros usuarios
        document.getElementById('filter-role')?.addEventListener('change', (e) => {
            this.filters.role = e.target.value;
            this.loadUsers(1);
        });
        document.getElementById('filter-status')?.addEventListener('change', (e) => {
            this.filters.status = e.target.value;
            this.loadUsers(1);
        });

        // Busca logs (debounce)
        const logSearch = document.getElementById('logs-search');
        if (logSearch) {
            logSearch.addEventListener('input', this._debounce(() => {
                this.searchTerms.logs = logSearch.value.trim();
                this.loadActivityLogs(1);
            }, 300));
        }

        // Filtro acao logs
        document.getElementById('filter-action')?.addEventListener('change', (e) => {
            this.filters.action = e.target.value;
            this.loadActivityLogs(1);
        });

        // Botao voltar do perfil
        document.getElementById('btn-back-to-users')?.addEventListener('click', () => {
            this.switchSection('users');
        });

        // Botao refresh
        document.getElementById('btn-refresh')?.addEventListener('click', () => {
            this.updateLastUpdate();
            this.switchSection(this.currentSection);
        });

        // Salvar configuracoes
        document.querySelectorAll('.btn-save-setting').forEach(btn => {
            btn.addEventListener('click', () => this.saveSetting(btn.dataset.key));
        });

        // Temperatura slider
        document.getElementById('setting-ai-temp')?.addEventListener('input', (e) => {
            document.getElementById('setting-ai-temp-value').textContent = parseFloat(e.target.value).toFixed(1);
        });
    }

    /* ─── LOGOUT ─── */
    async signOut() {
        this.cleanupPresence();
        try {
            await this.supabase.from('activity_logs').insert([{
                user_id: this.user.id, action: 'logout', details: { page: 'admin' }
            }]);
        } catch (_) { /* silent */ }
        await this.supabase.auth.signOut();
        window.location.href = 'index.html';
    }

    /* ─── DASHBOARD ─── */
    async loadDashboard() {
        try {
            const today = new Date().toISOString().split('T')[0];

            const [totalUsers, usersToday, totalMaps, mapsToday, aiToday, expToday, impToday] = await Promise.all([
                this.supabase.from('profiles').select('*', { count: 'exact', head: true }),
                this.supabase.from('profiles').select('*', { count: 'exact', head: true }).gte('created_at', today),
                this.supabase.from('mind_maps').select('*', { count: 'exact', head: true }),
                this.supabase.from('mind_maps').select('*', { count: 'exact', head: true }).gte('created_at', today),
                this.supabase.from('activity_logs').select('*', { count: 'exact', head: true }).in('action', ['ai_generate', 'ai_expand']).gte('created_at', today),
                this.supabase.from('activity_logs').select('*', { count: 'exact', head: true }).eq('action', 'export').gte('created_at', today),
                this.supabase.from('activity_logs').select('*', { count: 'exact', head: true }).eq('action', 'import').gte('created_at', today)
            ]);

            this.renderStatCards([
                { icon: 'users', label: 'Total de Usuários', value: totalUsers.count || 0, color: 'primary' },
                { icon: 'user-plus', label: 'Cadastros Hoje', value: usersToday.count || 0, color: 'success' },
                { icon: 'map', label: 'Total de Mapas', value: totalMaps.count || 0, color: 'warning' },
                { icon: 'map-plus', label: 'Mapas Hoje', value: mapsToday.count || 0, color: 'success' },
                { icon: 'ai', label: 'Chamadas IA Hoje', value: aiToday.count || 0, color: 'accent' },
                { icon: 'download', label: 'Exportações Hoje', value: expToday.count || 0, color: 'primary' }
            ]);

            // Carregar dados dos graficos
            this.loadChartData('users', 'chart-users', 'Novos Usuários');
            this.loadChartData('maps', 'chart-maps', 'Mapas Criados');
            this.loadChartData('ai', 'chart-ai', 'Uso de IA');

        } catch (err) {
            console.error('Dashboard error:', err);
            this.toast('Erro ao carregar dashboard: ' + err.message, 'error');
        }
    }

    renderStatCards(stats) {
        const icons = {
            users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
            'user-plus': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>',
            map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>',
            'map-plus': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/><line x1="12" y1="10" x2="12" y2="16"/></svg>',
            ai: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a4 4 0 0 0-4 4v2H6a4 4 0 0 0 0 8h2v2a4 4 0 0 0 8 0v-2h2a4 4 0 0 0 0-8h-2V6a4 4 0 0 0-4-4z"/></svg>',
            download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>'
        };

        const grid = document.getElementById('stats-grid');
        if (!grid) return;
        grid.innerHTML = stats.map(s => `
            <div class="stat-card">
                <div class="stat-card-header">
                    <div class="stat-card-icon ${s.color}">${icons[s.icon] || ''}</div>
                </div>
                <div class="stat-card-value">${this._formatNumber(s.value)}</div>
                <div class="stat-card-label">${s.label}</div>
            </div>
        `).join('');
    }

    /* ─── GRÁFICOS SVG ─── */
    async loadChartData(type, containerId, title) {
        try {
            const container = document.getElementById(containerId);
            if (!container) return;

            const days = 14;
            const labels = [];
            const values = [];

            for (let i = days - 1; i >= 0; i--) {
                const d = new Date();
                d.setDate(d.getDate() - i);
                labels.push(d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }));

                if (type === 'users') {
                    const { count } = await this.supabase
                        .from('profiles')
                        .select('*', { count: 'exact', head: true })
                        .gte('created_at', d.toISOString().split('T')[0])
                        .lt('created_at', new Date(d.getTime() + 86400000).toISOString().split('T')[0]);
                    values.push(count || 0);
                } else if (type === 'maps') {
                    const { count } = await this.supabase
                        .from('mind_maps')
                        .select('*', { count: 'exact', head: true })
                        .gte('created_at', d.toISOString().split('T')[0])
                        .lt('created_at', new Date(d.getTime() + 86400000).toISOString().split('T')[0]);
                    values.push(count || 0);
                } else if (type === 'ai') {
                    const { count } = await this.supabase
                        .from('activity_logs')
                        .select('*', { count: 'exact', head: true })
                        .in('action', ['ai_generate', 'ai_expand'])
                        .gte('created_at', d.toISOString().split('T')[0])
                        .lt('created_at', new Date(d.getTime() + 86400000).toISOString().split('T')[0]);
                    values.push(count || 0);
                }
            }

            this.renderBarChart(container, { labels, values });

        } catch (err) {
            console.error('Chart error:', err);
        }
    }

    renderBarChart(container, data) {
        const { labels, values } = data;
        if (!labels || labels.length === 0) {
            container.innerHTML = '<div class="empty-state"><p>Sem dados disponíveis</p></div>';
            return;
        }

        const maxVal = Math.max(...values, 1);
        const width = 600;
        const height = 200;
        const padding = { top: 10, right: 10, bottom: 30, left: 40 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;
        const barW = chartW / labels.length * 0.6;
        const gap = chartW / labels.length * 0.4;

        let bars = '';
        let xLabels = '';

        values.forEach((v, i) => {
            const barH = (v / maxVal) * chartH;
            const x = padding.left + i * (chartW / labels.length) + gap / 2;
            const y = padding.top + chartH - barH;
            bars += `<rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="3" fill="url(#barGradient)" opacity="${0.5 + (v / maxVal) * 0.5}"/>`;
            xLabels += `<text x="${x + barW / 2}" y="${height - 5}" text-anchor="middle" font-size="9" fill="#64748b">${labels[i]}</text>`;
        });

        // Grid lines
        let gridLines = '';
        for (let i = 0; i <= 4; i++) {
            const y = padding.top + chartH * (1 - i / 4);
            gridLines += `<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" stroke="rgba(255,255,255,0.05)" stroke-width="1"/>`;
            gridLines += `<text x="${padding.left - 8}" y="${y + 4}" text-anchor="end" font-size="9" fill="#64748b">${Math.round(maxVal * i / 4)}</text>`;
        }

        container.innerHTML = `
            <svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
                <defs>
                    <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="#6366f1"/>
                        <stop offset="100%" stop-color="#a855f7"/>
                    </linearGradient>
                </defs>
                ${gridLines}
                ${bars}
                ${xLabels}
            </svg>
        `;
    }

    /* ─── USUÁRIOS ─── */
    async loadUsers(page = 1) {
        this.paginationState.users = page;
        try {
            const perPage = 15;
            const from = (page - 1) * perPage;
            const to = page * perPage - 1;

            let query = this.supabase.from('profiles').select('*', { count: 'exact' });

            // Filtro por busca
            const search = this.searchTerms.users;
            if (search) {
                query = query.ilike('email', `%${search}%`);
            }

            // Filtro por role
            if (this.filters.role) {
                query = query.eq('role', this.filters.role);
            }

            const { data: users, count: total, error } = await query
                .order('created_at', { ascending: false })
                .range(from, to);

            if (error) throw error;

            const totalPages = Math.max(1, Math.ceil((total || 0) / perPage));
            this.paginationTotal.users = totalPages;

            // Buscar contagem de mapas para cada usuario
            const userIds = (users || []).map(u => u.id);
            const mapCounts = {};
            if (userIds.length > 0) {
                const { data: maps } = await this.supabase
                    .from('mind_maps')
                    .select('user_id')
                    .in('user_id', userIds);

                if (maps) {
                    maps.forEach(m => {
                        mapCounts[m.user_id] = (mapCounts[m.user_id] || 0) + 1;
                    });
                }
            }

            this.renderUsersTable(users || [], mapCounts);
            this.renderPagination('users-pagination', page, totalPages, (p) => this.loadUsers(p));

        } catch (err) {
            console.error('Users error:', err);
            this.toast('Erro ao carregar usuários: ' + err.message, 'error');
        }
    }

    renderUsersTable(users, mapCounts) {
        const tbody = document.getElementById('users-tbody');
        if (!tbody) return;

        if (users.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" class="empty-state"><p>Nenhum usuário encontrado.</p></td></tr>';
            return;
        }

        tbody.innerHTML = users.map(u => {
            const initials = this._getInitials(u.email);
            const avatarColor = this._stringToColor(u.email);
            const isActive = u.last_sign_in && (Date.now() - new Date(u.last_sign_in).getTime()) < 7 * 86400000;
            const isOnline = false; // Verificado pela presenca em tempo real

            return `
                <tr>
                    <td>
                        <div class="user-cell">
                            <div class="user-avatar" style="background:${avatarColor}">${initials}</div>
                        </div>
                    </td>
                    <td><span class="user-email-link" onclick="adminDashboard.loadUserProfile('${u.id}')">${this._escapeHtml(u.email)}</span></td>
                    <td style="font-size:12px;color:var(--text-muted)">${this._formatDate(u.created_at)}</td>
                    <td style="font-size:12px;color:var(--text-muted)">${u.last_sign_in ? this._timeAgo(u.last_sign_in) : '—'}</td>
                    <td style="font-weight:600;color:var(--text-main)">${mapCounts[u.id] || 0}</td>
                    <td>
                        <span class="status-badge">
                            <span class="status-dot ${isActive ? 'online' : 'offline'}"></span>
                            ${isActive ? 'Ativo' : 'Inativo'}
                        </span>
                    </td>
                    <td>
                        <select class="role-select" data-user-id="${u.id}" onchange="adminDashboard.changeUserRole('${u.id}', this.value)">
                            <option value="user" ${u.role === 'user' ? 'selected' : ''}>Usuário</option>
                            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                        </select>
                    </td>
                    <td>
                        <div class="action-btns">
                            <button class="btn-table primary" onclick="adminDashboard.loadUserProfile('${u.id}')">Perfil</button>
                            <button class="btn-table danger" onclick="adminDashboard.deleteUser('${u.id}')">Excluir</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    /* ─── PERFIL DO USUÁRIO ─── */
    async loadUserProfile(userId) {
        this.switchSection('user-profile');
        const container = document.getElementById('user-profile-content');
        if (!container) return;

        this.showLoading('Carregando perfil...');
        try {
            const [profileRes, mapsRes, logsRes] = await Promise.all([
                this.supabase.from('profiles').select('*').eq('id', userId).single(),
                this.supabase.from('mind_maps').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
                this.supabase.from('activity_logs').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(30)
            ]);

            if (profileRes.error) throw profileRes.error;
            const profile = profileRes.data;
            const maps = mapsRes.data || [];
            const logs = logsRes.data || [];

            const initials = this._getInitials(profile.email);
            const avatarColor = this._stringToColor(profile.email);

            const mapsHtml = maps.length === 0
                ? '<p style="font-size:12px;color:var(--text-muted)">Nenhum mapa criado.</p>'
                : maps.map(m => `
                    <div class="profile-map-item">
                        <div>
                            <div class="map-name">${this._escapeHtml(m.name || 'Sem nome')}</div>
                            <div class="map-date">${this._formatDate(m.updated_at)} — ${m.data?.nodes?.length || 0} nós</div>
                        </div>
                        <button class="btn-table danger" onclick="adminDashboard.deleteMap('${m.id}')">Excluir</button>
                    </div>
                `).join('');

            const logsHtml = logs.length === 0
                ? '<p style="font-size:12px;color:var(--text-muted)">Nenhuma atividade recente.</p>'
                : logs.map(l => `
                    <div class="timeline-item">
                        <div class="timeline-dot ${l.action}"></div>
                        <div class="timeline-content">
                            <div class="action-label">${this._actionLabel(l.action)}</div>
                            ${l.details ? `<div class="action-detail">${this._escapeHtml(JSON.stringify(l.details))}</div>` : ''}
                            <div class="action-time">${this._timeAgo(l.created_at)}</div>
                        </div>
                    </div>
                `).join('');

            container.innerHTML = `
                <div class="profile-header">
                    <div class="profile-avatar-large" style="background:${avatarColor}">${initials}</div>
                    <div class="profile-info">
                        <h2>${this._escapeHtml(profile.display_name || 'Sem nome')}</h2>
                        <p class="profile-email">${this._escapeHtml(profile.email)}</p>
                        <div class="profile-meta">
                            <span>📅 Cadastro: ${this._formatDate(profile.created_at)}</span>
                            <span>🔑 Último login: ${profile.last_sign_in ? this._timeAgo(profile.last_sign_in) : '—'}</span>
                            <span><span class="role-badge ${profile.role}">${profile.role === 'admin' ? 'Admin' : 'Usuário'}</span></span>
                            <span>🗺️ ${maps.length} mapa${maps.length !== 1 ? 's' : ''}</span>
                        </div>
                    </div>
                </div>
                <div class="profile-grid">
                    <div class="profile-card">
                        <h3>Mapas</h3>
                        <div class="profile-maps-list">${mapsHtml}</div>
                    </div>
                    <div class="profile-card">
                        <h3>Atividade Recente</h3>
                        <div class="activity-timeline">${logsHtml}</div>
                    </div>
                </div>
            `;

            document.getElementById('section-title').textContent = 'Perfil do Usuário';
        } catch (err) {
            container.innerHTML = `<div class="empty-state"><p>Erro ao carregar perfil: ${this._escapeHtml(err.message)}</p></div>`;
        }
        this.hideLoading();
    }

    /* ─── LOGS / AUDITORIA ─── */
    async loadActivityLogs(page = 1) {
        this.paginationState.logs = page;
        try {
            const perPage = 25;
            const from = (page - 1) * perPage;
            const to = page * perPage - 1;

            let query = this.supabase.from('activity_logs').select('*', { count: 'exact' });

            if (this.searchTerms.logs) {
                query = query.ilike('user_id::text', `%${this.searchTerms.logs}%`);
            }
            if (this.filters.action) {
                query = query.eq('action', this.filters.action);
            }

            const { data: logs, count: total, error } = await query
                .order('created_at', { ascending: false })
                .range(from, to);

            if (error) throw error;

            const totalPages = Math.max(1, Math.ceil((total || 0) / perPage));
            this.paginationTotal.logs = totalPages;

            // Buscar emails dos usuarios nos logs
            const userIds = [...new Set((logs || []).map(l => l.user_id))];
            const userMap = {};
            if (userIds.length > 0) {
                const { data: profiles } = await this.supabase
                    .from('profiles')
                    .select('id, email')
                    .in('id', userIds);
                if (profiles) {
                    profiles.forEach(p => { userMap[p.id] = p.email; });
                }
            }

            this.renderLogsTable(logs || [], userMap);
            this.renderPagination('logs-pagination', page, totalPages, (p) => this.loadActivityLogs(p));

        } catch (err) {
            console.error('Logs error:', err);
            this.toast('Erro ao carregar logs: ' + err.message, 'error');
        }
    }

    renderLogsTable(logs, userMap) {
        const tbody = document.getElementById('logs-tbody');
        if (!tbody) return;

        if (logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="empty-state"><p>Nenhum log encontrado.</p></td></tr>';
            return;
        }

        tbody.innerHTML = logs.map(l => `
            <tr>
                <td style="font-size:12px;color:var(--text-muted);white-space:nowrap">${this._formatDate(l.created_at)}</td>
                <td style="font-size:12px">${this._escapeHtml(userMap[l.user_id] || l.user_id.substring(0, 8) + '...')}</td>
                <td><span class="action-badge ${l.action}">${this._actionLabel(l.action)}</span></td>
                <td><span class="log-detail-json" title="${this._escapeHtml(JSON.stringify(l.details || {}))}">${this._escapeHtml(JSON.stringify(l.details || {}))}</span></td>
                <td><span class="log-user-agent">${this._escapeHtml(l.os || '—')}</span></td>
            </tr>
        `).join('');
    }

    /* ─── PRESENÇA ─── */
    async loadPresence() {
        try {
            const twoMinutesAgo = new Date(Date.now() - 2 * 60000).toISOString();
            const { data: presences, error } = await this.supabase
                .from('user_presence')
                .select('*, profiles!inner(email)')
                .gte('last_seen', twoMinutesAgo)
                .neq('status', 'offline');

            if (error) throw error;

            this.renderPresenceCards(presences || []);
        } catch (err) {
            console.error('Presence error:', err);
        }
    }

    renderPresenceCards(presences) {
        const grid = document.getElementById('presence-grid');
        const countEl = document.getElementById('online-count-value');
        if (!grid) return;

        if (countEl) countEl.textContent = presences.length;

        if (presences.length === 0) {
            grid.innerHTML = '<div class="empty-state"><p>Nenhum usuário online no momento.</p></div>';
            return;
        }

        grid.innerHTML = presences.map(p => {
            const email = p.profiles?.email || 'Desconhecido';
            const initials = this._getInitials(email);
            const avatarColor = this._stringToColor(email);
            const duration = this._timeAgo(p.session_started_at);

            return `
                <div class="presence-card">
                    <div class="presence-avatar" style="background:${avatarColor}">
                        ${initials}
                        <span class="presence-status-dot ${p.status}"></span>
                    </div>
                    <div class="presence-info">
                        <div class="presence-name">${this._escapeHtml(email)}</div>
                        <div class="presence-page">${p.current_page || '—'}</div>
                        <div class="presence-time">🟢 online há ${duration}</div>
                    </div>
                </div>
            `;
        }).join('');
    }

    setupPresenceChannel() {
        try {
            this.presenceChannel = this.supabase
                .channel('admin-presence')
                .on('postgres_changes',
                    { event: '*', schema: 'public', table: 'user_presence' },
                    () => {
                        if (this.currentSection === 'presence') {
                            this.loadPresence();
                        }
                    }
                )
                .subscribe((status) => {
                    if (status !== 'SUBSCRIBED') {
                        console.warn('Presence channel status:', status);
                    }
                });
        } catch (err) {
            console.warn('Presence channel setup failed:', err);
        }
    }

    startHeartbeat() {
        this.heartbeatTimer = setInterval(async () => {
            try {
                await this.supabase
                    .from('user_presence')
                    .upsert({
                        user_id: this.user.id,
                        status: 'online',
                        last_seen: new Date().toISOString(),
                        current_page: 'admin',
                        last_activity: new Date().toISOString(),
                        session_started_at: this.sessionStart
                    }, { onConflict: 'user_id' });
            } catch (_) { /* silent */ }
        }, 30000);
    }

    cleanupPresence() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        if (this.presenceChannel) {
            this.supabase.removeChannel(this.presenceChannel);
            this.presenceChannel = null;
        }
    }

    /* ─── CONFIGURAÇÕES ─── */
    async loadSettings() {
        try {
            const { data, error } = await this.supabase
                .from('settings')
                .select('*')
                .eq('key', 'ai_config')
                .single();

            if (error && error.code !== 'PGRST116') throw error;

            const config = data?.value || {};
            const setVal = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.value = val !== undefined && val !== null ? val : '';
            };

            setVal('setting-ai-model', config.model || 'google/gemini-2.0-flash-001');
            setVal('setting-ai-temp', config.temperature ?? 0.4);
            setVal('setting-ai-tokens', config.max_tokens ?? 2048);
            setVal('setting-ai-prompt', config.system_prompt || '');

            const tempEl = document.getElementById('setting-ai-temp-value');
            if (tempEl) tempEl.textContent = config.temperature ?? 0.4;

        } catch (err) {
            console.error('Settings load error:', err);
            this.toast('Erro ao carregar configurações', 'error');
        }
    }

    async saveSetting(key) {
        try {
            let value = {};

            if (key === 'ai_config') {
                value = {
                    model: document.getElementById('setting-ai-model')?.value || '',
                    temperature: parseFloat(document.getElementById('setting-ai-temp')?.value || '0.4'),
                    max_tokens: parseInt(document.getElementById('setting-ai-tokens')?.value || '2048'),
                    system_prompt: document.getElementById('setting-ai-prompt')?.value || ''
                };
            }

            const { error } = await this.supabase
                .from('settings')
                .upsert({ key, value, updated_by: this.user.id }, { onConflict: 'key' });

            if (error) throw error;
            this.toast('Configuração salva!', 'success');

        } catch (err) {
            this.toast('Erro ao salvar: ' + err.message, 'error');
        }
    }

    /* ─── AÇÕES ADMIN ─── */
    async deleteUser(userId) {
        const confirmed = await this.confirmDialog(
            'Excluir Usuário',
            'Tem certeza que deseja excluir este usuário? Todos os mapas e dados associados serão removidos permanentemente. Esta ação não pode ser desfeita.'
        );
        if (!confirmed) return;

        try {
            const { error } = await this.supabase.from('profiles').delete().eq('id', userId);
            if (error) throw error;

            await this.supabase.from('activity_logs').insert([{
                user_id: this.user.id,
                action: 'delete_map',
                details: { deleted_user_id: userId, action: 'admin_delete_user' }
            }]);

            this.toast('Usuário excluído!', 'success');
            this.loadUsers(this.paginationState.users);
        } catch (err) {
            this.toast('Erro ao excluir: ' + err.message, 'error');
        }
    }

    async changeUserRole(userId, newRole) {
        try {
            const { error } = await this.supabase
                .from('profiles')
                .update({ role: newRole })
                .eq('id', userId);

            if (error) throw error;
            this.toast(`Função alterada para ${newRole === 'admin' ? 'Admin' : 'Usuário'}!`, 'success');
        } catch (err) {
            this.toast('Erro ao alterar função: ' + err.message, 'error');
            this.loadUsers(this.paginationState.users);
        }
    }

    async deleteMap(mapId) {
        const confirmed = await this.confirmDialog(
            'Excluir Mapa',
            'Tem certeza que deseja excluir este mapa? Esta ação não pode ser desfeita.'
        );
        if (!confirmed) return;

        try {
            const { error } = await this.supabase.from('mind_maps').delete().eq('id', mapId);
            if (error) throw error;

            this.toast('Mapa excluído!', 'success');
            // Recarregar perfil se estiver na pagina de perfil
            if (this.currentSection === 'user-profile') {
                const userId = document.querySelector('[data-user-id]')?.dataset.userId;
                if (userId) this.loadUserProfile(userId);
            }
        } catch (err) {
            this.toast('Erro ao excluir mapa: ' + err.message, 'error');
        }
    }

    /* ─── CONFIRM DIALOG ─── */
    confirmDialog(title, message) {
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'modal active';
            overlay.style.display = 'flex';
            overlay.innerHTML = `
                <div class="modal-content" style="max-width:400px;">
                    <div class="modal-header">
                        <h2>${this._escapeHtml(title)}</h2>
                    </div>
                    <div class="modal-body">
                        <p style="font-size:14px;color:var(--text-secondary);line-height:1.6">${this._escapeHtml(message)}</p>
                        <div class="confirm-actions">
                            <button class="btn-secondary-full" id="confirm-cancel">Cancelar</button>
                            <button class="btn-primary-full" id="confirm-ok" style="background:var(--accent-color);">Confirmar</button>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);

            overlay.querySelector('#confirm-cancel').onclick = () => {
                overlay.remove();
                resolve(false);
            };
            overlay.querySelector('#confirm-ok').onclick = () => {
                overlay.remove();
                resolve(true);
            };
            overlay.onclick = (e) => {
                if (e.target === overlay) {
                    overlay.remove();
                    resolve(false);
                }
            };
        });
    }

    /* ─── PAGINAÇÃO ─── */
    renderPagination(containerId, currentPage, totalPages, onChange) {
        const container = document.getElementById(containerId);
        if (!container) return;

        if (totalPages <= 1) {
            container.innerHTML = '';
            return;
        }

        let html = '';
        html += `<button class="page-btn ${currentPage <= 1 ? 'disabled' : ''}" ${currentPage > 1 ? `onclick="adminDashboard.${onChange.name ? '' : ''}"` : ''}>`;

        // Previous
        html += `<button class="page-btn ${currentPage <= 1 ? 'disabled' : ''}" onclick="adminDashboard._pageClick(${currentPage - 1}, '${containerId.replace('-pagination', '')}')">‹</button>`;

        // Pages
        const start = Math.max(1, currentPage - 2);
        const end = Math.min(totalPages, currentPage + 2);
        for (let i = start; i <= end; i++) {
            html += `<button class="page-btn ${i === currentPage ? 'active' : ''}" onclick="adminDashboard._pageClick(${i}, '${containerId.replace('-pagination', '')}')">${i}</button>`;
        }

        // Next
        html += `<button class="page-btn ${currentPage >= totalPages ? 'disabled' : ''}" onclick="adminDashboard._pageClick(${currentPage + 1}, '${containerId.replace('-pagination', '')}')">›</button>`;

        html += `<span class="page-info">${currentPage} de ${totalPages}</span>`;
        container.innerHTML = html;
    }

    _pageClick(page, type) {
        if (type === 'users') {
            this.loadUsers(page);
        } else if (type === 'logs') {
            this.loadActivityLogs(page);
        }
    }

    /* ─── HELPERS ─── */
    toast(message, type = 'info') {
        const container = document.getElementById('admin-toast-container');
        if (!container) return;
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        el.textContent = message;
        container.appendChild(el);
        setTimeout(() => el.remove(), 2800);
    }

    showLoading(title = 'Carregando...', message = 'Buscando dados do servidor') {
        const overlay = document.getElementById('admin-loading-overlay');
        document.getElementById('admin-loading-title').textContent = title;
        document.getElementById('admin-loading-message').textContent = message;
        overlay.classList.add('active');
    }

    hideLoading() {
        document.getElementById('admin-loading-overlay').classList.remove('active');
    }

    updateLastUpdate() {
        const el = document.getElementById('last-update');
        if (el) el.textContent = `Última atualização: ${new Date().toLocaleTimeString('pt-BR')}`;
    }

    _escapeHtml(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    _getInitials(email) {
        if (!email) return '?';
        const name = email.split('@')[0];
        return name.substring(0, 2).toUpperCase();
    }

    _stringToColor(str) {
        if (!str) return '#6366f1';
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = str.charCodeAt(i) + ((hash << 5) - hash);
        }
        const colors = ['#6366f1', '#a855f7', '#10b981', '#f59e0b', '#3b82f6', '#ec4899', '#06b6d4', '#f97316', '#8b5cf6', '#14b8a6'];
        return colors[Math.abs(hash) % colors.length];
    }

    _formatNumber(num) {
        if (num === undefined || num === null) return '0';
        return num.toLocaleString('pt-BR');
    }

    _formatDate(iso) {
        if (!iso) return '—';
        try {
            return new Date(iso).toLocaleString('pt-BR', {
                day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit'
            });
        } catch {
            return '—';
        }
    }

    _timeAgo(iso) {
        if (!iso) return '—';
        const diff = Date.now() - new Date(iso).getTime();
        const sec = Math.floor(diff / 1000);
        if (sec < 60) return `${sec}s`;
        const min = Math.floor(sec / 60);
        if (min < 60) return `${min}min`;
        const hrs = Math.floor(min / 60);
        if (hrs < 24) return `${hrs}h${min % 60}min`;
        const days = Math.floor(hrs / 24);
        return `${days}d`;
    }

    _actionLabel(action) {
        const labels = {
            login: 'Login', logout: 'Logout', signup: 'Cadastro',
            create_map: 'Criar Mapa', update_map: 'Editar Mapa', delete_map: 'Excluir Mapa',
            export: 'Exportar', import: 'Importar',
            ai_generate: 'IA Gerar', ai_expand: 'IA Expandir',
            error: 'Erro'
        };
        return labels[action] || action;
    }

    _debounce(fn, ms) {
        let timer;
        return (...args) => {
            clearTimeout(timer);
            timer = setTimeout(() => fn(...args), ms);
        };
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.adminDashboard = new AdminDashboard();
});