import './style.css';
import Chart from 'chart.js/auto';
import Swal from 'sweetalert2';
import { Html5Qrcode } from 'html5-qrcode';
import QRCode from 'qrcode';
import { api } from './api';
import { el, esc, formatTanggalID, todayLong } from './utils';
import type {
  AbsensiRow, Guru, HariLibur, Role, Session, Siswa, StatusAbsensi, TableName, TableState,
} from './types';

// ==================== STATE ====================
let currentUser: Session | null = null;
let loginTab: 'siswa' | 'admin' = 'siswa';
let html5QrCode: Html5Qrcode | null = null;
let isScanning = false;
let isSidebarOpen = true;
let existingClasses: string[] = [];
let adminChart: Chart | null = null;
let guruChart: Chart | null = null;
let loadingTimer: ReturnType<typeof setTimeout> | null = null;
let loginErrorTimer: ReturnType<typeof setTimeout> | null = null;

const SESSION_KEY = 'absensiAppSession';

function newTable<T>(): TableState<T> {
  return { fullData: [], filtered: [], limit: 10, page: 1, search: '', classFilter: '', statusFilter: '', loaded: false };
}
const tables = {
  siswa: newTable<Siswa>(),
  guru: newTable<Guru>(),
  libur: newTable<HariLibur>(),
  rekap: newTable<AbsensiRow>(),
  monitoring: newTable<AbsensiRow>(),
};

// ==================== LOADING & ALERT ====================
function showLoading(): void {
  if (loadingTimer) clearTimeout(loadingTimer);
  el('loadingOverlay').classList.remove('hidden');
  loadingTimer = setTimeout(() => {
    hideLoading();
    void showAlert('warning', 'Proses memakan waktu lama, silakan coba lagi');
  }, 25_000);
}
function hideLoading(): void {
  if (loadingTimer) { clearTimeout(loadingTimer); loadingTimer = null; }
  el('loadingOverlay').classList.add('hidden');
}
async function showAlert(icon: 'success' | 'error' | 'warning', message: string): Promise<void> {
  await Swal.fire({
    icon,
    title: icon === 'success' ? 'Berhasil!' : icon === 'error' ? 'Gagal!' : 'Peringatan',
    text: message,
    confirmButtonColor: '#4f46e5',
    timer: 3000,
    showConfirmButton: true,
  });
}
async function confirmDialog(title: string, text: string, confirmText = 'Ya, Hapus!'): Promise<boolean> {
  const r = await Swal.fire({
    title, text, icon: 'warning', showCancelButton: true,
    confirmButtonColor: '#ef4444', cancelButtonText: 'Batal', confirmButtonText: confirmText,
  });
  return r.isConfirmed;
}

// ==================== AUTH ====================
function switchLoginTab(tab: 'siswa' | 'admin'): void {
  loginTab = tab;
  el('loginError').classList.add('hidden');
  const active = 'flex-1 py-2.5 text-sm font-semibold rounded-lg bg-white text-indigo-600 shadow-sm flex items-center justify-center gap-2';
  const inactive = 'flex-1 py-2.5 text-sm font-medium rounded-lg text-gray-500 hover:text-gray-700 flex items-center justify-center gap-2';
  el('btnSiswaTab').className = tab === 'siswa' ? active : inactive;
  el('btnAdminTab').className = tab === 'admin' ? active : inactive;
  el('formAdminLogin').classList.toggle('hidden', tab === 'siswa');
  el('formSiswaLogin').classList.toggle('hidden', tab === 'admin');
}

function showLoginError(message: string): void {
  el('errorText').textContent = message;
  el('loginError').classList.remove('hidden');
  if (loginErrorTimer) clearTimeout(loginErrorTimer);
  loginErrorTimer = setTimeout(() => el('loginError').classList.add('hidden'), 5000);
}

async function handleLogin(event: Event): Promise<void> {
  event.preventDefault();
  // Hanya kirim field sesuai tab aktif (dulu semua field ikut terkirim).
  const payload = loginTab === 'siswa'
    ? { nisn: el<HTMLInputElement>('nisn').value.trim() }
    : {
        username: el<HTMLInputElement>('username').value.trim(),
        password: el<HTMLInputElement>('password').value,
      };
  if (loginTab === 'siswa' && !payload.nisn) { showLoginError('NISN wajib diisi.'); return; }
  if (loginTab === 'admin' && (!payload.username || !payload.password)) {
    showLoginError('Username dan password wajib diisi.');
    return;
  }
  showLoading();
  try {
    const result = await api.login(payload);
    if (result.success && result.token && result.role) {
      currentUser = result as Session;
      localStorage.setItem(SESSION_KEY, JSON.stringify(currentUser));
      enterDashboard();
      await initDashboard();
    } else {
      showLoginError(result.message ?? 'Login gagal');
    }
  } finally {
    hideLoading();
  }
}

function enterDashboard(): void {
  el('loginPage').classList.add('hidden');
  el('dashboardContainer').classList.remove('hidden');
  if (window.innerWidth < 768) el('sidebar').classList.add('-translate-x-full');
}

