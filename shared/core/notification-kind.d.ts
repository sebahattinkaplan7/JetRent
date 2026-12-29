// Classify a notification so the interface can show the corresponding action.
export function notificationKind(item: {
  route?: unknown; source_key?: unknown; sourceKey?: unknown; id?: unknown;
  title?: unknown; title_en?: unknown; TR?: unknown; EN?: unknown; icon?: unknown;
}): 'vehicle' | 'campaign' | 'general';
