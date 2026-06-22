// ============================================================================
// AGENDA DEV — app.js
// Fase 1: tudo em localStorage, sem backend.
// ============================================================================

(function () {
  'use strict';

  // -------------------- Chaves de storage --------------------
  const STORAGE_KEY = 'agendaDev.melhorias.v1';
  const GROQ_KEY_STORAGE = 'agendaDev.groqApiKey.v1';
  const GROQ_MODEL_STORAGE = 'agendaDev.groqModel.v1';

  // -------------------- Modelos da Groq --------------------
  // Lista de fallback usada apenas se a verificação ao vivo (GET /v1/models) falhar.
  // Estes IDs foram confirmados como ativos em console.groq.com/docs/models em 22/06/2026.
  // São os modelos de PRODUÇÃO com suporte confiável a tool calling/function calling.
  const FALLBACK_MODELS = [
    { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B (equilibrado)' },
    { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (mais capaz)' },
    { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B (mais rápido)' }
  ];

  // Modelos conhecidos por NÃO suportarem tool calling bem (áudio, guard, etc.)
  // — usados para filtrar a lista ao vivo da Groq.
  const EXCLUDE_PATTERNS = [
    'whisper', 'guard', 'tts', 'orpheus', 'safeguard', 'prompt-guard'
  ];

  // -------------------- Estado em memória --------------------
  let melhorias = [];
  let filtroStatus = 'todos';
  let filtroPrioridade = 'todas';
  let termoBusca = '';
  let projetosColapsados = new Set(JSON.parse(localStorage.getItem('agendaDev.colapsados.v1') || '[]'));
  let editandoId = null;
  let idParaExcluir = null;

  let chatHistory = []; // { role: 'user'|'assistant'|'tool', content, tool_calls?, tool_call_id?, name? }
  let chatModels = [...FALLBACK_MODELS];
  let isWaitingResponse = false;

  // -------------------- Utilidades --------------------
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function escapeHTML(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function formatDate(isoStr) {
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  const PRIORITY_ORDER = { urgente: 0, alta: 1, normal: 2, baixa: 3 };
  const PRIORITY_EMOJI = { urgente: '🔴', alta: '🟠', normal: '🔵', baixa: '⚪' };
  const STATUS_LABEL = { pendente: 'Pendente', em_andamento: 'Em andamento', concluida: 'Concluída' };
  const VALID_STATUS = ['pendente', 'em_andamento', 'concluida'];
  const VALID_PRIORITY = ['urgente', 'alta', 'normal', 'baixa'];

  function showToast(msg, type) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.classList.remove('show');
    }, 2600);
  }

  // -------------------- Persistência --------------------
  function loadMelhorias() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      melhorias = raw ? JSON.parse(raw) : [];
    } catch (e) {
      console.error('Erro ao carregar localStorage, iniciando vazio.', e);
      melhorias = [];
    }
  }

  function saveMelhorias() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(melhorias));
    } catch (e) {
      console.error('Erro ao salvar no localStorage', e);
      showToast('Erro ao salvar — armazenamento local pode estar cheio.', 'error');
    }
  }

  function saveColapsados() {
    localStorage.setItem('agendaDev.colapsados.v1', JSON.stringify([...projetosColapsados]));
  }

  // -------------------- CRUD de melhorias --------------------
  function addMelhoria({ projeto, titulo, descricao, status, prioridade }) {
    const item = {
      id: uuid(),
      projeto: (projeto || '').trim(),
      titulo: (titulo || '').trim(),
      descricao: (descricao || '').trim(),
      status: VALID_STATUS.includes(status) ? status : 'pendente',
      prioridade: VALID_PRIORITY.includes(prioridade) ? prioridade : 'normal',
      createdAt: nowISO(),
      updatedAt: nowISO()
    };
    melhorias.push(item);
    saveMelhorias();
    return item;
  }

  function updateMelhoria(id, changes) {
    const item = melhorias.find((m) => m.id === id);
    if (!item) return null;
    if (changes.projeto !== undefined) item.projeto = String(changes.projeto).trim();
    if (changes.titulo !== undefined) item.titulo = String(changes.titulo).trim();
    if (changes.descricao !== undefined) item.descricao = String(changes.descricao).trim();
    if (changes.status !== undefined && VALID_STATUS.includes(changes.status)) item.status = changes.status;
    if (changes.prioridade !== undefined && VALID_PRIORITY.includes(changes.prioridade)) item.prioridade = changes.prioridade;
    item.updatedAt = nowISO();
    saveMelhorias();
    return item;
  }

  function deleteMelhoria(id) {
    const idx = melhorias.findIndex((m) => m.id === id);
    if (idx === -1) return false;
    melhorias.splice(idx, 1);
    saveMelhorias();
    return true;
  }

  function getProjetosUnicos() {
    const set = new Set(melhorias.map((m) => m.projeto).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  function findProjetoFuzzy(nomeAproximado) {
    if (!nomeAproximado) return null;
    const alvo = nomeAproximado.trim().toLowerCase();
    const projetos = getProjetosUnicos();
    let exato = projetos.find((p) => p.toLowerCase() === alvo);
    if (exato) return exato;
    let parcial = projetos.find((p) => p.toLowerCase().includes(alvo) || alvo.includes(p.toLowerCase()));
    return parcial || null;
  }

  // Expor utilidades no objeto global do app (usado pelas seções 2 e 3 do script)
  window.AgendaDev = {
    STORAGE_KEY, GROQ_KEY_STORAGE, GROQ_MODEL_STORAGE,
    FALLBACK_MODELS, EXCLUDE_PATTERNS,
    get melhorias() { return melhorias; },
    get filtroStatus() { return filtroStatus; }, setFiltroStatus(v) { filtroStatus = v; },
    get filtroPrioridade() { return filtroPrioridade; }, setFiltroPrioridade(v) { filtroPrioridade = v; },
    get termoBusca() { return termoBusca; }, setTermoBusca(v) { termoBusca = v; },
    get projetosColapsados() { return projetosColapsados; },
    saveColapsados,
    get editandoId() { return editandoId; }, setEditandoId(v) { editandoId = v; },
    get idParaExcluir() { return idParaExcluir; }, setIdParaExcluir(v) { idParaExcluir = v; },
    get chatHistory() { return chatHistory; }, setChatHistory(v) { chatHistory = v; },
    get chatModels() { return chatModels; }, setChatModels(v) { chatModels = v; },
    get isWaitingResponse() { return isWaitingResponse; }, setIsWaitingResponse(v) { isWaitingResponse = v; },
    uuid, nowISO, escapeHTML, formatDate, showToast,
    PRIORITY_ORDER, PRIORITY_EMOJI, STATUS_LABEL, VALID_STATUS, VALID_PRIORITY,
    loadMelhorias, saveMelhorias,
    addMelhoria, updateMelhoria, deleteMelhoria,
    getProjetosUnicos, findProjetoFuzzy
  };

  loadMelhorias();
})();