function checkSession(): void {
  const stored = localStorage.getItem(SESSION_KEY);
  if (!stored) return;
  try {
    const session = JSON.parse(stored) as Session;
    if (session?.success && session.token && session.role) {
      currentUser = session;
      enterDashboard();
      void initDashboard();
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    localStorage.removeItem(SESSION_KEY);
  }
}

async function logout(): Promise<void> {
  await stopCamera();
  localStorage.removeItem(SESSION_KEY);
  currentUser = null;
  for (const t of Object.values(tables)) { t.fullData = []; t.loaded = false; }
  el('dashboardContainer').classList.add('hidden');
  el('loginPage').classList.remove('hidden');
  el<HTMLInputElement>('username').value = '';
  el<HTMLInputElement>('password').value = '';
  el<HTMLInputElement>('nisn').value = '';
}

// ==================== NAVIGASI ====================
const VIEW_TITLES: Record<string, string> = {
  'view-data-siswa': 'Data Siswa',
  'view-data-guru': 'Data Guru',
  'view-kelola-absen': 'Kelola Hari Libur',
  'view-scanner': 'Scan Absensi',
  'view-monitoring': 'Monitoring',
  'view-rekap-absensi': 'Laporan',
  'view-kartu-siswa': 'Kartu Pelajar',
  'view-admin-dashboard': 'Dashboard',
  'view-guru-dashboard': 'Dashboard',
  'view-siswa-dashboard': 'Dashboard',
};

function showView(viewId: string): void {
  document.querySelectorAll('.view-section').forEach((n) => n.classList.remove('active'));
  document.getElementById(viewId)?.classList.add('active');
  const title = VIEW_TITLES[viewId];
  if (title) el('pageTitle').textContent = title;
  closeSidebarMobile();
}

function setActiveMenu(name: string): void {
  document.querySelectorAll<HTMLElement>('#sidebarMenu [data-menu]').forEach((link) => {
    const isActive = link.dataset.menu === name;
    link.className = `flex items-center ${!isSidebarOpen ? 'justify-center px-0' : 'space-x-3 px-4'} py-2.5 rounded-lg transition-all cursor-pointer ${isActive ? 'bg-indigo-600 text-white' : 'text-gray-300 hover:bg-gray-800 hover:text-white'}`;
  });
}

function toggleSidebar(): void {
  const sidebar = el('sidebar');
  const overlay = el('mobileOverlay');
  if (window.innerWidth < 768) {
    sidebar.classList.toggle('-translate-x-full');
    overlay.classList.toggle('hidden');
  } else if (isSidebarOpen) {
    sidebar.classList.replace('w-64', 'w-20');
    el('mainContent').classList.add('md:ml-20');
    document.querySelectorAll('.sidebar-label').forEach((n) => n.classList.add('hidden'));
    isSidebarOpen = false;
  } else {
    sidebar.classList.replace('w-20', 'w-64');
    el('mainContent').classList.remove('md:ml-20');
    document.querySelectorAll('.sidebar-label').forEach((n) => n.classList.remove('hidden'));
    isSidebarOpen = true;
  }
}

function closeSidebarMobile(): void {
  if (window.innerWidth < 768) {
    el('sidebar').classList.add('-translate-x-full');
    el('mobileOverlay').classList.add('hidden');
  }
}

interface MenuItem { label: string; icon: string; action: string }
const MENUS: Record<Role, MenuItem[]> = {
  admin: [
    { label: 'Dashboard', icon: 'fa-home', action: 'loadAdminDashboard' },
    { label: 'Data Siswa', icon: 'fa-user-graduate', action: 'loadDataSiswa' },
    { label: 'Data Guru', icon: 'fa-chalkboard-user', action: 'loadDataGuru' },
    { label: 'Laporan', icon: 'fa-file-alt', action: 'loadRekapAbsensi' },
    { label: 'Hari Libur', icon: 'fa-calendar-alt', action: 'loadKelolaAbsen' },
    { label: 'Scan Absensi', icon: 'fa-qrcode', action: 'loadScanAbsensi' },
  ],
  guru: [
    { label: 'Dashboard', icon: 'fa-home', action: 'loadGuruDashboard' },
    { label: 'Monitoring', icon: 'fa-eye', action: 'loadMonitoringAbsensi' },
    { label: 'Scan Absensi', icon: 'fa-qrcode', action: 'loadScanAbsensi' },
  ],
  siswa: [
    { label: 'Dashboard', icon: 'fa-home', action: 'loadSiswaDashboard' },
    { label: 'Kartu Saya', icon: 'fa-id-card', action: 'loadQRCodeSiswa' },
  ],
};

async function initDashboard(): Promise<void> {
  if (!currentUser) return;
  const name = currentUser.nama ?? currentUser.username ?? 'User';
  el('navUserName').textContent = name;
  el('navUserRole').textContent = currentUser.role.toUpperCase();
  el('navUserInitial').textContent = name.charAt(0).toUpperCase();

  el('sidebarMenu').innerHTML = MENUS[currentUser.role]
    .map((m, i) => `<a data-menu="${esc(m.label)}" data-action="${esc(m.action)}" class="flex items-center space-x-3 px-4 py-2.5 rounded-lg transition-all cursor-pointer ${i === 0 ? 'bg-indigo-600 text-white' : 'text-gray-300 hover:bg-gray-800 hover:text-white'}"><i class="fas ${esc(m.icon)} w-5 text-center"></i><span class="sidebar-label transition-opacity">${esc(m.label)}</span></a>`)
    .join('');

  await loadKelasList();
  await returnToDashboard();
}

/** Daftar kelas diturunkan dari data siswa (dulu: array siswa mentah dipakai sebagai daftar kelas). */
async function loadKelasList(): Promise<void> {
  if (!currentUser) return;
  const result = await api.getSiswa(currentUser.token);
  if (result.success && result.data) {
    existingClasses = [...new Set(result.data.map((s) => s.kelas).filter(Boolean))].sort();
    if (!tables.siswa.loaded) {
      tables.siswa.fullData = result.data;
      tables.siswa.loaded = true;
    }
  }
}

function fillKelasDropdown(id: string): void {
  const select = document.getElementById(id) as HTMLSelectElement | null;
  if (!select) return;
  const current = select.value;
  select.innerHTML = '<option value="">Semua Kelas</option>' +
    existingClasses.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  select.value = current;
}

// ==================== CHART & STATISTIK ====================
function countStatus(data: AbsensiRow[], status: StatusAbsensi): number {
  return data.filter((d) => d.status === status).length;
}

function renderChart(canvasId: string, existing: Chart | null, data: AbsensiRow[]): Chart {
  existing?.destroy();
  const ctx = el<HTMLCanvasElement>(canvasId).getContext('2d');
  if (!ctx) throw new Error('Canvas chart tidak tersedia');
  return new Chart(ctx, {
    type: 'bar',
    data: {
      labels: ['Hadir', 'Sakit', 'Izin', 'Alpa', 'Belum'],
      datasets: [{
        label: 'Siswa',
        data: [
          countStatus(data, 'Hadir'), countStatus(data, 'Sakit'), countStatus(data, 'Izin'),
          countStatus(data, 'Alpa'), countStatus(data, 'Belum Absen'),
        ],
        backgroundColor: ['#10b981', '#eab308', '#3b82f6', '#ef4444', '#9ca3af'],
        borderRadius: 8,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom' } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
    },
  });
}

// ==================== DASHBOARD ====================
async function loadAdminDashboard(): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Dashboard');
  showView('view-admin-dashboard');
  el('adminDateDisplay').textContent = todayLong();
  showLoading();
  try {
    const result = await api.getMonitoring(undefined, currentUser.token);
    if (result.success) {
      const data = result.data ?? [];
      el('admStatTotal').textContent = String(data.length);
      el('admStatHadir').textContent = String(countStatus(data, 'Hadir'));
      el('admStatSakit').textContent = String(countStatus(data, 'Sakit'));
      el('admStatIzin').textContent = String(countStatus(data, 'Izin'));
      el('admStatAlpa').textContent = String(countStatus(data, 'Alpa'));
      adminChart = renderChart('adminAttendanceChart', adminChart, data);
    } else {
      await showAlert('error', result.message ?? 'Gagal memuat dashboard');
    }
  } finally {
    hideLoading();
  }
}

async function loadGuruDashboard(): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Dashboard');
  showView('view-guru-dashboard');
  el('guruDashboardDate').textContent = todayLong();
  showLoading();
  try {
    const result = await api.getMonitoring(currentUser.kelas, currentUser.token);
    if (result.success) {
      const data = result.data ?? [];
      el('statGuruTotal').textContent = String(data.length);
      el('statGuruSakit').textContent = String(countStatus(data, 'Sakit'));
      el('statGuruIzin').textContent = String(countStatus(data, 'Izin'));
      el('statGuruAlpa').textContent = String(countStatus(data, 'Alpa'));
      guruChart = renderChart('guruAttendanceChart', guruChart, data);
    } else {
      await showAlert('error', result.message ?? 'Gagal memuat dashboard');
    }
  } finally {
    hideLoading();
  }
}

async function loadSiswaDashboard(): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Dashboard');
  showView('view-siswa-dashboard');
  const nama = currentUser.nama ?? 'Siswa';
  el('dashGreeting').textContent = nama.split(' ')[0] ?? nama;
  el('profileNameSidebar').textContent = nama;
  el('profileNisnSidebar').textContent = currentUser.nisn ?? '-';
  el('profileKelasSidebar').textContent = currentUser.kelas ?? '-';
  el('dashDate').textContent = todayLong();

  // Reset tampilan hero (dulu DOM-nya dihancurkan saat libur dan tidak bisa balik).
  const hero = el('heroCard');
  const masukBox = el('valMasuk').parentElement;
  const pulangBox = el('valPulang').parentElement;
  if (masukBox) masukBox.style.display = '';
  if (pulangBox) pulangBox.style.display = '';
  el('valMasuk').textContent = '--:--';
  el('valPulang').textContent = '--:--';

  showLoading();
  try {
    const result = await api.getAbsensiToday(currentUser.nisn ?? '', currentUser.token);
    const absensi = result.success ? result.data : null;
    const isLibur = result.isLibur === true;
    const badge = el('dashStatusBadge');

    if (isLibur) {
      badge.innerHTML = '<i class="fas fa-calendar-times mr-1"></i> LIBUR';
      hero.className = 'relative overflow-hidden rounded-2xl bg-gradient-to-r from-rose-700 to-red-800 p-6 text-white shadow-xl';
      el('alertBelumAbsen').classList.add('hidden');
      return;
    }
    if (!absensi) {
      badge.innerHTML = '<i class="fas fa-circle text-[8px] mr-1 animate-pulse text-amber-400"></i> BELUM ABSEN';
      hero.className = 'relative overflow-hidden rounded-2xl bg-gradient-to-r from-slate-800 to-slate-900 p-6 text-white shadow-xl';
      el('alertBelumAbsen').classList.remove('hidden');
      return;
    }
    el('alertBelumAbsen').classList.add('hidden');
    el('valMasuk').textContent = absensi.jamDatang || '--:--';
    if (!absensi.jamPulang) {
      badge.innerHTML = '<i class="fas fa-clock animate-pulse mr-1"></i> SEDANG BERLANGSUNG';
      hero.className = 'relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-6 text-white shadow-xl';
    } else {
      badge.innerHTML = '<i class="fas fa-check-circle mr-1"></i> SELESAI';
      hero.className = 'relative overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-700 to-purple-800 p-6 text-white shadow-xl';
      el('valPulang').textContent = absensi.jamPulang;
    }
  } finally {
    hideLoading();
  }
}

