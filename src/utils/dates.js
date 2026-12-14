// Дати БЕЗ часу (колонки DATE у PostgreSQL): усе приводимо до 00:00 UTC.
// Інакше "повернення сьогодні о 15:00" вважалося б простроченням терміну "сьогодні 00:00".
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toDateOnly(value) {
  const v = value ?? new Date();
  if (typeof v === 'string') {
    const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) throw new Error(`Невірна дата: ${v}`);
    return d;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error('Невірна дата');
  // Date з БД вже о 00:00 UTC; Date із часом (new Date()) беремо за локальним календарем
  return d.getTime() % MS_PER_DAY === 0
    ? d
    : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** Штраф: ratePerDay за кожен день прострочення; повернення в день терміну - без штрафу. */
function calculateFineAmount(dueDate, returnDate, ratePerDay = 5.0) {
  const lateDays = Math.round((toDateOnly(returnDate) - toDateOnly(dueDate)) / MS_PER_DAY);
  return lateDays > 0 ? lateDays * ratePerDay : 0;
}

module.exports = { toDateOnly, calculateFineAmount };