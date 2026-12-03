import React from 'react';

/* Birthday — day and month only (no year), for the church's end-of-month celebration. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const BirthdayInput: React.FC<{
  day: number | null;
  month: number | null;
  onChange: (day: number | null, month: number | null) => void;
}> = ({ day, month, onChange }) => {
  const daysIn = month ? new Date(2024, month, 0).getDate() : 31;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="oc-label">Birthday (optional)</span>
      <div className="grid grid-cols-[1fr_1.6fr] gap-3">
        <select aria-label="Birthday day" className="oc-field" value={day ? String(day) : ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null, month)}>
          <option value="">Day</option>
          {Array.from({ length: daysIn }, (_, i) => (
            <option key={i + 1} value={String(i + 1)}>
              {i + 1}
            </option>
          ))}
        </select>
        <select
          aria-label="Birthday month"
          className="oc-field"
          value={month ? String(month) : ''}
          onChange={(e) => {
            const m = e.target.value ? Number(e.target.value) : null;
            const max = m ? new Date(2024, m, 0).getDate() : 31;
            onChange(day && day > max ? max : day, m);
          }}
        >
          <option value="">Month</option>
          {MONTHS.map((n, i) => (
            <option key={n} value={String(i + 1)}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <span className="oc-sub text-[13px]">Day and month only — for the end-of-month celebration.</span>
    </div>
  );
};