// ============================================================================
// SEÇÃO 2 — Render, filtros, busca, formulário, modais de CRUD
// ============================================================================
(function () {
  'use strict';
  const A = window.AgendaDev;

  const listContainer = document.getElementById('listContainer');
  const searchInput = document.getElementById('searchInput');
  const filterRow = document.getElementById('filterRow');

  // -------------------- Filtro + busca + agrupamento --------------------
  function getFilteredMelhorias() {
    const termo = A.termoBusca.trim().toLowerCase();
    return A.melhorias.filter((m) => {
      if (A.filtroStatus !== 'todos' && m.status !== A.filtroStatus) return false;
      if (A.filtroPrioridade !== 'todas' && m.prioridade !== A.filtroPrioridade) return false;
      if (termo) {
        const blob = (m.projeto + ' ' + m.titulo + ' ' + m.descricao).toLowerCase();
        if (!blob.includes(termo)) return false;
      }
      return true;
    });
  }

  function groupByProjeto(items) {
    const groups = {};
    items.forEach((m) => {
      const key = m.projeto || '(sem projeto)';
      if (!groups[key]) groups[key] = [];
      groups[key].push(m);
    });
    // ordenar dentro do grupo: prioridade, depois data (mais recente primeiro)
    Object.values(groups).forEach((arr) => {
      arr.sort((a, b) => {
        const pa = A.PRIORITY_ORDER[a.prioridade] ?? 9;
        const pb = A.PRIORITY_ORDER[b.prioridade] ?? 9;
        if (pa !== pb) return pa - pb;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
    });
    return groups;
  }

  function render() {
    const filtered = getFilteredMelhorias();
    const groups = groupByProjeto(filtered);
    const projetoNomes = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'pt-BR'));

    // contador no header
    const totalPendentes = A.melhorias.filter((m) => m.status !== 'concluida').length;
    document.getElementById('headerSubtitle').textContent =
      A.melhorias.length === 0
        ? 'nenhuma melhoria cadastrada'
        : `${totalPendentes} pendente${totalPendentes !== 1 ? 's' : ''} · ${A.melhorias.length} no total`;

    if (A.melhorias.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <div class="glyph">&gt;_</div>
          <p>Nenhuma melhoria cadastrada ainda.</p>
          <p class="hint">toque em "+" para criar a primeira, ou use o assistente de IA</p>
        </div>`;
      return;
    }

    if (projetoNomes.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <div class="glyph">∅</div>
          <p>Nenhum resultado com os filtros atuais.</p>
          <p class="hint">tente limpar a busca ou os filtros</p>
        </div>`;
      return;
    }

    listContainer.innerHTML = projetoNomes.map((projeto) => {
      const items = groups[projeto];
      const pendentesCount = items.filter((m) => m.status !== 'concluida').length;
      const collapsed = A.projetosColapsados.has(projeto);
      return `
        <section class="project-section ${collapsed ? 'collapsed' : ''}" data-projeto="${A.escapeHTML(projeto)}">
          <div class="project-header" data-action="toggle-projeto">
            <div class="project-header-left">
              <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="project-name">${A.escapeHTML(projeto)}</span>
            </div>
            <div class="project-header-right">
              <span class="pending-badge ${pendentesCount === 0 ? 'zero' : ''}">${pendentesCount === 0 ? '✓ tudo feito' : pendentesCount + ' pendente' + (pendentesCount !== 1 ? 's' : '')}</span>
            </div>
          </div>
          <div class="project-items">
            ${items.map(renderTaskItem).join('')}
          </div>
        </section>`;
    }).join('');
  }

  function renderTaskItem(m) {
    const done = m.status === 'concluida';
    return `
      <div class="task-item ${done ? 'done' : ''}" data-id="${m.id}">
        <button class="check-btn ${done ? 'checked' : ''}" data-action="toggle-done" aria-label="Marcar como concluída">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <div class="task-body">
          <div class="task-top-row">
            <span class="task-title">${A.escapeHTML(m.titulo)}</span>
            <span class="priority-tag ${m.prioridade}">${A.PRIORITY_EMOJI[m.prioridade] || ''} ${m.prioridade}</span>
          </div>
          ${m.descricao ? `<div class="task-desc">${A.escapeHTML(m.descricao)}</div>` : ''}
          <div class="task-meta-row">
            <span class="status-pill"><span class="status-dot ${m.status}"></span>${A.STATUS_LABEL[m.status]}</span>
            <span class="task-date">${A.formatDate(m.updatedAt)}</span>
          </div>
        </div>
        <div class="task-actions">
          <button class="mini-btn" data-action="edit" aria-label="Editar">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 113 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="mini-btn danger" data-action="delete" aria-label="Excluir">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a2 2 0 012-2h2a2 2 0 012 2v2"/></svg>
          </button>
        </div>
      </div>`;
  }

  // -------------------- Eventos: busca e filtros --------------------
  let searchDebounce;
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      A.setTermoBusca(e.target.value);
      render();
    }, 150);
  });

  filterRow.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const group = chip.closest('.filter-group');
    const filterType = group.dataset.filter;
    [...group.children].forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    if (filterType === 'status') A.setFiltroStatus(chip.dataset.value);
    if (filterType === 'prioridade') A.setFiltroPrioridade(chip.dataset.value);
    render();
  });

  // -------------------- Eventos: lista (toggle projeto, check, edit, delete) --------------------
  listContainer.addEventListener('click', (e) => {
    const projHeader = e.target.closest('[data-action="toggle-projeto"]');
    if (projHeader) {
      const section = projHeader.closest('.project-section');
      const projeto = section.dataset.projeto;
      if (A.projetosColapsados.has(projeto)) {
        A.projetosColapsados.delete(projeto);
      } else {
        A.projetosColapsados.add(projeto);
      }
      A.saveColapsados();
      section.classList.toggle('collapsed');
      return;
    }

    const taskItem = e.target.closest('.task-item');
    if (!taskItem) return;
    const id = taskItem.dataset.id;

    if (e.target.closest('[data-action="toggle-done"]')) {
      const m = A.melhorias.find((x) => x.id === id);
      if (!m) return;
      A.updateMelhoria(id, { status: m.status === 'concluida' ? 'pendente' : 'concluida' });
      render();
      return;
    }

    if (e.target.closest('[data-action="edit"]')) {
      openTaskModal(id);
      return;
    }

    if (e.target.closest('[data-action="delete"]')) {
      openDeleteModal(id);
      return;
    }
  });

  // -------------------- Modal: Form de melhoria --------------------
  const taskModalOverlay = document.getElementById('taskModalOverlay');
  const taskForm = document.getElementById('taskForm');
  const taskModalTitle = document.getElementById('taskModalTitle');
  const taskIdInput = document.getElementById('taskId');
  const taskProjetoInput = document.getElementById('taskProjeto');
  const taskTituloInput = document.getElementById('taskTitulo');
  const taskDescricaoInput = document.getElementById('taskDescricao');
  const prioritySelectRow = document.getElementById('prioritySelectRow');
  const statusSelectRow = document.getElementById('statusSelectRow');
  const projetoAutocomplete = document.getElementById('projetoAutocomplete');

  function setPillSelected(row, value) {
    [...row.children].forEach((pill) => {
      pill.classList.toggle('selected', pill.dataset.value === value);
    });
  }

  function getPillSelected(row) {
    const sel = row.querySelector('.selected');
    return sel ? sel.dataset.value : null;
  }

  prioritySelectRow.addEventListener('click', (e) => {
    const pill = e.target.closest('.pill-option');
    if (!pill) return;
    setPillSelected(prioritySelectRow, pill.dataset.value);
  });

  statusSelectRow.addEventListener('click', (e) => {
    const pill = e.target.closest('.pill-option');
    if (!pill) return;
    setPillSelected(statusSelectRow, pill.dataset.value);
  });

  function openTaskModal(id) {
    A.setEditandoId(id || null);
    if (id) {
      const m = A.melhorias.find((x) => x.id === id);
      if (!m) return;
      taskModalTitle.textContent = 'Editar melhoria';
      taskIdInput.value = m.id;
      taskProjetoInput.value = m.projeto;
      taskTituloInput.value = m.titulo;
      taskDescricaoInput.value = m.descricao;
      setPillSelected(prioritySelectRow, m.prioridade);
      setPillSelected(statusSelectRow, m.status);
    } else {
      taskModalTitle.textContent = 'Nova melhoria';
      taskForm.reset();
      taskIdInput.value = '';
      setPillSelected(prioritySelectRow, 'normal');
      setPillSelected(statusSelectRow, 'pendente');
    }
    taskModalOverlay.classList.add('open');
    setTimeout(() => taskProjetoInput.focus(), 50);
  }

  function closeTaskModal() {
    taskModalOverlay.classList.remove('open');
    projetoAutocomplete.classList.remove('show');
    A.setEditandoId(null);
  }

  document.getElementById('newTaskBtn').addEventListener('click', () => openTaskModal(null));
  document.getElementById('taskModalCloseBtn').addEventListener('click', closeTaskModal);
  document.getElementById('taskCancelBtn').addEventListener('click', closeTaskModal);
  taskModalOverlay.addEventListener('click', (e) => {
    if (e.target === taskModalOverlay) closeTaskModal();
  });

  taskForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = {
      projeto: taskProjetoInput.value.trim(),
      titulo: taskTituloInput.value.trim(),
      descricao: taskDescricaoInput.value.trim(),
      prioridade: getPillSelected(prioritySelectRow) || 'normal',
      status: getPillSelected(statusSelectRow) || 'pendente'
    };
    if (!data.projeto || !data.titulo) {
      A.showToast('Preencha projeto e título.', 'error');
      return;
    }
    const id = A.editandoId;
    if (id) {
      A.updateMelhoria(id, data);
      A.showToast('Melhoria atualizada.', 'success');
    } else {
      A.addMelhoria(data);
      A.showToast('Melhoria adicionada.', 'success');
    }
    closeTaskModal();
    render();
  });

  // -------------------- Autocomplete de projeto --------------------
  taskProjetoInput.addEventListener('input', () => {
    const val = taskProjetoInput.value.trim().toLowerCase();
    const projetos = A.getProjetosUnicos();
    if (!val) {
      projetoAutocomplete.classList.remove('show');
      return;
    }
    const matches = projetos.filter((p) => p.toLowerCase().includes(val));
    if (matches.length === 0) {
      projetoAutocomplete.classList.remove('show');
      return;
    }
    projetoAutocomplete.innerHTML = matches.map((p) =>
      `<div class="autocomplete-item" data-value="${A.escapeHTML(p)}">${A.escapeHTML(p)}</div>`
    ).join('');
    projetoAutocomplete.classList.add('show');
  });

  projetoAutocomplete.addEventListener('click', (e) => {
    const item = e.target.closest('.autocomplete-item');
    if (!item) return;
    taskProjetoInput.value = item.dataset.value;
    projetoAutocomplete.classList.remove('show');
    taskTituloInput.focus();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.field')) {
      projetoAutocomplete.classList.remove('show');
    }
  });

  // -------------------- Modal: Confirmar exclusão --------------------
  const deleteModalOverlay = document.getElementById('deleteModalOverlay');
  const deleteTaskTitle = document.getElementById('deleteTaskTitle');

  function openDeleteModal(id) {
    const m = A.melhorias.find((x) => x.id === id);
    if (!m) return;
    A.setIdParaExcluir(id);
    deleteTaskTitle.textContent = `"${m.titulo}"`;
    deleteModalOverlay.classList.add('open');
  }

  function closeDeleteModal() {
    deleteModalOverlay.classList.remove('open');
    A.setIdParaExcluir(null);
  }

  document.getElementById('deleteModalCloseBtn').addEventListener('click', closeDeleteModal);
  document.getElementById('deleteCancelBtn').addEventListener('click', closeDeleteModal);
  deleteModalOverlay.addEventListener('click', (e) => {
    if (e.target === deleteModalOverlay) closeDeleteModal();
  });

  document.getElementById('deleteConfirmBtn').addEventListener('click', () => {
    if (A.idParaExcluir) {
      A.deleteMelhoria(A.idParaExcluir);
      A.showToast('Melhoria excluída.', 'success');
      closeDeleteModal();
      render();
    }
  });

  // -------------------- Exportar dados --------------------
  document.getElementById('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(A.melhorias, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'agenda-dev-export.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    A.showToast('Dados exportados.', 'success');
  });

  // -------------------- ESC fecha modais --------------------
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeTaskModal();
      closeDeleteModal();
    }
  });

  // Expor render globalmente para o módulo do chat poder atualizar a lista
  A.render = render;

  // -------------------- Render inicial --------------------
  render();
})();

