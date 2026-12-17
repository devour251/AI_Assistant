export type RiskLevel = 'read' | 'write' | 'sensitive' | 'irreversible';

export interface PolicyDecision {
  allowed: boolean;
  requiresPermission: boolean;
  reason: string;
  permissionPrompt?: string;
}

export interface AuditLogEntry {
  id: string;
  taskId: string;
  stepId: string;
  toolName: string;
  riskLevel: RiskLevel;
  decision: 'allowed' | 'approved' | 'denied' | 'blocked';
  summary: string;
  createdAt: string;
}