// ==================== MODAL ====================
function showModal(content: string): void {
  el('modalContainer').innerHTML =
    `<div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" data-modal-backdrop><div class="animate-fade-in w-full flex justify-center">${content}</div></div>`;
}
function closeModal(): void {
  el('modalContainer').innerHTML = '';
}

// ==================== DATA SISWA ====================
async function loadDataSiswa(force = false): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Data Siswa');
  showView('view-data-siswa');
  fillKelasDropdown('filterKelasSiswa');
  if (tables.siswa.loaded && !force) { processTableData('siswa'); return; }
  showLoading();
  try {
    const result = await api.getSiswa(currentUser.token);
    if (result.success) {
      tables.siswa.fullData = result.data ?? [];
      tables.siswa.loaded = true;
      existingClasses = [...new Set(tables.siswa.fullData.map((s) => s.kelas).filter(Boolean))].sort();
      fillKelasDropdown('filterKelasSiswa');
      processTableData('siswa');
    } else {
      await showAlert('error', result.message ?? 'Gagal memuat data siswa');
    }
  } finally {
    hideLoading();
  }
}

function renderSiswaRows(data: Siswa[], startIdx: number): void {
  const tbody = el('tbody-siswa');
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-gray-400">Tidak ada data</td></tr>';
    return;
  }
  tbody.innerHTML = data.map((s, i) => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="p-3 text-center text-gray-500">${startIdx + i + 1}</td>
      <td class="p-3"><div class="flex items-center gap-2">
        <div class="w-8 h-8 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs font-bold">${esc(s.nama.charAt(0).toUpperCase())}</div>
        <span class="font-medium">${esc(s.nama)}</span></div></td>
      <td class="p-3 text-sm font-mono">${esc(s.nisn)}</td>
      <td class="p-3"><span class="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs font-semibold">${esc(s.kelas)}</span></td>
      <td class="p-3 text-center"><div class="flex justify-center gap-1">
        <button data-action="viewSiswa" data-nisn="${esc(s.nisn)}" title="Lihat" class="p-1.5 bg-emerald-50 text-emerald-600 rounded-lg hover:bg-emerald-100"><i class="fas fa-eye text-xs"></i></button>
        <button data-action="editSiswa" data-nisn="${esc(s.nisn)}" title="Edit" class="p-1.5 bg-amber-50 text-amber-600 rounded-lg hover:bg-amber-100"><i class="fas fa-edit text-xs"></i></button>
        <button data-action="kartuSiswa" data-nisn="${esc(s.nisn)}" title="Kartu QR" class="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg hover:bg-indigo-100"><i class="fas fa-qrcode text-xs"></i></button>
        <button data-action="deleteSiswa" data-nisn="${esc(s.nisn)}" title="Hapus" class="p-1.5 bg-red-50 text-red-600 rounded-lg hover:bg-red-100"><i class="fas fa-trash text-xs"></i></button>
      </div></td>
    </tr>`).join('');
}

function findSiswa(nisn: string): Siswa | undefined {
  return tables.siswa.fullData.find((s) => String(s.nisn) === nisn);
}

function viewSiswa(s: Siswa): void {
  const field = (label: string, value?: string) =>
    `<div class="bg-gray-50 p-2 rounded-lg"><p class="text-[10px] text-gray-500">${label}</p><p class="font-semibold">${esc(value || '-')}</p></div>`;
  showModal(`
    <div class="bg-white rounded-2xl max-w-md w-full">
      <div class="bg-gradient-to-r from-emerald-600 to-teal-600 p-5 text-white rounded-t-2xl">
        <div class="flex justify-between"><div>
          <h3 class="font-bold text-xl">${esc(s.nama)}</h3>
          <p class="text-sm opacity-90">NISN: ${esc(s.nisn)} | Kelas: ${esc(s.kelas)}</p>
        </div>
        <button data-action="closeModal" class="text-white/80 hover:text-white"><i class="fas fa-times"></i></button></div>
      </div>
      <div class="p-5 space-y-3">
        <div class="grid grid-cols-2 gap-3">
          ${field('Jenis Kelamin', s.jenisKelamin)}
          ${field('Tanggal Lahir', s.tanggalLahir ? formatTanggalID(s.tanggalLahir) : undefined)}
          ${field('Agama', s.agama)}
          ${field('No. HP', s.noHp)}
          ${field('Nama Ayah', s.namaAyah)}
          ${field('Nama Ibu', s.namaIbu)}
        </div>
        <div class="bg-gray-50 p-3 rounded-lg"><p class="text-[10px] text-gray-500">Alamat</p><p class="text-sm">${esc(s.alamat || '-')}</p></div>
        <div class="flex gap-2">
          <button data-action="editSiswa" data-nisn="${esc(s.nisn)}" class="flex-1 bg-amber-500 text-white py-2 rounded-lg font-semibold"><i class="fas fa-edit mr-1"></i> Edit</button>
          <button data-action="closeModal" class="flex-1 bg-gray-200 py-2 rounded-lg font-semibold">Tutup</button>
        </div>
      </div>
    </div>`);
}

function siswaModal(s: Siswa | null): string {
  const isEdit = s !== null;
  const input = (label: string, name: string, value: string, attrs = '') =>
    `<div><label class="text-xs font-bold text-gray-600">${label}</label><input name="${name}" value="${esc(value)}" ${attrs} class="w-full border rounded-lg p-2.5 text-sm"></div>`;
  return `
  <div class="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto relative">
    <div class="sticky top-0 bg-white p-5 border-b"><h3 class="font-bold text-xl">${isEdit ? 'Edit Siswa' : 'Tambah Siswa'}</h3>
      <button data-action="closeModal" class="absolute top-5 right-5 text-gray-400"><i class="fas fa-times"></i></button></div>
    <form data-form="siswa" data-edit="${isEdit ? '1' : ''}" class="p-5 space-y-4">
      <input type="hidden" name="oldNisn" value="${esc(s?.nisn ?? '')}">
      ${input('Nama Lengkap', 'nama', s?.nama ?? '', 'type="text" required maxlength="100"')}
      ${input('NISN', 'nisn', s?.nisn ?? '', `type="text" inputmode="numeric" pattern="[0-9]{5,20}" title="NISN hanya angka" required ${isEdit ? 'readonly' : ''}`)}
      ${input('Kelas', 'kelas', s?.kelas ?? '', 'type="text" required maxlength="50" list="kelasList"')}
      <datalist id="kelasList">${existingClasses.map((k) => `<option value="${esc(k)}">`).join('')}</datalist>
      <div class="grid grid-cols-2 gap-3">
        <div><label class="text-xs font-bold text-gray-600">Jenis Kelamin</label>
          <select name="jenisKelamin" class="w-full border rounded-lg p-2.5 text-sm">
            <option ${s?.jenisKelamin === 'Laki-laki' ? 'selected' : ''}>Laki-laki</option>
            <option ${s?.jenisKelamin === 'Perempuan' ? 'selected' : ''}>Perempuan</option>
          </select></div>
        ${input('Tanggal Lahir', 'tanggalLahir', s?.tanggalLahir ?? '', 'type="date"')}
      </div>
      <div class="grid grid-cols-2 gap-3">
        ${input('Agama', 'agama', s?.agama ?? '', 'type="text" maxlength="30"')}
        ${input('No. HP', 'noHp', s?.noHp ?? '', 'type="tel" maxlength="20"')}
      </div>
      <div class="grid grid-cols-2 gap-3">
        ${input('Nama Ayah', 'namaAyah', s?.namaAyah ?? '', 'type="text" maxlength="100"')}
        ${input('Nama Ibu', 'namaIbu', s?.namaIbu ?? '', 'type="text" maxlength="100"')}
      </div>
      <div><label class="text-xs font-bold text-gray-600">Alamat</label>
        <textarea name="alamat" rows="2" maxlength="300" class="w-full border rounded-lg p-2.5 text-sm">${esc(s?.alamat ?? '')}</textarea></div>
      <div class="flex gap-3 pt-3">
        <button type="button" data-action="closeModal" class="flex-1 bg-gray-200 py-2.5 rounded-lg font-semibold">Batal</button>
        <button type="submit" class="flex-1 bg-indigo-600 text-white py-2.5 rounded-lg font-semibold">Simpan</button>
      </div>
    </form>
  </div>`;
}

async function saveSiswa(form: HTMLFormElement): Promise<void> {
  if (!currentUser) return;
  const fd = new FormData(form);
  const get = (k: string) => String(fd.get(k) ?? '').trim();
  const data: Siswa = {
    nama: get('nama'), nisn: get('nisn'), kelas: get('kelas'),
    jenisKelamin: get('jenisKelamin'), tanggalLahir: get('tanggalLahir'),
    agama: get('agama'), noHp: get('noHp'),
    namaAyah: get('namaAyah'), namaIbu: get('namaIbu'), alamat: get('alamat'),
  };
  if (!data.nama || !/^\d{5,20}$/.test(data.nisn) || !data.kelas) {
    await showAlert('error', 'Nama, NISN (angka), dan kelas wajib diisi dengan benar.');
    return;
  }
  const isEdit = form.dataset.edit === '1';
  showLoading();
  try {
    const result = isEdit
      ? await api.updateSiswa(currentUser.token, get('oldNisn'), data)
      : await api.addSiswa(currentUser.token, data);
    if (result.success) {
      closeModal();
      tables.siswa.loaded = false;
      await loadDataSiswa(true);
      await showAlert('success', result.message ?? 'Data siswa tersimpan');
    } else {
      await showAlert('error', result.message ?? 'Gagal menyimpan data siswa');
    }
  } finally {
    hideLoading();
  }
}

async function deleteSiswaConfirm(s: Siswa): Promise<void> {
  if (!currentUser) return;
  if (!(await confirmDialog('Hapus Data?', `Hapus siswa "${s.nama}"?`))) return;
  showLoading();
  try {
    const result = await api.deleteSiswa(currentUser.token, String(s.nisn));
    if (result.success) {
      tables.siswa.loaded = false;
      await loadDataSiswa(true);
      await showAlert('success', 'Data dihapus');
    } else {
      await showAlert('error', result.message ?? 'Gagal menghapus data');
    }
  } finally {
    hideLoading();
  }
}

// ==================== DATA GURU ====================
async function loadDataGuru(force = false): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Data Guru');
  showView('view-data-guru');
  fillKelasDropdown('filterKelasGuru');
  if (tables.guru.loaded && !force) { processTableData('guru'); return; }
  showLoading();
  try {
    const result = await api.getGuru(currentUser.token);
    if (result.success) {
      // Jangan simpan password di memori browser walau API mengirimnya.
      tables.guru.fullData = (result.data ?? []).map(({ username, kelas }) => ({ username, kelas }));
      tables.guru.loaded = true;
      processTableData('guru');
    } else {
      await showAlert('error', result.message ?? 'Gagal memuat data guru');
    }
  } finally {
    hideLoading();
  }
}

function renderGuruRows(data: Guru[], startIdx: number): void {
  const tbody = el('tbody-guru');
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-gray-400">Tidak ada data</td></tr>';
    return;
  }
  tbody.innerHTML = data.map((g, i) => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="p-3 text-center">${startIdx + i + 1}</td>
      <td class="p-3 font-medium">${esc(g.username)}</td>
      <td class="p-3"><span class="px-2 py-1 bg-purple-100 text-purple-700 rounded text-xs">${esc(g.kelas || 'Semua Akses')}</span></td>
      <td class="p-3 text-gray-400">••••••</td>
      <td class="p-3 text-center"><div class="flex justify-center gap-1">
        <button data-action="editGuru" data-username="${esc(g.username)}" title="Edit" class="p-1.5 bg-amber-50 text-amber-600 rounded-lg"><i class="fas fa-edit text-xs"></i></button>
        <button data-action="deleteGuru" data-username="${esc(g.username)}" title="Hapus" class="p-1.5 bg-red-50 text-red-600 rounded-lg"><i class="fas fa-trash text-xs"></i></button>
      </div></td>
    </tr>`).join('');
}

