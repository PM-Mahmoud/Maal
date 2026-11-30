const sydneyDateFormat = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const millisecondsPerDay = 86_400_000;

/** Read a supplied instant as an ISO calendar date in Sydney. */
export function sydneyCalendarDate(now) {
  const parts = Object.fromEntries(sydneyDateFormat.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Count calendar days to the next standard cutoff, including the cutoff itself. */
export function daysUntilTaxDeadline(sydneyDate, standardDeadline) {
  const [year, month, day] = sydneyDate.split("-").map(Number);
  const [deadlineMonthName, deadlineDayText] = standardDeadline.split(" ");
  const deadlineMonth = monthNames.indexOf(deadlineMonthName);
  const deadlineDay = Number(deadlineDayText);

  // UTC timestamps here represent calendar days, keeping daylight-saving
  // changes in Sydney from adding or removing an hour in the subtraction.
  const today = Date.UTC(year, month - 1, day);
  const thisYear = Date.UTC(year, deadlineMonth, deadlineDay);
  const nextDeadline = today <= thisYear ? thisYear : Date.UTC(year + 1, deadlineMonth, deadlineDay);
  return (nextDeadline - today) / millisecondsPerDay;
}
