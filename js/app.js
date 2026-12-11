import * as ClientsAPI from './clients.js';
import * as VisitsAPI from './visits.js';
import { store } from './store.js';
import { exportAllBackup, importAllBackup } from './backup.js';
import {
  CHAKRA_ORDER,
  CHAKRA_LABELS,
  SPIN_OPTIONS,
  DOMAIN_LABELS,
  computeVisitTotals,
  weeksBetween,
  DIAMETER_OPTIONS,
  cmToInches,
  formatDiameterInches,
} from './calculations.js';
import { CHAKRA_COLORS, renderDomainChart, renderNeiChart, renderTndcChart, renderChakraChart } from './charts.js';
import { exportClientCSV, exportClientJSON } from './export.js';
import { renderBodyMap } from './bodymap.js';
import { buildSpinIcon } from './spinicons.js';
import { generateClientReportPDF } from './report.js';
import { requestAdminUnlock } from './auth.js';
import { showToast, confirmAction, formatDate, formatDateTime, formatNumber, el } from './ui.js';

const SPIN_LABEL_BY_CODE = Object.fromEntries(SPIN_OPTIONS.map((o) => [o.code, o.label]));
// Picker rows: one row per direction, so clockwise vs counterclockwise is
// decided by the row (and its color) before even looking at the arrow.
const SPIN_GROUPS = [
  { key: 'cw', label: 'Clockwise ↻', codes: ['C', 'CER', 'CEL', 'CEV', 'CEH', 'CEAS'] },
  { key: 'ccw', label: 'Counterclockwise ↺', codes: ['CC', 'CCER', 'CCEL', 'CCEV', 'CCEH', 'CCEAS'] },
  { key: 'line', label: 'Straight line', codes: ['V', 'H', 'R', 'L'] },
  { key: 'still', label: 'Still', codes: ['S'] },
];
// Short caption under each icon (the full name is in the tooltip)
const SPIN_SHORT = {
  C: 'Round', CER: 'Right', CEL: 'Left', CEV: 'Vertical', CEH: 'Horiz.', CEAS: 'Askew',
  CC: 'Round', CCER: 'Right', CCEL: 'Left', CCEV: 'Vertical', CCEH: 'Horiz.', CCEAS: 'Askew',
  V: 'Vertical', H: 'Horiz.', R: 'Right', L: 'Left', S: 'Still',
};

const state = {
  clients: [],
  currentClientId: null,
  currentClient: null,
  visits: [], // for the current client, ascending chronological order
  editingClientId: null,
  clientFormOrigin: 'list', // 'list' | 'info' — where back/save should go
  selectedChakras: new Set(),
};

// ---------- Navigation ----------

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('screen--active'));
  document.getElementById(id).classList.add('screen--active');
}

function setHeader(title, { showBack = false, showBackupMenu = false, onBack = null } = {}) {
  document.getElementById('header-title').textContent = title;
  const backBtn = document.getElementById('btn-back');
  const backupBtn = document.getElementById('btn-backup-menu');
  backBtn.hidden = !showBack;
  backupBtn.hidden = !showBackupMenu;
  backBtn.onclick = onBack;
}

function todayISO() {
  const d = new Date();
  const offsetMs = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 10);
}

// ---------- Startup ----------

function initApp() {
  if (!store.isAvailable()) {
    showToast('The browser blocked local storage (private mode?). Data will not be saved.', 'error');
  }
  goToClientsList();
}

// ---------- Clients list ----------

function goToClientsList() {
  setHeader('My Clients', { showBackupMenu: true });
  showScreen('screen-clients');
  document.getElementById('backup-panel').hidden = true;
  loadAndRenderClients();
}

