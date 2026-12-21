import { initCalendar } from "./calendar.js?v=20261221j";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
