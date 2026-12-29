(() => {
  const palette = {
    waiting: ['#925000', '#ffd18c'],
    scheduled: ['#235fb8', '#a4caff'],
    active: ['#0b7152', '#89e3c2'],
    returning: ['#7041b6', '#d1b3ff'],
    closed: ['#51627a', '#c3d0e3'],
    alert: ['#b52c44', '#ffadbb'],
  };

  // Display only. A scheduled start is not evidence of a manager's approval.
  function rentalStatus(record, start, now, language) {
    const tr = language.toLowerCase() === 'tr';
    // Choose the Turkish or English text for the current interface.
    const t = (turkish, english) => tr ? turkish : english;
    const status = String(record.status ?? record.rental_status ?? record.rentalStatus ?? record.durum ?? '')
      .toLowerCase().replace(/ı/g, 'i').replace(/[\s-]+/g, '_');
    const payment = String(record.paymentStatus ?? record.payment_status ?? '').toLowerCase();
    const attempts = Number(record.pickupAttempts ?? record.pickup_attempts ?? 0);
    const future = start > now;
    const running = !!start && !future && ['paid', 'demo_paid', 'succeeded', 'success'].includes(payment);
    const stages = tr ? ['Rezervasyon', 'Aktif kiralama', 'Teslim onayı', 'Tamamlandı'] : ['Reservation', 'Active rental', 'Return approval', 'Completed'];
    // Group the status details returned to the rental view.
    const result = (tone, step, title, note = '') => ({
      tone, step, title, note, stages: step < 0 ? [] : stages,
      color: palette[tone][0], darkColor: palette[tone][1],
    });

    if (record.freeCancelEligible)
      return result('waiting', 0, t('Araç teslimi bekleniyor', 'Waiting for vehicle'),
        t('Önceki iade gecikti. Kiralamanız başlamadı. Ücretsiz iptal edebilirsiniz.', 'Previous return delayed. Your rental has not started. You can cancel free of charge.'));
    if (['cancelled', 'canceled', 'iptal', 'iptal_edildi'].includes(status))
      return result('alert', -1, t('İptal edildi', 'Cancelled'), t('Bu kiralama iptal edildi.', 'This rental was cancelled.'));
    if (payment === 'failed') return result('alert', -1, t('Ödeme başarısız', 'Payment failed'));
    if (['completed', 'complete', 'tamamlandi', 'returned'].includes(status))
      return result('closed', 3, t('Tamamlandı', 'Completed'), t('İade onaylandı ve kiralama tamamlandı.', 'The return was approved and the rental is complete.'));
    if (status === 'expired') return result('closed', -1, t('Süresi doldu', 'Expired'));
    if (status === 'cancel_requested')
      return result('waiting', -1, t('İptal onayı bekleniyor', 'Cancellation pending'),
        t('Yönetici onaylayana kadar rezervasyonunuz geçerli.', 'Your reservation remains valid until the cancellation is approved.'));
    if (status === 'return_requested')
      return result('returning', 2, t('Teslim onayı bekleniyor', 'Return approval pending'),
        t('İade bildiriminiz alındı. Yönetici onayladığında kiralama tamamlanır.', 'Your return was reported. The rental ends once the administrator confirms it.'));
    if (status === 'pickup_denied' || (status === 'pickup_rejected' && attempts >= 3))
      return result('alert', -1, t('Talep reddedildi', 'Request declined'), t('Yönetici alış talebinizi onaylamadı.', 'The administrator declined your pick-up request.'));
    if (status === 'active' && (record.returnRejectedAt ?? record.return_rejected_at))
      return result('alert', 1, t('İade reddedildi', 'Return declined'), t('İade onaylanmadı. Kiralama hâlâ aktif.', 'The return was declined. Your rental is still active.'));
    if (status === 'pickup_rejected' || (status === 'active' && (record.pickupRejectedAt ?? record.pickup_rejected_at)))
      return result('alert', running ? 1 : 0, t('Alış onaylanmadı', 'Pick-up declined'),
        running ? t('Planlanan süre başladı ancak alış talebiniz reddedildi.', 'The scheduled time has started but pick-up was declined.') : t('Yönetici alış talebinizi reddetti.', 'The administrator declined your pick-up request.'));
    if (status === 'pickup_requested')
      return result('waiting', running ? 1 : 0, t('Alış onayı bekleniyor', 'Pick-up pending'),
        running ? t('Kiralama süresi başladı. Yönetici henüz alış talebini onaylamadı.', 'The rental period has started. Pick-up is still awaiting approval.')
          : t('Alış talebiniz yöneticinin onayını bekliyor.', 'The administrator has not yet confirmed your pick-up request.'));
    if (status === 'active') return future
      ? result('scheduled', 0, t('Rezervasyon onaylandı', 'Reservation confirmed'), t('Kiralama süresi planlanan alış saatinde başlar.', 'The rental period starts at the scheduled pick-up time.'))
      : result('active', 1, t('Aktif kiralama', 'Active rental'));
    if (status === 'pending_pickup') return result('scheduled', 0, t('Alış bekleniyor', 'Awaiting pick-up'));
    return result('closed', -1, t('Durum doğrulanamadı', 'Status unconfirmed'));
  }

  const closedRentalStatuses = new Set([
    'cancelled', 'canceled', 'cancel', 'cancelled_by_admin', 'canceled_by_admin',
    'cancelled_by_user', 'canceled_by_user', 'cancel_requested_rejected',
    'cancellation_approved', 'cancel_approved', 'iptal_onaylandi', 'iptal_edildi',
    'iptal', 'completed', 'complete', 'tamamlandi', 'returned', 'expired',
    'rejected', 'declined', 'pickup_denied',
  ]);
  // Find the booking that overlaps the selected rental period.
  function findOverlappingRental(rentals, start, end) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    return (Array.isArray(rentals) ? rentals : []).find((rental) => {
      const status = String(rental?.status ?? rental?.rental_status ?? rental?.rentalStatus ?? rental?.durum ?? '')
        .toLowerCase().trim().replace(/[\s-]+/g, '_');
      if (closedRentalStatuses.has(status) || String(rental?.payment_status ?? rental?.paymentStatus ?? '').toLowerCase() === 'failed') return false;
      const value = rental?.rentalStartAt ?? rental?.rental_start_at ?? rental?.pickupAt ?? rental?.pickup_at
        ?? (rental?.pickup_date ? `${rental.pickup_date}T${rental.pickup_time || '00:00'}` : null);
      const finish = rental?.rentalEndAt ?? rental?.rental_end_at ?? rental?.returnAt ?? rental?.return_at
        ?? (rental?.return_date ? `${rental.return_date}T${rental.return_time || '00:00'}` : null);
      const rentalStart = typeof value === 'number' ? value : Date.parse(value || '');
      const rentalEnd = typeof finish === 'number' ? finish : Date.parse(finish || '');
      return Number.isFinite(rentalStart) && Number.isFinite(rentalEnd)
        && rentalStart > 0 && rentalEnd > rentalStart && rentalStart < end && rentalEnd > start;
    }) || null;
  }
  rentalStatus.findOverlappingRental = findOverlappingRental;

  if (typeof module !== 'undefined' && module.exports) module.exports = { rentalStatus };
  else window.JetRentRentalStatus = rentalStatus;
})();
