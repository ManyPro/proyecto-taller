import { initCalendar } from "./calendar.js?v=20261230b";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