// ============================================================================
// SEÇÃO 3 — Assistente de IA (Groq): chave, modelos, chat, function calling
// ============================================================================
(function () {
  'use strict';
  const A = window.AgendaDev;

  const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

  const chatOverlay = document.getElementById('chatOverlay');
  const keySetupScreen = document.getElementById('keySetupScreen');
  const chatMessagesEl = document.getElementById('chatMessages');
  const chatInputBar = document.getElementById('chatInputBar');
  const chatInput = document.getElementById('chatInput');
  const chatSendBtn = document.getElementById('chatSendBtn');
  const groqApiKeyInput = document.getElementById('groqApiKeyInput');
  const saveKeyBtn = document.getElementById('saveKeyBtn');
  const modelCheckingIndicator = document.getElementById('modelCheckingIndicator');
  const modelSelectWrap = document.getElementById('modelSelectWrap');
  const modelSelect = document.getElementById('modelSelect');
  const offlineBanner = document.getElementById('offlineBanner');

  // -------------------- Definição das tools (function calling) --------------------
  const TOOLS = [
    {
      type: 'function',
      function: {
        name: 'adicionar_melhoria',
        description: 'Adiciona uma nova melhoria/tarefa a um projeto. Use quando o usuário descrever algo que precisa ser feito.',
        parameters: {
          type: 'object',
          properties: {
            projeto: { type: 'string', description: 'Nome do projeto. Se o usuário não disser claramente, infira pelo contexto da conversa ou pergunte.' },
            titulo: { type: 'string', description: 'Título curto e claro da melhoria.' },
            descricao: { type: 'string', description: 'Detalhes adicionais da melhoria, se mencionados. Pode ser vazio.' },
            prioridade: { type: 'string', enum: ['urgente', 'alta', 'normal', 'baixa'], description: 'Infira a partir de palavras como "urgente", "crítico", "quando der", etc. Padrão: normal.' },
            status: { type: 'string', enum: ['pendente', 'em_andamento', 'concluida'], description: 'Padrão: pendente.' }
          },
          required: ['projeto', 'titulo']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'listar_melhorias',
        description: 'Lista melhorias existentes, podendo filtrar por projeto e/ou status. Use quando o usuário pedir para ver, listar ou consultar tarefas.',
        parameters: {
          type: 'object',
          properties: {
            projeto: { type: 'string', description: 'Filtrar por nome do projeto (opcional). Pode ser parcial.' },
            status: { type: 'string', enum: ['pendente', 'em_andamento', 'concluida'], description: 'Filtrar por status (opcional).' }
          },
          required: []
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'atualizar_status_melhoria',
        description: 'Marca uma melhoria existente como concluída, em andamento ou pendente. Use para mudanças de status.',
        parameters: {
          type: 'object',
          properties: {
            titulo: { type: 'string', description: 'Título (ou parte dele) da melhoria a atualizar, usado para encontrá-la.' },
            projeto: { type: 'string', description: 'Nome do projeto, para ajudar a desambiguar se houver títulos parecidos em projetos diferentes.' },
            status: { type: 'string', enum: ['pendente', 'em_andamento', 'concluida'], description: 'Novo status.' }
          },
          required: ['titulo', 'status']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'editar_melhoria',
        description: 'Edita título, descrição e/ou prioridade de uma melhoria existente. Use quando o usuário quiser alterar detalhes de uma tarefa já criada (não para mudar status — use atualizar_status_melhoria para isso).',
        parameters: {
          type: 'object',
          properties: {
            titulo_atual: { type: 'string', description: 'Título (ou parte dele) da melhoria a editar, usado para encontrá-la.' },
            projeto: { type: 'string', description: 'Nome do projeto, para ajudar a desambiguar.' },
            novo_titulo: { type: 'string', description: 'Novo título, se for o caso de alterar.' },
            nova_descricao: { type: 'string', description: 'Nova descrição, se for o caso de alterar.' },
            nova_prioridade: { type: 'string', enum: ['urgente', 'alta', 'normal', 'baixa'], description: 'Nova prioridade, se for o caso de alterar.' }
          },
          required: ['titulo_atual']
        }
      }
    }
  ];

  const SYSTEM_PROMPT = `Você é o assistente do Agenda Dev, um app de gestão de melhorias/tarefas organizadas por projeto de software.
Seu papel é ajudar o usuário a adicionar, listar, atualizar e editar melhorias usando as ferramentas disponíveis.
Regras importantes:
- Sempre que o usuário descrever uma tarefa/melhoria a fazer, use a ferramenta adicionar_melhoria.
- Infira projeto e prioridade do contexto quando possível (palavras como "urgente", "crítico" sugerem prioridade alta/urgente). Se realmente não conseguir identificar o projeto, pergunte antes de adicionar.
- Seja conciso nas respostas em texto — você está em uma interface de chat compacta.
- Depois de executar uma ação, confirme de forma breve e natural o que foi feito.
- Responda sempre em português do Brasil.`;

  // -------------------- Funções auxiliares de chave/modelo --------------------
  function getSavedApiKey() {
    return localStorage.getItem(A.GROQ_KEY_STORAGE) || '';
  }

  function saveApiKey(key) {
    localStorage.setItem(A.GROQ_KEY_STORAGE, key);
  }

  function clearApiKey() {
    localStorage.removeItem(A.GROQ_KEY_STORAGE);
    localStorage.removeItem(A.GROQ_MODEL_STORAGE);
  }

  function getSavedModel() {
    return localStorage.getItem(A.GROQ_MODEL_STORAGE) || '';
  }

  function saveModel(modelId) {
    localStorage.setItem(A.GROQ_MODEL_STORAGE, modelId);
  }

  // Consulta GET /v1/models na Groq e filtra para modelos de texto/chat utilizáveis.
  async function fetchActiveModels(apiKey) {
    const res = await fetch(`${GROQ_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    if (!res.ok) {
      throw new Error('Não foi possível consultar a lista de modelos (status ' + res.status + ')');
    }
    const data = await res.json();
    const list = (data && data.data) || [];
    const filtered = list
      .map((m) => m.id)
      .filter((id) => !A.EXCLUDE_PATTERNS.some((pat) => id.toLowerCase().includes(pat)));

    // Prioriza os modelos que sabemos ter bom suporte a tool calling, mantendo
    // apenas os que de fato aparecem como ativos na conta.
    const preferredOrder = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant', 'qwen/qwen3-32b'];
    const ordered = [];
    preferredOrder.forEach((id) => {
      if (filtered.includes(id)) ordered.push(id);
    });
    filtered.forEach((id) => {
      if (!ordered.includes(id)) ordered.push(id);
    });

    return ordered.slice(0, 6).map((id) => ({ id, label: id }));
  }

  function populateModelSelect(models, selectedId) {
    modelSelect.innerHTML = models.map((m) =>
      `<option value="${m.id}" ${m.id === selectedId ? 'selected' : ''}>${m.label}</option>`
    ).join('');
    modelSelectWrap.style.display = models.length > 0 ? 'block' : 'none';
  }

  modelSelect.addEventListener('change', () => {
    saveModel(modelSelect.value);
  });

  // -------------------- Abrir/fechar chat --------------------
  function openChat() {
    chatOverlay.classList.add('open');
    const key = getSavedApiKey();
    if (key) {
      showChatScreen();
    } else {
      showKeySetupScreen();
    }
  }

  function closeChat() {
    chatOverlay.classList.remove('open');
  }

  document.getElementById('openChatBtn').addEventListener('click', openChat);
  document.getElementById('chatCloseBtn').addEventListener('click', closeChat);
  chatOverlay.addEventListener('click', (e) => {
    if (e.target === chatOverlay) closeChat();
  });

  function showKeySetupScreen() {
    keySetupScreen.style.display = 'flex';
    chatMessagesEl.style.display = 'none';
    chatInputBar.style.display = 'none';
    modelSelectWrap.style.display = 'none';
  }

  function showChatScreen() {
    keySetupScreen.style.display = 'none';
    chatMessagesEl.style.display = 'flex';
    chatInputBar.style.display = 'flex';

    if (A.chatModels.length) {
      populateModelSelect(A.chatModels, getSavedModel() || A.chatModels[0].id);
    }

    if (A.chatHistory.length === 0) {
      appendSystemNote('Sessão iniciada · histórico não é salvo nesta fase');
      appendAssistantMessage('Oi! Posso adicionar, listar e atualizar melhorias pra você. Por exemplo: "adiciona uma melhoria urgente no BuscaFig pra corrigir o filtro de busca".');
    } else {
      renderChatHistoryUI();
    }
    setTimeout(() => chatInput.focus(), 50);
  }

  // -------------------- Conectar (salvar chave + verificar modelos) --------------------
  saveKeyBtn.addEventListener('click', async () => {
    const key = groqApiKeyInput.value.trim();
    if (!key) {
      A.showToast('Cole sua chave da API primeiro.', 'error');
      return;
    }
    if (!navigator.onLine) {
      A.showToast('Sem conexão — conecte-se à internet para validar a chave.', 'error');
      return;
    }

    saveKeyBtn.disabled = true;
    modelCheckingIndicator.style.display = 'flex';

    try {
      const models = await fetchActiveModels(key);
      if (models.length === 0) {
        throw new Error('Nenhum modelo de texto ativo foi encontrado na conta.');
      }
      A.setChatModels(models);
      saveApiKey(key);
      saveModel(models[0].id);
      A.showToast('Conectado à Groq.', 'success');
      showChatScreen();
    } catch (err) {
      console.error(err);
      const msg = String(err.message || '');
      if (msg.includes('401') || msg.toLowerCase().includes('unauthorized')) {
        A.showToast('Chave inválida. Verifique e tente novamente.', 'error');
      } else {
        A.showToast('Não foi possível verificar os modelos. Usando lista padrão.', 'error');
        // fallback: ainda permite usar o app com a lista conhecida, caso a chave esteja correta
        A.setChatModels(A.FALLBACK_MODELS);
        saveApiKey(key);
        saveModel(A.FALLBACK_MODELS[0].id);
        showChatScreen();
      }
    } finally {
      saveKeyBtn.disabled = false;
      modelCheckingIndicator.style.display = 'none';
    }
  });

  groqApiKeyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveKeyBtn.click();
  });

  // -------------------- Render de mensagens no chat --------------------
  function appendUserMessage(text) {
    const div = document.createElement('div');
    div.className = 'chat-msg user';
    div.textContent = text;
    chatMessagesEl.appendChild(div);
    scrollChatToBottom();
  }

  function appendAssistantMessage(text) {
    const div = document.createElement('div');
    div.className = 'chat-msg assistant';
    div.textContent = text;
    chatMessagesEl.appendChild(div);
    scrollChatToBottom();
  }

  function appendSystemNote(text) {
    const div = document.createElement('div');
    div.className = 'chat-msg system-note';
    div.textContent = text;
    chatMessagesEl.appendChild(div);
    scrollChatToBottom();
  }

  function appendErrorNote(text) {
    const div = document.createElement('div');
    div.className = 'chat-msg error-note';
    div.textContent = text;
    chatMessagesEl.appendChild(div);
    scrollChatToBottom();
  }

  function appendToolNote(text) {
    const div = document.createElement('div');
    div.className = 'chat-msg tool-note';
    div.textContent = text;
    chatMessagesEl.appendChild(div);
    scrollChatToBottom();
  }

  let typingIndicatorEl = null;
  function showTypingIndicator() {
    typingIndicatorEl = document.createElement('div');
    typingIndicatorEl.className = 'typing-dots';
    typingIndicatorEl.innerHTML = '<span></span><span></span><span></span>';
    chatMessagesEl.appendChild(typingIndicatorEl);
    scrollChatToBottom();
  }

  function hideTypingIndicator() {
    if (typingIndicatorEl) {
      typingIndicatorEl.remove();
      typingIndicatorEl = null;
    }
  }

  function scrollChatToBottom() {
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  function renderChatHistoryUI() {
    chatMessagesEl.innerHTML = '';
    A.chatHistory.forEach((msg) => {
      if (msg.role === 'user') appendUserMessage(msg.content);
      else if (msg.role === 'assistant' && msg.content) appendAssistantMessage(msg.content);
    });
  }

  // -------------------- Execução das tools (function calling) --------------------
  function executeTool(name, args) {
    try {
      switch (name) {
        case 'adicionar_melhoria': {
          const projeto = args.projeto && args.projeto.trim() ? args.projeto.trim() : 'Sem projeto';
          const item = A.addMelhoria({
            projeto,
            titulo: args.titulo || 'Sem título',
            descricao: args.descricao || '',
            status: args.status || 'pendente',
            prioridade: args.prioridade || 'normal'
          });
          A.render();
          appendToolNote(`✓ adicionado em "${item.projeto}": ${item.titulo} [${item.prioridade}]`);
          return { ok: true, item };
        }

        case 'listar_melhorias': {
          let result = A.melhorias;
          if (args.projeto) {
            const projMatch = A.findProjetoFuzzy(args.projeto);
            result = result.filter((m) => (projMatch ? m.projeto === projMatch : m.projeto.toLowerCase().includes(args.projeto.toLowerCase())));
          }
          if (args.status) {
            result = result.filter((m) => m.status === args.status);
          }
          const resumo = result.slice(0, 25).map((m) => ({
            titulo: m.titulo, projeto: m.projeto, status: m.status, prioridade: m.prioridade
          }));
          appendToolNote(`🔎 ${result.length} melhoria${result.length !== 1 ? 's' : ''} encontrada${result.length !== 1 ? 's' : ''}`);
          return { ok: true, total: result.length, melhorias: resumo };
        }

        case 'atualizar_status_melhoria': {
          const match = findMelhoriaPorTitulo(args.titulo, args.projeto);
          if (!match) {
            return { ok: false, error: 'Nenhuma melhoria encontrada com esse título.' };
          }
          A.updateMelhoria(match.id, { status: args.status });
          A.render();
          appendToolNote(`✓ "${match.titulo}" → ${A.STATUS_LABEL[args.status]}`);
          return { ok: true, item: { ...match, status: args.status } };
        }

        case 'editar_melhoria': {
          const match = findMelhoriaPorTitulo(args.titulo_atual, args.projeto);
          if (!match) {
            return { ok: false, error: 'Nenhuma melhoria encontrada com esse título.' };
          }
          const changes = {};
          if (args.novo_titulo) changes.titulo = args.novo_titulo;
          if (args.nova_descricao !== undefined) changes.descricao = args.nova_descricao;
          if (args.nova_prioridade) changes.prioridade = args.nova_prioridade;
          A.updateMelhoria(match.id, changes);
          A.render();
          appendToolNote(`✓ "${match.titulo}" editado`);
          return { ok: true };
        }

        default:
          return { ok: false, error: 'Ferramenta desconhecida: ' + name };
      }
    } catch (err) {
      console.error('Erro ao executar tool', name, err);
      return { ok: false, error: 'Erro interno ao executar a ação.' };
    }
  }

  function findMelhoriaPorTitulo(titulo, projeto) {
    if (!titulo) return null;
    const t = titulo.trim().toLowerCase();
    let candidates = A.melhorias.filter((m) => m.titulo.toLowerCase().includes(t));
    if (projeto) {
      const projMatch = A.findProjetoFuzzy(projeto);
      if (projMatch) candidates = candidates.filter((m) => m.projeto === projMatch);
    }
    return candidates[0] || null;
  }

  // -------------------- Chamada à API da Groq --------------------
  async function callGroqAPI(messages) {
    const apiKey = getSavedApiKey();
    const model = getSavedModel() || (A.chatModels[0] && A.chatModels[0].id);

    const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        tools: TOOLS,
        tool_choice: 'auto',
        temperature: 0.4,
        max_tokens: 1024
      })
    });

    if (!res.ok) {
      let detail = '';
      try {
        const errBody = await res.json();
        detail = errBody?.error?.message || '';
      } catch (e) { /* ignore */ }
      const err = new Error(detail || `Erro HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    return res.json();
  }

  function friendlyErrorMessage(err) {
    if (!navigator.onLine) {
      return '📡 Sem conexão com a internet. O chat precisa estar online para funcionar.';
    }
    const status = err && err.status;
    if (status === 401) {
      return '🔑 Chave da API inválida ou expirada. Toque em "trocar chave" para atualizar.';
    }
    if (status === 429) {
      return '⏳ Limite de uso da API atingido por agora. Aguarde um pouco e tente de novo.';
    }
    if (status === 400) {
      return '⚠️ A requisição foi rejeitada pela Groq (' + (err.message || 'erro desconhecido') + ').';
    }
    if (status >= 500) {
      return '🛠️ A Groq está com instabilidade no momento. Tente novamente em breve.';
    }
    if (err && err.message && err.message.toLowerCase().includes('fetch')) {
      return '📡 Não foi possível conectar à Groq. Verifique sua internet.';
    }
    return '❌ Algo deu errado: ' + (err && err.message ? err.message : 'erro desconhecido');
  }

  // -------------------- Loop principal de envio (com suporte a tool calls) --------------------
  async function sendUserMessage(text) {
    if (A.isWaitingResponse) return;
    A.setIsWaitingResponse(true);
    chatSendBtn.disabled = true;

    appendUserMessage(text);
    A.chatHistory.push({ role: 'user', content: text });

    const apiMessages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...A.chatHistory.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ role: m.role, content: m.content }))
    ];

    showTypingIndicator();

    try {
      await runConversationTurn(apiMessages);
    } catch (err) {
      console.error(err);
      hideTypingIndicator();
      appendErrorNote(friendlyErrorMessage(err));
    } finally {
      hideTypingIndicator();
      A.setIsWaitingResponse(false);
      chatSendBtn.disabled = false;
    }
  }

  // Executa um turno de conversa, lidando com possíveis múltiplas rodadas de tool calls.
  async function runConversationTurn(apiMessages) {
    const MAX_TOOL_ROUNDS = 5;
    let round = 0;

    while (round < MAX_TOOL_ROUNDS) {
      round++;
      const data = await callGroqAPI(apiMessages);
      const choice = data.choices && data.choices[0];
      if (!choice) throw new Error('Resposta vazia da API.');

      const msg = choice.message;

      if (msg.tool_calls && msg.tool_calls.length > 0) {
        // Adiciona a mensagem do assistant com tool_calls ao histórico da API
        apiMessages.push({ role: 'assistant', content: msg.content || null, tool_calls: msg.tool_calls });

        for (const toolCall of msg.tool_calls) {
          let args = {};
          try {
            args = JSON.parse(toolCall.function.arguments || '{}');
          } catch (e) {
            args = {};
          }
          const result = executeTool(toolCall.function.name, args);
          apiMessages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: JSON.stringify(result)
          });
        }
        // continua o loop para obter a resposta final do modelo após as tools
        continue;
      }

      // Resposta final em texto
      hideTypingIndicator();
      const content = msg.content || '(sem resposta)';
      appendAssistantMessage(content);
      A.chatHistory.push({ role: 'assistant', content });
      return;
    }

    appendErrorNote('O assistente fez muitas chamadas de ferramentas seguidas. Tente reformular o pedido.');
  }

  // -------------------- Eventos de envio --------------------
  function handleSend() {
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    chatInput.style.height = 'auto';
    sendUserMessage(text);
  }

  chatSendBtn.addEventListener('click', handleSend);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });
  chatInput.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 90) + 'px';
  });

  // -------------------- Status online/offline --------------------
  function updateOnlineStatus() {
    offlineBanner.classList.toggle('show', !navigator.onLine);
  }
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
  updateOnlineStatus();

  // -------------------- Registro do Service Worker --------------------
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => {
        console.warn('Falha ao registrar service worker:', err);
      });
    });
  }
})();
