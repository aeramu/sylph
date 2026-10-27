// Category counts are estimates, independent of the SDK's aggregate usage.
export interface ContextUsageItem {
  label: string;
  tokens: number;
  count?: number;
  items?: ContextUsageItem[];
}

export interface ContextUsageSection extends ContextUsageItem {
  id: string;
  items?: ContextUsageItem[];
}

export interface ContextUsageBreakdown {
  sections: ContextUsageSection[];
  largestContributors: ContextUsageItem[];
}
