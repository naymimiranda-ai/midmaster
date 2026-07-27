/**
 * Classe principal que gerencia o estado, a renderização e as interações do Mapa Mental.
 */
class MindMap {
    constructor() {
        this.app = document.getElementById('app');
        this.canvas = document.getElementById('canvas');
        this.svgLayer = document.getElementById('svg-layer');
        this.zoomIndicator = document.getElementById('zoom-indicator');
        this.sidePanel = document.getElementById('side-panel');
        
        // Supabase Config — Publishable Key (segura para frontend)
        this.supabaseUrl = 'https://oqogivdkdcblopqfvulg.supabase.co';
        this.supabaseKey = 'sb_publishable_TMWkmPQM8yJNouFX6vQt4g_ssHhRuXN';
        this.supabase = supabase.createClient(this.supabaseUrl, this.supabaseKey, {
            auth: {
                autoRefreshToken: true,
                persistSession: true,
                detectSessionInUrl: true
            }
        });
        
        // Estado do usuário
        this.user = null;
        
        // Estado do mapa atual
        this.nodes = [];
        this.scale = 1;
        this.offsetX = -5000 + window.innerWidth / 2;
        this.offsetY = -5000 + window.innerHeight / 2;
        
        // Estado de interação
        this.isPanning = false;
        this.panStartX = 0;
        this.panStartY = 0;
        
        this.draggedNode = null;
        this.selectedNodeId = null;
        this.dragStartX = 0;
        this.dragStartY = 0;

        // Paleta de cores premium
        this.palette = [
            '#ffffff', '#f8fafc', '#f1f5f9', '#e2e8f0', '#cbd5e1',
            '#6366f1', '#a855f7', '#f59e0b', '#10b981', '#3b82f6',
            '#4f46e5', '#8b5cf6', '#d946ef', '#f43f5e', '#1e293b'
        ];

        // ─── Chave da API (OpenRouter) ───
        this.OPENROUTER_KEY = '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';

        // Gerenciamento de Projetos
        this.projects = [];
        this.currentProjectId = null;
        this.currentProjectName = "Meu Mapa Mental";
        
        this.init();
    }

    async init() {
        this.setupAuth();
        await this.checkUser();
        
        this.loadProjects();
        this.loadState();
        
        if (this.nodes.length === 0) {
            this.createNode(5000, 5000, 'Nó Central', null);
        }
        
        this.updateCanvasTransform();
        this.render();
        this.setupEventListeners();
        this.setupPanel();
        this.setupLibraryListeners();
        this.updateProjectNameDisplay();
        this.updateNodeCount();
    }

    async checkUser() {
        try {
            const { data: { user }, error } = await this.supabase.auth.getUser();
            if (error) throw error;
            this.user = user;
        } catch (err) {
            console.warn('Erro ao verificar sessão:', err.message);
            this.user = null;
        }

        const authOverlay = document.getElementById('auth-overlay');
        const logoutBtn = document.getElementById('btn-logout');

        if (this.user) {
            authOverlay.classList.remove('active');
            if (logoutBtn) {
                logoutBtn.style.display = 'flex';
                logoutBtn.title = `Sair (${this.user.email})`;
            }
            await this._logActivity('login', { method: 'session_restore' });
            this.toast(`Bem-vindo, ${this.user.email.split('@')[0]}!`, 'success');
        } else {
            authOverlay.classList.add('active');
            if (logoutBtn) logoutBtn.style.display = 'none';
        }
    }

    /** Logout — limpa sessão e retorna ao login */
    async signOut() {
        this.showLoading('Saindo...', 'Encerrando sessão');
        try {
            await this._logActivity('logout', {});
            const { error } = await this.supabase.auth.signOut();
            if (error) throw error;
            this.user = null;
            this.projects = [];
            this.nodes = [];
            this.currentProjectId = null;
            this.currentProjectName = "Meu Mapa Mental";
            this.canvas.querySelectorAll('.node').forEach(n => n.remove());
            this.svgLayer.innerHTML = '';
            this.createNode(5000, 5000, 'Nó Central', null);
            this.render();
            this.updateProjectNameDisplay();
            this.updateNodeCount();
            localStorage.removeItem('mindmap-active-state');
            this.toast('Sessão encerrada.', 'info');
        } catch (err) {
            this.toast('Erro ao sair: ' + err.message, 'error');
        } finally {
            this.hideLoading();
            document.getElementById('auth-overlay').classList.add('active');
            document.getElementById('btn-logout').style.display = 'none';
        }
    }

    /** Entrar em modo visitante — usar o app sem login (dados salvos localmente) */
    enterGuestMode() {
        this.user = null;
        document.getElementById('auth-overlay').classList.remove('active');
        const logoutBtn = document.getElementById('btn-logout');
        if (logoutBtn) logoutBtn.style.display = 'none';
        this.toast('Modo visitante — seus mapas serão salvos apenas localmente.', 'info');
    }

