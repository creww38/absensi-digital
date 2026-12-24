export type Role = 'admin' | 'guru' | 'siswa';
export type StatusAbsensi = 'Hadir' | 'Sakit' | 'Izin' | 'Alpa' | 'Belum Absen';

export interface ApiResult<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  [key: string]: unknown;
}

export interface Session {
  success: true;
  token: string;
  role: Role;
  nama?: string;
  username?: string;
  nisn?: string;
  kelas?: string;
}

export interface Siswa {
  nama: string;
  nisn: string;
  kelas: string;
  jenisKelamin?: string;
  tanggalLahir?: string;
  agama?: string;
  namaAyah?: string;
  namaIbu?: string;
  noHp?: string;
  alamat?: string;
}

export interface Guru {
  username: string;
  kelas?: string;
  // Password tidak pernah ditampilkan; API lama kadang mengirimnya, kita abaikan.
  password?: string;
}

export interface AbsensiRow {
  nisn: string;
  nama: string;
  kelas: string;
  tanggal?: string;
  jamDatang?: string;
  jamPulang?: string;
  keterangan?: string;
  status?: StatusAbsensi;
}

export interface HariLibur {
  tanggal: string;
  keterangan: string;
}

export interface AppConfig {
  jam_masuk_mulai: string;
  jam_masuk_akhir: string;
  jam_pulang_mulai: string;
  jam_pulang_akhir: string;
}

export interface ScanResult extends ApiResult {
  type?: 'datang' | 'pulang';
  nama?: string;
  jamDatang?: string;
  jamPulang?: string;
}

export type TableName = 'siswa' | 'guru' | 'libur' | 'rekap' | 'monitoring';

export interface TableState<T> {
  fullData: T[];
  filtered: T[];
  limit: number; // Infinity = semua
  page: number;
  search: string;
  classFilter: string;
  statusFilter: string;
  loaded: boolean;
}
