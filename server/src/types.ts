export type Role = 'USER' | 'SUPPORT' | 'ADMIN';

export interface CurrentUser {
  id: number;
  fullName: string;
  email: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: CurrentUser;
    }
  }
}

export type ArchPattern = 'CLEAN_ARCHITECTURE' | 'HEXAGONAL' | 'LAYERED';
export type ModelStatus = 'NOT_STARTED' | 'DRAFT' | 'READY';
export type ScaffoldingStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'GENERATED' | 'FAILED';
export type ReverseStatus = 'NONE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
export type UseCaseStatus = 'DRAFT' | 'FILLED';
export type ElementKind = 'USE_CASE' | 'WINDOW' | 'TRANSITION' | 'ENTITY';
export type ElementStatus = 'MATCHED' | 'DISCREPANCY' | 'NOT_IMPLEMENTED';
export type LinkStatus = 'SUGGESTED' | 'CONFIRMED' | 'NOT_FOUND';
export type PatchStatus = 'NONE' | 'GENERATED' | 'APPLIED' | 'REJECTED';
export type JobStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
export type LlmStatus = 'AVAILABLE' | 'ISSUES';
export type FixType = 'UPDATE_PROMPT_TEMPLATE' | 'SWITCH_FALLBACK' | 'RESTART_SERVICE';

export interface AltScenario {
  condition: string;
  text: string;
}

export interface EntityField {
  name: string;
  type: string;
  required: boolean;
  constraints: string;
}

export interface ModelCheckItem {
  key: string;
  title: string;
  status: 'PASS' | 'WARN' | 'CRITICAL';
  message: string;
  detail?: string;
}

export interface ModelCheckResult {
  criticalCount: number;
  warningCount: number;
  passedCount: number;
  items: ModelCheckItem[];
  checkedAt: string;
}
