import { initCalendar } from "./calendar.js?v=20261222d";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
