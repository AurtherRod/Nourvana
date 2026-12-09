/** Fallback dropdown data when location permission is denied. Free text is still allowed. */
export const COUNTRIES: Record<string, readonly string[]> = {
  India: ['Kolkata', 'Mumbai', 'Delhi', 'Bengaluru', 'Chennai', 'Hyderabad', 'Pune', 'Ahmedabad', 'Jaipur', 'Lucknow', 'Guwahati', 'Bhubaneswar', 'Siliguri', 'Kochi', 'Chandigarh'],
  Bangladesh: ['Dhaka', 'Chattogram', 'Khulna', 'Rajshahi', 'Sylhet'],
  Nepal: ['Kathmandu', 'Pokhara', 'Lalitpur'],
  'Sri Lanka': ['Colombo', 'Kandy', 'Galle'],
  'United Arab Emirates': ['Dubai', 'Abu Dhabi', 'Sharjah'],
  Singapore: ['Singapore'],
  'United Kingdom': ['London', 'Manchester', 'Birmingham', 'Leicester'],
  'United States': ['New York', 'San Francisco', 'Chicago', 'Houston', 'Seattle'],
  Canada: ['Toronto', 'Vancouver', 'Montreal'],
  Australia: ['Sydney', 'Melbourne', 'Brisbane'],
};
export const COUNTRY_NAMES = Object.keys(COUNTRIES);
