// Resolve the campaign deadline before comparing it with the current time.
export function campaignExpiry(campaign: unknown): Date | null;
// Display the campaign deadline in the selected locale.
export function formatCampaignExpiry(campaign: unknown, locale: string): string;
// Keep only coupon offers whose validity period has not ended.
export function activeCouponCampaigns<T>(campaigns: readonly T[], now?: number): T[];
