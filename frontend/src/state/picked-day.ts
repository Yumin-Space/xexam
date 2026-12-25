// v3.9 Home: the day whose sentence stands over the study days: tapped in the calendar; pointed at, tapped or reached with the keys in the graph.
// It is kept here because the page is drawn anew for every piece of news, also while somebody reads; and both looks show the same day.
// pages/dashboard.ts says when it is over.
let day: string | null = null;

/** "2026-12-24"; null: none */
export const pickedDay = (): string | null => day;
export const pickDay = (date: string | null): void => { day = date; };
