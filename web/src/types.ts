export type Role = 'USER' | 'SUPPORT' | 'ADMIN';
export type ArchPattern = 'CLEAN_ARCHITECTURE' | 'HEXAGONAL' | 'LAYERED';
export type ModelStatus = 'NOT_STARTED' | 'DRAFT' | 'READY';
export type ScaffoldingStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'GENERATED' | 'FAILED';
export type ReverseStatus = 'NONE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
export type ElementKind = 'USE_CASE' | 'WINDOW' | 'TRANSITION' | 'ENTITY';
export type ElementStatus = 'MATCHED' | 'DISCREPANCY' | 'NOT_IMPLEMENTED';
export type LinkStatus = 'SUGGESTED' | 'CONFIRMED' | 'NOT_FOUND';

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

export interface ProjectCard {
  id: number;
  name: string;
  description: string | null;
  archPattern: ArchPattern;
  backendStack: string;
  frontendStack: string;
  modelStatus: ModelStatus;
  scaffoldingStatus: ScaffoldingStatus;
  verificationRate: number | null;
  reverseEngineeringStatus: ReverseStatus;
  llmModelName: string | null;
  llmProviderName: string | null;
  ownerName: string | null;
  useCasesCount: number;
  windowsCount: number;
  entitiesCount: number;
  filesCount: number;
  createdAt: string;
  updatedAt: string;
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

export interface StaleInfo {
  reason: string;
  since: string;
}

/** Артефакты, построенные по модели ТЗ, которая с тех пор изменилась. */
export interface ProjectStale {
  scaffold: StaleInfo | null;
  verification: StaleInfo | null;
  exportDiagram: StaleInfo | null;
}

export interface ProjectDetail extends ProjectCard {
  llmModelId: number | null;
  modelCheck: ModelCheckResult | null;
  modelCheckedAt: string | null;
  usecasePuml: string | null;
  stale: ProjectStale;
  counts: { useCases: number; windows: number; entities: number; transitions: number };
}

export interface UseCase {
  id: number;
  projectId: number;
  code: string;
  title: string;
  actor: string;
  preconditions: string;
  mainScenario: string;
  postcondition: string;
  altScenarios: AltScenario[];
  inputFields: string[];
  outputFields: string[];
  status: 'DRAFT' | 'FILLED';
  selectedForScaffolding: boolean;
  updatedAt: string;
}

export interface UiWindow {
  id: number;
  projectId: number;
  name: string;
  imagePath: string | null;
  imageUrl: string | null;
  useCaseIds: number[];
  mapX: number | null;
  mapY: number | null;
}

export interface Transition {
  id: number;
  fromWindowId: number;
  toWindowId: number;
  fromWindowName: string;
  toWindowName: string;
  action: string;
  condition: string;
  useCaseId: number | null;
}

export interface DataEntity {
  id: number;
  projectId: number;
  name: string;
  description: string;
  fields: EntityField[];
}

export interface FieldOption {
  value: string;
  entity: string;
  field: string;
  type: string;
  required: boolean;
}

export interface ProjectOptions {
  archPatterns: { value: ArchPattern; label: string }[];
  backendStacks: string[];
  frontendStacks: string[];
  llmModels: { id: number; providerName: string; modelName: string; status: 'AVAILABLE' | 'ISSUES' }[];
}

export interface LlmModel {
  id: number;
  providerName: string;
  modelName: string;
  modelCode: string;
  apiBaseUrl: string;
  apiKeyMasked: string | null;
  hasKey: boolean;
  fallbackUrl: string | null;
  temperature: number;
  maxContextTokens: number;
  promptTemplateVersion: string;
  status: 'AVAILABLE' | 'ISSUES';
  isFallback: boolean;
  lastHealthCheckAt: string | null;
  fixesAppliedCount?: number;
}

export interface MonitoringModel {
  id: number;
  providerName: string;
  modelName: string;
  status: 'AVAILABLE' | 'ISSUES';
  promptTemplateVersion: string;
  fallbackUrl: string | null;
  lastHealthCheckAt: string | null;
  isFallback: boolean;
  fixesCount: number;
}

export interface ModelFix {
  id: number;
  modelId: number;
  fixType: 'UPDATE_PROMPT_TEMPLATE' | 'SWITCH_FALLBACK' | 'RESTART_SERVICE';
  details: string;
  status: 'APPLIED' | 'FAILED' | 'REVERTED';
  appliedAt: string;
  appliedBy: string;
}

export interface ProjectFile {
  id: number;
  path: string;
  name: string;
  language: string;
  size: number;
  isModified: boolean;
  updatedAt: string;
  content?: string;
}

export interface VerificationJob {
  id: number;
  projectId: number;
  gitRepoUrl: string;
  gitBranch: string;
  checks: {
    useCases: boolean;
    windowsRoutes: boolean;
    dtoValidation: boolean;
    hiddenEndpoints: boolean;
    edgeExceptions: boolean;
  };
  checkedFilesCount: number;
  complianceIndex: number | null;
  totals: { total: number; matched: number; discrepant: number; missing: number };
  classesPuml: string | null;
  status: string;
  reportFilePath: string | null;
  verifiedAt: string;
}

export interface ReportItem {
  id: number;
  elementKind: ElementKind;
  elementId: number | null;
  elementTitle: string;
  status: ElementStatus;
  compliancePercentage: number;
  codeReference: string | null;
  modelRequirement: string | null;
  discrepancyDetails: string | null;
  patchCode: string | null;
  patchStatus: string;
}

export interface CodeLink {
  elementKind: ElementKind;
  elementId: number;
  elementTitle: string;
  requirement: string;
  codeRef: string | null;
  status: LinkStatus;
  confirmed: boolean;
  /** кто предложил связь: эвристика, ИИ или оба */
  source: 'HEURISTIC' | 'AI' | 'BOTH';
  aiConfidence: number | null;
  aiReason: string | null;
}

export interface Suggestion {
  elementKind: ElementKind;
  elementId: number;
  elementTitle: string;
  requirement: string;
  codeRef: string | null;
  score: number;
  status: LinkStatus;
  candidates: { codeRef: string; score: number }[];
  source?: 'ai' | 'heuristic' | 'both';
  aiConfidence?: number | null;
  aiReason?: string | null;
}

export interface AiLinkStats {
  used: boolean;
  model: string | null;
  elements: number;
  symbols: number;
  answered: number;
  accepted: number;
  overrodeHeuristic: number;
  rejectedUnknownSymbol: number;
  rejectedKindMismatch: number;
  error: string | null;
}

export interface SemanticStats {
  used: boolean;
  requirements: number;
  implemented: number;
  missing: number;
  quotesRejected: number;
  errors: string[];
}

export interface UndocumentedEndpoint {
  method: string;
  path: string;
  file: string;
  handler?: string;
}

export const STATUS_LABEL: Record<ElementStatus, string> = {
  MATCHED: 'Соответствует',
  DISCREPANCY: 'Расхождение',
  NOT_IMPLEMENTED: 'Не реализовано',
};

export const KIND_LABEL: Record<ElementKind, string> = {
  USE_CASE: 'Прецедент',
  WINDOW: 'Окно',
  TRANSITION: 'Переход',
  ENTITY: 'Сущность',
};

export const MODEL_STATUS_LABEL: Record<ModelStatus, string> = {
  NOT_STARTED: 'Модель не начата',
  DRAFT: 'Черновик',
  READY: 'Готова к экспорту',
};

export const ARCH_LABEL: Record<ArchPattern, string> = {
  CLEAN_ARCHITECTURE: 'Clean Architecture',
  HEXAGONAL: 'Гексагональная',
  LAYERED: 'Слоистая',
};