function loadAndRenderClients() {
  state.clients = ClientsAPI.listClients();
  const list = document.getElementById('clients-list');
  const empty = document.getElementById('clients-empty');
  list.innerHTML = '';
  empty.hidden = state.clients.length > 0;

  for (const client of state.clients) {
    const meta = client.lastVisitDate
      ? `Last visit: ${formatDate(client.lastVisitDate)} · ${client.visitCount || 0} reading(s)`
      : 'No readings recorded yet';
    const item = el('div', { class: 'list-item', onClick: () => openClient(client.id) }, [
      el('div', { class: 'list-item__title' }, client.name),
      el('div', { class: 'list-item__meta' }, meta),
    ]);
    list.appendChild(item);
  }
}

document.getElementById('btn-new-client').addEventListener('click', () => {
  openClientForm(null, 'list');
});

// ---------- Backup ----------

document.getElementById('btn-backup-menu').addEventListener('click', () => {
  const panel = document.getElementById('backup-panel');
  panel.hidden = !panel.hidden;
});

document.getElementById('btn-export-backup').addEventListener('click', () => {
  if (!state.clients.length) {
    showToast('No clients to export yet.', 'error');
    return;
  }
  exportAllBackup();
  showToast('Backup exported.', 'success');
});

document.getElementById('btn-import-backup').addEventListener('click', () => {
  document.getElementById('input-import-backup').click();
});

document.getElementById('input-import-backup').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!confirmAction('Importing will REPLACE all data saved on this device with the data from the chosen file. Continue?')) return;
  if (anyLockedReadings() && !(await requestAdminUnlock('This device has locked readings. Enter the administrator login to replace them with the backup.'))) return;
  try {
    const count = await importAllBackup(file);
    showToast(`Backup imported: ${count} client(s).`, 'success');
    goToClientsList();
  } catch (err) {
    showToast(err.message || 'Error importing backup.', 'error');
  }
});

function anyLockedReadings() {
  return ClientsAPI.listClients().some((c) => (VisitsAPI.listVisits(c.id) || []).some((v) => v.locked));
}

// ---------- Client form ----------

function openClientForm(client, origin) {
  state.editingClientId = client ? client.id : null;
  state.clientFormOrigin = origin;
  document.getElementById('client-name').value = client?.name || '';
  document.getElementById('client-birthdate').value = client?.birthdate || '';
  document.getElementById('client-sex').value = client?.sex || '';
  document.getElementById('client-email').value = client?.email || '';
  document.getElementById('client-phone').value = client?.phone || '';
  document.getElementById('client-complaint').value = client?.complaint || '';

  setHeader(client ? 'Edit Client' : 'New Client', {
    showBack: true,
    onBack: () => (origin === 'info' ? openClient(state.currentClientId, 'info') : goToClientsList()),
  });
  showScreen('screen-client-form');
}

document.getElementById('form-client').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = {
    name: document.getElementById('client-name').value,
    birthdate: document.getElementById('client-birthdate').value,
    sex: document.getElementById('client-sex').value,
    email: document.getElementById('client-email').value,
    phone: document.getElementById('client-phone').value,
    complaint: document.getElementById('client-complaint').value,
  };
  if (!data.name.trim()) {
    showToast('Name is required.', 'error');
    return;
  }
  try {
    if (state.editingClientId) {
      ClientsAPI.updateClient(state.editingClientId, data);
      showToast('Client updated.', 'success');
      openClient(state.editingClientId, 'info');
    } else {
      const newId = ClientsAPI.createClient(data);
      showToast('Client created.', 'success');
      openClient(newId, 'reading');
    }
  } catch (err) {
    showToast('Error saving client.', 'error');
  }
});

// ---------- Client detail ----------

function openClient(clientId, initialTab = 'history') {
  state.currentClientId = clientId;
  state.currentClient = ClientsAPI.getClient(clientId);
  state.visits = VisitsAPI.listVisits(clientId);
  state.selectedChakras = new Set();

  setHeader(state.currentClient.name, { showBack: true, onBack: goToClientsList });
  showScreen('screen-client');
  renderClientDataTab();
  resetVisitForm();
  renderHistoryTab();
  switchClientTab(initialTab);
}

document.getElementById('client-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab-btn');
  if (!btn) return;
  switchClientTab(btn.dataset.tab);
});