    setupAuth() {
        const emailInput = document.getElementById('auth-email');
        const passInput = document.getElementById('auth-password');
        const submitBtn = document.getElementById('btn-auth-submit');
        const toggleLink = document.getElementById('auth-toggle-link');
        const toggleMsg = document.getElementById('auth-toggle-msg');
        const titleText = document.getElementById('auth-title-text');
        const subtitleText = document.getElementById('auth-subtitle');

        let mode = 'login'; // 'login' ou 'signup'

        const toggleMode = (e) => {
            if (e) e.preventDefault();
            if (mode === 'login') {
                mode = 'signup';
                titleText.textContent = 'Criar uma Conta';
                subtitleText.textContent = 'Comece a salvar seus mapas na nuvem gratuitamente.';
                submitBtn.textContent = 'Criar Conta Grátis';
                toggleMsg.textContent = 'Já tem uma conta?';
                toggleLink.textContent = 'Faça Login';
            } else {
                mode = 'login';
                titleText.textContent = 'Acesse sua Conta';
                subtitleText.textContent = 'Sincronize seus mapas na nuvem e use a IA sem limites.';
                submitBtn.textContent = 'Entrar';
                toggleMsg.textContent = 'Não tem uma conta?';
                toggleLink.textContent = 'Cadastre-se grátis';
            }
        };

        if (toggleLink) {
            toggleLink.onclick = toggleMode;
        }

        // Botão "Continuar sem login"
        const guestBtn = document.getElementById('btn-auth-guest');
        if (guestBtn) {
            guestBtn.onclick = () => this.enterGuestMode();
        }

        const validateEmail = (email) => {
            return String(email)
                .toLowerCase()
                .match(
                    /^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|.(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/
                );
        };

        if (submitBtn) {
            submitBtn.onclick = async () => {
                const email = emailInput.value.trim();
                const password = passInput.value;

                if (!email || !password) {
                    this.toast('Por favor, preencha o e-mail e a senha.', 'error');
                    return;
                }

                // Verificar conectividade
                if (!navigator.onLine) {
                    this.toast('Você está offline. Conecte-se à internet para acessar sua conta.', 'error');
                    return;
                }

                try {
                    if (mode === 'login') {
                        this.showLoading('Entrando...', 'Validando suas credenciais');
                        const { data, error } = await this.supabase.auth.signInWithPassword({
                            email,
                            password
                        });
                        this.hideLoading();
                        if (error) {
                            // Mensagens amigáveis
                            const friendlyMsg = this._friendlyAuthError(error.message);
                            this.toast(friendlyMsg, 'error');
                        } else {
                            await this.checkUser();
                            await this._logActivity('login', { method: 'email' });
                            this.loadProjects();
                        }
                    } else {
                        if (!validateEmail(email)) {
                            this.toast('Por favor, insira um e-mail válido.', 'error');
                            return;
                        }

                        if (password.length < 6) {
                            this.toast('A senha deve ter pelo menos 6 caracteres.', 'error');
                            return;
                        }

                        this.showLoading('Criando conta...', 'Isso levará apenas um segundo');
                        const { data, error } = await this.supabase.auth.signUp({
                            email,
                            password
                        });
                        this.hideLoading();
                        if (error) {
                            const friendlyMsg = this._friendlyAuthError(error.message);
                            this.toast(friendlyMsg, 'error');
                        } else {
                            if (data?.session) {
                                await this.checkUser();
                                await this._logActivity('signup', { email });
                                this.loadProjects();
                            } else {
                                this.toast('Verifique seu e-mail para confirmar o cadastro!', 'info');
                            }
                        }
                    }
                } catch (err) {
                    this.hideLoading();
                    if (err.message && err.message.includes('Failed to fetch')) {
                        this.toast('Erro de conexão. Verifique sua internet e tente novamente.', 'error');
                    } else {
                        this.toast('Erro inesperado: ' + (err.message || 'tente novamente'), 'error');
                    }
                    console.error('Auth error:', err);
                }
            };
        }
    }

    /** Traduzir erros de autenticação para mensagens amigáveis */
    _friendlyAuthError(message) {
        const map = {
            'Invalid login credentials': 'E-mail ou senha incorretos.',
            'Email not confirmed': 'Confirme seu e-mail antes de fazer login. Verifique sua caixa de entrada.',
            'Invalid email': 'Formato de e-mail inválido.',
            'User already registered': 'Este e-mail já possui cadastro. Faça login.',
            'Password should be at least 6 characters': 'A senha deve ter pelo menos 6 caracteres.',
            'Failed to fetch': 'Erro de conexão com o servidor. Verifique sua internet.',
            'Auth session missing': 'Sessão expirada. Faça login novamente.',
            'Invalid JWT': 'Sessão inválida. Faça login novamente.',
            'JWT expired': 'Sessão expirada. Faça login novamente.',
            'Email rate limit exceeded': 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
            'New email address cannot be same as existing email': 'O novo e-mail é igual ao atual.',
            'Unauthorized': 'Acesso não autorizado. Verifique suas credenciais.'
        };
        // Procura por substring também
        for (const [key, val] of Object.entries(map)) {
            if (message.toLowerCase().includes(key.toLowerCase())) return val;
        }
        return message; // fallback para mensagem original
    }

    /** Toast notification system — replaces alert() */
    toast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        if (!container) return;
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        el.textContent = message;
        container.appendChild(el);
        setTimeout(() => el.remove(), 2800);
    }

    /** Log user activity to the audit trail (activity_logs table) */
    async _logActivity(action, details = {}) {
        if (!this.user) return;
        try {
            const ua = navigator.userAgent;
            let os = 'Unknown';
            if (ua.includes('Windows')) os = 'Windows';
            else if (ua.includes('Mac')) os = 'macOS';
            else if (ua.includes('Linux')) os = 'Linux';
            else if (ua.includes('Android')) os = 'Android';
            else if (ua.includes('iOS')) os = 'iOS';

            await this.supabase.from('activity_logs').insert([{
                user_id: this.user.id,
                action,
                details,
                user_agent: ua.substring(0, 255),
                os
            }]);
        } catch (err) {
            console.warn('Activity log failed:', err.message);
        }
    }

    /** Update the project name in the top bar */
    updateProjectNameDisplay() {
        const el = document.getElementById('project-name-display');
        if (el) el.textContent = this.currentProjectName || 'Meu Mapa Mental';
    }

    /** Update node counter in status bar */
    updateNodeCount() {
        const el = document.getElementById('node-count');
        if (el) {
            const svg = el.querySelector('svg');
            const svgHTML = svg ? svg.outerHTML : '';
            el.innerHTML = svgHTML + ` ${this.nodes.length} nó${this.nodes.length !== 1 ? 's' : ''}`;
        }
    }

    async loadProjects() {
        if (!this.user) {
            const saved = localStorage.getItem('mindmap-projects');
            this.projects = saved ? JSON.parse(saved) : [];
            this.renderLibrary();
            return;
        }

        try {
            const { data, error } = await this.supabase
                .from('mind_maps')
                .select('*')
                .order('updated_at', { ascending: false });

            if (error) {
                // Se for erro de tabela não existir, fallback silencioso
                if (error.message && error.message.includes('does not exist')) {
                    this.projects = [];
                    this.renderLibrary();
                    return;
                }
                throw error;
            }

            this.projects = (data || []).map(p => ({
                id: p.id,
                name: p.name || 'Sem nome',
                createdAt: p.created_at || p.updated_at || new Date().toISOString(),
                data: p.data
            }));
            this.renderLibrary();
        } catch (err) {
            console.warn('Erro ao carregar projetos:', err.message);
            this.toast('Não foi possível carregar seus mapas da nuvem.', 'error');
            // Fallback para localStorage
            const saved = localStorage.getItem('mindmap-projects');
            this.projects = saved ? JSON.parse(saved) : [];
            this.renderLibrary();
        }
    }

    async saveCurrentProject() {
        if (!this.user) {
            this.toast('Acesse sua conta para salvar na nuvem!', 'info');
            this._saveLocal();
            return;
        }

        if (!navigator.onLine) {
            this.toast('Offline. Salvando localmente.', 'info');
            this._saveLocal();
            return;
        }

        this.showLoading('Salvando...', 'Sincronizando com a nuvem');

        const projectData = {
            name: this.currentProjectName,
            data: { nodes: this.nodes },
            user_id: this.user.id
        };

        try {
            let result;
            if (this.currentProjectId && !this.currentProjectId.startsWith('local-')) {
                result = await this.supabase
                    .from('mind_maps')
                    .update(projectData)
                    .eq('id', this.currentProjectId);
            } else {
                result = await this.supabase
                    .from('mind_maps')
                    .insert([projectData])
                    .select();

                if (!result.error && result.data && result.data.length > 0) {
                    this.currentProjectId = result.data[0].id;
                }
            }

            this.hideLoading();

            if (result && result.error) {
                // Se for erro de sessão expirada
                if (result.error.message && (
                    result.error.message.includes('JWT') ||
                    result.error.message.includes('session') ||
                    result.error.message.includes('Auth')
                )) {
                    this.toast('Sessão expirada. Faça login novamente.', 'error');
                    this.user = null;
                    document.getElementById('auth-overlay').classList.add('active');
                    document.getElementById('btn-logout').style.display = 'none';
                } else {
                    this.toast('Erro ao salvar: ' + result.error.message, 'error');
                }
                // Fallback: salva localmente
                this._saveLocal();
            } else {
                this.toast('Mapa sincronizado!', 'success');
                await this._logActivity(this.currentProjectId ? 'update_map' : 'create_map', { map_name: this.currentProjectName });
                await this.loadProjects();
                this.saveState();
            }
        } catch (err) {
            this.hideLoading();
            if (err.message && err.message.includes('Failed to fetch')) {
                this.toast('Erro de conexão ao salvar. Dados salvos localmente.', 'error');
            } else {
                this.toast('Erro ao salvar: ' + (err.message || 'tente novamente'), 'error');
            }
            this._saveLocal();
            console.error('Save error:', err);
        }
    }