function guruModal(g: Guru | null): string {
  const isEdit = g !== null;
  const kelasOptions = '<option value="">-- Pilih Kelas --</option>' +
    existingClasses.map((k) => `<option value="${esc(k)}" ${g?.kelas === k ? 'selected' : ''}>${esc(k)}</option>`).join('');
  return `
  <div class="bg-white rounded-2xl max-w-sm w-full relative">
    <div class="p-5 border-b"><h3 class="font-bold text-xl">${isEdit ? 'Edit Guru' : 'Tambah Guru'}</h3>
      <button data-action="closeModal" class="absolute top-5 right-5 text-gray-400"><i class="fas fa-times"></i></button></div>
    <form data-form="guru" data-edit="${isEdit ? '1' : ''}" class="p-5 space-y-4">
      <input type="hidden" name="oldUsername" value="${esc(g?.username ?? '')}">
      <div><label class="text-xs font-bold text-gray-600">Username</label>
        <input type="text" name="username" value="${esc(g?.username ?? '')}" required maxlength="50" autocomplete="off" class="w-full border rounded-lg p-2.5 text-sm"></div>
      <div><label class="text-xs font-bold text-gray-600">Password${isEdit ? ' (kosongkan jika tidak diganti)' : ''}</label>
        <input type="password" name="password" ${isEdit ? '' : 'required'} minlength="6" autocomplete="new-password" placeholder="••••••••" class="w-full border rounded-lg p-2.5 text-sm"></div>
      <div><label class="text-xs font-bold text-gray-600">Wali Kelas</label>
        <select name="kelas" class="w-full border rounded-lg p-2.5 text-sm">${kelasOptions}</select></div>
      <div class="flex gap-3">
        <button type="button" data-action="closeModal" class="flex-1 bg-gray-200 py-2.5 rounded-lg font-semibold">Batal</button>
        <button type="submit" class="flex-1 bg-purple-600 text-white py-2.5 rounded-lg font-semibold">Simpan</button>
      </div>
    </form>
  </div>`;
}

