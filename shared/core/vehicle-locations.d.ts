// Collect the city choices used by the location filter.
export function cityNames(includeTurkey?: boolean, includeKktc?: boolean, query?: string): string[];
// Recognize locations in Northern Cyprus for the country selector.
export function isKktcCity(value: unknown): boolean;
// Normalize spelling and case for comparisons between location fields.
export function normalizeLocation(value: unknown): string;
// Determine the region used to group vehicles in country filters.
export function vehicleRegion(car: unknown): 'turkey' | 'kktc' | null;
// Compare the requested city with the vehicle's location information.
export function vehicleMatchesCity(car: unknown, query: unknown): boolean;