    _saveLocal() {
        if (!this.currentProjectId) {
            this.currentProjectId = 'local-' + Date.now();
        }
        const project = {
            id: this.currentProjectId,
            name: this.currentProjectName,
            createdAt: new Date().toISOString(),
            data: { nodes: JSON.parse(JSON.stringify(this.nodes)) }
        };
        const idx = this.projects.findIndex(p => p.id === this.currentProjectId);
        if (idx !== -1) this.projects[idx] = project;
        else this.projects.push(project);
        
        localStorage.setItem('mindmap-projects', JSON.stringify(this.projects));
        this.saveState();
        this.toast('Salvo localmente!', 'success');
    }

    setupEventListeners() {
        this.app.addEventListener('mousedown', (e) => {
            if (e.target.id === 'app' || e.target.id === 'canvas-container' || e.target.id === 'canvas') {
                this.isPanning = true;
                this.panStartX = e.clientX - this.offsetX;
                this.panStartY = e.clientY - this.offsetY;
                this.deselectNode();
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (this.isPanning) {
                this.offsetX = e.clientX - this.panStartX;
                this.offsetY = e.clientY - this.panStartY;
                this.updateCanvasTransform();
            } else if (this.draggedNode) {
                const node = this.nodes.find(n => n.id === this.draggedNode.id);
                if (node) {
                    node.x = (e.clientX - this.dragStartX) / this.scale;
                    node.y = (e.clientY - this.dragStartY) / this.scale;
                    this.updateNodeElement(node);
                    this.renderPaths();
                }
            }
        });

        window.addEventListener('mouseup', () => {
            this.isPanning = false;
            if (this.draggedNode) {
                this.draggedNode = null;
                this.saveState();
            }
        });

        this.app.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = -e.deltaY;
            const factor = Math.pow(1.1, delta / 100);
            const newScale = Math.min(Math.max(this.scale * factor, 0.1), 5);
            const mouseX = e.clientX;
            const mouseY = e.clientY;
            this.offsetX = mouseX - (mouseX - this.offsetX) * (newScale / this.scale);
            this.offsetY = mouseY - (mouseY - this.offsetY) * (newScale / this.scale);
            this.scale = newScale;
            this.updateCanvasTransform();
            this.zoomIndicator.innerHTML = this.zoomIndicator.querySelector('svg').outerHTML + ` ${Math.round(this.scale * 100)}%`;
        }, { passive: false });

        // Controls
        document.getElementById('btn-recenter').addEventListener('click', (e) => {
            e.stopPropagation();
            this.recenter();
        });
        // btn-clear handled by onclick in HTML to avoid duplication
        document.getElementById('close-panel').addEventListener('click', (e) => {
            e.stopPropagation();
            this.deselectNode();
        });
        
