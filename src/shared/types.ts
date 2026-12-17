// Types shared by the API (Worker) and the web app.

export type Role = 'admin' | 'editor' | 'viewer';
export type WpType = 'OPEX' | 'CAPEX';
export type TypeFilter = 'ALL' | WpType;

export interface Me {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  departmentId: number | null;
  mustChangePassword: boolean;
}

export interface Department {
  id: number;
  name: string;
  color: string;
}

export interface GlAccount {
  code: string;
  name: string;
  active: boolean;
  /** work programs on this GL keep a project worklist */
  hasProjects: boolean;
}

export type ProjectStatus = 'ON_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export const PROJECT_STATUS: Record<ProjectStatus, string> = { ON_PROGRESS: 'On progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

export interface Project {
  id: number;
  workProgramId: number;
  name: string;
  status: ProjectStatus;
  budget: number;
  cost: number;
  /** 1-12: month of the program's budget year the cost is added to */
  costMonth: number;
  remarks: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface ProjectInput {
  name: string;
  status: ProjectStatus;
  budget: number;
  cost: number;
  costMonth: number;
  remarks: string;
}

/** Result of a project change: the program's months after the realization was adjusted. */
export interface ProjectChange {
  project: Project | null;
  months: (number | null)[];
}

export interface ProjectsByGl {
  year: number;
  glAccounts: GlAccount[];
  programs: { id: number; name: string; departmentId: number; glCode: string; rkap: number; realization: number }[];
  projects: Project[];
}

export interface Meta {
  field: { id: number; name: string };
  departments: Department[];
  years: number[];
  defaultYear: number;
  glAccounts: GlAccount[];
}

export interface WorkProgram {
  id: number;
  departmentId: number;
  year: number;
  type: WpType;
  name: string;
  /** OPEX: GL account */
  glCode: string | null;
  /** CAPEX: WBS number */
  wbsCode: string | null;
  rkap: number;
  wpb: number;
  prognosis: number;
  /** Jan … Dec; null = not entered yet */
  months: (number | null)[];
  realization: number;
  remarks: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface WorkProgramInput {
  departmentId: number;
  year: number;
  type: WpType;
  name: string;
  glCode: string | null;
  wbsCode: string | null;
  rkap: number;
  wpb: number;
  prognosis: number;
  months: (number | null)[];
  remarks: string;
}

export interface Totals {
  rkap: number;
  wpb: number;
  prognosis: number;
  realization: number;
  count: number;
}

export interface DashboardData {
  year: number;
  type: TypeFilter;
  totals: Totals & { opexRealization: number; capexRealization: number };
  departments: (Department & Totals)[];
  months: (number | null)[];
  /** 1-12: last month with any realization entered, 0 if none */
  lastMonth: number;
}

export interface DepartmentSummary {
  department: Department;
  year: number;
  type: TypeFilter;
  totals: Totals;
  fieldRkap: number;
  lastMonth: number;
  programs: WorkProgram[];
  yearly: { year: number; rkap: number; realization: number; lastMonth: number }[];
}

/** One data row read from an uploaded spreadsheet. Missing / null values mean "leave unchanged". */
export interface UploadRow {
  row: number;
  name: string;
  type?: string | null;
  glCode?: string | null;
  wbsCode?: string | null;
  /** A combined "GL / WBS" column: becomes the WBS for CAPEX programs and the GL account for OPEX. */
  code?: string | null;
  rkap?: number | null;
  wpb?: number | null;
  prognosis?: number | null;
  months?: (number | null)[];
  remarks?: string | null;
}

export interface UploadRequest {
  year: number;
  departmentId: number;
  addNew: boolean;
  rows: UploadRow[];
}

export interface UploadChange {
  field: string;
  label: string;
  from: string | number | null;
  to: string | number | null;
}

export interface UploadPlan {
  matched: { row: number; id: number; name: string; changes: UploadChange[]; warnings: string[] }[];
  unchanged: { row: number; name: string }[];
  created: { row: number; name: string; warnings: string[] }[];
  unmatched: { row: number; name: string }[];
  errors: { row: number; name: string; message: string }[];
}

export interface UserRow {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  departmentId: number | null;
  active: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  createdAt: string;
}

export interface AuditRow {
  id: number;
  at: string;
  user: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: Record<string, unknown>;
}

export interface CapexSchedule {
  start: string;
  finish: string;
  /** total project budget for the cost line; null = RKAP of the linked rows */
  budget: number | null;
  plan: Record<string, number>;
  actual: Record<string, number>;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface ScheduleData {
  schedule: CapexSchedule | null;
  /** realization per month ("2026-07") of this program and its other-year rows with the same WBS */
  cost: Record<string, number>;
  /** sum of RKAP of the linked rows */
  budgetDefault: number;
  linkedYears: number[];
}

/** The code shown for a program: WBS for CAPEX, GL account for OPEX. */
export const codeOf = (p: { type: WpType; glCode: string | null; wbsCode: string | null }) => (p.type === 'CAPEX' ? p.wbsCode : p.glCode);

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