async function saveGuru(form: HTMLFormElement): Promise<void> {
  if (!currentUser) return;
  const fd = new FormData(form);
  const username = String(fd.get('username') ?? '').trim();
  const password = String(fd.get('password') ?? '');
  const kelas = String(fd.get('kelas') ?? '');
  const isEdit = form.dataset.edit === '1';
  if (!username || (!isEdit && password.length < 6)) {
    await showAlert('error', 'Username wajib diisi dan password minimal 6 karakter.');
    return;
  }
  showLoading();
  try {
    const result = isEdit
      ? await api.updateGuru(currentUser.token, String(fd.get('oldUsername') ?? ''), username, password, kelas)
      : await api.addGuru(currentUser.token, username, password, kelas);
    if (result.success) {
      closeModal();
      tables.guru.loaded = false;
      await loadDataGuru(true);
      await showAlert('success', result.message ?? 'Data guru tersimpan');
    } else {
      await showAlert('error', result.message ?? 'Gagal menyimpan data guru');
    }
  } finally {
    hideLoading();
  }
}

async function deleteGuruConfirm(username: string): Promise<void> {
  if (!currentUser) return;
  if (!(await confirmDialog('Hapus Guru?', `Hapus akun "${username}"?`))) return;
  showLoading();
  try {
    const result = await api.deleteGuru(currentUser.token, username);
    if (result.success) {
      tables.guru.loaded = false;
      await loadDataGuru(true);
      await showAlert('success', 'Guru dihapus');
    } else {
      await showAlert('error', result.message ?? 'Gagal menghapus guru');
    }
  } finally {
    hideLoading();
  }
}

// ==================== MONITORING ====================
async function loadMonitoringAbsensi(force = false): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Monitoring');
  showView('view-monitoring');
  el('monitoringDate').textContent = todayLong();
  if (tables.monitoring.loaded && !force) { processTableData('monitoring'); return; }
  showLoading();
  try {
    const kelas = currentUser.role === 'guru' ? currentUser.kelas : undefined;
    const result = await api.getMonitoring(kelas, currentUser.token);
    if (result.success) {
      tables.monitoring.fullData = result.data ?? [];
      tables.monitoring.loaded = true;
      processTableData('monitoring');
    } else {
      await showAlert('error', result.message ?? 'Gagal memuat monitoring');
    }
  } finally {
    hideLoading();
  }
}

const STATUS_COLOR: Record<string, string> = {
  Hadir: 'bg-green-100 text-green-700',
  Sakit: 'bg-yellow-100 text-yellow-700',
  Izin: 'bg-blue-100 text-blue-700',
  Alpa: 'bg-red-100 text-red-700',
};
const STATUS_LIST: StatusAbsensi[] = ['Hadir', 'Izin', 'Sakit', 'Alpa', 'Belum Absen'];

function renderMonitoringRows(data: AbsensiRow[], startIdx: number): void {
  const tbody = el('tbody-monitoring');
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="p-8 text-center text-gray-400">Tidak ada data</td></tr>';
    return;
  }
  const canEdit = currentUser?.role === 'admin' || currentUser?.role === 'guru';
  tbody.innerHTML = data.map((d, i) => {
    const status = d.status ?? 'Belum Absen';
    const color = STATUS_COLOR[status] ?? 'bg-gray-100 text-gray-600';
    const ketClass = d.keterangan?.includes('Terlambat')
      ? 'text-rose-600 font-semibold'
      : d.keterangan?.includes('Pulang') ? 'text-orange-600' : 'text-gray-500';
    const options = STATUS_LIST
      .map((s) => `<option value="${s}" ${status === s ? 'selected' : ''}>${s}</option>`)
      .join('');
    return `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3 text-center">${startIdx + i + 1}</td>
      <td class="p-3"><div class="font-medium">${esc(d.nama)}</div><div class="text-xs text-gray-500">${esc(d.nisn)}</div></td>
      <td class="p-3 text-center"><span class="px-2 py-1 bg-indigo-100 text-indigo-700 rounded text-xs">${esc(d.kelas)}</span></td>
      <td class="p-3 text-center font-mono">${esc(d.jamDatang || '-')}</td>
      <td class="p-3 text-center font-mono">${esc(d.jamPulang || '-')}</td>
      <td class="p-3 text-center"><span class="${ketClass} text-xs">${esc(d.keterangan || '-')}</span></td>
      <td class="p-3 text-center">
        <select data-status-nisn="${esc(d.nisn)}" class="text-xs font-semibold py-1 px-2 rounded-lg border-0 ${color}" ${canEdit ? '' : 'disabled'}>${options}</select>
      </td>
    </tr>`;
  }).join('');
}

async function changeStatus(nisn: string, select: HTMLSelectElement): Promise<void> {
  if (!currentUser) return;
  const row = tables.monitoring.fullData.find((d) => String(d.nisn) === nisn);
  if (!row) return;
  const newStatus = select.value as StatusAbsensi;
  const oldStatus = row.status ?? 'Belum Absen';
  select.disabled = true;
  const result = await api.updateStatus(currentUser.token, nisn, row.nama, row.kelas, newStatus);
  select.disabled = false;
  if (result.success) {
    row.status = newStatus;
    select.className = `text-xs font-semibold py-1 px-2 rounded-lg border-0 ${STATUS_COLOR[newStatus] ?? 'bg-gray-100 text-gray-600'}`;
  } else {
    select.value = oldStatus; // kembalikan pilihan kalau gagal (dulu tetap berubah)
    await showAlert('error', result.message ?? 'Gagal mengubah status');
  }
}

// ==================== REKAP / LAPORAN ====================
async function loadRekapAbsensi(): Promise<void> {
  await stopCamera();
  setActiveMenu('Laporan');
  showView('view-rekap-absensi');
  el('rekapEmptyState').classList.remove('hidden');
  el('rekapContainer').classList.add('hidden');
  el('rekapLoading').classList.add('hidden');
  fillKelasDropdown('fKelasRekap');
}

function rekapFilters(): { tanggalMulai: string; tanggalAkhir: string; kelas?: string } | null {
  const start = el<HTMLInputElement>('fStart').value;
  const end = el<HTMLInputElement>('fEnd').value;
  if (!start || !end) return null;
  return { tanggalMulai: start, tanggalAkhir: end, kelas: el<HTMLSelectElement>('fKelasRekap').value || undefined };
}

async function applyFilter(): Promise<void> {
  if (!currentUser) return;
  const filter = rekapFilters();
  if (!filter) { await showAlert('error', 'Pilih rentang tanggal'); return; }
  if (filter.tanggalMulai > filter.tanggalAkhir) {
    await showAlert('error', 'Tanggal mulai tidak boleh lebih besar dari tanggal akhir.');
    return;
  }
  el('rekapEmptyState').classList.add('hidden');
  el('rekapContainer').classList.add('hidden');
  el('rekapLoading').classList.remove('hidden');
  try {
    const result = await api.getAbsensiList(filter, currentUser.token);
    el('rekapContainer').classList.remove('hidden');
    if (result.success) {
      tables.rekap.fullData = result.data ?? [];
      tables.rekap.loaded = true;
      tables.rekap.page = 1;
      processTableData('rekap');
    } else {
      await showAlert('error', result.message ?? 'Gagal memuat laporan');
    }
  } finally {
    el('rekapLoading').classList.add('hidden');
  }
}

