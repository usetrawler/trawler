export const afterSetup = (projectId: string, planId?: string | null) => (planId ? `/projects/${projectId}?plan=${planId}` : `/runs/new?project=${projectId}`);
