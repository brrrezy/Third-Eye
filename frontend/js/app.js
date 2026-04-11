/**
 * Third Eye Engine — Frontend Application
 * Clean, modular JavaScript for the organizational memory interface
 */

const app = (() => {
  'use strict';

  // State
  let isInitialized = false;
  let allDecisions = [];
  let allDocuments = [];
  let graphData = { nodes: [], edges: [] };
  let graphFilters = { Decision: true, Person: true, Alternative: true };
  let graphFocusNode = null;
  let deleteTargetId = null;
  let pendingFile = null;
  let pendingAudioFile = null;

  // DOM Elements Cache
  const elements = {};

  /**
   * Initialize the application
   */
  function init() {
    cacheElements();
    bindNavigation();
    bindDropzone();
    bindAudioDropzone();
    bindKeyboardShortcuts();
    loadStats();
    updateStatusIndicator();
  }

  /**
   * Cache frequently used DOM elements
   */
  function cacheElements() {
    elements.pages = document.querySelectorAll('.page');
    elements.navLinks = document.querySelectorAll('.nav-link');
    elements.statusBar = document.getElementById('status-bar');
    elements.toastContainer = document.getElementById('toast-container');
    elements.deleteModal = document.getElementById('delete-modal');
    elements.deletePassword = document.getElementById('delete-password');

    // Stats
    elements.statDecisions = document.getElementById('stat-decisions');
    elements.statDocuments = document.getElementById('stat-documents');
    elements.statNodes = document.getElementById('stat-nodes');
    elements.statVectors = document.getElementById('stat-vectors');

    // Query
    elements.queryInput = document.getElementById('query-input');
    elements.queryLoading = document.getElementById('query-loading');
    elements.queryResult = document.getElementById('query-result');
    elements.btnAsk = document.getElementById('btn-ask');

    // Upload
    elements.fileInput = document.getElementById('file-input');
    elements.fileTag = document.getElementById('file-tag');
    elements.uploadTitle = document.getElementById('upload-title');
    elements.pasteText = document.getElementById('paste-text');
    elements.uploadResults = document.getElementById('upload-results');
    elements.btnProcess = document.getElementById('btn-process');

    // Audio Upload
    elements.audioInput = document.getElementById('audio-input');
    elements.audioTag = document.getElementById('audio-tag');
    elements.audioTitle = document.getElementById('audio-title');
    elements.audioText = document.getElementById('audio-text');
    elements.btnTranscribe = document.getElementById('btn-transcribe');
    elements.btnAudioExtract = document.getElementById('btn-audio-extract');
  }

  /**
   * Bind navigation events
   */
  function bindNavigation() {
    elements.navLinks.forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(link.dataset.page);
      });
    });
  }

  /**
   * Navigate to a page
   */
  function navigate(pageId) {
    // Update pages
    elements.pages.forEach(page => {
      page.classList.toggle('active', page.id === `page-${pageId}`);
    });

    // Update nav
    elements.navLinks.forEach(link => {
      link.classList.toggle('active', link.dataset.page === pageId);
    });

    // Page-specific loading
    const loaders = {
      dashboard: loadStats,
      ask: () => {},
      documents: loadDocuments,
      decisions: () => { loadDecisions(); },
      graph: loadGraph,
      upload: () => {}
    };

    if (loaders[pageId]) {
      loaders[pageId]();
    }

    updateStatusIndicator(pageId);
  }

  /**
   * Update online status indicator
   */
  async function updateStatusIndicator(currentPage = 'dashboard') {
    try {
      const response = await fetch('/api/health');
      const data = await response.json();
      isInitialized = data.initialized || false;
    } catch (e) {
      isInitialized = false;
    }

    if (elements.statusBar) {
      elements.statusBar.style.display = isInitialized && currentPage === 'dashboard' ? 'flex' : 'none';
    }
  }

  /**
   * Load statistics
   */
  async function loadStats() {
    try {
      const response = await fetch('/api/stats');
      const data = await response.json();

      if (elements.statDecisions) elements.statDecisions.textContent = data.decisions || 0;
      if (elements.statDocuments) elements.statDocuments.textContent = data.documents || 0;
      if (elements.statNodes) elements.statNodes.textContent = data.graph_nodes || 0;
      if (elements.statVectors) elements.statVectors.textContent = data.vectors || 0;

      updateStatusIndicator('dashboard');
    } catch (e) {
      console.error('Failed to load stats:', e);
    }
  }

  /**
   * Initialize the engine with sample data
   */
  async function initialize() {
    const btn = document.getElementById('btn-init');
    if (!btn) return;

    btn.disabled = true;
    btn.textContent = 'Processing...';

    toast('Starting Third Eye initialization...', 'info');

    try {
      const response = await fetch('/api/ingest/all', { method: 'POST' });
      const data = await response.json();

      if (data.status === 'success') {
        toast(`${data.documents} documents → ${data.decisions} decisions extracted`, 'success');
        btn.textContent = 'Engine Ready';
        isInitialized = true;
        loadStats();
      } else {
        throw new Error('Initialization failed');
      }
    } catch (e) {
      toast(`Error: ${e.message}`, 'error');
      btn.disabled = false;
      btn.textContent = 'Initialize Engine';
    }
  }

  /**
   * Submit a query to the assistant
   */
  async function submitQuery() {
    const query = elements.queryInput?.value.trim();
    if (!query) return;

    elements.queryResult.classList.add('hidden');
    elements.queryLoading.classList.remove('hidden');
    if (elements.btnAsk) elements.btnAsk.disabled = true;

    try {
      const response = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: query })
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Query failed' }));
        throw new Error(error.detail || `Server error: ${response.status}`);
      }

      const data = await response.json();
      console.log('Query response:', data);

      if (!data.answer) {
        throw new Error('No answer received from server');
      }

      displayAnswer(data);
    } catch (e) {
      console.error('Query error:', e);
      toast(e.message || 'Failed to get answer', 'error');
    } finally {
      elements.queryLoading.classList.add('hidden');
      if (elements.btnAsk) elements.btnAsk.disabled = false;
    }
  }

  /**
   * Display query answer
   */
  function displayAnswer(data) {
    if (!elements.queryResult) return;

    const confidence = data.confidence || 0;
    const confidenceColor = confidence > 0.5 ? 'var(--success)' : confidence > 0.2 ? 'var(--warning)' : 'var(--danger)';

    let sourcesHtml = '';
    if (data.sources && data.sources.length) {
      sourcesHtml = `
        <div class="sources-section">
          <h4 class="sources-title">Sources Cited</h4>
          ${data.sources.map(s => `
            <div class="source-card">
              <span class="source-badge">${escapeHtml(s.source)}</span>
              <span class="source-score">${Math.round((s.score || 0) * 100)}% match</span>
              <div class="source-title">${escapeHtml(s.title)}</div>
              <div class="source-excerpt">${escapeHtml(s.excerpt)}</div>
            </div>
          `).join('')}
        </div>
      `;
    }

    elements.queryResult.innerHTML = `
      <div class="answer-box">
        <div class="answer-header">
          <span class="answer-title">Answer</span>
          <div class="confidence-badge">
            <span class="confidence-dot" style="background: ${confidenceColor}"></span>
            ${Math.round(confidence * 100)}% confidence
          </div>
        </div>
        <div class="answer-body">${escapeHtml(data.answer)}</div>
        ${sourcesHtml}
      </div>
    `;

    elements.queryResult.classList.remove('hidden');
  }

  /**
   * Set query input value
   */
  function setQuery(query) {
    if (elements.queryInput) {
      elements.queryInput.value = query;
    }
  }

  /**
   * Quick ask from dashboard
   */
  function askQuick(query) {
    setQuery(query);
    navigate('ask');
    setTimeout(submitQuery, 150);
  }

  /**
   * Load documents list
   */
  async function loadDocuments() {
    const container = document.getElementById('document-list');
    if (!container) return;

    try {
      const response = await fetch('/api/documents');
      const data = await response.json();
      allDocuments = data.documents || [];
      
      const activeFilterBtn = document.querySelector('.filter-chip.active');
      const activeFilter = activeFilterBtn ? activeFilterBtn.dataset.filter : 'all';
      filterDocuments(activeFilter);
    } catch (e) {
      console.error('Failed to load documents:', e);
    }
  }

  function filterDocuments(type) {
    document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
    const btn = document.querySelector(`.filter-chip[data-filter="${type}"]`);
    if (btn) btn.classList.add('active');

    let list = allDocuments;
    if (type === 'pdf') list = list.filter(x => x.type === 'pdf');
    else if (type === 'audio') list = list.filter(x => x.type && x.type.match(/mp[34]|wav|m4a|audio|mpeg/i));
    else if (type === 'meeting') list = list.filter(x => x.type === 'meeting');
    else if (type === 'slack') list = list.filter(x => x.type === 'slack');

    renderDocuments(list);
  }

  function renderDocuments(docs) {
    const container = document.getElementById('document-list');
    if (!container) return;
    
    if (!docs.length) {
      container.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">◻</span>
          <p class="empty-text">No files match this filter</p>
        </div>
      `;
      return;
    }
    const typeIcons = {
      slack: '💬', email: '📧', meeting: '📅', document: '📄',
      pdf: '📕', docx: '📘', pptx: '📊', xlsx: '📈',
      txt: '📃', md: '📝', json: '🗂', csv: '📋', srt: 'SRT', vtt: 'VTT',
      mp3: '🎵', wav: '🎵', m4a: '🎵'
    };

    container.innerHTML = docs.map(doc => `
      <div class="card document-item">
        <div class="document-icon">${typeIcons[doc.type] || '📄'}</div>
        <div class="document-info">
          <div class="document-name">${escapeHtml(doc.title)}</div>
          <div class="document-meta">
            <span>${escapeHtml(doc.source)}</span>
            <span>${escapeHtml(doc.file_name)}</span>
            <span>${formatSize(doc.file_size)}</span>
          </div>
        </div>
        <div class="document-actions">
          <button class="btn btn-danger" onclick="app.promptDelete('${doc.id}')">Delete</button>
        </div>
      </div>
    `).join('');
  }

  /**
   * Load decisions
   */
  async function loadDecisions() {
    try {
      const response = await fetch('/api/decisions');
      const data = await response.json();
      allDecisions = data.decisions || [];
      renderDecisions(allDecisions);
    } catch (e) {
      console.error('Failed to load decisions:', e);
    }
  }

  /**
   * Filter decisions by search
   */
  function filterDecisions() {
    const searchInput = document.getElementById('decision-search');
    if (!searchInput) return;

    const searchTerm = searchInput.value.toLowerCase();
    const filtered = allDecisions.filter(d =>
      JSON.stringify(d).toLowerCase().includes(searchTerm)
    );
    renderDecisions(filtered);
  }

  /**
   * Render decisions list
   */
  function renderDecisions(decisions) {
    const container = document.getElementById('decision-grid');
    if (!container) return;

    if (!decisions.length) {
      container.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">◻</span>
          <p class="empty-text">No decisions found</p>
        </div>
      `;
      return;
    }

    container.innerHTML = decisions.map(d => {
      const tags = (d.tags || []).map(t => `<span class="decision-tag">${escapeHtml(t)}</span>`).join('');
      const sourceTag = d.source ? `<span class="decision-tag">${escapeHtml(d.source)}</span>` : '';

      return `
        <div class="card decision-card">
          <div class="decision-title">${escapeHtml(d.title)}</div>
          <div class="decision-description">${escapeHtml(d.description)}</div>
          ${d.rationale ? `<div class="decision-rationale">${escapeHtml(d.rationale)}</div>` : ''}
          <div class="decision-tags">${tags}${sourceTag}</div>
        </div>
      `;
    }).join('');
  }

  /**
   * Load knowledge graph
   */
  async function loadGraph() {
    const container = document.getElementById('graph-canvas');
    if (!container) return;

    try {
      const response = await fetch('/api/graph');
      const data = await response.json();
      graphData = { nodes: data.nodes || [], edges: data.edges || [] };

      if (!graphData.nodes.length) {
        container.innerHTML = `
          <div class="empty-state">
            <span class="empty-icon">◻</span>
            <p class="empty-text">No graph data yet</p>
          </div>
        `;
        return;
      }

      drawGraph();
    } catch (e) {
      container.innerHTML = '<div class="empty-state">Error loading graph</div>';
    }
  }

  /**
   * Toggle graph group visibility
   */
  function toggleGraphGroup(button) {
    button.classList.toggle('active');
    const group = button.dataset.group;
    graphFilters[group] = button.classList.contains('active');
    drawGraph();
  }

  /**
   * Draw the knowledge graph
   */
  function drawGraph() {
    const container = document.getElementById('graph-canvas');
    if (!container) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 500;

    const colors = {
      Decision: '#3b82f6',
      Person: '#10b981',
      Alternative: '#ef4444'
    };

    // Filter visible nodes
    const visibleNodes = graphData.nodes.filter(n => graphFilters[n.group]);

    if (!visibleNodes.length) {
      container.innerHTML = '<div class="empty-state">Toggle filters to see nodes</div>';
      return;
    }

    // Calculate positions (radial layout)
    const positions = visibleNodes.map((node, index) => {
      const layer = node.group === 'Decision' ? 0 : node.group === 'Person' ? 1 : 2;
      const groupNodes = visibleNodes.filter(n => n.group === node.group);
      const groupIndex = groupNodes.indexOf(node);
      const groupCount = groupNodes.length;

      const spread = Math.min(width, height) * 0.35;
      const centerX = width / 2;
      const centerY = height / 2;
      const baseAngle = (groupIndex / groupCount) * 2 * Math.PI;
      const radius = spread * (0.4 + layer * 0.35);

      return {
        ...node,
        x: centerX + Math.cos(baseAngle + layer * 0.5) * radius,
        y: centerY + Math.sin(baseAngle + layer * 0.5) * radius,
        color: colors[node.group] || '#8b5cf6',
        size: node.group === 'Decision' ? 9 : 6
      };
    });

    const nodeMap = {};
    positions.forEach(n => nodeMap[n.id] = n);

    const visibleIds = new Set(positions.map(n => n.id));
    const allEdges = graphData.edges.filter(e => visibleIds.has(e.from) && visibleIds.has(e.to));

    // Filter edges based on focus
    let visibleEdges = allEdges;
    let linkedNodes = new Set();

    if (graphFocusNode) {
      allEdges.forEach(e => {
        if (e.from === graphFocusNode || e.to === graphFocusNode) {
          linkedNodes.add(e.from);
          linkedNodes.add(e.to);
        }
      });
      visibleEdges = allEdges.filter(e =>
        e.from === graphFocusNode || e.to === graphFocusNode
      );
    }

    const renderNodes = graphFocusNode
      ? positions.filter(n => n.id === graphFocusNode || linkedNodes.has(n.id))
      : positions;

    // Build SVG
    let svg = `<svg viewBox="0 0 ${width} ${height}" style="width: 100%; height: 100%;">`;

    // Edges
    visibleEdges.forEach(e => {
      const a = nodeMap[e.from];
      const b = nodeMap[e.to];
      if (a && b) {
        const isFocused = !!graphFocusNode;
        svg += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"
          stroke="${isFocused ? 'rgba(59, 130, 246, 0.6)' : 'rgba(255, 255, 255, 0.12)'}"
          stroke-width="${isFocused ? 2.5 : 1.5}" />`;

        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        svg += `<text x="${midX}" y="${midY}" font-size="8" fill="rgba(255, 255, 255, 0.3)"
          text-anchor="middle" font-family="Inter">${e.label || ''}</text>`;
      }
    });

    // Nodes
    renderNodes.forEach(node => {
      const isActive = !graphFocusNode || node.id === graphFocusNode || linkedNodes.has(node.id);
      const isFocused = node.id === graphFocusNode;
      const opacity = isActive ? 0.96 : 0.4;
      const radius = isFocused ? node.size + 3 : node.size;

      svg += `<g style="cursor: pointer" onclick="app.focusNode('${encodeURIComponent(node.id)}')">
        <circle cx="${node.x}" cy="${node.y}" r="${radius}" fill="${node.color}" opacity="${opacity}">
          <title>${node.label} (${node.group})</title>
        </circle>
      </g>`;

      svg += `<text x="${node.x}" y="${node.y + radius + 14}" font-size="9"
        fill="rgba(255, 255, 255, 0.85)" text-anchor="middle" font-family="Inter">
        ${(node.label || '').substring(0, 22)}
      </text>`;
    });

    // Help text
    svg += `<text x="16" y="${height - 16}" font-size="10" fill="rgba(255, 255, 255, 0.4)" font-family="Inter">
      ${graphFocusNode ? 'Focused view (double-click to reset)' : 'Click a node to explore connections'}
    </text>`;

    svg += '</svg>';
    container.innerHTML = svg;

    // Double-click to reset focus
    container.ondblclick = () => {
      graphFocusNode = null;
      drawGraph();
    };
  }

  /**
   * Focus on a graph node
   */
  function focusNode(encodedId) {
    const nodeId = decodeURIComponent(encodedId);
    graphFocusNode = graphFocusNode === nodeId ? null : nodeId;
    drawGraph();
  }

  /**
   * Bind dropzone events
   */
  function bindDropzone() {
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('file-input');

    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', () => fileInput.click());

    ['dragenter', 'dragover'].forEach(event => {
      dropzone.addEventListener(event, (e) => {
        e.preventDefault();
        dropzone.classList.add('over');
      });
    });

    ['dragleave', 'drop'].forEach(event => {
      dropzone.addEventListener(event, (e) => {
        e.preventDefault();
        dropzone.classList.remove('over');
      });
    });

    dropzone.addEventListener('drop', (e) => {
      const files = e.dataTransfer.files;
      if (files.length) selectFile(files[0]);
    });

    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) selectFile(e.target.files[0]);
    });
  }

  /**
   * Handle file selection
   */
  function selectFile(file) {
    pendingFile = file;

    const titleInput = elements.uploadTitle;
    if (titleInput && !titleInput.value) {
      titleInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ');
    }

    if (elements.fileTag) {
      elements.fileTag.style.display = 'block';
      elements.fileTag.textContent = `📎 ${file.name} (${formatSize(file.size)})`;
    }

    toast(`File ready: ${file.name}`, 'success');
  }

  /**
   * Process upload or paste
   */
  async function processUpload() {
    const title = elements.uploadTitle?.value.trim() || 'Uploaded Document';
    const text = elements.pasteText?.value.trim() || '';

    if (elements.btnProcess) {
      elements.btnProcess.disabled = true;
      elements.btnProcess.textContent = 'Processing...';
    }

    try {
      let result;

      if (pendingFile) {
        const formData = new FormData();
        formData.append('file', pendingFile);
        formData.append('title', title);

        const response = await fetch('/api/upload', { method: 'POST', body: formData });
        result = await response.json();

        if (!response.ok) throw new Error(result.detail || 'Upload failed');
      } else if (text) {
        const response = await fetch('/api/ingest/text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, text })
        });
        result = await response.json();

        if (result.status !== 'success') throw new Error('Processing failed');
      } else {
        toast('Please provide a file or paste text', 'error');
        resetUploadForm();
        return;
      }

      toast(`Extracted ${result.decisions_extracted || 0} decisions`, 'success');
      displayUploadResults(result);
      loadStats();
      resetUploadForm();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      resetUploadForm();
    }
  }

  /**
   * Display upload results
   */
  function displayUploadResults(result) {
    if (!elements.uploadResults) return;

    if (result.decisions && result.decisions.length) {
      elements.uploadResults.innerHTML = `
        <h3 class="results-title">${result.decisions.length} Decisions Extracted</h3>
        ${result.decisions.map(d => `
          <div class="card decision-card" style="margin-bottom: 12px;">
            <div class="decision-title">${escapeHtml(d.title)}</div>
            <div class="decision-description">${escapeHtml(d.description)}</div>
            ${d.rationale ? `<div class="decision-rationale">${escapeHtml(d.rationale)}</div>` : ''}
          </div>
        `).join('')}
      `;
    } else {
      elements.uploadResults.innerHTML = `
        <h3 class="results-title">Processed Successfully</h3>
        <p class="text-secondary">
          Text extracted and indexed. No explicit decisions found, but the document is still searchable.
        </p>
      `;
    }
  }

  /**
   * Reset upload form
   */
  function resetUploadForm() {
    if (elements.btnProcess) {
      elements.btnProcess.disabled = false;
      elements.btnProcess.textContent = 'Process & Extract';
    }
    pendingFile = null;
    if (elements.fileTag) elements.fileTag.style.display = 'none';
    if (elements.fileInput) elements.fileInput.value = '';
  }

  function bindAudioDropzone() {
    const dropzone = document.getElementById('audio-dropzone');
    const fileInput = document.getElementById('audio-input');

    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', () => fileInput.click());

    ['dragenter', 'dragover'].forEach(event => {
      dropzone.addEventListener(event, (e) => {
        e.preventDefault();
        dropzone.classList.add('over');
      });
    });

    ['dragleave', 'drop'].forEach(event => {
      dropzone.addEventListener(event, (e) => {
        e.preventDefault();
        dropzone.classList.remove('over');
      });
    });

    dropzone.addEventListener('drop', (e) => {
      const files = e.dataTransfer.files;
      if (files.length) selectAudioFile(files[0]);
    });

    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) selectAudioFile(e.target.files[0]);
    });
  }

  function selectAudioFile(file) {
    pendingAudioFile = file;

    if (elements.audioTitle && !elements.audioTitle.value) {
      elements.audioTitle.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ');
    }

    if (elements.audioTag) {
      elements.audioTag.style.display = 'block';
      elements.audioTag.textContent = `🎵 ${file.name} (${formatSize(file.size)})`;
    }

    toast(`Audio ready: ${file.name}`, 'success');
  }

  async function doTranscribe() {
    if (!pendingAudioFile) return toast('Select an audio file first', 'error');

    if (elements.btnTranscribe) {
      elements.btnTranscribe.disabled = true;
      elements.btnTranscribe.textContent = '⏳ Transcribing Audio...';
    }

    const formData = new FormData();
    formData.append('file', pendingAudioFile);

    try {
      const response = await fetch('/api/transcribe', { method: 'POST', body: formData });
      const result = await response.json();
      
      if (!response.ok) throw new Error(result.detail || 'Transcription failed');
      
      if (elements.audioText) elements.audioText.value = result.text;
      toast('Transcription successful!', 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      if (elements.btnTranscribe) {
        elements.btnTranscribe.disabled = false;
        elements.btnTranscribe.textContent = '🎙️ Transcribe Audio';
      }
    }
  }

  async function doAudioExtract() {
    const title = elements.audioTitle?.value.trim() || 'Meeting Audio';
    const text = elements.audioText?.value.trim() || '';

    if (!text) return toast('No transcribed text to extract!', 'error');

    if (elements.btnAudioExtract) {
      elements.btnAudioExtract.disabled = true;
      elements.btnAudioExtract.textContent = '⏳ Extracting Decisions...';
    }

    try {
      const response = await fetch('/api/ingest/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, text, type: 'audio' })
      });
      const result = await response.json();

      if (!response.ok || result.status !== 'success') throw new Error('Extract failed');

      toast(`Extracted ${result.decisions_extracted || 0} decisions`, 'success');
      displayUploadResults(result);
      loadStats();
      
      if (elements.audioText) elements.audioText.value = '';
      if (elements.audioTitle) elements.audioTitle.value = '';
      pendingAudioFile = null;
      if (elements.audioTag) elements.audioTag.style.display = 'none';
      if (elements.audioInput) elements.audioInput.value = '';
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      if (elements.btnAudioExtract) {
        elements.btnAudioExtract.disabled = false;
        elements.btnAudioExtract.innerHTML = '<span>⚡ Upload & Extract Decisions</span>';
      }
    }
  }

  /**
   * Prompt for delete confirmation
   */
  function promptDelete(id) {
    deleteTargetId = id;
    if (elements.deletePassword) elements.deletePassword.value = '';
    if (elements.deleteModal) elements.deleteModal.classList.add('active');
    if (elements.deletePassword) elements.deletePassword.focus();
  }

  /**
   * Close delete modal
   */
  function closeDeleteModal() {
    if (elements.deleteModal) elements.deleteModal.classList.remove('active');
    deleteTargetId = null;
  }

  /**
   * Confirm and execute delete
   */
  async function confirmDelete() {
    const password = elements.deletePassword?.value || '';

    try {
      const response = await fetch('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteTargetId, password })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Delete failed');

      toast('Document deleted', 'success');
      closeDeleteModal();
      loadDocuments();
      loadStats();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  /**
   * Bind keyboard shortcuts
   */
  function bindKeyboardShortcuts() {
    // Enter to submit query
    if (elements.queryInput) {
      elements.queryInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitQuery();
        }
      });
    }

    // Enter to confirm delete
    if (elements.deletePassword) {
      elements.deletePassword.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          confirmDelete();
        }
      });
    }

    // Escape to close modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDeleteModal();
      }
    });
  }

  /**
   * Show toast notification
   */
  function toast(message, type = 'info') {
    if (!elements.toastContainer) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icon = type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ';
    toast.innerHTML = `<span>${icon}</span><div>${escapeHtml(message)}</div>`;

    elements.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s';
      setTimeout(() => toast.remove(), 200);
    }, 4000);
  }

  /**
   * Format file size
   */
  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  /**
   * Escape HTML to prevent XSS
   */
  function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = String(str);
    return div.innerHTML;
  }

  async function syncGmail() {
    const btn = document.getElementById('btn-sync-gmail');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Fetching...';
    }
    
    try {
      toast('Connecting to Gmail (may take a moment)...', 'info');
      const response = await fetch('/api/ingest/gmail', { method: 'POST' });
      const result = await response.json();
      
      if (!response.ok) throw new Error(result.detail || 'Gmail sync failed');
      
      toast(`Fetched ${result.emails_fetched} emails. Extracted ${result.decisions_extracted} decisions.`, 'success');
      loadStats();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>🔄 Fetch Recent Emails</span>';
      }
    }
  }

  // Public API
  return {
    init,
    initialize,
    submitQuery,
    setQuery,
    askQuick,
    filterDecisions,
    filterDocuments,
    toggleGraphGroup,
    focusNode,
    loadGraph,
    processUpload,
    doTranscribe,
    doAudioExtract,
    promptDelete,
    closeDeleteModal,
    confirmDelete,
    loadStats,
    loadDocuments,
    loadDecisions,
    syncGmail
  };
})();

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', app.init);
