import { createEffect, createMemo, createSignal, Show, onMount, onCleanup, untrack } from 'solid-js';
import type { ContextInfo } from '../../types';
import type { ContextUsageItem } from '../../../shared/contextUsage';
import { getSessionContextDetails } from '../chat/api';

interface UsageSection {
  id: string;
  label: string;
  tokens: number;
  percent: number;
  color: string;
  free?: boolean;
  estimated?: boolean;
  count?: number;
  items?: ContextUsageItem[];
}

// Compact "108.7k" / "1.0M" formatting used throughout the popover.
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return `${n}`;
}

function fmtPercent(p: number): string {
  return p >= 10 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`;
}

// Rounded ring button showing context-window fill, with a popover breaking
// down what the context is spent on. Sits to the left of the send/stop button.
export default function ContextIndicator(props: { context: ContextInfo | null; sessionId?: string }) {
  const [open, setOpen] = createSignal(false);
  const [detail, setDetail] = createSignal<{ id: string; base: ContextInfo; value: ContextInfo }>();
  const [loading, setLoading] = createSignal(false);
  const [loadError, setLoadError] = createSignal(false);
  const [retry, setRetry] = createSignal(0);
  const context = createMemo(() => {
    const cached = detail();
    return cached && cached.id === props.sessionId && cached.base === props.context ? cached.value : props.context;
  });
  createEffect(() => {
    const opened = open();
    const id = props.sessionId;
    const base = props.context;
    retry();
    setLoading(false);
    setLoadError(false);
    if (!opened || !id || !base || base.breakdown) return;
    const cached = untrack(detail);
    if (cached?.id === id && cached.base === base) return;
    const controller = new AbortController();
    let cancelled = false;
    onCleanup(() => { cancelled = true; controller.abort(); });
    setLoading(true);
    void getSessionContextDetails(id, controller.signal).then(response => {
      if (cancelled) return;
      if (response.context) setDetail({ id, base, value: response.context });
    }).catch(() => { if (!cancelled) setLoadError(true); }).finally(() => {
      if (!cancelled) setLoading(false);
    });
  });
  // The section breakdown is an accordion collapsed by default; its trigger is
  // the header + progress bar.
  const [breakdownOpen, setBreakdownOpen] = createSignal(false);
  const [detailsOpen, setDetailsOpen] = createSignal(false);
  const [expandedSections, setExpandedSections] = createSignal(new Set<string>());
  const [largestOpen, setLargestOpen] = createSignal(false);
  const toggleSection = (id: string) => setExpandedSections((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  let rootRef: HTMLDivElement | undefined;

  const handleDocMouseDown = (e: MouseEvent) => {
    if (open() && rootRef && !rootRef.contains(e.target as Node)) setOpen(false);
  };
  onMount(() => document.addEventListener('mousedown', handleDocMouseDown));
  onCleanup(() => document.removeEventListener('mousedown', handleDocMouseDown));

  const percent = () => context()?.percent ?? null;
  const tokens = () => context()?.tokens ?? null;

  const ringColor = () => {
    const p = percent();
    if (p === null) return 'var(--text-secondary)';
    if (p >= 90) return '#ef4444';
    if (p >= 75) return '#f59e0b';
    return 'var(--accent)';
  };

  const sections = (): UsageSection[] | null => {
    const ctx = context();
    if (!ctx) return null;
    const pct = (n: number) => (ctx.contextWindow > 0 ? (n / ctx.contextWindow) * 100 : 0);
    const colors: Record<string, string> = {
      instructions: '#818cf8', definitions: '#a5b4fc', user: '#38bdf8',
      assistant: 'var(--accent)', calls: '#fb923c', results: '#fbbf24', summaries: '#34d399', other: '#94a3b8',
    };
    const result: UsageSection[] = ctx.breakdown
      ? ctx.breakdown.sections.map((section) => ({ ...section, percent: pct(section.tokens), color: colors[section.id] ?? '#94a3b8', estimated: true }))
      : ctx.tokens === null ? [] : [
        { id: 'messages', label: 'Messages / other', tokens: Math.max(0, ctx.tokens - ctx.systemPromptTokens - ctx.toolTokens), percent: pct(Math.max(0, ctx.tokens - ctx.systemPromptTokens - ctx.toolTokens)), color: 'var(--accent)', estimated: true },
        { id: 'instructions', label: 'System prompt', tokens: ctx.systemPromptTokens, percent: pct(ctx.systemPromptTokens), color: '#818cf8', estimated: true },
        { id: 'definitions', label: 'Tool definitions', tokens: ctx.toolTokens, percent: pct(ctx.toolTokens), color: '#a5b4fc', estimated: true },
      ];
    if (ctx.tokens !== null) {
      const free = Math.max(0, ctx.contextWindow - ctx.tokens);
      result.push({ id: 'free', label: 'Free space', tokens: free, percent: pct(free), color: 'rgba(255, 255, 255, 0.14)', free: true });
    }
    return result.length ? result : null;
  };

  // 22px ring: r=9 → circumference ≈ 56.55
  const RADIUS = 9;
  const CIRC = 2 * Math.PI * RADIUS;

  return (
    <Show when={context()}>
      <div class="context-indicator" ref={rootRef}>
        <button
          class="context-ring-btn"
          onClick={() => setOpen((v) => !v)}
          title={
            percent() !== null
              ? `Context window: ${fmtTokens(tokens()!)} / ${fmtTokens(context()!.contextWindow)} (${fmtPercent(percent()!)})`
              : 'Context window usage unknown'
          }
          aria-label="Context window usage"
          aria-expanded={open()}
        >
          <svg width="22" height="22" viewBox="0 0 22 22">
            <circle cx="11" cy="11" r={RADIUS} fill="none" stroke="rgba(255, 255, 255, 0.14)" stroke-width="2.5" />
            <circle
              cx="11" cy="11" r={RADIUS}
              fill="none"
              stroke={ringColor()}
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-dasharray={`${(Math.min(100, Math.max(percent() ?? 0, percent() !== null ? 1.5 : 0)) / 100) * CIRC} ${CIRC}`}
              transform="rotate(-90 11 11)"
            />
          </svg>
        </button>

        <Show when={open()}>
          <div class="context-popover" aria-busy={loading() ? 'true' : 'false'}>
            <Show when={loading()}><div class="context-estimate-note" role="status">Loading context details…</div></Show>
            <Show when={loadError()}><div class="context-estimate-note" role="alert">Could not load context details. <button onClick={() => setRetry(value => value + 1)}>Retry</button></div></Show>
            <button
              class="context-accordion-trigger"
              onClick={() => sections() && setBreakdownOpen((v) => !v)}
              disabled={!sections()}
              aria-expanded={breakdownOpen()}
              aria-label="Context usage breakdown"
            >
              <div class="context-popover-header">
                <span class="context-popover-title">Context window</span>
                <span class="context-popover-usage">
                  {tokens() !== null
                    ? `${fmtTokens(tokens()!)} / ${fmtTokens(context()!.contextWindow)} (${fmtPercent(percent()!)})`
                    : `— / ${fmtTokens(context()!.contextWindow)}`}
                </span>
              </div>

              <div class="context-bar-row">
                <div class="context-bar">
                  <div class="context-bar-segment" style={`width: ${Math.min(100, Math.max(0, percent() ?? 0))}%; background: ${ringColor()}`} />
                </div>
                <Show when={sections()}>
                  <svg
                    class="context-accordion-chevron"
                    width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
                    style={`transform: rotate(${breakdownOpen() ? 90 : 0}deg); transition: transform 0.15s;`}
                  >
                    <polyline points="9 18 15 12 9 6"></polyline>
                  </svg>
                </Show>
              </div>
            </button>

            <Show when={tokens() === null && sections()}>
              <div class="context-popover-empty">SDK usage is recalculated after the next response. Estimates remain available below.</div>
            </Show>

            <Show
              when={sections()}
              fallback={<div class="context-popover-empty">Usage is recalculated after the next response.</div>}
            >
              {(secs) => (
                <Show when={breakdownOpen()}>
                  <div class="context-rows">
                    <div class="context-estimate-note">
                      Estimated categories · % of window. Text ≈ 4 characters/token; media uses rough estimates. Counts may not sum to SDK usage.
                    </div>
                    {secs().map((s) => (
                      <div class="context-section">
                        <Show when={s.items?.length} fallback={
                          <div class={`context-row ${s.free ? 'is-free' : ''}`}>
                            <span class="context-row-dot" style={`background: ${s.color}`} />
                            <span class="context-row-label">{s.label}</span>
                            <span class="context-row-tokens">{s.estimated ? '≈' : ''}{fmtTokens(s.tokens)}</span>
                            <span class="context-row-percent">{fmtPercent(s.percent)}</span>
                          </div>
                        }>
                          <button class="context-row context-section-toggle" onClick={() => toggleSection(s.id)} aria-expanded={expandedSections().has(s.id)}>
                            <span class="context-section-chevron">{expandedSections().has(s.id) ? '▾' : '▸'}</span>
                            <span class="context-row-dot" style={`background: ${s.color}`} />
                            <span class="context-row-label">{s.label}</span>
                            <span class="context-row-tokens">≈{fmtTokens(s.tokens)}</span>
                            <span class="context-row-percent">{fmtPercent(s.percent)}</span>
                          </button>
                          <Show when={expandedSections().has(s.id)}>
                            <div class="context-section-items">
                              <Show when={s.count !== undefined}>
                                <div class="context-estimate-note">{s.count} {s.id === 'definitions' ? (s.count === 1 ? 'active tool' : 'active tools') : s.id === 'calls' ? (s.count === 1 ? 'tool call' : 'tool calls') : (s.count === 1 ? 'message' : 'messages')} in current context</div>
                              </Show>
                              <Show when={s.id === 'calls'}>
                                <div class="context-estimate-note">Tool names and arguments only. Definitions and returned output are counted separately.</div>
                              </Show>
                              {s.items!.map((item) => {
                                const key = JSON.stringify([s.id, item.label]);
                                return (
                                  <div>
                                    <Show when={item.items?.length} fallback={
                                      <div class="context-row">
                                        <span class="context-row-label" title={item.label}>{item.label}{(item.count ?? 0) > 1 ? ` · ${item.count}` : ''}</span>
                                        <span class="context-row-tokens">≈{fmtTokens(item.tokens)}</span>
                                      </div>
                                    }>
                                      <button class="context-row context-section-toggle" onClick={() => toggleSection(key)} aria-expanded={expandedSections().has(key)}>
                                        <span class="context-section-chevron">{expandedSections().has(key) ? '▾' : '▸'}</span>
                                        <span class="context-row-label">{item.label}{(item.count ?? 0) > 1 ? ` · ${item.count}` : ''}</span>
                                        <span class="context-row-tokens">≈{fmtTokens(item.tokens)}</span>
                                      </button>
                                      <Show when={expandedSections().has(key)}>
                                        <div class="context-section-items">
                                          <div class="context-estimate-note">Grouped by first command after setup (e.g. cd). {s.id === 'calls' ? 'Entire call arguments are assigned to that command.' : 'Combined command output is not split.'}</div>
                                          {item.items!.map((command) => (
                                            <div class="context-row">
                                              <span class="context-row-label" title={command.label}>{command.label}{(command.count ?? 0) > 1 ? ` · ${command.count}` : ''}</span>
                                              <span class="context-row-tokens">≈{fmtTokens(command.tokens)}</span>
                                            </div>
                                          ))}
                                        </div>
                                      </Show>
                                    </Show>
                                  </div>
                                );
                              })}
                            </div>
                          </Show>
                        </Show>
                      </div>
                    ))}
                    <Show when={context()!.breakdown?.largestContributors.length}>
                      <div class="context-details">
                        <button class="context-details-toggle" onClick={() => setLargestOpen((v) => !v)} aria-expanded={largestOpen()}>
                          <span>{largestOpen() ? '▾' : '▸'}</span> Largest messages / calls / outputs
                        </button>
                        <Show when={largestOpen()}>
                          <div class="context-rows context-section-items">
                            {context()!.breakdown!.largestContributors.map((item) => (
                              <div class="context-row">
                                <span class="context-row-label" title={item.label}>{item.label}</span>
                                <span class="context-row-tokens">≈{fmtTokens(item.tokens)}</span>
                              </div>
                            ))}
                          </div>
                        </Show>
                      </div>
                    </Show>
                  </div>
                </Show>
              )}
            </Show>

            <Show when={context()!.stats}>
              {(stats) => (
                <div class="context-details">
                  <button class="context-details-toggle" onClick={() => setDetailsOpen((v) => !v)} aria-expanded={detailsOpen()}>
                    <svg
                      width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
                      style={`transform: rotate(${detailsOpen() ? 90 : 0}deg); transition: transform 0.15s;`}
                    >
                      <polyline points="9 18 15 12 9 6"></polyline>
                    </svg>
                    Session details
                  </button>
                  <Show when={detailsOpen()}>
                    <div class="context-rows context-details-rows">
                      <div class="context-estimate-note">Cumulative session totals, including compacted history. Not current context usage.</div>
                      <div class="context-row"><span class="context-row-label">Messages</span><span class="context-row-tokens">{stats().totalMessages}</span></div>
                      <div class="context-row"><span class="context-row-label">Tool calls</span><span class="context-row-tokens">{stats().toolCalls}</span></div>
                      <div class="context-row"><span class="context-row-label">Input tokens</span><span class="context-row-tokens">{fmtTokens(stats().tokens.input)}</span></div>
                      <div class="context-row"><span class="context-row-label">Output tokens</span><span class="context-row-tokens">{fmtTokens(stats().tokens.output)}</span></div>
                      <div class="context-row"><span class="context-row-label">Cache read</span><span class="context-row-tokens">{fmtTokens(stats().tokens.cacheRead)}</span></div>
                      <div class="context-row"><span class="context-row-label">Cache write</span><span class="context-row-tokens">{fmtTokens(stats().tokens.cacheWrite)}</span></div>
                      <div class="context-row"><span class="context-row-label">Cost</span><span class="context-row-tokens">${stats().cost.toFixed(4)}</span></div>
                    </div>
                  </Show>
                </div>
              )}
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}