function switchClientTab(tabName) {
  document.querySelectorAll('#client-tabs .tab-btn').forEach((b) => {
    b.classList.toggle('tab-btn--active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('tab-panel--active', p.dataset.panel === tabName);
  });
  if (tabName === 'charts') renderChartsTab();
}

// ---------- Tab: Client info ----------

const SEX_LABELS = {
  female: 'Female',
  male: 'Male',
  other: 'Other',
  'prefer-not-to-say': 'Prefer not to say',
};

function renderClientDataTab() {
  const c = state.currentClient;
  const view = document.getElementById('client-data-view');
  view.innerHTML = '';
  view.appendChild(
    el('dl', { class: 'visit-detail' }, [
      el('dt', {}, 'Name'),
      el('dd', {}, c.name),
      el('dt', {}, 'Date of birth'),
      el('dd', {}, c.birthdate ? formatDate(c.birthdate) : '—'),
      el('dt', {}, 'Sex'),
      el('dd', {}, SEX_LABELS[c.sex] || '—'),
      el('dt', {}, 'E-mail'),
      el('dd', {}, c.email || '—'),
      el('dt', {}, 'Phone'),
      el('dd', {}, c.phone || '—'),
      el('dt', {}, 'Presenting complaint / notes'),
      el('dd', {}, complaintListElement(c.complaint)),
    ])
  );
  renderConsentFormSection();
}

/** Renders the complaint text as a bullet list, one item per non-empty line. */
function complaintListElement(text) {
  const lines = (text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return el('span', {}, '—');
  return el('ul', { class: 'complaint-list' }, lines.map((line) => el('li', {}, line)));
}

const MAX_CONSENT_FILE_BYTES = 3 * 1024 * 1024; // 3 MB — keeps room in localStorage for other clients

function formatFileSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

function renderConsentFormSection() {
  const container = document.getElementById('consent-form-section');
  container.innerHTML = '';
  const form = state.currentClient.consentForm;

  if (form) {
    container.appendChild(
      el('div', { class: 'consent-file' }, [
        el('div', { class: 'consent-file__info' }, [
          el('div', { class: 'consent-file__name' }, form.name),
          el('div', { class: 'consent-file__meta' }, `Uploaded ${formatDate(form.uploadedAt.slice(0, 10))}`),
        ]),
        el('div', { class: 'consent-file__actions' }, [
          el('button', { type: 'button', class: 'btn btn--secondary', onClick: viewConsentForm }, 'View'),
          el('button', { type: 'button', class: 'btn btn--danger', onClick: removeConsentFormHandler }, 'Remove'),
        ]),
      ])
    );
    return;
  }

  const dz = el(
    'div',
    { class: 'dropzone', onClick: () => document.getElementById('input-consent-file').click() },
    'Tap to choose a PDF, or drag & drop it here (max 3 MB)'
  );
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dropzone--over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dropzone--over'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dropzone--over');
    const file = e.dataTransfer.files[0];
    if (file) handleConsentFile(file);
  });
  container.appendChild(dz);
}

/** Converts a base64 data URL back into a Blob (for object-URL viewing/downloading). */
function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function viewConsentForm() {
  if (!state.currentClient.consentForm) return;
  // Browsers block window.open() straight to a data: URL; a blob: URL works.
  const url = URL.createObjectURL(dataUrlToBlob(state.currentClient.consentForm.dataUrl));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function removeConsentFormHandler() {
  if (!confirmAction('Remove this consent form?')) return;
  ClientsAPI.removeClientConsentForm(state.currentClientId);
  state.currentClient = ClientsAPI.getClient(state.currentClientId);
  renderConsentFormSection();
  showToast('Consent form removed.', 'success');
}

async function handleConsentFile(file) {
  if (file.type !== 'application/pdf') {
    showToast('Please choose a PDF file.', 'error');
    return;
  }
  if (file.size > MAX_CONSENT_FILE_BYTES) {
    showToast(`File too large (${formatFileSize(file.size)}). Max is 3 MB.`, 'error');
    return;
  }
  try {
    const dataUrl = await readFileAsDataURL(file);
    ClientsAPI.setClientConsentForm(state.currentClientId, { name: file.name, dataUrl });
    state.currentClient = ClientsAPI.getClient(state.currentClientId);
    renderConsentFormSection();
    showToast('Consent form attached.', 'success');
  } catch (err) {
    showToast('Error saving the consent form (it may be too large for this device).', 'error');
  }
}

document.getElementById('input-consent-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) handleConsentFile(file);
});

