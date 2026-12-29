// Resolve the time zone used for this vehicle's local rental calendar.
export function vehicleTimeZone(vehicle: unknown): string;

export type VehicleAvailability = 'available' | 'partial' | 'busy';
export const RESERVATION_REFRESH_MS: number;
// Extract the public booking intervals used by the availability view.
export function publicReservationRows(payload: unknown): unknown[] | null;
export type VehicleBooking = {
    status: string;
    start: number;
    end: number;
    rentalStartAt: number;
    rentalEndAt: number;
    fullDay: boolean;
};
// Select the relevant reservations for a single vehicle.
export function getVehicleBookings(car: unknown, reservations: readonly unknown[] | null, now?: number): VehicleBooking[];
// Test the requested time span against the occupied intervals.
export function bookingIntervalConflicts(bookings: readonly VehicleBooking[], start: number, end: number, now?: number): boolean;
export const MIN_RENTAL_MINUTES: number;
// Check whether the proposed pickup or return time is blocked.
export function rentalTimeUnavailable(bookings: readonly VehicleBooking[], instant: number, pickup?: number | null, now?: number): boolean;
// Find the earliest free pickup time on the selected local day.
export function firstAvailablePickup(bookings: readonly VehicleBooking[], day: string, timeZone: string, now?: number): number | null;
// Look for a valid minute within the chosen hour.
export function availableRentalMinute(bookings: readonly VehicleBooking[], hourStart: number, preferredMinute: number, pickup?: number | null, now?: number): number | null;
// Determine whether the calendar day is full, partly booked or free.
export function bookingDayAvailability(bookings: readonly VehicleBooking[], day: string, timeZone: string, now?: number): VehicleAvailability;

// Combine the search interval and booking list into a vehicle availability state.
export function getVehicleAvailability(
    car: unknown,
    reservations: readonly unknown[] | null,
    options?: {
        now?: number;
        timeZone?: string;
        pickupDate?: string;
        pickupTime?: string;
        dropoffDate?: string;
        dropoffTime?: string;
    },
): VehicleAvailability;
