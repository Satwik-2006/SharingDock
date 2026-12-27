import { api } from './api.js?v=4';
import { el, formatBytes, icon } from './constants.js?v=4';

function closeOnOverlay(overlay, onClose) {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) onClose();
  });
}

export function openResourceModal({ modalRoot, meta, resource = null, onSaved, showToast }) {
  const isEdit = Boolean(resource);
  const stagedFiles = [];
  let currentFiles = resource ? [...resource.files] : [];

  const close = () => {
    modalRoot.replaceChildren();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  const errorBox = el('div', { class: 'callout callout-error hidden', role: 'alert' });
  const setError = (msg) => {
    if (!msg) {
      errorBox.classList.add('hidden');
      errorBox.replaceChildren();
      return;
    }
    errorBox.classList.remove('hidden');
    errorBox.replaceChildren(icon('alert', 'icon'), el('span', null, msg));
  };

  const titleInput = el('input', {
    id: 'res-title',
    class: 'input',
    type: 'text',
    required: true,
    maxlength: 140,
    placeholder: 'e.g. DBMS Units 1–3 Revision Notes',
    value: resource?.title || '',
  });

  const categorySelect = el(
    'select',
    { id: 'res-category', class: 'select' },
    meta.categories.map((c) =>
      el('option', { value: c.value, selected: (resource?.category || 'notes') === c.value }, c.label)
    )
  );

  const departmentSelect = el(
    'select',
    { id: 'res-department', class: 'select' },
    meta.departments.map((d) =>
      el('option', { value: d, selected: (resource?.department || 'CSE') === d }, d)
    )
  );

  const regulationSelect = el(
    'select',
    { id: 'res-regulation', class: 'select' },
    meta.regulations.map((r) =>
      el('option', { value: r, selected: (resource?.regulation || 'R22') === r }, r)
    )
  );

  const semesterSelect = el(
    'select',
    { id: 'res-semester', class: 'select' },
    meta.semesters.map((s) =>
      el('option', { value: String(s), selected: Number(resource?.semester || 4) === s }, `Sem ${s}`)
    )
  );

  const subjectCodeInput = el('input', {
    id: 'res-code',
    class: 'input',
    type: 'text',
    maxlength: 24,
    placeholder: 'CS403PC',
    value: resource?.subjectCode || '',
  });

  const subjectNameInput = el('input', {
    id: 'res-subject',
    class: 'input',
    type: 'text',
    maxlength: 90,
    placeholder: 'Database Management Systems',
    value: resource?.subjectName || '',
  });

  const examTypeSelect = el(
    'select',
    { id: 'res-exam-type', class: 'select' },
    el('option', { value: '' }, 'Not specified'),
    meta.examTypes.map((t) =>
      el('option', { value: t, selected: (resource?.examType || '') === t }, t)
    )
  );

  const examYearInput = el('input', {
    id: 'res-exam-year',
    class: 'input',
    type: 'number',
    min: 2010,
    max: 2035,
    placeholder: '2026',
    value: resource?.examYear ? String(resource.examYear) : '',
  });

  const examRow = el(
    'div',
    { class: 'field-row' },
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-exam-type' }, 'Exam type'), examTypeSelect),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-exam-year' }, 'Exam year'), examYearInput)
  );

  const syncExamVisibility = () => {
    examRow.classList.toggle('hidden', categorySelect.value !== 'exam-papers');
  };
  categorySelect.addEventListener('change', syncExamVisibility);
  syncExamVisibility();

  const descInput = el('textarea', {
    id: 'res-desc',
    class: 'textarea',
    maxlength: 600,
    placeholder: 'Short overview of what is covered (topics, units, exam pattern)…',
    value: resource?.description || '',
  });

  const bodyInput = el('textarea', {
    id: 'res-body',
    class: 'textarea textarea-tall',
    maxlength: 20000,
    placeholder: 'Optional study notes, key formulas, syllabus points, or exam tips…',
    value: resource?.bodyText || '',
  });

  const urlInput = el('input', {
    id: 'res-url',
    class: 'input',
    type: 'url',
    placeholder: 'https://… (optional reference link)',
    value: resource?.externalUrl || '',
  });

  // Files list (staged new files + existing files in edit mode)
  const fileListMount = el('div', { class: 'staged-files' });
  const maxFiles = meta.maxFilesPerResource || 5;
  const maxMb = Math.round((meta.maxFileSizeBytes || 20 * 1024 * 1024) / (1024 * 1024));

  const renderFilesList = () => {
    const nodes = [];
    for (const f of currentFiles) {
      nodes.push(
        el(
          'div',
          { class: 'staged-file' },
          el(
            'div',
            { class: 'file-row-info' },
            icon('file', 'icon-sm'),
            el('span', { class: 'file-row-name' }, f.displayName),
            el('span', { class: 'file-row-sub' }, formatBytes(f.sizeBytes))
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-danger-outline btn-sm',
              onClick: async () => {
                try {
                  const res = await api.deleteResourceFile(resource.id, f.id);
                  currentFiles = res.item.files;
                  renderFilesList();
                  onSaved(res.item);
                  showToast('File removed.', 'success');
                } catch (err) {
                  setError(err.message);
                }
              },
            },
            'Remove'
          )
        )
      );
    }

    stagedFiles.forEach((file, idx) => {
      nodes.push(
        el(
          'div',
          { class: 'staged-file' },
          el(
            'div',
            { class: 'file-row-info' },
            icon(file.type.startsWith('image/') ? 'image' : 'file', 'icon-sm'),
            el('span', { class: 'file-row-name' }, file.name),
            el('span', { class: 'file-row-sub' }, `${formatBytes(file.size)} · new`)
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              'aria-label': `Remove ${file.name}`,
              onClick: () => {
                stagedFiles.splice(idx, 1);
                renderFilesList();
              },
            },
            icon('x', 'icon-sm')
          )
        )
      );
    });

    fileListMount.replaceChildren(...nodes);
  };

  const addCandidateFiles = (list) => {
    setError('');
    for (const file of list) {
      if (currentFiles.length + stagedFiles.length >= maxFiles) {
        setError(`You can attach up to ${maxFiles} files per resource.`);
        break;
      }
      if (file.size > meta.maxFileSizeBytes) {
        setError(`${file.name} exceeds the ${maxMb} MB limit.`);
        continue;
      }
      stagedFiles.push(file);
    }
    renderFilesList();
  };

  const fileInput = el('input', {
    id: 'res-files',
    type: 'file',
    class: 'sr-only',
    multiple: true,
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv',
    onChange: () => {
      addCandidateFiles(Array.from(fileInput.files || []));
      fileInput.value = '';
    },
  });

  const dropzone = el(
    'div',
    {
      class: 'dropzone',
      role: 'button',
      tabindex: 0,
      onClick: () => fileInput.click(),
      onKeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      },
      onDragover: (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      },
      onDragleave: () => dropzone.classList.remove('dragover'),
      onDrop: (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        addCandidateFiles(Array.from(e.dataTransfer?.files || []));
      },
    },
    icon('upload', 'icon-lg'),
    el('span', { class: 'dropzone-title' }, 'Drop files here or click to browse'),
    el(
      'span',
      { class: 'dropzone-sub' },
      `PDF, PNG/JPG/WebP, Word, PPT, Excel, TXT/MD/CSV · max ${maxFiles} files, ${maxMb} MB each`
    ),
    fileInput
  );

  renderFilesList();

  const submitBtn = el(
    'button',
    { id: 'res-submit', type: 'submit', class: 'btn btn-primary' },
    isEdit ? 'Save changes' : 'Publish to archive'
  );

  const form = el(
    'form',
    {
      class: 'modal-body',
      onSubmit: async (e) => {
        e.preventDefault();
        setError('');
        submitBtn.disabled = true;
        submitBtn.textContent = isEdit ? 'Saving…' : 'Uploading…';
        try {
          let savedItem;
          if (isEdit) {
            const payload = {
              title: titleInput.value.trim(),
              category: categorySelect.value,
              department: departmentSelect.value,
              regulation: regulationSelect.value,
              semester: Number(semesterSelect.value),
              subjectCode: subjectCodeInput.value.trim(),
              subjectName: subjectNameInput.value.trim(),
              examType: categorySelect.value === 'exam-papers' ? examTypeSelect.value : '',
              examYear: categorySelect.value === 'exam-papers' ? examYearInput.value.trim() : '',
              description: descInput.value.trim(),
              bodyText: bodyInput.value.trim(),
              externalUrl: urlInput.value.trim(),
            };
            const res = await api.updateResource(resource.id, payload);
            savedItem = res.item;
            if (stagedFiles.length > 0) {
              const fd = new FormData();
              for (const f of stagedFiles) fd.append('files', f);
              const fileRes = await api.addResourceFiles(resource.id, fd);
              savedItem = fileRes.item;
            }
            showToast('Resource updated.', 'success');
          } else {
            const fd = new FormData();
            fd.append('title', titleInput.value.trim());
            fd.append('category', categorySelect.value);
            fd.append('department', departmentSelect.value);
            fd.append('regulation', regulationSelect.value);
            fd.append('semester', semesterSelect.value);
            fd.append('subjectCode', subjectCodeInput.value.trim());
            fd.append('subjectName', subjectNameInput.value.trim());
            fd.append('examType', categorySelect.value === 'exam-papers' ? examTypeSelect.value : '');
            fd.append('examYear', categorySelect.value === 'exam-papers' ? examYearInput.value.trim() : '');
            fd.append('description', descInput.value.trim());
            fd.append('bodyText', bodyInput.value.trim());
            fd.append('externalUrl', urlInput.value.trim());
            for (const f of stagedFiles) fd.append('files', f);
            const res = await api.createResource(fd);
            savedItem = res.item;
            showToast('Published to SharingDock.', 'success');
          }
          close();
          onSaved(savedItem, { isNew: !isEdit });
        } catch (err) {
          setError(err.message);
          submitBtn.disabled = false;
          submitBtn.textContent = isEdit ? 'Save changes' : 'Publish to archive';
        }
      },
    },
    errorBox,
    el(
      'div',
      { class: 'callout callout-info' },
      icon('shield', 'icon-sm'),
      el(
        'span',
        null,
        'Privacy note: image EXIF/GPS metadata is stripped automatically. Please remove any personal names, phone numbers, or roll numbers from PDFs/docs before sharing.'
      )
    ),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-title' }, 'Title'), titleInput),
    el(
      'div',
      { class: 'field-row' },
      el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-category' }, 'Category'), categorySelect),
      el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-department' }, 'Department'), departmentSelect)
    ),
    el(
      'div',
      { class: 'field-row-3' },
      el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-regulation' }, 'Regulation'), regulationSelect),
      el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-semester' }, 'Semester'), semesterSelect),
      el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-code' }, 'Subject code', el('span', { class: 'label-opt' }, '(opt)')), subjectCodeInput)
    ),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-subject' }, 'Subject name', el('span', { class: 'label-opt' }, '(opt)')), subjectNameInput),
    examRow,
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-desc' }, 'Summary', el('span', { class: 'label-opt' }, '(opt)')), descInput),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-body' }, 'Study notes / key info', el('span', { class: 'label-opt' }, '(opt)')), bodyInput),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'res-url' }, 'Reference link', el('span', { class: 'label-opt' }, '(opt)')), urlInput),
    el('div', { class: 'field' }, el('span', { class: 'label' }, 'Attachments'), dropzone, fileListMount),
    el(
      'div',
      { class: 'modal-footer' },
      el('button', { type: 'button', class: 'btn btn-secondary', onClick: close }, 'Cancel'),
      submitBtn
    )
  );

  const modal = el(
    'div',
    { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'res-modal-title' },
    el(
      'div',
      { class: 'modal-header' },
      el('h2', { id: 'res-modal-title', class: 'modal-title' }, isEdit ? 'Edit your resource' : 'Share study resource'),
      el(
        'button',
        { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Close modal', onClick: close },
        icon('x', 'icon')
      )
    ),
    form
  );

  const overlay = el('div', { class: 'overlay overlay-center' }, modal);
  closeOnOverlay(overlay, close);
  modalRoot.replaceChildren(overlay);
  titleInput.focus();
}