        // Import
        document.getElementById('btn-import').addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            document.getElementById('import-input').click();
        });
        document.getElementById('import-input').addEventListener('change', (e) => this.handleImport(e));

        // Export dropdown toggle
        const exportBtn = document.getElementById('btn-export');
        const exportMenu = document.getElementById('export-menu');
        exportBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            exportMenu.classList.toggle('open');
        });
        // Close dropdown when clicking outside
        document.addEventListener('click', (e) => {
            if (!e.target.closest('#export-dropdown')) {
                exportMenu.classList.remove('open');
            }
        });
        // Export JSON
        document.getElementById('export-json').addEventListener('click', (e) => {
            e.stopPropagation();
            exportMenu.classList.remove('open');
            this.exportMap();
        });
        // Export PNG
        document.getElementById('export-png').addEventListener('click', (e) => {
            e.stopPropagation();
            exportMenu.classList.remove('open');
            this.exportPNG();
        });
        // Copy Image
        document.getElementById('export-copy-png').addEventListener('click', (e) => {
            e.stopPropagation();
            exportMenu.classList.remove('open');
            this.copyImageToClipboard();
        });

        window.addEventListener('resize', () => this.updateCanvasTransform());

        // Botão "Gerar Mapa Mental com IA" no modal de texto
        const btnGenerateText = document.getElementById('btn-generate-from-text');
        if (btnGenerateText) {
            btnGenerateText.addEventListener('click', () => {
                const text = document.getElementById('ai-text-input').value.trim();
                if (!text) {
                    this.toast('Digite ou cole algum conteúdo primeiro.', 'error');
                    return;
                }
                document.getElementById('modal-ai-text').classList.remove('active');
                this.processWithAI(text);
            });
        }

        // Listener do input de arquivo para IA
        const aiFileInput = document.getElementById('ai-file-input');
        if (aiFileInput) {
            aiFileInput.addEventListener('change', (e) => this.handleAIFileUpload(e));
        }
    }

    setupLibraryListeners() {
        const modal = document.getElementById('modal-library');
        const closeBtn = document.getElementById('close-library');
        const newMapBtn = document.getElementById('btn-new-map');
        const searchInput = document.getElementById('library-search');

        if (closeBtn && modal) {
            closeBtn.onclick = () => modal.classList.remove('active');
        }
        
        window.addEventListener('click', (e) => {
            if (e.target === modal) modal.classList.remove('active');
        });

        if (newMapBtn) {
            newMapBtn.onclick = () => {
                this.createNewProject();
            };
        }

        if (searchInput) {
            searchInput.oninput = () => this.renderLibrary();
        }
    }

    async openProject(id) {
        try {
            if (!this.user || id.startsWith('local-')) {
                const project = this.projects.find(p => p.id === id);
                if (project) {
                    this.nodes = JSON.parse(JSON.stringify(project.data.nodes));
                    this.currentProjectId = project.id;
                    this.currentProjectName = project.name;
                    this.updateProjectNameDisplay();
                    this.render();
                    document.getElementById('modal-library').classList.remove('active');
                    this.toast('Mapa carregado!');
                    this.saveState();
                } else {
                    this.toast('Projeto não encontrado.', 'error');
                }
                return;
            }

            this.showLoading('Abrindo...', 'Carregando dados da nuvem');
            const { data, error } = await this.supabase
                .from('mind_maps')
                .select('*')
                .eq('id', id)
                .single();

            this.hideLoading();
            if (error) throw error;

            if (data) {
                // Garantir compatibilidade de estrutura
                const nodesData = data.data && data.data.nodes ? data.data.nodes : (Array.isArray(data.data) ? data.data : []);
                this.nodes = nodesData;
                this.currentProjectId = data.id;
                this.currentProjectName = data.name || 'Sem nome';
                this.updateProjectNameDisplay();
                this.render();
                document.getElementById('modal-library').classList.remove('active');
                this.toast('Mapa sincronizado carregado!', 'success');
                this.saveState();
                this.updateNodeCount();
            } else {
                this.toast('Projeto não encontrado na nuvem.', 'error');
            }
        } catch (err) {
            this.hideLoading();
            if (err.message && err.message.includes('JWT')) {
                this.toast('Sessão expirada. Faça login novamente.', 'error');
                this.user = null;
                document.getElementById('auth-overlay').classList.add('active');
            } else {
                this.toast('Erro ao abrir mapa: ' + (err.message || 'tente novamente'), 'error');
            }
            console.error('Open project error:', err);
        }
    }

    async deleteProject(id, event) {
        if (event) event.stopPropagation();
        if (!confirm('Tem certeza que deseja excluir este mapa?')) return;

        try {
            if (!this.user || id.startsWith('local-')) {
                this.projects = this.projects.filter(p => p.id !== id);
                localStorage.setItem('mindmap-projects', JSON.stringify(this.projects));
                this.renderLibrary();
                this.toast('Mapa excluído localmente');
                return;
            }

            const { error } = await this.supabase
                .from('mind_maps')
                .delete()
                .eq('id', id);

            if (error) throw error;

            this.toast('Mapa removido da nuvem!', 'success');
            await this._logActivity('delete_map', { map_id: id });
            await this.loadProjects();
        } catch (err) {
            if (err.message && err.message.includes('JWT')) {
                this.toast('Sessão expirada. Faça login novamente.', 'error');
                this.user = null;
                document.getElementById('auth-overlay').classList.add('active');
            } else {
                this.toast('Erro ao excluir: ' + (err.message || 'tente novamente'), 'error');
            }
            console.error('Delete project error:', err);
        }
    }

    createNewProject() {
        this.nodes = [];
        this.currentProjectId = null;
        this.currentProjectName = "Novo Mapa Mental";
        this.createNode(5000, 5000, 'Nó Central', null);
        this.updateProjectNameDisplay();
        this.render();
        this.saveState();
    }

    setupPanel() {
        const bgGrid = document.getElementById('bg-color-grid');
        const textGrid = document.getElementById('text-color-grid');

        this.palette.forEach(color => {
            const bgSwatch = document.createElement('div');
            bgSwatch.className = 'color-swatch';
            bgSwatch.style.backgroundColor = color;
            bgSwatch.onclick = () => this.updateSelectedNodeStyle({ bg: color });
            bgGrid.appendChild(bgSwatch);

            const textSwatch = document.createElement('div');
            textSwatch.className = 'color-swatch';
            textSwatch.style.backgroundColor = color;
            textSwatch.onclick = () => this.updateSelectedNodeStyle({ text: color });
            textGrid.appendChild(textSwatch);
        });

        document.getElementById('bg-color-picker').oninput = (e) => this.updateSelectedNodeStyle({ bg: e.target.value });
        document.getElementById('border-color-picker').oninput = (e) => this.updateSelectedNodeStyle({ borderColor: e.target.value });
        document.getElementById('border-width-range').oninput = (e) => this.updateSelectedNodeStyle({ borderWidth: parseInt(e.target.value) });
        document.getElementById('line-color-picker').oninput = (e) => this.updateSelectedNodeStyle({ lineColor: e.target.value });
        document.getElementById('line-width-range').oninput = (e) => this.updateSelectedNodeStyle({ lineWidth: parseInt(e.target.value) });

        document.querySelectorAll('[data-shape]').forEach(btn => {
            btn.onclick = () => {
                const shape = btn.getAttribute('data-shape');
                let radius = 12;
                if (shape === 'rect') radius = 0;
                if (shape === 'pill') radius = 50;
                if (shape === 'round') radius = 12;
                this.updateSelectedNodeStyle({ borderRadius: radius, shape: shape });
            };
        });

        document.querySelectorAll('[data-line-type]').forEach(btn => {
            btn.onclick = () => this.updateSelectedNodeStyle({ lineType: btn.getAttribute('data-line-type') });
        });

        const btnExpand = document.getElementById('btn-expand-ai');
        if (btnExpand) {
            btnExpand.onclick = () => this.expandWithAI();
        }
    }

    async expandWithAI() {
        if (!this.selectedNodeId) {
            this.toast('Selecione um nó para expandir!', 'info');
            return;
        }

        const node = this.nodes.find(n => n.id === this.selectedNodeId);
        if (!node) return;

        this.showLoading('IA Pensando...', `Gerando ideias para: "${node.text}"`);

        try {
            const prompt = `Gere 3 a 5 subtópicos curtos e relevantes para o tema: "${node.text}". 
            Retorne APENAS um array JSON de strings. Exemplo: ["Subtópico 1", "Subtópico 2"]`;

            const apiKey = this.OPENROUTER_KEY;
            if (!apiKey) {
                this.hideLoading();
                this.toast('Chave da IA não configurada.', 'error');
                this.openAIModal();
                return;
            }

            const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${apiKey}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    "model": "openrouter/auto",
                    "messages": [{ "role": "user", "content": prompt }]
                })
            });

            const data = await response.json();
            if (data.error) throw new Error(data.error.message || 'Erro na API');
            const content = data.choices[0].message.content;
            
            // Extrair JSON
            const jsonMatch = content.match(/\[.*\]/s);
            if (jsonMatch) {
                const subtopics = JSON.parse(jsonMatch[0]);
                subtopics.forEach((topic, i) => {
                    this.createChildNode(node, topic);
                });
                this.toast(`${subtopics.length} novos nós gerados!`, 'success');
            } else {
                throw new Error("Não foi possível extrair os subtópicos.");
            }
        } catch (error) {
            console.error(error);
            this.toast('Erro na IA: ' + error.message, 'error');
        } finally {
            this.hideLoading();
        }
    }

    createChildNode(parentNode, text = 'Novo Nó') {
        const offset = 200;
        const angle = Math.random() * Math.PI * 2;
        const x = parentNode.x + Math.cos(angle) * offset;
        const y = parentNode.y + Math.sin(angle) * offset;
        
        const child = this.createNode(x, y, text, parentNode.id);
        
        // Estilo baseado no pai mas levemente diferente
        if (parentNode.style) {
            child.style = JSON.parse(JSON.stringify(parentNode.style));
            // Mudar cor se não for branco
            if (child.style.bg !== '#ffffff') {
                // Lógica simples de variação de cor poderia ser aqui
            }
        }
        
        this.render();
        return child;
    }

    createNode(x, y, text, parentId) {
        const node = {
            id: 'node-' + Date.now() + Math.random().toString(36).substr(2, 5),
            x,
            y,
            text,
            parentId,
            collapsed: false,
            style: {
                bg: '#ffffff',
                text: '#1e293b',
                borderColor: '#e2e8f0',
                borderWidth: 1,
                borderRadius: 12,
                shape: 'round',
                lineColor: '#cbd5e1',
                lineWidth: 2,
                lineType: 'curved'
            }
        };
        this.nodes.push(node);
        this.renderNode(node);
        this.render();
        this.saveState();
        this.updateNodeCount();
        return node;
    }

    renderNode(node) {
        if (document.getElementById(node.id)) return;

        const el = document.createElement('div');
        el.className = 'node';
        el.id = node.id;
        this.applyNodeStyle(el, node);

        const content = document.createElement('div');
        content.className = 'node-content';
        content.contentEditable = true;
        content.innerText = node.text;
        content.style.color = node.style.text;
        
        content.addEventListener('mousedown', (e) => e.stopPropagation());
        content.addEventListener('blur', () => {
            node.text = content.innerText;
            this.saveState();
            this.renderPaths();
        });

        const actions = document.createElement('div');
        actions.className = 'node-actions';
        
        const btnAdd = document.createElement('button');
        btnAdd.className = 'btn-add';
        btnAdd.innerText = '+';
        btnAdd.onclick = (e) => {
            e.stopPropagation();
            this.createChildNode(node);
        };

        actions.appendChild(btnAdd);
        el.appendChild(content);
        el.appendChild(actions);

        // Botao deletar — apenas para nos que nao sao o no central
        if (node.parentId) {
            const btnDelete = document.createElement('button');
            btnDelete.className = 'btn-delete';
            btnDelete.innerText = '×';
            btnDelete.onclick = (e) => {
                e.stopPropagation();
                this.deleteNode(node.id);
            };
            el.appendChild(btnDelete);
        }

        el.addEventListener('mousedown', (e) => {
            if (e.target.className === 'btn-add' || e.target.className === 'btn-delete' || e.target.className === 'btn-collapse' || e.target.contentEditable === 'true') return;
            e.stopPropagation();
            this.selectNode(node.id);
            this.draggedNode = { id: node.id };
            this.dragStartX = e.clientX - node.x * this.scale;
            this.dragStartY = e.clientY - node.y * this.scale;
            el.classList.add('dragging');
        });

        el.addEventListener('mouseup', () => {
            el.classList.remove('dragging');
        });

        this.canvas.appendChild(el);
    }

    applyNodeStyle(el, node) {
        el.style.left = `${node.x}px`;
        el.style.top = `${node.y}px`;
        el.style.backgroundColor = node.style.bg;
        el.style.borderColor = node.style.borderColor;
        el.style.borderWidth = `${node.style.borderWidth}px`;
        el.style.borderRadius = `${node.style.borderRadius}px`;
        const content = el.querySelector('.node-content');
        if (content) content.style.color = node.style.text;
    }

    updateCollapseButtons() {
        this.nodes.forEach(node => {
            const el = document.getElementById(node.id);
            if (!el) return;

            const hasChildren = this.nodes.some(n => n.parentId === node.id);
            let btnCollapse = el.querySelector('.btn-collapse');

            if (hasChildren) {
                if (!btnCollapse) {
                    btnCollapse = document.createElement('div');
                    btnCollapse.className = 'btn-collapse';
                    btnCollapse.onclick = (e) => {
                        e.stopPropagation();
                        this.toggleCollapse(node.id);
                    };
                    el.appendChild(btnCollapse);
                }
                btnCollapse.classList.toggle('collapsed', node.collapsed);
                btnCollapse.style.borderColor = node.style.lineColor || 'var(--primary-color)';
            } else if (btnCollapse) {
                btnCollapse.remove();
            }
        });
    }

    toggleCollapse(id) {
        const node = this.nodes.find(n => n.id === id);
        if (node) {
            node.collapsed = !node.collapsed;
            this.render();
            this.saveState();
        }
    }

    isNodeVisible(node) {
        if (!node.parentId) return true;
        const parent = this.nodes.find(n => n.id === node.parentId);
        if (!parent || parent.collapsed) return false;
        return this.isNodeVisible(parent);
    }

    selectNode(id) {
        this.deselectNode();
        this.selectedNodeId = id;
        const el = document.getElementById(id);
        if (el) el.classList.add('selected');
        const node = this.nodes.find(n => n.id === id);
        this.updatePanelUI(node);
        this.sidePanel.classList.add('active');
    }

    deselectNode() {
        if (this.selectedNodeId) {
            const el = document.getElementById(this.selectedNodeId);
            if (el) el.classList.remove('selected');
        }
        this.selectedNodeId = null;
        this.sidePanel.classList.remove('active');
    }

    updatePanelUI(node) {
        document.getElementById('bg-color-picker').value = this.rgbToHex(node.style.bg) || node.style.bg;
        document.getElementById('border-color-picker').value = this.rgbToHex(node.style.borderColor) || node.style.borderColor;
        document.getElementById('border-width-range').value = node.style.borderWidth;
        document.getElementById('line-color-picker').value = this.rgbToHex(node.style.lineColor) || node.style.lineColor;
        document.getElementById('line-width-range').value = node.style.lineWidth;
        
        document.querySelectorAll('[data-shape]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-shape') === node.style.shape);
        });
        document.querySelectorAll('[data-line-type]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-line-type') === node.style.lineType);
        });
    }

    updateSelectedNodeStyle(newStyle) {
        if (!this.selectedNodeId) return;
        const node = this.nodes.find(n => n.id === this.selectedNodeId);
        if (node) {
            node.style = { ...node.style, ...newStyle };
            const el = document.getElementById(node.id);
            this.applyNodeStyle(el, node);
            this.render();
            this.saveState();
            this.updatePanelUI(node);
        }
    }

    rgbToHex(col) {
        if (!col || col.charAt(0) === '#') return col;
        const rgb = col.match(/\d+/g);
        if (!rgb) return col;
        return "#" + ((1 << 24) + (parseInt(rgb[0]) << 16) + (parseInt(rgb[1]) << 8) + parseInt(rgb[2])).toString(16).slice(1);
    }

    updateNodeElement(node) {
        const el = document.getElementById(node.id);
        if (el) {
            el.style.left = `${node.x}px`;
            el.style.top = `${node.y}px`;
        }
    }

    deleteNode(nodeId) {
        const children = this.nodes.filter(n => n.parentId === nodeId);
        children.forEach(child => this.deleteNode(child.id));
        const index = this.nodes.findIndex(n => n.id === nodeId);
        if (index !== -1) {
            this.nodes.splice(index, 1);
            const el = document.getElementById(nodeId);
            if (el) el.remove();
            if (this.selectedNodeId === nodeId) this.deselectNode();
            this.render();
            this.saveState();
            this.updateNodeCount();
        }
    }

    exportMap() {
        const exportData = {
            nodes: this.nodes.map(n => ({
                id: n.id,
                text: n.text,
                x: n.x,
                y: n.y,
                style: n.style,
                collapsed: n.collapsed
            })),
            edges: this.nodes
                .filter(n => n.parentId)
                .map(n => ({
                    from: n.parentId,
                    to: n.id
                }))
        };

        const json = JSON.stringify(exportData, null, 2);
        // Blob com octet-stream força o navegador a tratar como arquivo de download
        const blob = new Blob([json], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = 'mapa-mental.json';
        
        document.body.appendChild(a);
        a.click();
        
        // Pequeno atraso para garantir que o navegador processe o download antes de limpar
        setTimeout(() => {
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
        }, 100);

        this.toast('Exportado com sucesso! Verifique seus Downloads.', 'success');
        this._logActivity('export', { format: 'json', map_name: this.currentProjectName });
    }

    /** Calcula o bounding box de todos os nós visíveis com padding */
    _getNodesBoundingBox(padding = 60) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        
        this.nodes.forEach(node => {
            const el = document.getElementById(node.id);
            if (!el || el.classList.contains('hidden')) return;
            
            const x = node.x;
            const y = node.y;
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x + w > maxX) maxX = x + w;
            if (y + h > maxY) maxY = y + h;
        });

        return {
            x: minX - padding,
            y: minY - padding,
            width: (maxX - minX) + padding * 2,
            height: (maxY - minY) + padding * 2
        };
    }

    /** Gera um canvas PNG do mapa mental completo — abordagem por clonagem */
    async _renderMapToCanvas() {
        const bounds = this._getNodesBoundingBox(80);

        // 1) Container temporário offscreen, dimensionado exatamente ao bounding box
        const tempContainer = document.createElement('div');
        tempContainer.style.cssText = `
            position: fixed;
            left: -99999px;
            top: 0;
            width: ${bounds.width}px;
            height: ${bounds.height}px;
            background: #f1f5f9;
            background-image: radial-gradient(circle, #d1d5db 0.8px, transparent 0.8px);
            background-size: 32px 32px;
            overflow: hidden;
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        `;
        document.body.appendChild(tempContainer);

        // 2) SVG para linhas de conexão
        const tempSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        tempSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        tempSvg.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;';
        tempContainer.appendChild(tempSvg);

        // 3) Redesenhar as linhas de conexão reposicionadas
        this.nodes.forEach(node => {
            const el = document.getElementById(node.id);
            if (!el || el.classList.contains('hidden') || !node.parentId) return;

            const parent = this.nodes.find(n => n.id === node.parentId);
            const parentEl = document.getElementById(node.parentId);
            if (!parent || !parentEl || parentEl.classList.contains('hidden')) return;

            const x1 = parent.x - bounds.x + parentEl.offsetWidth / 2;
            const y1 = parent.y - bounds.y + parentEl.offsetHeight / 2;
            const x2 = node.x - bounds.x + el.offsetWidth / 2;
            const y2 = node.y - bounds.y + el.offsetHeight / 2;

            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            let d = '';
            if (node.style.lineType === 'straight') {
                d = `M ${x1} ${y1} L ${x2} ${y2}`;
            } else {
                const cpX = x1 + (x2 - x1) * 0.5;
                d = `M ${x1} ${y1} C ${cpX} ${y1}, ${cpX} ${y2}, ${x2} ${y2}`;
            }
            path.setAttribute('d', d);
            path.setAttribute('fill', 'none');
            path.setAttribute('stroke', node.style.lineColor || '#cbd5e1');
            path.setAttribute('stroke-width', `${node.style.lineWidth || 2}`);
            path.setAttribute('stroke-linecap', 'round');
            tempSvg.appendChild(path);
        });

        // 4) Clonar cada nó visível, reposicionando relativo ao bounding box
        this.nodes.forEach(node => {
            const el = document.getElementById(node.id);
            if (!el || el.classList.contains('hidden')) return;

            const clone = el.cloneNode(true);
            clone.removeAttribute('id');
            clone.style.left = `${node.x - bounds.x}px`;
            clone.style.top = `${node.y - bounds.y}px`;
            clone.style.transform = 'none';
            clone.classList.remove('selected', 'dragging');

            // Remover botões de ação do clone (não queremos na imagem)
            const actions = clone.querySelector('.node-actions');
            if (actions) actions.remove();
            const delBtn = clone.querySelector('.btn-delete');
            if (delBtn) delBtn.remove();
            const collapseBtn = clone.querySelector('.btn-collapse');
            if (collapseBtn) collapseBtn.remove();

            tempContainer.appendChild(clone);
        });

        // 5) Capturar com html2canvas
        try {
            const resultCanvas = await html2canvas(tempContainer, {
                width: bounds.width,
                height: bounds.height,
                scale: 2,
                backgroundColor: '#f1f5f9',
                useCORS: true,
                logging: false,
            });
            return resultCanvas;
        } finally {
            document.body.removeChild(tempContainer);
        }
    }

    /** Exportar mapa como PNG */
    async exportPNG() {
        this.toast('Gerando imagem...', 'info');
        
        try {
            const canvas = await this._renderMapToCanvas();
            
            // Converter para blob e fazer download
            canvas.toBlob((blob) => {
                if (!blob) {
                    this.toast('Erro ao gerar imagem', 'error');
                    return;
                }
                
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${this.currentProjectName || 'mapa-mental'}.png`;
                document.body.appendChild(a);
                a.click();
                
                setTimeout(() => {
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                }, 100);
                
                this.toast('PNG exportado com sucesso!', 'success');
                this._logActivity('export', { format: 'png', map_name: this.currentProjectName });
            }, 'image/png');
        } catch (err) {
            console.error('Erro ao exportar PNG:', err);
            this.toast('Erro ao exportar PNG: ' + err.message, 'error');
        }
    }

    /** Copiar mapa como imagem para a área de transferência */
    async copyImageToClipboard() {
        this.toast('Copiando imagem...', 'info');
        
        try {
            const canvas = await this._renderMapToCanvas();
            
            canvas.toBlob(async (blob) => {
                if (!blob) {
                    this.toast('Erro ao gerar imagem', 'error');
                    return;
                }
                
                try {
                    await navigator.clipboard.write([
                        new ClipboardItem({ 'image/png': blob })
                    ]);
                    this.toast('Imagem copiada para a área de transferência!', 'success');
                } catch (clipErr) {
                    console.error('Erro ao copiar:', clipErr);
                    this.toast('Não foi possível copiar. Tente exportar como PNG.', 'error');
                }
            }, 'image/png');
        } catch (err) {
            console.error('Erro ao copiar imagem:', err);
            this.toast('Erro ao copiar imagem: ' + err.message, 'error');
        }
    }

    handleImport(event) {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = JSON.parse(e.target.result);
                if (!data.nodes || !data.edges) throw new Error('Estrutura inválida');

                // Reconstruct this.nodes with parentId
                const importedNodes = data.nodes.map(node => {
                    const edge = data.edges.find(e => e.to === node.id);
                    return {
                        ...node,
                        parentId: edge ? edge.from : null
                    };
                });

                // Clear current map
                this.nodes = [];
                this.canvas.querySelectorAll('.node').forEach(n => n.remove());
                this.svgLayer.innerHTML = '';

                // Set imported nodes
                this.nodes = importedNodes;
                
                // Render and save
                this.nodes.forEach(node => this.renderNode(node));
                this.render();
                this.saveState();
                this.recenter();
                this.toast('Mapa importado com sucesso!', 'success');
                this.updateNodeCount();
            } catch (err) {
                console.error(err);
                this.toast('Erro ao importar: arquivo inválido', 'error');
            }
        };
        reader.readAsText(file);
        event.target.value = ''; // Reset input
    }

    /**
     * Renderiza as linhas (arestas) conectando os nós na camada SVG.
     * Utiliza curvas de Bézier para um visual mais suave e premium.
     */
    renderPaths() {
        this.svgLayer.innerHTML = '';
        this.nodes.forEach(node => {
            const el = document.getElementById(node.id);
            if (el && !el.classList.contains('hidden') && node.parentId) {
                const parent = this.nodes.find(n => n.id === node.parentId);
                const parentEl = document.getElementById(node.parentId);
                if (parent && parentEl && !parentEl.classList.contains('hidden')) {
                    this.drawPath(parent, node);
                }
            }
        });
    }

    drawPath(startNode, endNode) {
        const startEl = document.getElementById(startNode.id);
        const endEl = document.getElementById(endNode.id);
        if (!startEl || !endEl) return;

        const x1 = startNode.x + startEl.offsetWidth / 2;
        const y1 = startNode.y + startEl.offsetHeight / 2;
        const x2 = endNode.x + endEl.offsetWidth / 2;
        const y2 = endNode.y + endEl.offsetHeight / 2;

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        let d = '';

        if (endNode.style.lineType === 'straight') {
            d = `M ${x1} ${y1} L ${x2} ${y2}`;
        } else {
            const cp1x = x1 + (x2 - x1) * 0.5;
            const cp1y = y1;
            const cp2x = x1 + (x2 - x1) * 0.5;
            const cp2y = y2;
            d = `M ${x1} ${y1} C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${x2} ${y2}`;
        }

        path.setAttribute('d', d);
        path.setAttribute('class', 'path-line');
        path.style.stroke = endNode.style.lineColor;
        path.style.strokeWidth = `${endNode.style.lineWidth}px`;
        this.svgLayer.appendChild(path);
    }

    updateCanvasTransform() {
        this.canvas.style.transform = `translate(${this.offsetX}px, ${this.offsetY}px) scale(${this.scale})`;
    }

    recenter() {
        this.scale = 1;
        this.offsetX = -5000 + window.innerWidth / 2;
        this.offsetY = -5000 + window.innerHeight / 2;
        this.updateCanvasTransform();
        const zoomSvg = this.zoomIndicator.querySelector('svg');
        this.zoomIndicator.innerHTML = (zoomSvg ? zoomSvg.outerHTML : '') + ' 100%';
    }

    clearAll() {
        if (!confirm('Deseja realmente limpar este mapa? Todos os nós serão removidos e voltará ao início.')) return;
        
        console.log('Limpando mapa atual...');
        
        // Limpa o estado interno
        this.nodes = [];
        this.selectedNodeId = null;
        
        // Limpa o DOM dos nós
        this.canvas.querySelectorAll('.node').forEach(n => n.remove());
        this.svgLayer.innerHTML = '';
        
        // Cria o nó inicial
        this.createNode(5000, 5000, 'Nó Central', null);
        
        // Reseta a visualização
        this.scale = 1;
        this.recenter();
        this.deselectNode();
        
        // Salva e Renderiza
        this.saveState();
        this.render();
        this.updateNodeCount();
    }

    saveState() {
        const state = {
            nodes: this.nodes,
            currentProjectId: this.currentProjectId,
            currentProjectName: this.currentProjectName
        };
        localStorage.setItem('mindmap-active-state', JSON.stringify(state));
        this.updateProjectNameDisplay();
        
        // Se estiver em um projeto, atualiza ele na lista de projetos também
        if (this.currentProjectId) {
            this.updateProjectInData(this.currentProjectId, this.nodes);
        }
    }

    loadState() {
        const saved = localStorage.getItem('mindmap-active-state');
        if (saved) {
            try {
                const state = JSON.parse(saved);
                this.nodes = state.nodes || [];
                this.currentProjectId = state.currentProjectId || null;
                this.currentProjectName = state.currentProjectName || "Meu Mapa Mental";
                
                this.canvas.querySelectorAll('.node').forEach(n => n.remove());
                this.nodes.forEach(node => {
                    if (node.collapsed === undefined) node.collapsed = false;
                    if (!node.style) {
                        node.style = {
                            bg: '#ffffff', text: '#1e293b', borderColor: '#e2e8f0', borderWidth: 1,
                            borderRadius: 12, shape: 'round', lineColor: '#cbd5e1', lineWidth: 2, lineType: 'curved'
                        };
                    }
                    this.renderNode(node);
                });
            } catch (e) {
                console.error('Error loading state', e);
                this.nodes = [];
            }
        } else {
            // Fallback para versões antigas
            const oldSaved = localStorage.getItem('mindmap-state-v3') || localStorage.getItem('mindmap-state-v2');
            if (oldSaved) {
                this.nodes = JSON.parse(oldSaved);
                this.nodes.forEach(node => this.renderNode(node));
            }
        }
    }

    // --- Project Management Methods ---

    saveProjects() {
        localStorage.setItem('mindmap-projects', JSON.stringify(this.projects));
    }

    updateProjectInData(projectId, nodes) {
        const idx = this.projects.findIndex(p => p.id === projectId);
        if (idx !== -1) {
            this.projects[idx].data = { nodes: JSON.parse(JSON.stringify(nodes)) };
            this.projects[idx].createdAt = new Date().toISOString();
            this.saveProjects();
        }
    }

    openLibrary() {
        this.loadProjects();
        const modal = document.getElementById('modal-library');
        if (modal) modal.classList.add('active');
    }

    renderLibrary() {
        const listContainer = document.getElementById('maps-list');
        if (!listContainer) return;
        listContainer.innerHTML = '';

        const searchInput = document.getElementById('library-search');
        const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

        // Filter projects by search query
        let filteredProjects = this.projects;
        if (query) {
            filteredProjects = this.projects.filter(p => p.name.toLowerCase().includes(query));
        }

        if (filteredProjects.length === 0) {
            listContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 40px;">Você ainda não possui mapas salvos.</div>';
            return;
        }

        filteredProjects.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).forEach(project => {
            const isLocal = project.id.startsWith('local-');
            const card = document.createElement('div');
            card.className = `map-card ${this.currentProjectId === project.id ? 'active' : ''}`;

            card.innerHTML = `
                <div class="map-card-info">
                    <div style="display:flex; align-items:center; gap:8px;">
                        <h4>${project.name}</h4>
                        ${!isLocal ? '<span class="cloud-badge"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M17.5 19a5.5 5.5 0 0 0 2.5-10.5A7 7 0 1 0 5 13h1"/></svg> Cloud</span>' : ''}
                    </div>
                    <span>Modificado em: ${new Date(project.createdAt).toLocaleDateString('pt-BR')}</span>
                </div>
                <div class="map-card-actions">
                    <button class="btn-card open" onclick="window.mindMap.openProject('${project.id}')">Abrir</button>
                    <button class="btn-card delete" onclick="window.mindMap.deleteProject('${project.id}', event)">Excluir</button>
                </div>
            `;
            
            card.onclick = (e) => {
                if (!e.target.closest('button')) {
                    this.openProject(project.id);
                }
            };

            listContainer.appendChild(card);
        });
    }

    render() {
        this.nodes.forEach(node => {
            const el = document.getElementById(node.id);
            if (el) {
                const visible = this.isNodeVisible(node);
                el.classList.toggle('hidden', !visible);
            }
        });
        this.updateCollapseButtons();
        this.renderPaths();
    }

    // ═══════════════════════════════════════════════════
    // AI GENERATION — Extração de conteúdo + Gemini API
    // ═══════════════════════════════════════════════════

    /** Show/hide loading overlay */
    showLoading(title, message) {
        const overlay = document.getElementById('loading-overlay');
        document.getElementById('loading-title').textContent = title || 'Processando...';
        document.getElementById('loading-message').textContent = message || '';
        overlay.classList.add('active');
    }
    hideLoading() {
        document.getElementById('loading-overlay').classList.remove('active');
    }

    /** Open AI modal */
    openAIModal() {
        const modal = document.getElementById('modal-ai');
        modal.classList.add('active');

        // Fechar modal
        document.getElementById('close-ai-modal').onclick = () => modal.classList.remove('active');
        modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('active'); };
    }

    /** Opção: digitar texto manualmente — abre modal de texto */
    aiFromText() {
        document.getElementById('modal-ai').classList.remove('active');
        const textModal = document.getElementById('modal-ai-text');
        if (textModal) {
            textModal.classList.add('active');
            document.getElementById('ai-text-input').value = '';
            document.getElementById('ai-text-input').focus();
        }
    }

    /** Opção: upload de arquivo */
    async handleAIFileUpload(event) {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = ''; // Reset

        document.getElementById('modal-ai').classList.remove('active');
        const ext = file.name.split('.').pop().toLowerCase();

        try {
            let extractedText = '';

            if (ext === 'txt') {
                this.showLoading('Lendo arquivo...', file.name);
                extractedText = await file.text();
            } else if (ext === 'pdf') {
                this.showLoading('Extraindo PDF...', file.name);
                extractedText = await this.extractPDF(file);
            } else if (ext === 'docx') {
                this.showLoading('Extraindo DOCX...', file.name);
                extractedText = await this.extractDOCX(file);
            } else if (['png', 'jpg', 'jpeg'].includes(ext)) {
                this.showLoading('Executando OCR...', 'Isso pode levar alguns segundos');
                extractedText = await this.extractImageOCR(file);
            } else {
                this.toast('Formato não suportado: ' + ext, 'error');
                return;
            }

            this.hideLoading();

            if (!extractedText || extractedText.trim().length < 10) {
                this.toast('Não foi possível extrair texto suficiente do arquivo', 'error');
                return;
            }

            this.processWithAI(extractedText.trim());
        } catch (err) {
            this.hideLoading();
            console.error('Erro na extração:', err);
            this.toast('Erro ao processar arquivo: ' + err.message, 'error');
        }
    }

    /** Extrair texto de PDF usando pdf.js */
    async extractPDF(file) {
        const arrayBuffer = await file.arrayBuffer();
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        let fullText = '';
        for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            fullText += content.items.map(item => item.str).join(' ') + '\n';
        }
        return fullText;
    }

    /** Extrair texto de DOCX usando mammoth.js */
    async extractDOCX(file) {
        const arrayBuffer = await file.arrayBuffer();
        const result = await mammoth.extractRawText({ arrayBuffer });
        return result.value;
    }

    /** Extrair texto de imagem via Tesseract.js (OCR) */
    async extractImageOCR(file) {
        const result = await Tesseract.recognize(file, 'por+eng', {
            logger: (m) => {
                if (m.status === 'recognizing text') {
                    const pct = Math.round((m.progress || 0) * 100);
                    document.getElementById('loading-message').textContent = `Reconhecendo texto... ${pct}%`;
                }
            }
        });
        return result.data.text;
    }

    /** Enviar texto extraído para a API e gerar mapa */
    async processWithAI(text) {
        const apiKey = this.OPENROUTER_KEY;
        if (!apiKey) {
            this.toast('Chave da IA não configurada.', 'error');
            return;
        }

        // Limitar texto a ~8000 caracteres para não estourar o token da API
        const trimmedText = text.substring(0, 8000);

        this.showLoading('Gerando mapa mental...', 'A IA está analisando o conteúdo');

        const prompt = `Analise o conteúdo fornecido e transforme em um mapa mental estruturado.

Retorne APENAS JSON válido no formato:

{
  "title": "Tema principal",
  "nodes": [
    {
      "text": "Categoria",
      "children": [
        { "text": "Subtópico" },
        { "text": "Subtópico" }
      ]
    }
  ]
}

Regras:
- Organizar por importância
- Criar estrutura lógica hierárquica
- Evitar texto longo (máximo 5 palavras por nó)
- Criar tópicos curtos e claros
- Máximo 6 categorias principais
- Máximo 5 subtópicos por categoria

Conteúdo:
${trimmedText}`;

        try {
            const response = await fetch(
                'https://openrouter.ai/api/v1/chat/completions',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey}`,
                        'HTTP-Referer': window.location.href,
                        'X-Title': 'MindMaster'
                    },
                    body: JSON.stringify({
                        model: 'openrouter/auto',
                        messages: [{ role: 'user', content: prompt }],
                        temperature: 0.4,
                        max_tokens: 2048
                    })
                }
            );

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                console.error('API Error:', errData);
                const msg = errData?.error?.message || errData?.message || JSON.stringify(errData) || `Erro HTTP ${response.status}`;
                throw new Error(msg);
            }

            const data = await response.json();
            const rawText = data?.choices?.[0]?.message?.content || '';

            // Extrair JSON da resposta (pode vir com markdown ```json ... ```)
            const jsonMatch = rawText.match(/\{[\s\S]*\}/);
            if (!jsonMatch) throw new Error('A IA não retornou JSON válido');

            const mapData = JSON.parse(jsonMatch[0]);

            // Validar estrutura mínima
            if (!mapData.title || !Array.isArray(mapData.nodes)) {
                throw new Error('Estrutura JSON inválida: falta title ou nodes');
            }

            this.hideLoading();
            this.buildMapFromAI(mapData);
            this.toast('Mapa gerado com sucesso!', 'success');

        } catch (err) {
            this.hideLoading();
            console.error('Erro na IA:', err);
            this.toast('Erro: ' + err.message, 'error');
        }
    }

    /** Construir o mapa mental a partir do JSON da IA */
    buildMapFromAI(mapData) {
        // Limpar mapa atual
        this.nodes = [];
        this.selectedNodeId = null;
        this.canvas.querySelectorAll('.node').forEach(n => n.remove());
        this.svgLayer.innerHTML = '';

        // Cores para categorias
        const colors = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];
        const centerX = 5000;
        const centerY = 5000;

        // Nó central
        const centralNode = this.createNode(centerX, centerY, mapData.title, null);
        centralNode.style.bg = '#1e293b';
        centralNode.style.text = '#ffffff';
        centralNode.style.borderColor = '#334155';
        centralNode.style.borderWidth = 2;
        this.applyNodeStyle(document.getElementById(centralNode.id), centralNode);

        // Categorias em formato radial
        const categories = mapData.nodes || [];
        const angleStep = (2 * Math.PI) / Math.max(categories.length, 1);
        const categoryDistance = 320;
        const childDistance = 220;

        categories.forEach((cat, i) => {
            const angle = angleStep * i - Math.PI / 2; // Começar pelo topo
            const catX = centerX + Math.cos(angle) * categoryDistance;
            const catY = centerY + Math.sin(angle) * categoryDistance;
            const color = colors[i % colors.length];

            const catNode = this.createNode(catX, catY, cat.text, centralNode.id);
            catNode.style.bg = color;
            catNode.style.text = '#ffffff';
            catNode.style.borderColor = color;
            catNode.style.lineColor = color;
            catNode.style.lineWidth = 3;
            this.applyNodeStyle(document.getElementById(catNode.id), catNode);

            // Filhos da categoria
            if (Array.isArray(cat.children)) {
                const childAngleSpread = Math.PI / 3; // 60° de espalhamento
                const childAngleStart = angle - childAngleSpread / 2;
                const childStep = cat.children.length > 1 ? childAngleSpread / (cat.children.length - 1) : 0;

                cat.children.forEach((child, j) => {
                    const childAngle = cat.children.length === 1 ? angle : childAngleStart + childStep * j;
                    const childX = catX + Math.cos(childAngle) * childDistance;
                    const childY = catY + Math.sin(childAngle) * childDistance;

                    const childNode = this.createNode(childX, childY, child.text, catNode.id);
                    childNode.style.lineColor = color;
                    childNode.style.borderColor = color;
                    childNode.style.lineWidth = 2;
                    this.applyNodeStyle(document.getElementById(childNode.id), childNode);
                });
            }
        });

        // Atualizar metadata do projeto
        this.currentProjectId = null;
        this.currentProjectName = mapData.title;

        this.render();
        this.saveState();
        this.recenter();
        this.updateNodeCount();
    }
}

window.onload = () => {
    window.mindMap = new MindMap();
};
