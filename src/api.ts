import type {
  AbsensiRow,
  ApiResult,
  AppConfig,
  Guru,
  HariLibur,
  ScanResult,
  Session,
  Siswa,
  StatusAbsensi,
} from './types';

const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ??
  'https://api-beta-eight-47.vercel.app/api';

const TIMEOUT_MS = 20_000;

async function apiCall<T>(
  endpoint: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
  body?: unknown,
  token?: string,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as ApiResult<T> | null;
    if (!response.ok) {
      return {
        success: false,
        message: payload?.message ?? `Server menjawab HTTP ${response.status}. Coba lagi ya.`,
      };
    }
    return payload ?? { success: false, message: 'Respons server kosong.' };
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    return {
      success: false,
      message: aborted
        ? 'Koneksi ke server terlalu lama (timeout). Periksa internet lalu coba lagi.'
        : 'Tidak bisa terhubung ke server. Periksa koneksi internet kamu.',
    };
  } finally {
    clearTimeout(timer);
  }
}

const q = (params: Record<string, string | undefined>): string => {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== ''),
  ) as Record<string, string>;
  const s = new URLSearchParams(clean).toString();
  return s ? `?${s}` : '';
};

export const api = {
  login: (payload: { username?: string; password?: string; nisn?: string }) =>
    apiCall<Session>('/auth/login', 'POST', payload) as Promise<ApiResult<Session> & Partial<Session>>,

  getSiswa: (token: string) => apiCall<Siswa[]>('/siswa', 'GET', undefined, token),
  addSiswa: (token: string, data: Siswa) => apiCall('/siswa', 'POST', data, token),
  updateSiswa: (token: string, nisn: string, data: Siswa) =>
    apiCall(`/siswa/${encodeURIComponent(nisn)}`, 'PUT', data, token),
  deleteSiswa: (token: string, nisn: string) =>
    apiCall(`/siswa/${encodeURIComponent(nisn)}`, 'DELETE', undefined, token),

  getGuru: (token: string) => apiCall<Guru[]>('/guru', 'GET', undefined, token),
  addGuru: (token: string, username: string, password: string, kelas: string) =>
    apiCall('/guru', 'POST', { username, password, kelas }, token),
  updateGuru: (token: string, oldUsername: string, newUsername: string, password: string, kelas: string) =>
    apiCall(`/guru/${encodeURIComponent(oldUsername)}`, 'PUT', { newUsername, password, kelas }, token),
  deleteGuru: (token: string, username: string) =>
    apiCall(`/guru/${encodeURIComponent(username)}`, 'DELETE', undefined, token),

  scanAbsensi: (nisn: string, scannerRole: string, scannerKelas: string | undefined, token: string) =>
    apiCall('/absensi/scan', 'POST', { nisn, scannerRole, scannerKelas }, token) as Promise<ScanResult>,
  getMonitoring: (kelas: string | undefined, token: string) =>
    apiCall<AbsensiRow[]>(`/absensi/monitoring${q({ kelas })}`, 'GET', undefined, token),
  getAbsensiList: (filters: { tanggalMulai: string; tanggalAkhir: string; kelas?: string }, token: string) =>
    apiCall<AbsensiRow[]>(`/absensi${q(filters)}`, 'GET', undefined, token),
  getAbsensiToday: (nisn: string, token: string) =>
    apiCall<AbsensiRow | null>(`/absensi/today/${encodeURIComponent(nisn)}`, 'GET', undefined, token),
  updateStatus: (token: string, nisn: string, nama: string, kelas: string, newStatus: StatusAbsensi) =>
    apiCall('/absensi/status', 'PUT', { nisn, nama, kelas, newStatus }, token),

  getHolidays: (token: string) => apiCall<HariLibur[]>('/config/holidays', 'GET', undefined, token),
  addHoliday: (tanggal: string, keterangan: string, token: string) =>
    apiCall('/config/holidays', 'POST', { tanggal, keterangan }, token),
  deleteHoliday: (tanggal: string, token: string) =>
    apiCall(`/config/holidays/${encodeURIComponent(tanggal)}`, 'DELETE', undefined, token),
  getConfig: (token: string) => apiCall<AppConfig>('/config', 'GET', undefined, token),
  saveConfig: (config: AppConfig, token: string) => apiCall('/config', 'POST', config, token),

  exportExcel: (type: string, filters: Record<string, string | undefined>, token: string) =>
    apiCall(`/export/${type}${q(filters)}`, 'GET', undefined, token),
};