export function openAccountModal({ modalRoot, user, meta, onUserUpdated, onLoggedOut, showToast }) {
  const close = () => {
    modalRoot.replaceChildren();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  const aliasInput = el('input', {
    id: 'acc-alias',
    class: 'input',
    type: 'text',
    maxlength: 28,
    value: user.alias,
  });

  const curPwInput = el('input', {
    id: 'acc-cur-pw',
    class: 'input',
    type: 'password',
    required: true,
    autocomplete: 'current-password',
  });

  const newPwInput = el('input', {
    id: 'acc-new-pw',
    class: 'input',
    type: 'password',
    required: true,
    autocomplete: 'new-password',
    placeholder: 'Min 8 chars, letters + numbers',
  });

  const delPwInput = el('input', {
    id: 'acc-del-pw',
    class: 'input',
    type: 'password',
    required: true,
    placeholder: 'Enter password to confirm deletion',
  });

  const statusBox = el('div', { class: 'callout hidden', role: 'status' });
  const setStatus = (kind, msg) => {
    statusBox.className = `callout callout-${kind}`;
    statusBox.replaceChildren(icon(kind === 'error' ? 'alert' : 'check', 'icon-sm'), el('span', null, msg));
  };

  const modal = el(
    'div',
    { class: 'modal modal-sm', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'acc-title' },
    el(
      'div',
      { class: 'modal-header' },
      el('h2', { id: 'acc-title', class: 'modal-title' }, 'Account & privacy'),
      el(
        'button',
        { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Close modal', onClick: close },
        icon('x', 'icon')
      )
    ),
    el(
      'div',
      { class: 'modal-body' },
      statusBox,
      el(
        'div',
        { class: 'account-summary' },
        el(
          'div',
          null,
          el('div', { class: 'meta-label' }, meta.localMode ? 'Storage mode' : 'Account privacy'),
          el(
            'div',
            { class: 'meta-value' },
            meta.localMode
              ? 'Browser-local (IndexedDB · email hashed)'
              : meta.allowedDomain
                ? `@${meta.allowedDomain} (email not stored)`
                : 'Open access (email not stored)'
          )
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-secondary btn-sm',
            onClick: async () => {
              await api.logout();
              close();
              onLoggedOut();
            },
          },
          icon('logout', 'icon-sm'),
          'Sign out'
        )
      ),
      el(
        'form',
        {
          class: 'account-section',
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              const res = await api.updateAlias(aliasInput.value.trim());
              onUserUpdated(res.user);
              setStatus('success', 'Study handle updated.');
              showToast('Study handle updated.', 'success');
            } catch (err) {
              setStatus('error', err.message);
            }
          },
        },
        el('div', { class: 'account-section-title' }, 'Anonymous study handle'),
        el(
          'div',
          { class: 'field' },
          aliasInput,
          el('span', { class: 'field-hint' }, 'Shown on your uploads. Do not use your real name or roll number.')
        ),
        el('div', null, el('button', { type: 'submit', class: 'btn btn-secondary btn-sm' }, 'Update handle'))
      ),
      el('hr', { class: 'divider-line' }),
      el(
        'form',
        {
          class: 'account-section',
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              const res = await api.changePassword(curPwInput.value, newPwInput.value);
              curPwInput.value = '';
              newPwInput.value = '';
              setStatus('success', res.message);
            } catch (err) {
              setStatus('error', err.message);
            }
          },
        },
        el('div', { class: 'account-section-title' }, 'Change password'),
        el('div', { class: 'field' }, el('label', { class: 'label', for: 'acc-cur-pw' }, 'Current password'), curPwInput),
        el('div', { class: 'field' }, el('label', { class: 'label', for: 'acc-new-pw' }, 'New password'), newPwInput),
        el('div', null, el('button', { type: 'submit', class: 'btn btn-secondary btn-sm' }, 'Save new password'))
      ),
      el('hr', { class: 'divider-line' }),
      el(
        'form',
        {
          class: 'danger-zone',
          onSubmit: async (e) => {
            e.preventDefault();
            if (!window.confirm('Delete your account and all files you uploaded? This cannot be undone.')) {
              return;
            }
            try {
              await api.deleteAccount(delPwInput.value);
              close();
              showToast('Account and uploads deleted.', 'success');
              onLoggedOut();
            } catch (err) {
              setStatus('error', err.message);
            }
          },
        },
        el('div', { class: 'account-section-title' }, 'Delete account'),
        el('span', { class: 'field-hint' }, 'Permanently removes your credentials, sessions, and all resources you uploaded.'),
        delPwInput,
        el('div', null, el('button', { type: 'submit', class: 'btn btn-danger btn-sm' }, 'Delete my account'))
      )
    )
  );

  const overlay = el('div', { class: 'overlay overlay-center' }, modal);
  closeOnOverlay(overlay, close);
  modalRoot.replaceChildren(overlay);
}

export function openConfirmDeleteModal({ modalRoot, title, message, confirmLabel = 'Delete', onConfirm }) {
  const close = () => {
    modalRoot.replaceChildren();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  const confirmBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-danger',
      onClick: async () => {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Deleting…';
        try {
          await onConfirm();
          close();
        } catch {
          confirmBtn.disabled = false;
          confirmBtn.textContent = confirmLabel;
        }
      },
    },
    confirmLabel
  );

  const modal = el(
    'div',
    { class: 'modal modal-sm', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'del-modal-title' },
    el(
      'div',
      { class: 'modal-header' },
      el('h2', { id: 'del-modal-title', class: 'modal-title' }, title),
      el('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Close', onClick: close }, icon('x', 'icon'))
    ),
    el('div', { class: 'modal-body' }, el('p', { class: 'card-desc' }, message)),
    el(
      'div',
      { class: 'modal-footer' },
      el('button', { type: 'button', class: 'btn btn-secondary', onClick: close }, 'Cancel'),
      confirmBtn
    )
  );

  const overlay = el('div', { class: 'overlay overlay-center' }, modal);
  closeOnOverlay(overlay, close);
  modalRoot.replaceChildren(overlay);
}