document.getElementById('btn-edit-client').addEventListener('click', () => {
  openClientForm(state.currentClient, 'info');
});

document.getElementById('btn-delete-client').addEventListener('click', async () => {
  if (!confirmAction(`Delete "${state.currentClient.name}" and their entire history? This cannot be undone.`)) return;
  if (state.visits.some((v) => v.locked)
    && !(await requestAdminUnlock('This client has locked readings. Enter the administrator login to delete them.'))) return;
  ClientsAPI.deleteClient(state.currentClientId);
  showToast('Client deleted.', 'success');
  goToClientsList();
});

document.getElementById('btn-pdf-report').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const originalText = btn.textContent;
  btn.textContent = 'Generating…';
  try {
    await generateClientReportPDF(state.currentClient, state.visits);
    showToast('PDF report downloaded.', 'success');
  } catch (err) {
    showToast('Error generating PDF report.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
});

// ---------- Tab: New/edit reading ----------
// Instead of 12 dropdown rows, the chakras are picked by tapping them on
// the body map; the active chakra's spin (as a shape icon) and diameter
// are chosen from the picker panel beside/below it. `visitEdit` holds the
// in-progress reading; it is plain in-memory state, never touching
// localStorage until "Save reading" is pressed (so nothing here can lose
// already-saved data).

const visitEdit = {
  visitId: null,
  spins: {},
  diameters: {},
  activeChakra: CHAKRA_ORDER[0],
  locked: false,
  savedAt: null,
};

function selectChakra(chakra) {
  visitEdit.activeChakra = chakra;
  renderReadingUI();
}

function warnLocked() {
  showToast('This reading is locked. Tap the padlock to unlock it.', 'error');
}

function setSpin(chakra, code) {
  if (visitEdit.locked) return warnLocked();
  visitEdit.spins[chakra] = code;
  renderReadingUI();
}

function setDiameter(chakra, value) {
  if (visitEdit.locked) return warnLocked();
  if (value === undefined) delete visitEdit.diameters[chakra];
  else visitEdit.diameters[chakra] = value;
  renderReadingUI();
}

function buildIconPicker() {
  const container = document.getElementById('picker-icons');
  container.innerHTML = '';
  const current = visitEdit.spins[visitEdit.activeChakra];
  for (const group of SPIN_GROUPS) {
    const row = el('div', { class: 'picker-icons__row' });
    for (const code of group.codes) {
      const selected = current === code;
      const btn = el('button', {
        type: 'button',
        class: `picker-icon-btn picker-icon-btn--${group.key}${selected ? ' picker-icon-btn--selected' : ''}`,
        title: SPIN_LABEL_BY_CODE[code],
        'aria-label': SPIN_LABEL_BY_CODE[code],
        onClick: () => setSpin(visitEdit.activeChakra, code),
      });
      btn.appendChild(buildSpinIcon(code, { size: 46 }));
      btn.appendChild(el('span', { class: 'picker-icon-btn__code' }, code));
      btn.appendChild(el('span', { class: 'picker-icon-btn__name' }, SPIN_SHORT[code]));
      row.appendChild(btn);
    }
    container.appendChild(el('div', { class: `picker-group picker-group--${group.key}` }, [
      el('div', { class: 'picker-group__label' }, group.label),
      row,
    ]));
  }
}