function renderRekapRows(data: AbsensiRow[], startIdx: number): void {
  const tbody = el('tbody-rekap');
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="p-8 text-center text-gray-400">Tidak ada data</td></tr>';
    return;
  }
  tbody.innerHTML = data.map((d, i) => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3 text-center">${startIdx + i + 1}</td>
      <td class="p-3 text-sm">${esc(d.tanggal ? formatTanggalID(d.tanggal) : '-')}</td>
      <td class="p-3 font-medium">${esc(d.nama)}</td>
      <td class="p-3 text-center">${esc(d.kelas)}</td>
      <td class="p-3 text-center font-mono">${esc(d.jamDatang || '-')}</td>
      <td class="p-3 text-center font-mono">${esc(d.jamPulang || '-')}</td>
      <td class="p-3 text-center"><span class="text-xs ${d.keterangan?.includes('Terlambat') ? 'text-rose-600 font-semibold' : 'text-gray-500'}">${esc(d.keterangan || '-')}</span></td>
      <td class="p-3 text-center"><span class="px-2 py-1 rounded text-xs font-semibold ${STATUS_COLOR[d.status ?? 'Hadir'] ?? 'bg-gray-100'}">${esc(d.status ?? 'Hadir')}</span></td>
    </tr>`).join('');
}

async function downloadExcel(type: string, filters: Record<string, string | undefined>): Promise<void> {
  if (!currentUser) return;
  showLoading();
  try {
    const result = await api.exportExcel(type, filters, currentUser.token);
    const url = typeof result.url === 'string' ? result.url : '';
    if (result.success && url) {
      window.open(url, '_blank', 'noopener');
      await showAlert('success', 'Download dimulai');
    } else {
      await showAlert('error', result.message ?? 'Export gagal');
    }
  } finally {
    hideLoading();
  }
}

async function exportToExcel(): Promise<void> {
  const filter = rekapFilters();
  if (!filter) { await showAlert('error', 'Pilih rentang tanggal'); return; }
  await downloadExcel('laporan_absensi', { ...filter });
}

async function exportMonitoringExcel(): Promise<void> {
  const kelas = currentUser?.role === 'guru' ? currentUser.kelas : undefined;
  await downloadExcel('monitoring', { kelas });
}

// ==================== KELOLA HARI LIBUR & KONFIGURASI ====================
async function loadKelolaAbsen(): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  setActiveMenu('Hari Libur');
  showView('view-kelola-absen');
  showLoading();
  try {
    const [libur, config] = await Promise.all([
      api.getHolidays(currentUser.token),
      api.getConfig(currentUser.token),
    ]);
    if (libur.success) {
      tables.libur.fullData = libur.data ?? [];
      tables.libur.loaded = true;
      processTableData('libur');
    } else {
      await showAlert('error', libur.message ?? 'Gagal memuat hari libur');
    }
    if (config.success && config.data) {
      el<HTMLInputElement>('conf_masuk_mulai').value = config.data.jam_masuk_mulai ?? '';
      el<HTMLInputElement>('conf_masuk_akhir').value = config.data.jam_masuk_akhir ?? '';
      el<HTMLInputElement>('conf_pulang_mulai').value = config.data.jam_pulang_mulai ?? '';
      el<HTMLInputElement>('conf_pulang_akhir').value = config.data.jam_pulang_akhir ?? '';
    }
  } finally {
    hideLoading();
  }
}

function renderLiburRows(data: HariLibur[], startIdx: number): void {
  const tbody = el('tbody-libur');
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="p-8 text-center text-gray-400">Tidak ada hari libur</td></tr>';
    return;
  }
  tbody.innerHTML = data.map((d, i) => `
    <tr class="border-b">
      <td class="p-3 text-center">${startIdx + i + 1}</td>
      <td class="p-3">${esc(formatTanggalID(d.tanggal, true))}</td>
      <td class="p-3">${esc(d.keterangan)}</td>
      <td class="p-3 text-center">
        <button data-action="deleteLibur" data-tanggal="${esc(d.tanggal)}" title="Hapus" class="p-1.5 bg-red-50 text-red-600 rounded-lg"><i class="fas fa-trash text-xs"></i></button>
      </td>
    </tr>`).join('');
}

async function handleAddLibur(event: Event): Promise<void> {
  event.preventDefault();
  if (!currentUser) return;
  const form = event.target as HTMLFormElement;
  const fd = new FormData(form);
  const tanggal = String(fd.get('tanggal') ?? '');
  const keterangan = String(fd.get('keterangan') ?? '').trim();
  if (!tanggal || !keterangan) { await showAlert('error', 'Tanggal dan keterangan wajib diisi.'); return; }
  if (tables.libur.fullData.some((d) => d.tanggal.slice(0, 10) === tanggal)) {
    await showAlert('error', 'Tanggal itu sudah terdaftar sebagai hari libur.');
    return;
  }
  showLoading();
  try {
    const result = await api.addHoliday(tanggal, keterangan, currentUser.token);
    if (result.success) {
      form.reset();
      await loadKelolaAbsen();
      await showAlert('success', 'Ditambahkan');
    } else {
      await showAlert('error', result.message ?? 'Gagal menambah hari libur');
    }
  } finally {
    hideLoading();
  }
}

async function deleteLiburConfirm(tanggal: string): Promise<void> {
  if (!currentUser) return;
  if (!(await confirmDialog('Hapus?', 'Hapus hari libur ini?', 'Ya, Hapus!'))) return;
  showLoading();
  try {
    const result = await api.deleteHoliday(tanggal, currentUser.token);
    if (result.success) {
      await loadKelolaAbsen();
      await showAlert('success', 'Dihapus');
    } else {
      await showAlert('error', result.message ?? 'Gagal menghapus hari libur');
    }
  } finally {
    hideLoading();
  }
}

async function saveGlobalConfig(event: Event): Promise<void> {
  event.preventDefault();
  if (!currentUser) return;
  const config = {
    jam_masuk_mulai: el<HTMLInputElement>('conf_masuk_mulai').value,
    jam_masuk_akhir: el<HTMLInputElement>('conf_masuk_akhir').value,
    jam_pulang_mulai: el<HTMLInputElement>('conf_pulang_mulai').value,
    jam_pulang_akhir: el<HTMLInputElement>('conf_pulang_akhir').value,
  };
  if (Object.values(config).some((v) => !v)) {
    await showAlert('error', 'Semua jam wajib diisi.');
    return;
  }
  if (config.jam_masuk_mulai >= config.jam_masuk_akhir || config.jam_pulang_mulai >= config.jam_pulang_akhir) {
    await showAlert('error', 'Jam mulai harus lebih awal dari jam akhir.');
    return;
  }
  showLoading();
  try {
    const result = await api.saveConfig(config, currentUser.token);
    if (result.success) await showAlert('success', 'Pengaturan disimpan');
    else await showAlert('error', result.message ?? 'Gagal menyimpan pengaturan');
  } finally {
    hideLoading();
  }
}

// ==================== SCANNER QR ====================
async function loadScanAbsensi(): Promise<void> {
  setActiveMenu('Scan Absensi');
  showView('view-scanner');
  el('scanResult').classList.add('hidden');
  await startCamera('environment');
}

async function stopCamera(): Promise<void> {
  if (!html5QrCode) return;
  const scanner = html5QrCode;
  html5QrCode = null;
  try {
    if (scanner.isScanning) await scanner.stop();
    scanner.clear();
  } catch {
    // Kamera sudah berhenti; abaikan.
  }
}

async function startCamera(mode: 'environment' | 'user'): Promise<void> {
  await stopCamera();
  const loading = el('camLoading');
  const resultDiv = el('scanResult');
  loading.classList.remove('hidden');
  resultDiv.classList.add('hidden');

  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    loading.classList.add('hidden');
    resultDiv.classList.remove('hidden');
    resultDiv.innerHTML = '<div class="bg-red-100 text-red-700 p-3 rounded-lg text-sm">Kamera hanya bisa dipakai lewat HTTPS atau localhost.</div>';
    return;
  }

  html5QrCode = new Html5Qrcode('reader');
  try {
    await html5QrCode.start(
      { facingMode: mode },
      { fps: 10, qrbox: { width: 250, height: 250 } },
      (text) => { void onScanSuccess(text); },
      () => { /* frame tanpa QR: abaikan */ },
    );
    loading.classList.add('hidden');
  } catch (error) {
    loading.classList.add('hidden');
    html5QrCode = null;
    const name = error instanceof Error ? error.name : '';
    const message = name === 'NotAllowedError'
      ? 'Izin kamera ditolak. Izinkan akses kamera di browser lalu coba lagi.'
      : name === 'NotFoundError'
        ? 'Kamera tidak ditemukan di perangkat ini.'
        : 'Gagal membuka kamera. Coba kamera lain atau muat ulang halaman.';
    resultDiv.classList.remove('hidden');
    resultDiv.innerHTML = `<div class="bg-red-100 text-red-700 p-3 rounded-lg text-sm">${esc(message)}</div>`;
  }
}

async function onScanSuccess(text: string): Promise<void> {
  if (isScanning || !currentUser) return;
  isScanning = true;
  const resultDiv = el('scanResult');
  resultDiv.classList.remove('hidden');
  resultDiv.innerHTML = '<div class="bg-indigo-100 text-indigo-700 p-3 rounded-lg animate-pulse">Memproses...</div>';

  const nisn = text.trim();
  const result = await api.scanAbsensi(nisn, currentUser.role, currentUser.kelas, currentUser.token);

  if (result.success) {
    const isDatang = result.type === 'datang';
    // Kelas ditulis utuh (dulu bg-${color}-50 tidak pernah ter-generate Tailwind).
    const boxClass = isDatang ? 'bg-green-50 text-green-800' : 'bg-blue-50 text-blue-800';
    resultDiv.innerHTML = `
      <div class="${boxClass} p-4 rounded-lg">
        <div class="font-bold">${esc(result.nama ?? nisn)}</div>
        <div class="text-2xl font-bold">${esc(isDatang ? result.jamDatang ?? '' : result.jamPulang ?? '')}</div>
        <div class="text-sm">${esc(result.message ?? '')}</div>
      </div>`;
    tables.monitoring.loaded = false;
  } else {
    resultDiv.innerHTML = `<div class="bg-red-50 text-red-700 p-4 rounded-lg">${esc(result.message ?? 'Scan gagal')}</div>`;
  }
  setTimeout(() => {
    resultDiv.classList.add('hidden');
    isScanning = false;
  }, 3000);
}

async function stopAndBack(redirect = true): Promise<void> {
  await stopCamera();
  if (redirect && currentUser) await returnToDashboard();
}

async function returnToDashboard(): Promise<void> {
  if (!currentUser) return;
  if (currentUser.role === 'admin') await loadAdminDashboard();
  else if (currentUser.role === 'guru') await loadGuruDashboard();
  else await loadSiswaDashboard();
}

// ==================== KARTU SISWA ====================
async function loadQRCodeSiswa(siswa?: Siswa): Promise<void> {
  if (!currentUser) return;
  await stopCamera();
  if (currentUser.role === 'siswa') setActiveMenu('Kartu Saya');
  showView('view-kartu-siswa');

  const nama = siswa?.nama ?? currentUser.nama ?? '';
  const nisn = String(siswa?.nisn ?? currentUser.nisn ?? '');
  const kelas = siswa?.kelas ?? currentUser.kelas ?? '';
  const backAction = currentUser.role === 'siswa' ? 'loadSiswaDashboard' : 'loadDataSiswa';

  el('kartuSiswaContainer').innerHTML = `
    <div class="flex justify-center py-8">
      <div class="bg-white rounded-2xl shadow-xl max-w-sm w-full overflow-hidden">
        <div class="bg-gradient-to-r from-indigo-600 to-purple-600 p-5 text-center text-white">
          <h2 class="font-bold text-xl">KARTU PELAJAR</h2>
          <p class="text-xs opacity-80">Tarbiyatusshibyan</p>
        </div>
        <div class="p-6 text-center">
          <div id="qrcode" class="flex justify-center mb-4"></div>
          <h3 class="font-bold text-xl">${esc(nama)}</h3>
          <p class="text-indigo-600 font-mono font-bold">${esc(nisn)}</p>
          <span class="inline-block mt-2 px-3 py-1 bg-gray-200 rounded-full text-sm font-semibold">${esc(kelas)}</span>
        </div>
        <div class="p-4 border-t flex gap-3">
          <button data-action="printKartu" class="flex-1 bg-gray-800 text-white py-2 rounded-lg text-sm font-semibold"><i class="fas fa-print mr-1"></i> Cetak</button>
          <button data-action="${backAction}" class="flex-1 border py-2 rounded-lg text-sm font-semibold">Tutup</button>
        </div>
      </div>
    </div>`;

  const qrBox = el('qrcode');
  try {
    const dataUrl = await QRCode.toDataURL(nisn, { width: 320, margin: 1, errorCorrectionLevel: 'H' });
    qrBox.innerHTML = `<img src="${dataUrl}" alt="QR Code ${esc(nisn)}" width="160" height="160">`;
  } catch {
    qrBox.innerHTML = '<p class="text-sm text-red-600">Gagal membuat QR Code.</p>';
  }
}

// ==================== TABLE HELPER ====================
const SEARCH_FIELDS: Record<TableName, string[]> = {
  siswa: ['nama', 'nisn', 'kelas'],
  guru: ['username', 'kelas'],
  libur: ['tanggal', 'keterangan'],
  rekap: ['nama', 'nisn', 'kelas', 'status', 'tanggal'],
  monitoring: ['nama', 'nisn', 'kelas', 'status'],
};

function processTableData(name: TableName): void {
  const state = tables[name] as unknown as TableState<Record<string, unknown>>;
  let result = [...state.fullData];

  if ((name === 'siswa' || name === 'guru') && state.classFilter) {
    result = result.filter((i) => i.kelas === state.classFilter);
  }
  if (name === 'monitoring' && state.statusFilter) {
    result = result.filter((i) => i.status === state.statusFilter);
  }
  if (state.search) {
    const fields = SEARCH_FIELDS[name];
    result = result.filter((i) =>
      fields.some((f) => String(i[f] ?? '').toLowerCase().includes(state.search)));
  }
  state.filtered = result;

  const total = result.length;
  const totalPages = Math.max(1, Math.ceil(total / state.limit));
  if (state.page > totalPages) state.page = totalPages;
  const start = (state.page - 1) * state.limit;
  const paged = result.slice(start, start + state.limit);

  if (name === 'siswa') renderSiswaRows(paged as unknown as Siswa[], start);
  else if (name === 'guru') renderGuruRows(paged as unknown as Guru[], start);
  else if (name === 'libur') renderLiburRows(paged as unknown as HariLibur[], start);
  else if (name === 'rekap') renderRekapRows(paged as unknown as AbsensiRow[], start);
  else renderMonitoringRows(paged as unknown as AbsensiRow[], start);

  const info = document.getElementById(`info-${name}`);
  const prev = document.getElementById(`btn-prev-${name}`) as HTMLButtonElement | null;
  const next = document.getElementById(`btn-next-${name}`) as HTMLButtonElement | null;
  if (info) {
    info.textContent = total
      ? `Menampilkan ${start + 1}-${Math.min(start + state.limit, total)} dari ${total}`
      : 'Tidak ada data';
  }
  if (prev) prev.disabled = state.page <= 1;
  if (next) next.disabled = state.page >= totalPages;
}

function tableSearch(name: TableName, query: string): void {
  tables[name].search = query.toLowerCase();
  tables[name].page = 1;
  processTableData(name);
}
function tableClassFilter(name: TableName, value: string): void {
  tables[name].classFilter = value;
  tables[name].page = 1;
  processTableData(name);
}
function tableStatusFilter(name: TableName, value: string): void {
  tables[name].statusFilter = value;
  tables[name].page = 1;
  processTableData(name);
}
function tableLimit(name: TableName, value: string): void {
  tables[name].limit = value === 'all' ? Infinity : Number.parseInt(value, 10) || 10;
  tables[name].page = 1;
  processTableData(name);
}
function changePage(name: TableName, delta: number): void {
  const state = tables[name];
  const maxPage = Math.max(1, Math.ceil(state.filtered.length / state.limit));
  const next = state.page + delta;
  if (next >= 1 && next <= maxPage) {
    state.page = next;
    processTableData(name);
  }
}

async function refreshData(type: string): Promise<void> {
  if (type === 'siswa') { tables.siswa.loaded = false; await loadDataSiswa(true); }
  else if (type === 'guru') { tables.guru.loaded = false; await loadDataGuru(true); }
  else if (type === 'monitoring') { tables.monitoring.loaded = false; await loadMonitoringAbsensi(true); }
  else await returnToDashboard();
}

// ==================== EVENT DISPATCHER ====================
// Semua handler inline lama (onclick=...) diganti data-call / data-action,
// jadi tidak ada lagi JavaScript yang disuntikkan lewat atribut HTML.
type Handler = (target: HTMLElement, event: Event) => void | Promise<void>;

const ACTIONS: Record<string, Handler> = {
  loadAdminDashboard: () => loadAdminDashboard(),
  loadGuruDashboard: () => loadGuruDashboard(),
  loadSiswaDashboard: () => loadSiswaDashboard(),
  loadDataSiswa: () => loadDataSiswa(),
  loadDataGuru: () => loadDataGuru(),
  loadRekapAbsensi: () => loadRekapAbsensi(),
  loadKelolaAbsen: () => loadKelolaAbsen(),
  loadMonitoringAbsensi: () => loadMonitoringAbsensi(),
  loadScanAbsensi: () => loadScanAbsensi(),
  loadQRCodeSiswa: () => loadQRCodeSiswa(),
  showAddSiswaModal: () => showModal(siswaModal(null)),
  showAddGuruModal: () => showModal(guruModal(null)),
  closeModal: () => closeModal(),
  printKartu: () => window.print(),
  logout: () => logout(),
  toggleSidebar: () => toggleSidebar(),
  applyFilter: () => applyFilter(),
  exportToExcel: () => exportToExcel(),
  exportMonitoringExcel: () => exportMonitoringExcel(),
  viewSiswa: (t) => { const s = findSiswa(t.dataset.nisn ?? ''); if (s) viewSiswa(s); },
  editSiswa: (t) => { const s = findSiswa(t.dataset.nisn ?? ''); if (s) showModal(siswaModal(s)); },
  kartuSiswa: (t) => { const s = findSiswa(t.dataset.nisn ?? ''); if (s) return loadQRCodeSiswa(s); },
  deleteSiswa: (t) => { const s = findSiswa(t.dataset.nisn ?? ''); if (s) return deleteSiswaConfirm(s); },
  editGuru: (t) => {
    const g = tables.guru.fullData.find((x) => x.username === t.dataset.username);
    if (g) showModal(guruModal(g));
  },
  deleteGuru: (t) => deleteGuruConfirm(t.dataset.username ?? ''),
  deleteLibur: (t) => deleteLiburConfirm(t.dataset.tanggal ?? ''),
};

/** Terjemahkan data-call warisan markup lama, mis. "changePage('siswa', -1)". */
function dispatchLegacyCall(call: string, target: HTMLElement, event: Event): void {
  const m = /^(\w+)\((.*)\)$/.exec(call.trim());
  if (!m) return;
  const [, fn, rawArgs] = m as unknown as [string, string, string];
  const args = rawArgs.split(',').map((a) => a.trim()).filter(Boolean);
  const str = (i: number) => (args[i] ?? '').replace(/^'|'$/g, '');
  const value = (target as HTMLInputElement | HTMLSelectElement).value ?? '';

  switch (fn) {
    case 'switchLoginTab': switchLoginTab(str(0) as 'siswa' | 'admin'); break;
    case 'handleLogin': void handleLogin(event); break;
    case 'handleAddLibur': void handleAddLibur(event); break;
    case 'saveGlobalConfig': void saveGlobalConfig(event); break;
    case 'toggleSidebar': toggleSidebar(); break;
    case 'logout': void logout(); break;
    case 'refreshData': void refreshData(str(0)); break;
    case 'changePage': changePage(str(0) as TableName, Number.parseInt(args[1] ?? '0', 10)); break;
    case 'handleTableSearch': tableSearch(str(0) as TableName, value); break;
    case 'handleTableClassFilter': tableClassFilter(str(0) as TableName, value); break;
    case 'handleTableStatusFilter': tableStatusFilter(str(0) as TableName, value); break;
    case 'handleTableLimit': tableLimit(str(0) as TableName, value); break;
    case 'startCamera': void startCamera(str(0) as 'environment' | 'user'); break;
    case 'stopAndBack': void stopAndBack(args[0] !== 'false'); break;
    default: {
      const action = ACTIONS[fn];
      if (action) void action(target, event);
    }
  }
}

function bindEvents(): void {
  for (const eventName of ['click', 'submit', 'input', 'change'] as const) {
    document.addEventListener(eventName, (event) => {
      const target = event.target as HTMLElement;

      const statusSelect = target.closest<HTMLSelectElement>('[data-status-nisn]');
      if (eventName === 'change' && statusSelect) {
        void changeStatus(statusSelect.dataset.statusNisn ?? '', statusSelect);
        return;
      }

      const form = target.closest<HTMLFormElement>('form[data-form]');
      if (eventName === 'submit' && form) {
        event.preventDefault();
        if (form.dataset.form === 'siswa') void saveSiswa(form);
        else if (form.dataset.form === 'guru') void saveGuru(form);
        return;
      }

      if (eventName === 'click' && target.hasAttribute('data-modal-backdrop')) {
        closeModal();
        return;
      }

      const actionEl = target.closest<HTMLElement>('[data-action]');
      if (eventName === 'click' && actionEl?.dataset.action) {
        const action = ACTIONS[actionEl.dataset.action];
        if (action) { void action(actionEl, event); return; }
      }

      const callEl = target.closest<HTMLElement>('[data-call]');
      if (callEl?.dataset.call && callEl.dataset.event === eventName) {
        dispatchLegacyCall(callEl.dataset.call, callEl, event);
      }
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
  });
}

// ==================== START ====================
el('currentDateDisplay').textContent = todayLong();
bindEvents();
checkSession();
