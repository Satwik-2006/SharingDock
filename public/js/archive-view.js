import { api } from './api.js?v=4';
import {
  CATEGORY_LABELS,
  brandLockup,
  el,
  formatBytes,
  formatDate,
  icon,
  initialsFromAlias,
  romanSem,
} from './constants.js?v=4';
import { openAccountModal, openConfirmDeleteModal, openResourceModal } from './modals.js?v=4';

export function renderArchiveView({ meta, initialUser, modalRoot, onLoggedOut, showToast }) {
  let user = initialUser;
  let items = [];
  let counts = { all: 0, notes: 0, 'exam-papers': 0, 'lab-manuals': 0, 'study-info': 0, mine: 0, saved: 0 };
  let activeDrawerId = null;

  const filters = {
    tab: 'all', // 'all' | 'notes' | 'exam-papers' | 'lab-manuals' | 'study-info' | 'mine' | 'saved'
    q: '',
    department: 'all',
    regulation: 'all',
    semester: 'all',
    sort: 'newest',
  };

  let searchTimer = null;

  // Persistent layout nodes
  const searchInput = el('input', {
    id: 'archive-search',
    type: 'search',
    class: 'search-input',
    placeholder: 'Search subjects, course codes, notes, papers…',
    'aria-label': 'Search study resources',
    onInput: () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        filters.q = searchInput.value.trim();
        loadResources();
      }, 220);
    },
  });

  const avatarSpan = el('span', { class: 'account-avatar' }, initialsFromAlias(user.alias));
  const aliasSpan = el('span', null, user.alias);

  const accountBtn = el(
    'button',
    {
      id: 'account-btn',
      type: 'button',
      class: 'account-btn',
      'aria-label': 'Open account and privacy settings',
      onClick: () =>
        openAccountModal({
          modalRoot,
          user,
          meta,
          onUserUpdated: (updated) => {
            user = updated;
            avatarSpan.textContent = initialsFromAlias(user.alias);
            aliasSpan.textContent = user.alias;
            loadResources();
          },
          onLoggedOut,
          showToast,
        }),
    },
    avatarSpan,
    aliasSpan
  );

  const shareBtn = el(
    'button',
    {
      id: 'btn-share-resource',
      type: 'button',
      class: 'btn btn-primary',
      onClick: () =>
        openResourceModal({
          modalRoot,
          meta,
          onSaved: () => loadResources(),
          showToast,
        }),
    },
    icon('plus', 'icon-sm'),
    'Share resource'
  );

  const topbar = el(
    'header',
    { class: 'topbar' },
    el(
      'div',
      { class: 'topbar-inner' },
      el(
        'a',
        {
          href: '#archive',
          onClick: (e) => {
            e.preventDefault();
            filters.tab = 'all';
            filters.q = '';
            searchInput.value = '';
            loadResources();
          },
        },
        brandLockup()
      ),
      el(
        'div',
        { class: 'search-box' },
        icon('search', 'icon-sm search-icon'),
        searchInput,
        el('span', { class: 'search-kbd', 'aria-hidden': 'true' }, '/')
      ),
      el('div', { class: 'topbar-actions' }, shareBtn, accountBtn)
    )
  );

  const categoryStrip = el('nav', { class: 'category-strip', 'aria-label': 'Resource categories' });
  const resultsCount = el('span', null, '');

  const deptSelect = el(
    'select',
    {
      id: 'filter-department',
      class: 'select filter-select',
      'aria-label': 'Filter by department',
      onChange: () => {
        filters.department = deptSelect.value;
        loadResources();
      },
    },
    el('option', { value: 'all' }, 'All departments'),
    meta.departments.map((d) =>
      el('option', { value: d }, d === 'All Departments' ? 'Common (All Depts)' : d)
    )
  );

  const regSelect = el(
    'select',
    {
      id: 'filter-regulation',
      class: 'select filter-select',
      'aria-label': 'Filter by regulation',
      onChange: () => {
        filters.regulation = regSelect.value;
        loadResources();
      },
    },
    el('option', { value: 'all' }, 'All regulations'),
    meta.regulations.map((r) => el('option', { value: r }, r))
  );

  const semSelect = el(
    'select',
    {
      id: 'filter-semester',
      class: 'select filter-select',
      'aria-label': 'Filter by semester',
      onChange: () => {
        filters.semester = semSelect.value;
        loadResources();
      },
    },
    el('option', { value: 'all' }, 'All semesters'),
    meta.semesters.map((s) => el('option', { value: String(s) }, `Semester ${romanSem(s)}`))
  );

  const sortSelect = el(
    'select',
    {
      id: 'filter-sort',
      class: 'select filter-select',
      'aria-label': 'Sort resources',
      onChange: () => {
        filters.sort = sortSelect.value;
        loadResources();
      },
    },
    el('option', { value: 'newest' }, 'Newest first'),
    el('option', { value: 'helpful' }, 'Most helpful'),
    el('option', { value: 'title' }, 'Title A–Z')
  );

  const clearBtn = el(
    'button',
    {
      type: 'button',
      class: 'text-link-btn hidden',
      onClick: () => {
        filters.department = 'all';
        filters.regulation = 'all';
        filters.semester = 'all';
        filters.q = '';
        deptSelect.value = 'all';
        regSelect.value = 'all';
        semSelect.value = 'all';
        searchInput.value = '';
        loadResources();
      },
    },
    'Reset filters'
  );

  const filterBar = el(
    'div',
    { class: 'filter-bar' },
    deptSelect,
    regSelect,
    semSelect,
    sortSelect,
    el('div', { class: 'filter-meta' }, clearBtn, resultsCount)
  );

  const contentMount = el('section', { 'aria-label': 'Study resources' });

  const main = el(
    'main',
    { class: 'archive-main' },
    el(
      'div',
      { class: 'archive-header' },
      el(
        'div',
        null,
        el('h1', { class: 'archive-title' }, 'Study Archive'),
        el(
          'p',
          { class: 'archive-desc' },
          'Notes, previous exam papers, lab manuals, and study updates. Every upload is editable only by its original uploader.'
        )
      ),
      el(
        'div',
        { class: 'privacy-pill' },
        icon('shield', 'icon-sm'),
        meta.localMode ? 'Browser-local mode · zero PII' : 'Zero personal info stored'
      )
    ),
    categoryStrip,
    filterBar,
    contentMount
  );

  const footer = el(
    'footer',
    { class: 'archive-footer' },
    el(
      'div',
      { class: 'archive-footer-inner' },
      el(
        'span',
        null,
        meta.localMode
          ? 'SharingDock · Browser-local storage (deploy server on main to share across devices)'
          : meta.allowedDomain
            ? `SharingDock · Restricted to @${meta.allowedDomain}`
            : 'SharingDock · Open to all users'
      ),
      el('span', null, 'Uploader-locked edits · Credentials isolated · built by sage')
    )
  );

  const shell = el('div', { class: 'shell' }, topbar, main, footer);

  // Keyboard shortcut: '/' focuses search
  const onKeydown = (e) => {
    if (e.key === '/' && !modalRoot.firstChild && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      searchInput.focus();
    }
  };
  document.addEventListener('keydown', onKeydown);

  function renderTabs() {
    const tabDef = [
      { id: 'all', label: 'All resources', count: counts.all },
      { id: 'notes', label: 'Notes', count: counts.notes },
      { id: 'exam-papers', label: 'Exam Papers', count: counts['exam-papers'] },
      { id: 'lab-manuals', label: 'Lab Manuals', count: counts['lab-manuals'] },
      { id: 'study-info', label: 'Study Info', count: counts['study-info'] },
    ];
    const personalTabs = [
      { id: 'mine', label: 'My uploads', count: counts.mine },
      { id: 'saved', label: 'Saved', count: counts.saved },
    ];

    const makeTab = (t) =>
      el(
        'button',
        {
          id: `cat-tab-${t.id}`,
          type: 'button',
          class: `cat-tab${filters.tab === t.id ? ' active' : ''}`,
          onClick: () => {
            filters.tab = t.id;
            loadResources();
          },
        },
        t.label,
        el('span', { class: 'cat-count' }, String(t.count || 0))
      );

    categoryStrip.replaceChildren(
      ...tabDef.map(makeTab),
      el('span', { class: 'cat-divider', 'aria-hidden': 'true' }),
      ...personalTabs.map(makeTab)
    );
  }

  function renderCards() {
    const hasFilter =
      filters.department !== 'all' ||
      filters.regulation !== 'all' ||
      filters.semester !== 'all' ||
      Boolean(filters.q);
    clearBtn.classList.toggle('hidden', !hasFilter);
    resultsCount.textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;

    if (items.length === 0) {
      contentMount.replaceChildren(
        el(
          'div',
          { class: 'empty-state' },
          el('div', { class: 'empty-icon' }, icon('book', 'icon-lg')),
          el(
            'h2',
            { class: 'empty-title' },
            counts.all === 0 && !hasFilter && filters.tab === 'all'
              ? 'No study materials yet'
              : 'No resources match this view'
          ),
          el(
            'p',
            { class: 'empty-desc' },
            filters.tab === 'mine'
              ? 'You have not shared any study material yet. Publish your first notes or question paper.'
              : filters.tab === 'saved'
                ? 'Bookmark helpful notes and exam papers so they stay ready before exams.'
                : counts.all === 0 && !hasFilter && filters.tab === 'all'
                  ? 'Upload notes, previous exam papers, lab manuals, or study info to get started.'
                  : 'Try adjusting your department, regulation, or search terms — or share a new resource.'
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-sm',
              onClick: () =>
                openResourceModal({
                  modalRoot,
                  meta,
                  onSaved: () => loadResources(),
                  showToast,
                }),
            },
            icon('plus', 'icon-sm'),
            'Share resource'
          )
        )
      );
      return;
    }

    const grid = el(
      'div',
      { class: 'resource-grid' },
      items.map((item) => {
        const saveBtn = el(
          'button',
          {
            type: 'button',
            class: `card-save-btn${item.isSaved ? ' saved' : ''}`,
            'aria-label': item.isSaved ? 'Remove bookmark' : 'Bookmark resource',
            onClick: async (e) => {
              e.stopPropagation();
              try {
                const res = await api.toggleBookmark(item.id);
                item.isSaved = res.isSaved;
                loadResources({ silent: true });
              } catch (err) {
                showToast(err.message, 'error');
              }
            },
          },
          icon('bookmark', 'icon-sm', { filled: item.isSaved })
        );

        const helpfulBtn = el(
          'button',
          {
            type: 'button',
            class: `helpful-btn${item.isHelpful ? ' active' : ''}`,
            'aria-label': 'Mark helpful',
            onClick: async (e) => {
              e.stopPropagation();
              try {
                const res = await api.toggleHelpful(item.id);
                item.isHelpful = res.isHelpful;
                item.helpfulCount = res.helpfulCount;
                helpfulBtn.classList.toggle('active', res.isHelpful);
                helpfulBtn.replaceChildren(icon('arrowUp', 'icon-sm'), String(res.helpfulCount));
              } catch (err) {
                showToast(err.message, 'error');
              }
            },
          },
          icon('arrowUp', 'icon-sm'),
          String(item.helpfulCount)
        );

        const fileChips = item.files.slice(0, 2).map((f) =>
          el(
            'span',
            { class: 'file-chip', title: f.displayName },
            icon(f.ext === '.png' || f.ext === '.jpg' || f.ext === '.jpeg' || f.ext === '.webp' ? 'image' : 'file', 'icon-sm'),
            el('span', { class: 'file-chip-name' }, f.displayName),
            el('span', { class: 'file-chip-ext' }, f.ext.replace('.', ''))
          )
        );
        if (item.files.length > 2) {
          fileChips.push(el('span', { class: 'file-chip' }, `+${item.files.length - 2} more`));
        }
        if (item.files.length === 0 && item.externalUrl) {
          fileChips.push(el('span', { class: 'file-chip' }, icon('link', 'icon-sm'), 'Reference link'));
        }

        const taxParts = [item.department, item.regulation, `Sem ${romanSem(item.semester)}`];
        if (item.examType) taxParts.push(item.examYear ? `${item.examType} ${item.examYear}` : item.examType);

        return el(
          'article',
          {
            class: 'resource-card',
            tabindex: 0,
            role: 'button',
            onClick: () => openReader(item.id),
            onKeydown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openReader(item.id);
              }
            },
          },
          el(
            'div',
            { class: 'card-top' },
            el(
              'div',
              { class: 'badge-group' },
              el('span', { class: `badge badge-${item.category}` }, CATEGORY_LABELS[item.category] || item.category),
              item.subjectCode ? el('span', { class: 'code-tag' }, item.subjectCode) : null
            ),
            saveBtn
          ),
          el('h2', { class: 'card-title' }, item.title),
          item.description
            ? el('p', { class: 'card-desc' }, item.description)
            : item.bodyText
              ? el('p', { class: 'card-desc' }, item.bodyText)
              : null,
          el(
            'div',
            { class: 'card-taxonomy' },
            taxParts.flatMap((part, idx) =>
              idx === 0 ? [el('span', null, part)] : [el('span', { class: 'card-dot' }, '·'), el('span', null, part)]
            )
          ),
          fileChips.length ? el('div', { class: 'card-files' }, fileChips) : null,
          el(
            'div',
            { class: 'card-footer' },
            el(
              'span',
              { class: `owner-tag${item.isOwner ? ' mine' : ''}` },
              icon(item.isOwner ? 'edit' : 'lock', 'icon-sm'),
              item.isOwner ? 'Uploaded by you' : `${item.ownerAlias} · View only`
            ),
            el('div', { class: 'card-stats' }, helpfulBtn)
          )
        );
      })
    );

    contentMount.replaceChildren(grid);
  }

  async function openReader(resourceId) {
    activeDrawerId = resourceId;
    let item;
    try {
      const res = await api.getResource(resourceId);
      item = res.item;
    } catch (err) {
      showToast(err.message, 'error');
      return;
    }

    const previewMount = el('div', { class: 'reader-section' });
    let activePreviewFileId = null;

    const close = () => {
      activeDrawerId = null;
      modalRoot.replaceChildren();
      document.removeEventListener('keydown', onEsc);
    };
    const onEsc = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onEsc);

    async function showFilePreview(file) {
      if (activePreviewFileId === file.id) {
        activePreviewFileId = null;
        previewMount.replaceChildren();
        return;
      }
      activePreviewFileId = file.id;
      previewMount.replaceChildren(
        el('div', { class: 'section-label' }, `Preview · ${file.displayName}`),
        el('div', { class: 'preview-stage' }, el('pre', { class: 'preview-text' }, 'Loading preview…'))
      );

      if (file.ext === '.pdf') {
        try {
          const url = await api.getFileUrl(file.id, { inline: true });
          previewMount.replaceChildren(
            el('div', { class: 'section-label' }, `Preview · ${file.displayName}`),
            el(
              'div',
              { class: 'preview-stage' },
              el('iframe', {
                class: 'preview-iframe',
                src: url,
                title: file.displayName,
              })
            )
          );
        } catch (err) {
          previewMount.replaceChildren(el('div', { class: 'callout callout-error' }, err.message));
        }
      } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(file.ext)) {
        try {
          const url = await api.getFileUrl(file.id, { inline: true });
          previewMount.replaceChildren(
            el(
              'div',
              { class: 'section-label' },
              `Preview · ${file.displayName}${file.metadataStripped ? ' (EXIF stripped)' : ''}`
            ),
            el(
              'div',
              { class: 'preview-stage' },
              el('img', {
                class: 'preview-image',
                src: url,
                alt: file.displayName,
              })
            )
          );
        } catch (err) {
          previewMount.replaceChildren(el('div', { class: 'callout callout-error' }, err.message));
        }
      } else {
        try {
          const text = await api.fetchFileText(file.id);
          previewMount.replaceChildren(
            el('div', { class: 'section-label' }, `Preview · ${file.displayName}`),
            el('div', { class: 'preview-stage' }, el('pre', { class: 'preview-text' }, text))
          );
        } catch (err) {
          previewMount.replaceChildren(el('div', { class: 'callout callout-error' }, err.message));
        }
      }
    }

    const metaItems = [
      { label: 'Department', value: item.department },
      { label: 'Regulation', value: item.regulation },
      { label: 'Semester', value: `Semester ${romanSem(item.semester)}` },
      item.subjectCode ? { label: 'Subject code', value: item.subjectCode } : null,
      item.examType
        ? { label: 'Exam', value: item.examYear ? `${item.examType} (${item.examYear})` : item.examType }
        : null,
      { label: 'Updated', value: formatDate(item.updatedAt) },
    ].filter(Boolean);

    const fileRows = item.files.map((f) =>
      el(
        'div',
        { class: 'file-row' },
        el(
          'div',
          { class: 'file-row-info' },
          icon(['.png', '.jpg', '.jpeg', '.webp'].includes(f.ext) ? 'image' : 'file', 'icon'),
          el(
            'div',
            { class: 'min-w-0' },
            el('div', { class: 'file-row-name' }, f.displayName),
            el(
              'div',
              { class: 'file-row-sub' },
              `${f.ext.replace('.', '').toUpperCase()} · ${formatBytes(f.sizeBytes)}${f.metadataStripped ? ' · metadata stripped' : ''}`
            )
          )
        ),
        el(
          'div',
          { class: 'file-row-actions' },
          f.canInlinePreview
            ? el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-secondary btn-sm',
                  onClick: () => showFilePreview(f),
                },
                icon('eye', 'icon-sm'),
                'Preview'
              )
            : null,
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-sm',
              onClick: async () => {
                try {
                  const url = await api.getFileUrl(f.id, { inline: false });
                  if (window.AndroidDownloader && typeof window.AndroidDownloader.saveBase64File === 'function') {
                    const blob = await fetch(url).then((r) => r.blob());
                    const dataUrl = await new Promise((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onloadend = () => resolve(String(reader.result || ''));
                      reader.onerror = reject;
                      reader.readAsDataURL(blob);
                    });
                    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
                    window.AndroidDownloader.saveBase64File(f.displayName, f.mimeType || 'application/octet-stream', base64);
                    showToast(`Saved ${f.displayName} to Downloads.`, 'success');
                    return;
                  }
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = f.displayName;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                } catch (err) {
                  showToast(err.message, 'error');
                }
              },
            },
            icon('download', 'icon-sm'),
            'Download'
          )
        )
      )
    );

    const helpfulFooterBtn = el(
      'button',
      {
        type: 'button',
        class: `btn btn-secondary btn-sm`,
        onClick: async () => {
          const res = await api.toggleHelpful(item.id);
          item.isHelpful = res.isHelpful;
          item.helpfulCount = res.helpfulCount;
          helpfulFooterBtn.replaceChildren(
            icon('arrowUp', 'icon-sm'),
            res.isHelpful ? `Helpful (${res.helpfulCount})` : `Mark helpful (${res.helpfulCount})`
          );
          loadResources({ silent: true });
        },
      },
      icon('arrowUp', 'icon-sm'),
      item.isHelpful ? `Helpful (${item.helpfulCount})` : `Mark helpful (${item.helpfulCount})`
    );

    const saveFooterBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-secondary btn-sm',
        onClick: async () => {
          const res = await api.toggleBookmark(item.id);
          item.isSaved = res.isSaved;
          saveFooterBtn.replaceChildren(
            icon('bookmark', 'icon-sm', { filled: res.isSaved }),
            res.isSaved ? 'Saved' : 'Save'
          );
          loadResources({ silent: true });
        },
      },
      icon('bookmark', 'icon-sm', { filled: item.isSaved }),
      item.isSaved ? 'Saved' : 'Save'
    );

    const ownerControls = item.isOwner
      ? el(
          'div',
          { class: 'drawer-footer-group' },
          el(
            'button',
            {
              id: 'drawer-edit-btn',
              type: 'button',
              class: 'btn btn-secondary btn-sm',
              onClick: () =>
                openResourceModal({
                  modalRoot,
                  meta,
                  resource: item,
                  onSaved: async (updated) => {
                    await loadResources();
                    openReader(updated.id);
                  },
                  showToast,
                }),
            },
            icon('edit', 'icon-sm'),
            'Edit'
          ),
          el(
            'button',
            {
              id: 'drawer-delete-btn',
              type: 'button',
              class: 'btn btn-danger-outline btn-sm',
              onClick: () =>
                openConfirmDeleteModal({
                  modalRoot,
                  title: 'Delete your upload?',
                  message: `“${item.title}” and all attached files will be permanently removed from SharingDock.`,
                  onConfirm: async () => {
                    await api.deleteResource(item.id);
                    showToast('Resource deleted.', 'success');
                    await loadResources();
                  },
                }),
            },
            icon('trash', 'icon-sm'),
            'Delete'
          )
        )
      : el(
          'span',
          { class: 'owner-tag' },
          icon('lock', 'icon-sm'),
          `View only · Uploaded by ${item.ownerAlias}`
        );

    const drawer = el(
      'aside',
      { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'drawer-title' },
      el(
        'div',
        { class: 'drawer-header' },
        el(
          'div',
          { class: 'badge-group' },
          el('span', { class: `badge badge-${item.category}` }, CATEGORY_LABELS[item.category] || item.category),
          el('span', { class: 'owner-tag' }, item.isOwner ? 'Your upload' : `by ${item.ownerAlias}`)
        ),
        el('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Close drawer', onClick: close }, icon('x', 'icon'))
      ),
      el(
        'div',
        { class: 'drawer-body' },
        el('h2', { id: 'drawer-title', class: 'drawer-title' }, item.title),
        item.subjectName ? el('p', { class: 'auth-subtitle' }, item.subjectName) : null,
        el(
          'div',
          { class: 'meta-strip' },
          metaItems.map((m) =>
            el('div', { class: 'meta-item' }, el('span', { class: 'meta-label' }, m.label), el('span', { class: 'meta-value' }, m.value))
          )
        ),
        item.description
          ? el('div', { class: 'reader-section' }, el('span', { class: 'section-label' }, 'Overview'), el('p', null, item.description))
          : null,
        item.bodyText
          ? el('div', { class: 'reader-section' }, el('span', { class: 'section-label' }, 'Study notes / information'), el('div', { class: 'reader-prose' }, item.bodyText))
          : null,
        item.externalUrl
          ? el(
              'div',
              { class: 'reader-section' },
              el('span', { class: 'section-label' }, 'Reference link'),
              el(
                'div',
                { class: 'external-card' },
                el('span', { class: 'external-url' }, item.externalUrl),
                el(
                  'a',
                  {
                    href: item.externalUrl,
                    target: '_blank',
                    rel: 'noopener noreferrer nofollow',
                    class: 'btn btn-secondary btn-sm',
                  },
                  icon('external', 'icon-sm'),
                  'Open'
                )
              )
            )
          : null,
        fileRows.length
          ? el('div', { class: 'reader-section' }, el('span', { class: 'section-label' }, `Attached files (${fileRows.length})`), el('div', { class: 'file-list' }, fileRows))
          : null,
        previewMount
      ),
      el(
        'div',
        { class: 'drawer-footer' },
        el('div', { class: 'drawer-footer-group' }, helpfulFooterBtn, saveFooterBtn),
        ownerControls
      )
    );

    const overlay = el('div', { class: 'overlay' }, drawer);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    modalRoot.replaceChildren(overlay);

    // Auto-preview the first inline-safe PDF or image for instant utility
    const autoFile = item.files.find((f) => f.ext === '.pdf' || ['.png', '.jpg', '.jpeg', '.webp'].includes(f.ext));
    if (autoFile) showFilePreview(autoFile);
  }

  async function loadResources({ silent = false } = {}) {
    try {
      const params = {
        q: filters.q,
        department: filters.department,
        regulation: filters.regulation,
        semester: filters.semester,
        sort: filters.sort,
      };
      if (filters.tab === 'mine') params.mine = 'true';
      else if (filters.tab === 'saved') params.saved = 'true';
      else if (filters.tab !== 'all') params.category = filters.tab;

      const data = await api.listResources(params);
      items = data.items || [];
      counts = data.counts || counts;
      renderTabs();
      renderCards();
    } catch (err) {
      if (err.status === 401) {
        onLoggedOut();
        return;
      }
      if (!silent) showToast(err.message, 'error');
    }
  }

  loadResources();

  return {
    node: shell,
    destroy: () => {
      document.removeEventListener('keydown', onKeydown);
      if (activeDrawerId) modalRoot.replaceChildren();
    },
  };
}