function buildDiameterPicker() {
  const container = document.getElementById('picker-diameters');
  container.innerHTML = '';
  const current = visitEdit.diameters[visitEdit.activeChakra];
  container.appendChild(el('button', {
    type: 'button',
    class: `picker-diameter-chip${current === undefined ? ' picker-diameter-chip--selected' : ''}`,
    onClick: () => setDiameter(visitEdit.activeChakra, undefined),
  }, '—'));
  const chip = (cm, inchesText, extraClass = '') => el('button', {
    type: 'button',
    class: `picker-diameter-chip${current === cm ? ' picker-diameter-chip--selected' : ''}${extraClass}`,
    onClick: () => setDiameter(visitEdit.activeChakra, cm),
  }, [
    el('span', { class: 'picker-diameter-chip__cm' }, `${String(cm).replace('.', ',')} cm`),
    el('span', { class: 'picker-diameter-chip__in' }, inchesText),
  ]);
  for (const d of DIAMETER_OPTIONS) container.appendChild(chip(d.cm, `${d.inches} in`));
  // a value saved by an older version (e.g. 12 cm) stays visible and selected
  // until a new size is picked — it is never changed automatically
  if (current !== undefined && !DIAMETER_OPTIONS.some((d) => d.cm === current)) {
    container.appendChild(chip(current, `${cmToInches(current)} in · older value`, ' picker-diameter-chip--legacy'));
  }
}

function renderSummaryBox() {
  const result = computeVisitTotals(visitEdit.spins, visitEdit.diameters);
  const box = document.getElementById('visit-summary');

  const dominantText = result.dominant.length > 1
    ? `Tie between ${result.dominant.map((d) => DOMAIN_LABELS[d]).join(' and ')}`
    : DOMAIN_LABELS[result.dominant[0]];
  const secondaryText = result.secondary.map((d) => DOMAIN_LABELS[d]).join(', ');

  box.innerHTML = '';
  box.appendChild(el('div', {}, [el('strong', {}, 'Reason: '), formatNumber(result.totals.REASON)]));
  box.appendChild(el('div', {}, [el('strong', {}, 'Emotion: '), formatNumber(result.totals.EMOTION)]));
  box.appendChild(el('div', {}, [el('strong', {}, 'Will: '), formatNumber(result.totals.WILL)]));
  box.appendChild(el('div', { class: 'dominant' }, `Dominant domain: ${dominantText}`));
  if (secondaryText) box.appendChild(el('div', {}, `Secondary: ${secondaryText}`));
  box.appendChild(el('div', {}, [el('strong', {}, 'NEI: '), `${formatNumber(result.nei)} (reference: −12 to +12)`]));
  box.appendChild(el('div', {}, [el('strong', {}, 'TNDC: '), `${result.tndc} of 12`]));
  const withDia = CHAKRA_ORDER.filter((ch) => visitEdit.diameters[ch] !== undefined);
  if (withDia.length) {
    box.appendChild(el('div', { class: 'summary-diameters' }, [
      el('strong', {}, 'Diameters: '),
      withDia.map((ch) => `${ch}: ${formatDiameterInches(visitEdit.diameters[ch])}`).join(' · '),
    ]));
  }
  if (!result.complete) {
    box.appendChild(el('div', { class: 'muted' }, 'Pick a shape for all 12 chakras to save the reading.'));
  }
}

function renderReadingUI() {
  document.getElementById('picker-chakra-label').textContent = CHAKRA_LABELS[visitEdit.activeChakra];
  buildIconPicker();
  buildDiameterPicker();

  const code = visitEdit.spins[visitEdit.activeChakra];
  const dia = visitEdit.diameters[visitEdit.activeChakra];
  document.getElementById('picker-preview').textContent = code
    ? (dia !== undefined ? `${code} · ${formatDiameterInches(dia)}` : code)
    : 'Not set yet';

  const count = CHAKRA_ORDER.filter((ch) => visitEdit.spins[ch]).length;
  document.getElementById('picker-progress').textContent = `${count} of 12 chakras set`;

  renderSummaryBox();
  renderLockState();
  renderBodyMap(document.getElementById('bodymap-container'), visitEdit.spins, state.currentClient?.sex, {
    activeChakra: visitEdit.activeChakra,
    onSelectChakra: selectChakra,
  });
}

