import { api } from '../api';
import { openAgent } from '../nav';

// Opens the conversation with the Maestro of a project, which is created if there is none.
export async function startLead(wsId: string) {
  const { id } = await api<{ id: string }>('POST', `/workspaces/${wsId}/maestro`);
  openAgent(wsId, id);
  return id;
}
