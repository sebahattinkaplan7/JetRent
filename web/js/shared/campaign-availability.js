(() => {
  // Find the exact instant when the coupon stops being valid.
  function campaignExpiry(campaign) {
    if (campaign.bitis_tarihi) {
      const expiry = new Date(campaign.bitis_tarihi);
      return Number.isFinite(expiry.getTime()) ? expiry : null;
    }
    const duration = Number(campaign.sure_gun ?? campaign.sureGun);
    const createdAt = campaign.kampanya_created_at || campaign.created_at;
    if (!Number.isFinite(duration) || duration <= 0 || !createdAt) return null;
    const expiry = new Date(Date.parse(String(createdAt)) + duration * 86400000);
    return Number.isFinite(expiry.getTime()) ? expiry : null;
  }

  // Display the campaign deadline in the selected locale.
  function formatCampaignExpiry(campaign, locale) {
    const expiry = campaignExpiry(campaign);
    if (!expiry) return '';
    const options = { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' };
    const formatter = new Intl.DateTimeFormat(locale, options);
    const tr = formatter.resolvedOptions().locale.startsWith('tr');
    return formatter.format(expiry) + (tr ? ' (yerel saat)' : ' (local time)');
  }

  // Keep only coupon offers whose validity period has not ended.
  function activeCouponCampaigns(campaigns, now = Date.now()) {
    return campaigns.filter((campaign) => {
      if (campaign?.kampanya_turu !== 'kupon' || !String(campaign.kod ?? '').trim()) return false;
      const discount = Number(campaign.indirim_degeri);
      if (!Number.isFinite(discount) || discount <= 0) return false;
      const expiry = campaignExpiry(campaign);
      return expiry !== null && expiry.getTime() > now;
    });
  }

  const campaignAvailability = { campaignExpiry, formatCampaignExpiry, activeCouponCampaigns };
  if (typeof module !== 'undefined' && module.exports) module.exports = campaignAvailability;
  else window.JetRentCampaignAvailability = campaignAvailability;
})();