document.getElementById('btn-prev-chakra').addEventListener('click', () => {
  const idx = CHAKRA_ORDER.indexOf(visitEdit.activeChakra);
  selectChakra(CHAKRA_ORDER[(idx - 1 + CHAKRA_ORDER.length) % CHAKRA_ORDER.length]);
});
document.getElementById('btn-next-chakra').addEventListener('click', () => {
  const idx = CHAKRA_ORDER.indexOf(visitEdit.activeChakra);
  selectChakra(CHAKRA_ORDER[(idx + 1) % CHAKRA_ORDER.length]);
});

// ---------- Before / after treatment ----------

function getPhase() {
  return document.querySelector('input[name="visit-phase"]:checked')?.value || null;
}

function setPhase(phase) {
  document.querySelectorAll('input[name="visit-phase"]').forEach((r) => {
    r.checked = r.value === phase;
  });
}

/** For a new reading: "before" by default, "after" if today's "before" already exists. */
function suggestedPhase() {
  const today = todayISO();
  const todays = state.visits.filter((v) => v.date === today);
  return todays.some((v) => v.phase === 'before') && !todays.some((v) => v.phase === 'after') ? 'after' : 'before';
}

const PHASE_LABELS = { before: 'Before treatment', after: 'After treatment' };

// ---------- Treatment modality (remote / in-person) ----------

function getModality() {
  return document.querySelector('input[name="visit-modality"]:checked')?.value || null;
}

function setModality(modality) {
  document.querySelectorAll('input[name="visit-modality"]').forEach((r) => {
    r.checked = r.value === modality;
  });
}

const MODALITY_LABELS = { remote: 'Remote', 'in-person': 'In-person' };

// ---------- Lock ----------

function renderLockState() {
  const isSaved = !!visitEdit.visitId;
  const locked = visitEdit.locked;
  const bar = document.getElementById('visit-lock-bar');
  bar.hidden = !isSaved;
  bar.classList.toggle('lock-bar--locked', locked);
  document.getElementById('visit-saved-at').textContent = visitEdit.savedAt
    ? `Saved on ${formatDateTime(visitEdit.savedAt)}`
    : 'Saved (time not recorded — reading from an older version)';
  document.getElementById('visit-lock-status').textContent = locked
    ? 'Locked — tap the padlock and log in to edit'
    : 'Unlocked — tap the padlock to lock it';
  const lockBtn = document.getElementById('btn-toggle-lock');
  lockBtn.textContent = locked ? '🔒' : '🔓';
  lockBtn.title = locked ? 'Unlock (requires login)' : 'Lock this reading';

  document.getElementById('visit-fields').classList.toggle('visit-fields--locked', locked);
  document.getElementById('visit-date').disabled = locked;
  document.getElementById('visit-notes').disabled = locked;
  document.querySelectorAll('input[name="visit-phase"]').forEach((r) => { r.disabled = locked; });
  document.querySelectorAll('input[name="visit-modality"]').forEach((r) => { r.disabled = locked; });
  document.getElementById('btn-save-visit').hidden = locked;
  document.getElementById('btn-delete-visit').hidden = !isSaved || locked;
}

/** Locks, or (after a successful admin login) unlocks, a saved reading. */
async function toggleVisitLock(visitId, currentlyLocked) {
  if (currentlyLocked) {
    if (!(await requestAdminUnlock('Enter the administrator login to unlock this reading.'))) return false;
    VisitsAPI.setVisitLocked(state.currentClientId, visitId, false);
    showToast('Reading unlocked.', 'success');
  } else {
    VisitsAPI.setVisitLocked(state.currentClientId, visitId, true);
    showToast('Reading locked.', 'success');
  }
  state.visits = VisitsAPI.listVisits(state.currentClientId);
  if (visitEdit.visitId === visitId) {
    visitEdit.locked = !currentlyLocked;
    renderReadingUI();
  }
  renderHistoryTab();
  return true;
}

