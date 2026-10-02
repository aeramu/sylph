// Update metadata, not the user's selection: AgentSession.setModel() would
// append a model-change entry and reset effort. Never alter an in-flight turn.
export function syncSessionModelMetadata(session: any): boolean {
  if (session.isStreaming || session.isCompacting) return false;
  const model = session.model;
  if (!model) return false;
  const latest = session.modelRuntime?.getModel(model.provider, model.id);
  if (!latest || JSON.stringify(latest) === JSON.stringify(model)) return false;
  // Replace the reference: catalog objects may be shared by other sessions
  // that are still streaming. Routed physical models already resolve live.
  session.agent.state.model = latest;
  return true;
}
