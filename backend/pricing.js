// Read the vehicle currency used in the quote.
const currencyOf = value => String(value || 'TRY').toUpperCase().replace(/^TL$/, 'TRY');
// Convert a stored numeric value for use in the price calculation.
const numeric = value => Number(String(value ?? 0).replace(',', '.'));
// Convert a monetary value to its smallest units for comparison.
const cents = value => Math.round(value * 100);
// Apply the longest rental rates first, then charge the remaining time in smaller units.
function breakdown(car, minutes) {
    if (!Number.isInteger(minutes) || minutes < 360 || minutes > 43200) throw Error('Invalid duration');
    // Order tariffs from months down to minutes and pair each one with its mileage limit.
    const rates = [
        [43200,car.monthly_price,car.km_aylik], [10080,car.weekly_price,car.km_haftalik],
        [1440,car.fiyat_tl,car.km_gunluk], [60,car.hourly_price,car.km_saatlik], [1,car.minute_price,car.km_dakikalik]
    ];
    let charge = 0, km = null, fallback;
    // Use complete units first and carry any remaining minutes into the next rate.
    for (const [unit,raw,limit] of rates) {
        const price = numeric(raw);
        if (!(price > 0)) continue;
        fallback = [price,unit];
        const count = Math.floor(minutes / unit);
        charge += count * price;
        if (count && limit != null && numeric(limit) >= 0) km = (km || 0) + count * numeric(limit);
        minutes %= unit;
    }
    if (!fallback) throw Error('No price');
    charge = Math.floor(charge + fallback[0] * minutes / fallback[1]);
    const provision = Math.floor(numeric(car.provizyon));
    if (!(charge > 0 && provision >= 0 && Number.isSafeInteger(cents(charge+provision)))) throw Error('Invalid rate');
    return { charge, provision, fee:charge/10, km:km == null ? null : Math.floor(km), currency:currencyOf(car.para_birimi) };
}

// Calculate the total from the vehicle rates, applicable promotion and optional coupon.
async function quote(client, carId, minutes, email, code, coupon, lock = false) {
    if (!/^[1-9]\d{0,9}$/.test(String(carId))) throw Error('Invalid car');
    // Read the applicable rate and optionally lock the car for the final booking check.
    const { rows:[car] } = await client.query(`
        SELECT a.*, COALESCE((SELECT indirimli_fiyat FROM kampanyalar WHERE arac_id=a.id
            AND created_at + sure_gun * INTERVAL '1 day' > NOW() ORDER BY id DESC LIMIT 1), a.fiyat_tl) AS daily
        FROM araclar a WHERE a.id=$1` + (lock ? ' FOR UPDATE OF a' : ''),[carId]);
    if (!car) throw Error('Missing car');
    const price = breakdown({...car,fiyat_tl:car.daily},minutes);
    // Serialize competing uses of the same coupon before calculating its discount.
    if (lock && code) await client.query('SELECT id FROM kupon_kampanyalari WHERE kod=$1 FOR UPDATE',[code]);
    const discount = code ? await coupon(client,{code,email,carId,amount:price.charge,minutes,currency:price.currency}) : null;
    const total = cents((discount?.charge ?? price.charge)+price.fee+price.provision)/100;
    if (!Number.isSafeInteger(cents(total)) || total<=0) throw Error('Invalid total');
    return {...price,car,discount,total};
}
// Parse pickup and return times and reject invalid rental durations.
function interval(body) {
    // Convert a supplied rental timestamp into a value that can be compared.
    const parse = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) ? Date.parse(v) : NaN;
    const start = parse(body.pickup_at), end = parse(body.return_at);
    if (!(start > Date.now() && start <= Date.now()+30*86400000 && end>start)) throw Error('Invalid dates');
    return {start,end,minutes:Math.ceil((end-start)/60000)};
}
module.exports = { quote, breakdown, interval, currencyOf, cents };