document.getElementById('btn-toggle-lock').addEventListener('click', () => {
  if (!visitEdit.visitId) return;
  toggleVisitLock(visitEdit.visitId, visitEdit.locked);
});

function resetVisitForm() {
  visitEdit.visitId = null;
  visitEdit.spins = {};
  visitEdit.diameters = {};
  visitEdit.activeChakra = CHAKRA_ORDER[0];
  visitEdit.locked = false;
  visitEdit.savedAt = null;
  document.getElementById('visit-date').value = todayISO();
  setPhase(suggestedPhase());
  setModality(null);
  document.getElementById('visit-notes').value = '';
  renderReadingUI();
}

function openVisitForEdit(visit) {
  visitEdit.visitId = visit.id;
  visitEdit.spins = { ...(visit.spins || {}) };
  visitEdit.diameters = { ...(visit.diameters || {}) };
  visitEdit.activeChakra = CHAKRA_ORDER[0];
  visitEdit.locked = !!visit.locked;
  visitEdit.savedAt = visit.savedAt || visit.createdAt || null;
  document.getElementById('visit-date').value = visit.date;
  setPhase(visit.phase || null);
  setModality(visit.modality || null);
  document.getElementById('visit-notes').value = visit.notes || '';
  renderReadingUI();
  switchClientTab('reading');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.getElementById('form-visit').addEventListener('submit', (e) => {
  e.preventDefault();
  if (visitEdit.locked) return warnLocked();
  const totals = computeVisitTotals(visitEdit.spins);
  if (!totals.complete) {
    showToast('Pick the spin shape for all 12 chakras before saving.', 'error');
    return;
  }
  const phase = getPhase();
  if (!phase) {
    showToast('Choose "Before treatment" or "After treatment".', 'error');
    return;
  }
  const modality = getModality();
  if (!modality) {
    showToast('Choose "Remote" or "In-person".', 'error');
    return;
  }
  const data = {
    date: document.getElementById('visit-date').value,
    phase,
    modality,
    spins: visitEdit.spins,
    diameters: visitEdit.diameters,
    notes: document.getElementById('visit-notes').value,
  };
  try {
    if (visitEdit.visitId) {
      if (!VisitsAPI.updateVisit(state.currentClientId, visitEdit.visitId, data)) return warnLocked();
    } else {
      VisitsAPI.createVisit(state.currentClientId, data);
    }
    showToast('Reading saved.', 'success');
    state.visits = VisitsAPI.listVisits(state.currentClientId);
    syncClientStats();
    resetVisitForm();
    renderHistoryTab();
    switchClientTab('history');
  } catch (err) {
    showToast('Error saving reading.', 'error');
  }
});

document.getElementById('btn-delete-visit').addEventListener('click', () => {
  if (!visitEdit.visitId) return;
  if (visitEdit.locked) return warnLocked();
  if (!confirmAction('Delete this reading?')) return;
  if (!VisitsAPI.deleteVisit(state.currentClientId, visitEdit.visitId)) return warnLocked();
  showToast('Reading deleted.', 'success');
  state.visits = VisitsAPI.listVisits(state.currentClientId);
  syncClientStats();
  resetVisitForm();
  renderHistoryTab();
  switchClientTab('history');
});

function syncClientStats() {
  const last = state.visits[state.visits.length - 1];
  ClientsAPI.updateClientStats(state.currentClientId, {
    lastVisitDate: last ? last.date : null,
    visitCount: state.visits.length,
  });
}

// ---------- Tab: History ----------

function renderHistoryTab() {
  const list = document.getElementById('history-list');
  const empty = document.getElementById('history-empty');
  list.innerHTML = '';
  empty.hidden = state.visits.length > 0;

  const descending = [...state.visits].reverse();
  descending.forEach((visit, idxDesc) => {
    const ascIndex = state.visits.length - 1 - idxDesc;
    const totals = computeVisitTotals(visit.spins, visit.diameters);
    const dominantText = totals.dominant.map((d) => DOMAIN_LABELS[d]).join(' + ');

    const badges = el('div', { class: 'list-item__badges' }, [
      visit.phase ? el('span', { class: `badge badge--phase-${visit.phase}` }, PHASE_LABELS[visit.phase]) : null,
      visit.modality ? el('span', { class: `badge badge--modality-${visit.modality}` }, MODALITY_LABELS[visit.modality]) : null,
      el('span', { class: 'badge' }, `NEI ${formatNumber(totals.nei)}`),
      el('span', { class: 'badge' }, `TNDC ${totals.tndc}`),
      el('span', { class: `badge badge--${totals.dominant[0].toLowerCase()}` }, dominantText),
    ]);

    const metaParts = [formatDate(visit.date)];
    if (ascIndex > 0 && state.visits[ascIndex - 1].date !== visit.date) {
      const prev = state.visits[ascIndex - 1];
      metaParts.push(`${weeksBetween(prev.date, visit.date)} week(s) since previous`);
    }

    const savedAt = visit.savedAt || visit.createdAt;
    const lockBtn = el('button', {
      type: 'button',
      class: `lock-btn lock-btn--sm${visit.locked ? ' lock-btn--locked' : ''}`,
      title: visit.locked ? 'Locked — tap to unlock (requires login)' : 'Tap to lock this reading',
      'aria-label': visit.locked ? 'Unlock reading' : 'Lock reading',
      onClick: (e) => { e.stopPropagation(); toggleVisitLock(visit.id, !!visit.locked); },
    }, visit.locked ? '🔒' : '🔓');

    const item = el('div', { class: `list-item${visit.locked ? ' list-item--locked' : ''}`, onClick: () => openVisitForEdit(visit) }, [
      el('div', { class: 'list-item__row' }, [
        el('div', { class: 'list-item__main' }, [
          el('div', { class: 'list-item__title' }, metaParts.join(' · ')),
          savedAt ? el('div', { class: 'list-item__meta' }, `Saved ${formatDateTime(savedAt)}`) : null,
        ]),
        lockBtn,
      ]),
      badges,
    ]);
    list.appendChild(item);
  });
}

document.getElementById('btn-export-csv').addEventListener('click', () => {
  if (!state.visits.length) return showToast('No readings to export.', 'error');
  exportClientCSV(state.currentClient, state.visits);
});

document.getElementById('btn-export-json').addEventListener('click', () => {
  if (!state.visits.length) return showToast('No readings to export.', 'error');
  exportClientJSON(state.currentClient, state.visits);
});

// ---------- Tab: Charts ----------

function renderChartsTab() {
  const empty = document.getElementById('charts-empty');
  const content = document.getElementById('charts-content');
  if (state.visits.length < 2) {
    empty.hidden = false;
    content.hidden = true;
    return;
  }
  empty.hidden = true;
  content.hidden = false;

  renderDomainChart(document.getElementById('chart-domain'), state.visits);
  renderNeiChart(document.getElementById('chart-nei'), state.visits);
  renderTndcChart(document.getElementById('chart-tndc'), state.visits);
  renderChakraToggles();
  renderChakraChart(document.getElementById('chart-chakra'), state.visits, [...state.selectedChakras]);
}

function renderChakraToggles() {
  const container = document.getElementById('chakra-toggles');
  container.innerHTML = '';
  for (const chakra of CHAKRA_ORDER) {
    const active = state.selectedChakras.has(chakra);
    const btn = el(
      'button',
      {
        type: 'button',
        class: `chakra-toggle${active ? ' chakra-toggle--on' : ''}`,
        style: active ? `background:${CHAKRA_COLORS[chakra]}` : '',
        onClick: () => {
          if (state.selectedChakras.has(chakra)) state.selectedChakras.delete(chakra);
          else state.selectedChakras.add(chakra);
          renderChakraToggles();
          renderChakraChart(document.getElementById('chart-chakra'), state.visits, [...state.selectedChakras]);
        },
      },
      chakra
    );
    container.appendChild(btn);
  }
}

initApp();
