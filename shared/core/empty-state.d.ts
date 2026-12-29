import type { Ionicons } from '@expo/vector-icons';
export type EmptyKind = 'favorites' | 'rentals' | 'campaigns' | 'vehicles' | 'filters' | 'location' | 'notifications' | 'error';
// Choose an icon and translated explanation for an empty section.
export function emptyState(kind: EmptyKind, language: string): {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description: string;
  color: string;
  night: string;
};
